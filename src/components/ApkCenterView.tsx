import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  FolderArchive,
  FolderOpen,
  RefreshCw,
  Settings,
  ShieldAlert,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { DownloadRecord, SyncConfig } from '../types';
import {
  GITHUB_WORKFLOW_YML,
  generateAndroidApkProjectZip,
  generateFixedPcHtml,
} from '../lib/generators';
import { cacheSaveBlob } from '../lib/idb';
import {
  DiagnosticReport,
  getCapabilities,
  openInstallUnknownSettings,
  probeEnvironmentApis,
  saveViaNativeChunked,
} from '../lib/nativeBridge';
import { copyTextToClipboard, getPlatform, triggerAnchorDownload } from '../lib/utils';
import { PWAInstallButton } from './PWAInstallButton';

interface ApkCenterViewProps {
  cfg: SyncConfig;
  onSavedDownload: (id: string, record: DownloadRecord) => void;
  onOpenLocation: (id: string) => void;
  onOpenDownloadsSheet: () => void;
  onToast: (msg: string) => void;
}

const EVALUATION_ITEMS = [
  {
    feature: 'Update APK Tanpa Uninstall',
    problem:
      'GitHub Actions sebelumnya membuat debug keystore acak di setiap build sehingga Android menolak update.',
    fix: 'Keystore tetap (android/app/debug.keystore) dan versionCode otomatis bertambah setiap run GitHub Actions.',
  },
  {
    feature: 'Unduh HTML PC & ZIP di APK',
    problem:
      'Android WebView mengabaikan tautan unduhan blob: sehingga tombol Unduh HTML PC tidak menghasilkan file.',
    fix: 'Menggunakan bridge native KirimNative (MediaStore.Downloads) dan menyimpan riwayat lokasi file otomatis.',
  },
  {
    feature: 'Lokasi File Cepat',
    problem:
      'Pengguna harus mencari manual file yang baru diunduh di dalam aplikasi File Manager HP.',
    fix: 'Tombol File Tersimpan di bar atas dan modal lokasi otomatis menampilkan path asli serta 1-tap Buka/Pasang.',
  },
  {
    feature: 'Tampilan & Performa',
    problem:
      'Pengetikan teks dan progres transfer sebelumnya memicu render ulang seluruh daftar kiriman.',
    fix: 'Tampilan APK identik dengan preview web, komponen memoized, lazy-load tab, base64 cepat, dan animasi scaleX.',
  },
];

export const ApkCenterView: React.FC<ApkCenterViewProps> = ({
  cfg,
  onSavedDownload,
  onOpenLocation,
  onOpenDownloadsSheet,
  onToast,
}) => {
  const [buildingZip, setBuildingZip] = useState(false);
  const [savingHtml, setSavingHtml] = useState(false);
  const [lastHtmlId, setLastHtmlId] = useState<string | null>(null);
  const [lastZipId, setLastZipId] = useState<string | null>(null);
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const caps = getCapabilities();
  const isInsideNativeApk = caps.hasNativeChunkedSave;

  const saveGeneratedFile = async (
    id: string,
    blob: Blob,
    fileName: string,
    mimeType: string
  ) => {
    await cacheSaveBlob(id, fileName, mimeType, blob);

    if (caps.hasNativeChunkedSave) {
      const res = await saveViaNativeChunked(id, blob, fileName, mimeType, false);
      if (!res.ok) throw new Error(res.message);
      onSavedDownload(id, {
        n: res.path ? res.path.split('/').pop() || fileName : fileName,
        s: blob.size,
        t: Date.now(),
        mime: mimeType,
        uri: res.uri,
        path: res.path || `Download/${fileName}`,
        cached: true,
        source: 'native',
        platform: getPlatform(),
      });
      onToast(res.message);
      onOpenLocation(id);
      return;
    }

    triggerAnchorDownload(blob, fileName);
    onSavedDownload(id, {
      n: fileName,
      s: blob.size,
      t: Date.now(),
      mime: mimeType,
      path: caps.isAndroid
        ? `Penyimpanan Internal / Download / ${fileName}`
        : 'Folder Download browser komputer',
      cached: true,
      source: 'browser',
      platform: getPlatform(),
    });
    onToast(`Tersimpan: ${fileName}`);
    onOpenLocation(id);
  };

  const handleDownloadPcHtml = async () => {
    setSavingHtml(true);
    try {
      const html = generateFixedPcHtml(cfg.url, cfg.room);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const id = `pc-html-${Date.now()}`;
      await saveGeneratedFile(id, blob, 'Kirim-File-Sync-v4-PC.html', 'text/html');
      setLastHtmlId(id);
    } catch (err) {
      onToast(`Gagal menyimpan HTML PC: ${(err as Error).message}`);
    } finally {
      setSavingHtml(false);
    }
  };

  const handleDownloadApkProject = async () => {
    setBuildingZip(true);
    try {
      const zip = await generateAndroidApkProjectZip(cfg.url, cfg.room);
      const id = `apk-zip-${Date.now()}`;
      await saveGeneratedFile(
        id,
        zip,
        'Kirim-File-Android-APK-v4-Project.zip',
        'application/zip'
      );
      setLastZipId(id);
    } catch (err) {
      onToast(`Gagal membuat ZIP proyek APK: ${(err as Error).message}`);
    } finally {
      setBuildingZip(false);
    }
  };

  const handleCopyWorkflow = async () => {
    const ok = await copyTextToClipboard(GITHUB_WORKFLOW_YML);
    onToast(ok ? 'Isi build-apk.yml disalin ke clipboard' : 'Gagal menyalin otomatis');
  };

  return (
    <div className="space-y-6">
      <div
        className={`grid grid-cols-1 ${
          isInsideNativeApk ? 'md:grid-cols-2' : 'md:grid-cols-3'
        } gap-4 items-stretch`}
      >
        <article className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div>
            <div className="flex items-center gap-2.5 text-sky-600 dark:text-sky-400">
              <FolderArchive className="h-5 w-5 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Proyek APK Android
              </h2>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Kode sumber Android Kotlin lengkap dengan perbaikan <strong>Pasang APK</strong>,{' '}
              <strong>Lokasi File</strong>, dan WebView HTTPS.
            </p>
          </div>
          <div className="mt-5 space-y-2">
            <button
              type="button"
              disabled={buildingZip}
              onClick={handleDownloadApkProject}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 active:scale-[0.98] disabled:opacity-60 transition min-h-[44px]"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>{buildingZip ? 'Menyimpan ZIP…' : 'Unduh Proyek (.zip)'}</span>
            </button>
            {lastZipId && (
              <button
                type="button"
                onClick={() => onOpenLocation(lastZipId)}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px]"
              >
                <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                <span>Lokasi file ZIP</span>
              </button>
            )}
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div>
            <div className="flex items-center gap-2.5 text-indigo-600 dark:text-indigo-400">
              <FileCode2 className="h-5 w-5 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                HTML Komputer (PC)
              </h2>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Satu file HTML mandiri untuk Windows, macOS, atau Linux yang langsung terhubung ke
              ruang dan database yang sama.
            </p>
          </div>
          <div className="mt-5 space-y-2">
            <button
              type="button"
              disabled={savingHtml}
              onClick={handleDownloadPcHtml}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 transition min-h-[44px]"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>{savingHtml ? 'Menyimpan…' : 'Unduh HTML PC'}</span>
            </button>
            {lastHtmlId && (
              <button
                type="button"
                onClick={() => onOpenLocation(lastHtmlId)}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px]"
              >
                <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                <span>Lokasi file HTML PC</span>
              </button>
            )}
          </div>
        </article>

        {!isInsideNativeApk && (
          <article className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div>
              <div className="flex items-center gap-2.5 text-emerald-600 dark:text-emerald-400">
                <Smartphone className="h-5 w-5 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Pasang Instan (PWA)
                </h2>
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Pasang langsung ke layar utama HP/PC tanpa menunggu kompilasi APK.
              </p>
            </div>
            <div className="mt-5">
              <PWAInstallButton className="w-full" />
              <div className="mt-2 text-center text-xs text-slate-500 dark:text-slate-400">
                Chrome Android: menu ⋮ → Tambahkan ke layar utama.
              </div>
            </div>
          </article>
        )}
      </div>

      {/* Automatic build guide */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Build Otomatis di GitHub Actions
          </h3>
          <button
            type="button"
            onClick={onOpenDownloadsSheet}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[38px]"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0" />
            <span>File Tersimpan</span>
          </button>
        </div>
        <ol className="mt-3 space-y-2 text-sm text-slate-700 dark:text-slate-300 list-decimal list-inside leading-relaxed">
          <li>
            Proyek ini sudah memakai <strong>keystore tetap</strong> (<span className="font-mono text-xs">android/app/debug.keystore</span>)
            dan <span className="font-mono text-xs">versionCode</span> otomatis agar update berikutnya langsung bisa dipasang tanpa uninstall.
          </li>
          <li>
            Buka tab <strong>Actions</strong> di GitHub, pilih run terbaru yang centang hijau, lalu
            unduh artifact <strong>KirimFile-v4-APK</strong> (<span className="font-mono text-xs">app-debug.apk</span>).
          </li>
          <li>
            Jika mengunggah file ZIP ke repository lain yang melewati folder tersembunyi{' '}
            <span className="font-mono text-xs">.github/</span>, gunakan tombol salin workflow manual di bawah.
          </li>
        </ol>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleCopyWorkflow}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px]"
          >
            <Copy className="h-3.5 w-3.5 shrink-0" />
            <span>Salin workflow manual</span>
          </button>
          <span className="inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            Gunakan repository Private untuk kode ruang pribadi.
          </span>
        </div>
      </section>

      {/* Diagnostics */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Diagnostik Perangkat
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Periksa status bridge native Android, izin pasang APK, dan dukungan fitur browser.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {caps.hasCanInstallPackages && (
              <button
                type="button"
                onClick={() => {
                  if (!openInstallUnknownSettings()) {
                    onToast('Buka Pengaturan HP → Aplikasi → Kirim File → Sumber tidak dikenal');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px]"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>Izin Pasang APK</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setReport(probeEnvironmentApis())}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{report ? 'Cek Ulang' : 'Periksa API'}</span>
            </button>
          </div>
        </div>

        {report && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {report.bridges.map((b) => (
                <div key={b.name} className="py-2.5 first:pt-0 last:pb-0 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      window.{b.name}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        b.status === 'Tidak ada'
                          ? 'text-slate-500 dark:text-slate-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {b.status === 'Tidak ada' ? 'Tidak tersedia' : `Aktif (${b.methods.length})`}
                    </span>
                  </div>
                  {b.methods.length > 0 && (
                    <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 break-words">
                      {b.methods.join(', ')}
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {report.webApis.map((api) => (
                <div key={api.name} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
                  {api.supported ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="h-4 w-4 text-slate-400 dark:text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {api.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{api.note}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Collapsible changelog */}
      <details className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
          <span>Catatan perubahan teknis</span>
          <ChevronDown className="h-4 w-4 text-slate-500 transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
          {EVALUATION_ITEMS.map((item) => (
            <div
              key={item.feature}
              className="py-3 first:pt-1 last:pb-0 grid grid-cols-1 md:grid-cols-12 gap-2 text-sm"
            >
              <div className="md:col-span-3 font-semibold text-slate-900 dark:text-slate-100">
                {item.feature}
              </div>
              <div className="md:col-span-4 text-slate-500 dark:text-slate-400 text-xs leading-relaxed">
                {item.problem}
              </div>
              <div className="md:col-span-5 text-slate-700 dark:text-slate-300 text-xs leading-relaxed">
                {item.fix}
              </div>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
};
