package id.kirimfile.sync

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private val pendingTempFiles = ConcurrentHashMap<String, PendingSave>()

    private companion object {
        const val APP_HOST = "appassets.androidplatform.net"
        const val APP_URL = "https://$APP_HOST/index.html"
    }

    private data class PendingSave(
        val file: File,
        val fileName: String,
        val mimeType: String
    )

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = fileUploadCallback ?: return@registerForActivityResult
        fileUploadCallback = null
        if (result.resultCode != RESULT_OK || result.data == null) {
            callback.onReceiveValue(null)
            return@registerForActivityResult
        }
        val data = result.data!!
        val uris = mutableListOf<Uri>()
        data.clipData?.let { clip ->
            for (i in 0 until clip.itemCount) {
                uris.add(clip.getItemAt(i).uri)
            }
        } ?: data.data?.let { uris.add(it) }
        callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    private val cameraPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (!granted) {
            Toast.makeText(this, "Izin kamera diperlukan untuk memindai QR", Toast.LENGTH_SHORT).show()
        }
    }

    private val storagePermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (!granted) {
            Toast.makeText(this, "Izin penyimpanan diperlukan di Android 9 ke bawah", Toast.LENGTH_SHORT).show()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        pruneTempCache()

        // WebViewAssetLoader menyajikan assets/ lewat origin HTTPS resmi
        // sehingga Web Crypto AES-GCM, IndexedDB, localStorage, SSE & kamera aktif penuh.
        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
        }

        // Daftarkan bridge native "KirimNative" untuk Pasang APK & Lokasi File
        webView.addJavascriptInterface(KirimNativeBridge(), "KirimNative")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                wv: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = callback
                return try {
                    val intent = params?.createIntent()
                        ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    fileUploadCallback = null
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                request ?: return
                val hasCamera = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.CAMERA
                ) == PackageManager.PERMISSION_GRANTED
                if (hasCamera) {
                    request.grant(request.resources)
                } else {
                    cameraPermLauncher.launch(Manifest.permission.CAMERA)
                    request.deny()
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                if (request.url.host == APP_HOST) {
                    return assetLoader.shouldInterceptRequest(request.url)
                }
                return null
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: ""
                if (scheme == "intent") {
                    openDownloadsFolder()
                    return true
                }
                if (scheme == "http" || scheme == "https") {
                    val host = uri.host ?: ""
                    if (host == APP_HOST || host.contains("firebasedatabase.app")) {
                        return false
                    }
                    return try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                        true
                    } catch (_: Exception) {
                        false
                    }
                }
                return false
            }
        }

        // Tangani unduhan biasa dari tag <a> (fallback non-chunked)
        webView.setDownloadListener(DownloadListener { url, _, contentDisposition, mimeType, _ ->
            if (url.startsWith("http://") || url.startsWith("https://")) {
                try {
                    val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                    val req = DownloadManager.Request(Uri.parse(url)).apply {
                        setMimeType(mimeType)
                        setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                        val guess = URLUtil.guessFileName(url, contentDisposition, mimeType)
                        setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, guess)
                    }
                    dm.enqueue(req)
                    Toast.makeText(this, "Mengunduh ke folder Download…", Toast.LENGTH_SHORT).show()
                } catch (e: Exception) {
                    Toast.makeText(this, "Gagal mengunduh: ${e.message}", Toast.LENGTH_SHORT).show()
                }
            }
        })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        webView.loadUrl(APP_URL)
    }

    private fun pruneTempCache() {
        Thread {
            try {
                val dir = File(cacheDir, "kirim_apk")
                if (!dir.exists()) return@Thread
                val cutoff = System.currentTimeMillis() - 6L * 60L * 60L * 1000L
                dir.listFiles()?.forEach { f ->
                    if (f.isFile && f.lastModified() < cutoff) f.delete()
                }
            } catch (_: Exception) {
                // ignore cleanup failure
            }
        }.start()
    }

    private fun sanitizeName(name: String): String {
        return name.replace(Regex("[\\\\/:*?\"<>|]"), "_").trim().ifEmpty { "file" }
    }

    private fun guessMime(name: String, mime: String?): String {
        if (!mime.isNullOrBlank() && mime != "application/octet-stream") return mime
        val ext = name.substringAfterLast('.', "").lowercase()
        if (ext == "apk") return "application/vnd.android.package-archive"
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
    }

    private fun toastUi(msg: String, isLong: Boolean = false) {
        runOnUiThread {
            Toast.makeText(this, msg, if (isLong) Toast.LENGTH_LONG else Toast.LENGTH_SHORT).show()
        }
    }

    private fun saveTempFileToDownloads(tempFile: File, rawName: String, rawMime: String): Pair<Uri, String> {
        val safeName = sanitizeName(rawName)
        val mime = guessMime(safeName, rawMime)

        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Tidak bisa membuat file di Download")
            resolver.openOutputStream(uri)?.use { out ->
                FileInputStream(tempFile).use { input -> input.copyTo(out) }
            } ?: throw IllegalStateException("Gagal menulis file ke MediaStore")
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            var actualName = safeName
            try {
                resolver.query(uri, arrayOf(MediaStore.Downloads.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        val idx = c.getColumnIndex(MediaStore.Downloads.DISPLAY_NAME)
                        if (idx >= 0) actualName = c.getString(idx) ?: safeName
                    }
                }
            } catch (_: Exception) {
                // ignore query failure and use safeName
            }
            Pair(uri, "Download/$actualName")
        } else {
            val canWritePublic = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
            val dir = if (canWritePublic) {
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            } else {
                runOnUiThread { storagePermLauncher.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE) }
                getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: File(filesDir, "Download")
            }
            if (!dir.exists()) dir.mkdirs()
            val outFile = File(dir, safeName)
            FileInputStream(tempFile).use { input ->
                FileOutputStream(outFile).use { out -> input.copyTo(out) }
            }
            val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", outFile)
            Pair(uri, outFile.absolutePath)
        }
    }

    private fun copyContentUriToApkCache(uri: Uri): Uri? {
        return try {
            if (uri.authority == "$packageName.fileprovider") return uri
            val dir = File(cacheDir, "kirim_apk")
            if (!dir.exists()) dir.mkdirs()
            val dst = File(dir, "install_${System.currentTimeMillis()}.apk")
            contentResolver.openInputStream(uri)?.use { input ->
                FileOutputStream(dst).use { out -> input.copyTo(out) }
            } ?: return null
            FileProvider.getUriForFile(this, "$packageName.fileprovider", dst)
        } catch (_: Exception) {
            null
        }
    }

    private fun launchApkInstaller(apkUri: Uri): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            toastUi(
                "Aktifkan izin 'Install unknown apps' untuk Kirim File, lalu ketuk Pasang APK lagi",
                isLong = true
            )
            openUnknownSourcesSettings()
            return false
        }
        val installUri = copyContentUriToApkCache(apkUri) ?: apkUri
        return try {
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(installUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            runOnUiThread {
                try {
                    startActivity(intent)
                } catch (e: Exception) {
                    toastUi("Tidak bisa membuka pemasang APK: ${e.message}", isLong = true)
                }
            }
            true
        } catch (e: Exception) {
            toastUi("Tidak bisa membuka pemasang APK: ${e.message}", isLong = true)
            false
        }
    }

    private fun openUnknownSourcesSettings(): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val intent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:$packageName")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                runOnUiThread {
                    try {
                        startActivity(intent)
                    } catch (_: Exception) {
                        toastUi("Buka Pengaturan → Aplikasi → Kirim File → Instal aplikasi tidak dikenal", isLong = true)
                    }
                }
                true
            } else {
                false
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun openDownloadsFolder(): Boolean {
        val docUri = DocumentsContract.buildDocumentUri(
            "com.android.externalstorage.documents",
            "primary:Download"
        )
        val docIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(docUri, DocumentsContract.Document.MIME_TYPE_DIR)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val dmIntent = Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val browseIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
            setDataAndType(docUri, "*/*")
            addCategory(Intent.CATEGORY_OPENABLE)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runOnUiThread {
            try {
                // 1. Buka langsung ke folder Download lewat DocumentsUI (Samsung/Pixel/Xiaomi)
                startActivity(docIntent)
            } catch (_: Exception) {
                try {
                    // 2. Fallback resmi DownloadManager
                    startActivity(dmIntent)
                } catch (_: Exception) {
                    try {
                        // 3. Fallback pemilih berkas umum
                        startActivity(Intent.createChooser(browseIntent, "Buka folder Download"))
                    } catch (_: Exception) {
                        Toast.makeText(
                            this,
                            "Buka aplikasi File/Berkas → folder Download",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
        }
        return true
    }

    inner class KirimNativeBridge {

        @JavascriptInterface
        fun beginSave(id: String, fileName: String, mimeType: String): Boolean {
            return try {
                val dir = File(cacheDir, "kirim_apk")
                if (!dir.exists()) dir.mkdirs()
                val tmp = File(dir, "tmp_${sanitizeName(id)}.part")
                if (tmp.exists()) tmp.delete()
                pendingTempFiles[id] = PendingSave(tmp, fileName, mimeType)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun appendChunk(id: String, base64Chunk: String): Boolean {
            val pending = pendingTempFiles[id] ?: return false
            return try {
                val bytes = Base64.decode(base64Chunk, Base64.DEFAULT)
                FileOutputStream(pending.file, true).use { it.write(bytes) }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun finishSave(id: String, openInstaller: Boolean): String {
            val pending = pendingTempFiles.remove(id)
                ?: return JSONObject().put("ok", false).put("error", "Sesi simpan tidak ditemukan").toString()
            return try {
                val (downloadUri, displayPath) = saveTempFileToDownloads(
                    pending.file,
                    pending.fileName,
                    pending.mimeType
                )
                var installed = false
                if (openInstaller) {
                    val dir = File(cacheDir, "kirim_apk")
                    if (!dir.exists()) dir.mkdirs()
                    val apkCopy = File(dir, sanitizeName(pending.fileName))
                    pending.file.copyTo(apkCopy, overwrite = true)
                    val providerUri = FileProvider.getUriForFile(
                        this@MainActivity,
                        "$packageName.fileprovider",
                        apkCopy
                    )
                    installed = launchApkInstaller(providerUri)
                }
                pending.file.delete()
                JSONObject()
                    .put("ok", true)
                    .put("uri", downloadUri.toString())
                    .put("path", displayPath)
                    .put("installed", installed)
                    .toString()
            } catch (e: Exception) {
                pending.file.delete()
                JSONObject()
                    .put("ok", false)
                    .put("error", e.message ?: "Gagal menyimpan file")
                    .toString()
            }
        }

        @JavascriptInterface
        fun abortSave(id: String) {
            pendingTempFiles.remove(id)?.file?.delete()
        }

        private fun launchShareUri(uri: Uri, mimeType: String, title: String): Boolean {
            return try {
                val safeMime = mimeType.ifBlank { "*/*" }
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = safeMime
                    putExtra(Intent.EXTRA_STREAM, uri)
                    if (title.isNotBlank()) putExtra(Intent.EXTRA_TITLE, title)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(sendIntent, "Quick Share / Bagikan Offline").apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                runOnUiThread {
                    try {
                        startActivity(chooser)
                    } catch (e: Exception) {
                        toastUi("Tidak bisa membuka Quick Share: ${e.message}", isLong = true)
                    }
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun finishShare(id: String, title: String): String {
            val pending = pendingTempFiles.remove(id)
                ?: return JSONObject().put("ok", false).put("error", "Sesi Quick Share tidak ditemukan").toString()
            return try {
                val dir = File(cacheDir, "kirim_apk")
                if (!dir.exists()) dir.mkdirs()
                val safeName = sanitizeName(pending.fileName)
                val shareCopy = File(dir, safeName)
                pending.file.copyTo(shareCopy, overwrite = true)
                pending.file.delete()
                val mime = guessMime(safeName, pending.mimeType)
                val shareUri = FileProvider.getUriForFile(
                    this@MainActivity,
                    "$packageName.fileprovider",
                    shareCopy
                )
                val ok = launchShareUri(shareUri, mime, title.ifBlank { safeName })
                JSONObject()
                    .put("ok", ok)
                    .put("uri", shareUri.toString())
                    .toString()
            } catch (e: Exception) {
                pending.file.delete()
                JSONObject()
                    .put("ok", false)
                    .put("error", e.message ?: "Gagal menyiapkan Quick Share")
                    .toString()
            }
        }

        @JavascriptInterface
        fun shareSavedUri(uriString: String, mimeType: String, title: String): Boolean {
            return try {
                val uri = Uri.parse(uriString)
                val mime = guessMime(title, mimeType)
                launchShareUri(uri, mime, title)
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun shareText(text: String, title: String): Boolean {
            return try {
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, text)
                    if (title.isNotBlank()) putExtra(Intent.EXTRA_SUBJECT, title)
                }
                val chooser = Intent.createChooser(sendIntent, "Quick Share / Bagikan Teks").apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                runOnUiThread {
                    try {
                        startActivity(chooser)
                    } catch (e: Exception) {
                        toastUi("Tidak bisa membuka Quick Share: ${e.message}", isLong = true)
                    }
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun saveFile(fileName: String, base64Data: String, mimeType: String): String {
            return try {
                val tmpId = "single_${System.currentTimeMillis()}"
                if (!beginSave(tmpId, fileName, mimeType)) throw IllegalStateException("Init gagal")
                if (!appendChunk(tmpId, base64Data)) throw IllegalStateException("Write gagal")
                finishSave(tmpId, false)
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Gagal").toString()
            }
        }

        // Kompatibilitas mundur v3
        @JavascriptInterface
        fun installApk(fileName: String, base64Data: String) {
            val tmpId = "legacy_${System.currentTimeMillis()}"
            if (beginSave(tmpId, fileName, "application/vnd.android.package-archive") &&
                appendChunk(tmpId, base64Data)
            ) {
                finishSave(tmpId, true)
            }
        }

        @JavascriptInterface
        fun installSavedUri(uriString: String): Boolean {
            return try {
                launchApkInstaller(Uri.parse(uriString))
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun openFile(uriString: String, mimeType: String): Boolean {
            return try {
                val uri = Uri.parse(uriString)
                val mime = mimeType.ifBlank { "*/*" }
                if (mime == "application/vnd.android.package-archive") {
                    return launchApkInstaller(uri)
                }
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, mime)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                runOnUiThread {
                    try {
                        startActivity(intent)
                    } catch (_: Exception) {
                        openDownloadsFolder()
                    }
                }
                true
            } catch (_: Exception) {
                openDownloadsFolder()
            }
        }

        @JavascriptInterface
        fun openDownloads(): Boolean = openDownloadsFolder()

        @JavascriptInterface
        fun fileExists(uriString: String): Boolean {
            return try {
                val uri = Uri.parse(uriString)
                if (uri.scheme == "file" && uri.path != null) {
                    File(uri.path!!).exists()
                } else {
                    contentResolver.openAssetFileDescriptor(uri, "r")?.use { true } ?: false
                }
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun setKeepScreenOn(enabled: Boolean) {
            runOnUiThread {
                try {
                    if (enabled) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                } catch (_: Exception) {
                    // ignore
                }
            }
        }

        @JavascriptInterface
        fun canInstallPackages(): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                packageManager.canRequestPackageInstalls()
            } else {
                true
            }
        }

        @JavascriptInterface
        fun openInstallSettings(): Boolean = openUnknownSourcesSettings()

        @JavascriptInterface
        fun getAppInfo(): String {
            return JSONObject()
                .put("sdk", Build.VERSION.SDK_INT)
                .put("version", "4.3")
                .put("origin", APP_URL)
                .put("downloadsPath", "Penyimpanan Internal / Download")
                .put("canInstall", canInstallPackages())
                .toString()
        }
    }
}
