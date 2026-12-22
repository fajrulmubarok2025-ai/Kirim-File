import React, { useEffect, useState } from 'react';
import {
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Package,
  Share2,
  X,
} from 'lucide-react';
import { DownloadRecord, INTENT_VIEW_DOWNLOADS } from '../types';
import { cacheGetBlob } from '../lib/idb';
import {
  checkCanInstallPackages,
  getCapabilities,
  installNativeSavedApk,
  openInstallUnknownSettings,
  openNativeDownloads,
  openNativeSavedFile,
  saveWithFilePicker,
  shareBlobFile,
  shareSavedRecordOffline,
} from '../lib/nativeBridge';
import { copyTextToClipboard, formatBytes, triggerAnchorDownload } from '../lib/utils';

interface FileLocationModalProps {
  id: string | null;
  record: DownloadRecord | null;
  onClose: () => void;
  onUpdateRecord: (id: string, next: DownloadRecord) => void;
  onToast: (msg: string) => void;
}

export const FileLocationModal: React.FC<FileLocationModalProps> = ({
  id,
  record,
  onClose,
  onUpdateRecord,
  onToast,
}) => {
  const [cachedBlob, setCachedBlob] = useState<Blob | null>(null);
  const [checkingCache, setCheckingCache] = useState(false);

  useEffect(() => {
    let active = true;
    setCachedBlob(null);
    if (!id) return;
    setCheckingCache(true);
    cacheGetBlob(id)
      .then((entry) => {
        if (active && entry?.blob) setCachedBlob(entry.blob);
      })
      .finally(() => {
        if (active) setCheckingCache(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (!id || !record) return null;

  const caps = getCapabilities();
  const isApk =
    /\.apk$/i.test(record.n || '') ||
    record.mime === 'application/vnd.android.package-archive';
  const defaultPath =
    record.path ||
    (caps.isAndroid
      ? `Penyimpanan Internal / Download / ${record.n}`
      : `Folder Download browser komputer`);

  const handleOpenNativeFile = () => {
    if (isApk && caps.hasCanInstallPackages && checkCanInstallPackages() === false) {
      onToast('Aktifkan izin Sumber tidak dikenal untuk Kirim File, lalu ketuk Pasang APK lagi');
      openInstallUnknownSettings();
      return;
    }
    if (isApk && caps.hasNativeInstallUri && record.uri) {
      const ok = installNativeSavedApk(record);
      if (ok) {
        onToast('Membuka pemasang paket Android…');
        onClose();
        return;
      }
    }
    if (caps.hasNativeOpenFile && record.uri) {
      const ok = openNativeSavedFile(record);
      if (ok) {
        onClose();
        return;
      }
    }
    onToast('Tidak bisa membuka file langsung — coba buka folder Download');
  };

  const handleOpenNativeDownloads = () => {
    if (openNativeDownloads()) {
      onClose();
    } else {
      onToast('Buka aplikasi File/Berkas → Download');
    }
  };

  const handlePickSaveFolder = async () => {
    if (!cachedBlob) return;
    const res = await saveWithFilePicker(
      cachedBlob,
      record.n,
      record.mime || 'application/octet-stream'
    );
    if (res.ok) {
      onUpdateRecord(id, { ...record, path: res.path, source: 'fsa' });
      onToast(res.message);
    } else if (!res.cancelled) {
      onToast(res.message);
    }
  };

  const handleRedownloadFromCache = () => {
    if (!cachedBlob) return;
    triggerAnchorDownload(cachedBlob, record.n);
    onToast(`Menyimpan ulang ${record.n}`);
  };

  const handleShare = async () => {
    if (shareSavedRecordOffline(record)) {
      onToast('Membuka Quick Share / Bluetooth');
      return;
    }
    if (!cachedBlob) {
      onToast('File tidak ada di cache — gunakan tombol Buka Download untuk berbagi');
      return;
    }
    const ok = await shareBlobFile(
      cachedBlob,
      record.n,
      record.mime || 'application/octet-stream'
    );
    if (!ok) {
      onToast('Perangkat ini tidak mendukung Quick Share file langsung');
    }
  };

  const handleCopyName = async () => {
    const ok = await copyTextToClipboard(record.n);
    onToast(ok ? 'Nama file disalin' : 'Gagal menyalin nama file');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="file-loc-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl pb-safe kf-sheet-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700 sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3
              id="file-loc-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Lokasi &amp; Aksi File
            </h3>
            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
              {record.source === 'native'
                ? 'Disimpan lewat bridge native Android'
                : record.source === 'fsa'
                  ? 'Disimpan ke folder pilihan PC'
                  : 'Disimpan lewat unduhan browser'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <dl className="mt-4 space-y-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 text-sm">
          <div className="flex items-start justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400 shrink-0">Nama file</dt>
            <dd className="text-right font-medium text-slate-900 dark:text-slate-100 break-all">
              {record.n}
            </dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400 shrink-0">Ukuran</dt>
            <dd className="font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
              {formatBytes(record.s || 0)}
            </dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400 shrink-0">Diunduh</dt>
            <dd className="text-right text-xs tabular-nums text-slate-700 dark:text-slate-300">
              {new Date(record.t).toLocaleString('id-ID')}
            </dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400 shrink-0">Lokasi</dt>
            <dd className="text-right font-mono text-xs text-slate-800 dark:text-slate-200 break-all">
              {defaultPath}
            </dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400 shrink-0">Cache lokal</dt>
            <dd className="text-right text-xs font-medium text-slate-700 dark:text-slate-300">
              {checkingCache ? 'Memeriksa…' : cachedBlob ? 'Tersedia (instan)' : 'Tidak ada'}
            </dd>
          </div>
        </dl>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {caps.hasNativeOpenFile && record.uri && (
            <button
              type="button"
              onClick={handleOpenNativeFile}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 transition min-h-[44px]"
            >
              {isApk ? <Package className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />}
              <span>{isApk ? 'Pasang APK' : 'Buka File'}</span>
            </button>
          )}

          {caps.hasNativeOpenDownloads ? (
            <button
              type="button"
              onClick={handleOpenNativeDownloads}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
            >
              <FolderOpen className="h-4 w-4" />
              <span>Buka Download</span>
            </button>
          ) : caps.isAndroid ? (
            <a
              href={INTENT_VIEW_DOWNLOADS}
              onClick={() =>
                setTimeout(
                  () => onToast('Jika tidak terbuka, buka aplikasi File/Berkas → Download'),
                  1200
                )
              }
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 transition min-h-[44px]"
            >
              <FolderOpen className="h-4 w-4" />
              <span>Buka Download</span>
            </a>
          ) : null}

          {cachedBlob && caps.hasFileSystemAccess && (
            <button
              type="button"
              onClick={handlePickSaveFolder}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 transition min-h-[44px]"
            >
              <HardDrive className="h-4 w-4" />
              <span>Pilih Folder Simpan</span>
            </button>
          )}

          {cachedBlob && (
            <button
              type="button"
              onClick={handleRedownloadFromCache}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
            >
              <Download className="h-4 w-4" />
              <span>Unduh Ulang</span>
            </button>
          )}

          {((caps.hasNativeQuickShare && Boolean(record.uri)) ||
            (cachedBlob && (caps.hasWebShareFiles || caps.hasNativeQuickShare))) && (
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 px-3.5 py-2.5 text-sm font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 transition min-h-[44px]"
            >
              <Share2 className="h-4 w-4" />
              <span>Quick Share</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyName}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
          >
            <Copy className="h-4 w-4" />
            <span>Salin Nama File</span>
          </button>
        </div>

        <p className="mt-3.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          {isApk && !caps.hasNativeChunkedSave
            ? `Untuk memasang APK dari browser/wrapper tanpa bridge native: buka File/Berkas → Download → ketuk "${record.n}" → Pasang (aktifkan izin sumber tidak dikenal jika diminta).`
            : !caps.isAndroid
              ? 'Di komputer, tekan Ctrl+J di browser untuk membuka daftar unduhan langsung, atau gunakan tombol "Pilih Folder Simpan" untuk memilih folder spesifik.'
              : 'File disimpan ke folder Download utama pada penyimpanan internal perangkat.'}
        </p>
      </div>
    </div>
  );
};
