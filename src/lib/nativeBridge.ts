import { DownloadRecord } from '../types';
import { getPlatform, readUint8, uint8ToBase64 } from './utils';

export interface NativeCapabilities {
  hasNativeChunkedSave: boolean;
  hasNativeLegacyInstall: boolean;
  hasNativeOpenDownloads: boolean;
  hasNativeOpenFile: boolean;
  hasNativeInstallUri: boolean;
  hasNativeQuickShare: boolean;
  hasCanInstallPackages: boolean;
  hasFileSystemAccess: boolean;
  hasWebShareFiles: boolean;
  isAndroid: boolean;
  isIOS: boolean;
  isStandalone: boolean;
}

let cachedWebShareFiles: boolean | null = null;
function detectWebShareFiles(): boolean {
  if (cachedWebShareFiles !== null) return cachedWebShareFiles;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
      const testFile = new File(['x'], 't.txt', { type: 'text/plain' });
      cachedWebShareFiles = navigator.canShare({ files: [testFile] });
    } else {
      cachedWebShareFiles = false;
    }
  } catch {
    cachedWebShareFiles = false;
  }
  return cachedWebShareFiles;
}

export function getCapabilities(): NativeCapabilities {
  const kn = typeof window !== 'undefined' ? window.KirimNative : undefined;
  const platform = getPlatform();
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  return {
    hasNativeChunkedSave: Boolean(kn && kn.beginSave && kn.appendChunk && kn.finishSave),
    hasNativeLegacyInstall: Boolean(kn && kn.installApk),
    hasNativeOpenDownloads: Boolean(kn && kn.openDownloads),
    hasNativeOpenFile: Boolean(kn && kn.openFile),
    hasNativeInstallUri: Boolean(kn && kn.installSavedUri),
    hasNativeQuickShare: Boolean(
      kn && ((kn.beginSave && kn.appendChunk && kn.finishShare) || kn.shareSavedUri || kn.shareText)
    ),
    hasCanInstallPackages: Boolean(kn && kn.canInstallPackages),
    hasFileSystemAccess: typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function',
    hasWebShareFiles: detectWebShareFiles(),
    isAndroid: platform === 'android',
    isIOS: platform === 'ios',
    isStandalone,
  };
}

export interface SaveResult {
  ok: boolean;
  source: 'native' | 'fsa' | 'browser';
  uri?: string;
  path?: string;
  installerLaunched?: boolean;
  cancelled?: boolean;
  message: string;
}

/**
 * Chunked save & optional APK install via Android KirimNative bridge.
 * Avoids OutOfMemoryError / WebView crash when passing large APKs across JS -> Kotlin.
 */
export async function saveViaNativeChunked(
  id: string,
  blob: Blob,
  fileName: string,
  mimeType: string,
  openInstaller: boolean,
  onProgress?: (pct: number) => void
): Promise<SaveResult> {
  const kn = window.KirimNative;
  if (!kn || !kn.beginSave || !kn.appendChunk || !kn.finishSave) {
    return { ok: false, source: 'native', message: 'Bridge KirimNative chunked tidak tersedia' };
  }

  const started = kn.beginSave(id, fileName, mimeType || 'application/octet-stream');
  if (!started) {
    return { ok: false, source: 'native', message: 'Gagal memulai penyimpanan di Android' };
  }

  try {
    const SLICE = 192 * 1024; // 192 KB raw (~256 KB base64) safe for Binder/WebView IPC
    const total = Math.max(1, blob.size);
    for (let offset = 0; offset < blob.size; offset += SLICE) {
      const chunk = await readUint8(blob.slice(offset, Math.min(blob.size, offset + SLICE)));
      const ok = kn.appendChunk(id, uint8ToBase64(chunk));
      if (!ok) {
        throw new Error('Gagal menulis potongan file ke penyimpanan HP');
      }
      if (onProgress) {
        onProgress(Math.min(99, Math.round(((offset + chunk.length) / total) * 100)));
      }
    }
    const rawResult = kn.finishSave(id, openInstaller);
    let parsed: { ok?: boolean; uri?: string; path?: string; installed?: boolean; error?: string } = {};
    try {
      parsed = JSON.parse(rawResult || '{}');
    } catch {
      parsed = { ok: Boolean(rawResult), uri: rawResult || undefined };
    }
    if (!parsed.ok) {
      throw new Error(parsed.error || 'Gagal menyelesaikan penyimpanan di Android');
    }
    if (onProgress) onProgress(100);
    return {
      ok: true,
      source: 'native',
      uri: parsed.uri,
      path: parsed.path || `Download/${fileName}`,
      installerLaunched: Boolean(parsed.installed),
      message: parsed.installed
        ? 'Membuka pemasang paket Android…'
        : `Tersimpan di ${parsed.path || `Download/${fileName}`}`,
    };
  } catch (err) {
    try {
      kn.abortSave?.(id);
    } catch {
      // ignore
    }
    return {
      ok: false,
      source: 'native',
      message: (err as Error).message || 'Gagal menyimpan lewat bridge Android',
    };
  }
}

/**
 * Legacy v3 KirimNative.installApk fallback (uses chunk-safe base64 conversion).
 */
export async function installViaLegacyNative(blob: Blob, fileName: string): Promise<boolean> {
  const kn = window.KirimNative;
  if (!kn || !kn.installApk) return false;
  const u8 = await readUint8(blob);
  kn.installApk(fileName, uint8ToBase64(u8));
  return true;
}

/**
 * Save a file using File System Access API on desktop PC (Chrome/Edge)
 * so users can pick the exact destination folder and see the saved file name.
 */
export async function saveWithFilePicker(
  blob: Blob,
  fileName: string,
  mimeType: string
): Promise<SaveResult> {
  if (typeof window.showSaveFilePicker !== 'function') {
    return { ok: false, source: 'browser', message: 'Browser tidak mendukung pilih lokasi simpan' };
  }
  try {
    const extMatch = /\.([a-zA-Z0-9]+)$/.exec(fileName);
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
    const types =
      ext && mimeType
        ? [{ description: fileName, accept: { [mimeType]: [ext] } }]
        : undefined;
    const handle = await window.showSaveFilePicker({ suggestedName: fileName, types });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return {
      ok: true,
      source: 'fsa',
      path: handle.name || fileName,
      message: `Tersimpan sebagai "${handle.name || fileName}" di folder pilihan Anda`,
    };
  } catch (err) {
    const e = err as Error;
    if (e.name === 'AbortError') {
      return { ok: false, source: 'fsa', cancelled: true, message: 'Penyimpanan dibatalkan' };
    }
    return { ok: false, source: 'fsa', message: e.message || 'Gagal membuka dialog simpan' };
  }
}

export async function shareBlobFile(blob: Blob, fileName: string, mimeType: string): Promise<boolean> {
  const kn = typeof window !== 'undefined' ? window.KirimNative : undefined;
  if (kn && kn.beginSave && kn.appendChunk && kn.finishShare) {
    const shareId = `qs_${Date.now()}`;
    const started = kn.beginSave(shareId, fileName, mimeType || blob.type || 'application/octet-stream');
    if (started) {
      try {
        const SLICE = 192 * 1024;
        for (let offset = 0; offset < blob.size; offset += SLICE) {
          const chunk = await readUint8(blob.slice(offset, Math.min(blob.size, offset + SLICE)));
          const ok = kn.appendChunk(shareId, uint8ToBase64(chunk));
          if (!ok) throw new Error('Gagal menulis potongan file Quick Share');
        }
        const raw = kn.finishShare(shareId, fileName);
        const parsed = JSON.parse(raw || '{}') as { ok?: boolean };
        if (parsed.ok) return true;
      } catch {
        try {
          kn.abortSave?.(shareId);
        } catch {
          // ignore
        }
      }
    }
  }
  if (!navigator.share) return false;
  try {
    const file = new File([blob], fileName, {
      type: mimeType || blob.type || 'application/octet-stream',
    });
    if (navigator.canShare && !navigator.canShare({ files: [file] })) {
      return false;
    }
    await navigator.share({
      files: [file],
      title: fileName,
    });
    return true;
  } catch {
    return false;
  }
}

export function shareSavedRecordOffline(record: DownloadRecord): boolean {
  const kn = typeof window !== 'undefined' ? window.KirimNative : undefined;
  if (kn && kn.shareSavedUri && record.uri) {
    try {
      return Boolean(kn.shareSavedUri(record.uri, record.mime || '*/*', record.n || 'file'));
    } catch {
      return false;
    }
  }
  return false;
}

export async function shareTextOffline(text: string, title = 'Kirim File'): Promise<boolean> {
  const clean = text.trim();
  if (!clean) return false;
  const kn = typeof window !== 'undefined' ? window.KirimNative : undefined;
  if (kn && kn.shareText) {
    try {
      if (kn.shareText(clean, title)) return true;
    } catch {
      // fall through
    }
  }
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({ title, text: clean });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function openNativeDownloads(): boolean {
  const kn = window.KirimNative;
  if (kn && kn.openDownloads) {
    try {
      return Boolean(kn.openDownloads());
    } catch {
      return false;
    }
  }
  return false;
}

export function checkNativeFileExists(uri?: string): boolean | null {
  if (!uri) return null;
  const kn = typeof window !== 'undefined' ? window.KirimNative : undefined;
  if (kn && kn.fileExists) {
    try {
      return Boolean(kn.fileExists(uri));
    } catch {
      return null;
    }
  }
  return null;
}

export function setNativeKeepScreenOn(enabled: boolean): void {
  const kn = typeof window !== 'undefined' ? window.KirimNative : undefined;
  if (kn && kn.setKeepScreenOn) {
    try {
      kn.setKeepScreenOn(enabled);
    } catch {
      // ignore
    }
  }
}

export function openNativeSavedFile(record: DownloadRecord): boolean {
  const kn = window.KirimNative;
  if (kn && kn.openFile && record.uri) {
    try {
      const res = kn.openFile(record.uri, record.mime || '*/*');
      return res === true || res === 'ok';
    } catch {
      return false;
    }
  }
  return false;
}

export function installNativeSavedApk(record: DownloadRecord): boolean {
  const kn = window.KirimNative;
  if (kn && kn.installSavedUri && record.uri) {
    try {
      const res = kn.installSavedUri(record.uri);
      return res === true || res === 'ok';
    } catch {
      return false;
    }
  }
  return false;
}

export function checkCanInstallPackages(): boolean | null {
  const kn = window.KirimNative;
  if (kn && kn.canInstallPackages) {
    try {
      return Boolean(kn.canInstallPackages());
    } catch {
      return null;
    }
  }
  return null;
}

export function openInstallUnknownSettings(): boolean {
  const kn = window.KirimNative;
  if (kn && kn.openInstallSettings) {
    try {
      return Boolean(kn.openInstallSettings());
    } catch {
      return false;
    }
  }
  return false;
}

export interface DiagnosticReport {
  timestamp: string;
  platform: string;
  userAgent: string;
  isStandalone: boolean;
  bridges: Array<{ name: string; status: string; methods: string[] }>;
  webApis: Array<{ name: string; supported: boolean; note: string }>;
}

export function probeEnvironmentApis(): DiagnosticReport {
  const bridges: DiagnosticReport['bridges'] = [];
  const bridgeNames = ['KirimNative', 'AndroidAPI', 'Android', 'Capacitor'] as const;
  for (const name of bridgeNames) {
    const obj = window[name] as Record<string, unknown> | undefined;
    if (!obj) {
      bridges.push({ name, status: 'Tidak ada', methods: [] });
      continue;
    }
    const keys = new Set<string>();
    try {
      for (const k in obj) keys.add(k);
    } catch {
      // ignore
    }
    try {
      Object.getOwnPropertyNames(obj).forEach((k) => keys.add(k));
    } catch {
      // ignore
    }
    bridges.push({
      name,
      status: typeof obj,
      methods: Array.from(keys).sort(),
    });
  }

  const caps = getCapabilities();
  const webApis: DiagnosticReport['webApis'] = [
    {
      name: 'KirimNative Chunked Save (v4)',
      supported: caps.hasNativeChunkedSave,
      note: caps.hasNativeChunkedSave
        ? 'Pasang APK besar & simpan ke Download native aktif'
        : 'Hanya aktif di APK Kirim File v4 (bukan browser/wrapper lama)',
    },
    {
      name: 'Izin Pasang APK (REQUEST_INSTALL_PACKAGES)',
      supported: caps.hasCanInstallPackages ? Boolean(checkCanInstallPackages()) : false,
      note: caps.hasCanInstallPackages
        ? checkCanInstallPackages()
          ? 'Diizinkan oleh Android'
          : 'Belum diizinkan — buka pengaturan Sumber Tidak Dikenal'
        : 'Dikelola manual lewat aplikasi File/Berkas',
    },
    {
      name: 'File System Access API (PC)',
      supported: caps.hasFileSystemAccess,
      note: caps.hasFileSystemAccess
        ? 'Bisa memilih folder simpan langsung di komputer'
        : 'Gunakan browser Chrome/Edge desktop untuk pilih folder simpan',
    },
    {
      name: 'Web Share Files (Android/iOS)',
      supported: caps.hasWebShareFiles,
      note: caps.hasWebShareFiles
        ? 'Bisa bagikan/buka file langsung dari aplikasi'
        : 'Tidak tersedia di browser/WebView ini',
    },
    {
      name: 'Web Crypto (Enkripsi AES-GCM & SHA-256)',
      supported: Boolean(window.crypto && window.crypto.subtle),
      note:
        window.crypto && window.crypto.subtle
          ? 'Siap dipakai'
          : 'Butuh HTTPS atau localhost (tidak aktif di file:// lama)',
    },
    {
      name: 'WebRTC (Transfer P2P Langsung)',
      supported: typeof window.RTCPeerConnection !== 'undefined',
      note:
        typeof window.RTCPeerConnection !== 'undefined'
          ? 'Mendukung kirim file > 25 MB'
          : 'Tidak didukung',
    },
    {
      name: 'BarcodeDetector (Pindai QR)',
      supported: 'BarcodeDetector' in window && Boolean(navigator.mediaDevices),
      note:
        'BarcodeDetector' in window
          ? 'Siap memindai QR pasangan'
          : 'Gunakan input kode ruang manual atau kamera bawaan HP',
    },
  ];

  return {
    timestamp: new Date().toLocaleString('id-ID'),
    platform: getPlatform(),
    userAgent: navigator.userAgent,
    isStandalone: caps.isStandalone,
    bridges,
    webApis,
  };
}
