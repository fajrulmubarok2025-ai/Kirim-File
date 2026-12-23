import React from 'react';
import {
  ExternalLink,
  FileCode2,
  FolderOpen,
  Package,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { DownloadRecord, INTENT_VIEW_DOWNLOADS } from '../types';
import { cacheGetBlob } from '../lib/idb';
import {
  checkCanInstallPackages,
  checkNativeFileExists,
  getCapabilities,
  installNativeSavedApk,
  openInstallUnknownSettings,
  openNativeDownloads,
  openNativeSavedFile,
  shareBlobFile,
  shareSavedRecordOffline,
} from '../lib/nativeBridge';
import { formatBytes, formatRelativeTime } from '../lib/utils';

interface DownloadsModalProps {
  open: boolean;
  dlMap: Record<string, DownloadRecord>;
  onClose: () => void;
  onInspect: (id: string) => void;
  onClearHistory: () => void;
  onToast: (msg: string) => void;
}

export const DownloadsModal: React.FC<DownloadsModalProps> = ({
  open,
  dlMap,
  onClose,
  onInspect,
  onClearHistory,
  onToast,
}) => {
  if (!open) return null;

  const caps = getCapabilities();
  const entries = Object.entries(dlMap).sort((a, b) => b[1].t - a[1].t);

  const handleOpenFolder = () => {
    if (openNativeDownloads()) {
      onClose();
    } else {
      onToast('Buka aplikasi File/Berkas → folder Download');
    }
  };

  const handleOpenItem = (id: string, rec: DownloadRecord) => {
    const isApk =
      /\.apk$/i.test(rec.n || '') || rec.mime === 'application/vnd.android.package-archive';
    if (isApk && caps.hasCanInstallPackages && checkCanInstallPackages() === false) {
      onToast('Aktifkan izin Sumber tidak dikenal untuk Kirim File, lalu ketuk Pasang lagi');
      openInstallUnknownSettings();
      return;
    }
    if (isApk && caps.hasNativeInstallUri && rec.uri) {
      if (installNativeSavedApk(rec)) {
        onToast('Membuka pemasang paket Android…');
        onClose();
        return;
      }
    }
    if (caps.hasNativeOpenFile && rec.uri) {
      if (openNativeSavedFile(rec)) {
        onClose();
        return;
      }
    }
    onClose();
    onInspect(id);
  };

  const handleQuickShareItem = async (id: string, rec: DownloadRecord) => {
    if (shareSavedRecordOffline(rec)) {
      onToast('Membuka Quick Share / Bluetooth');
      return;
    }
    const cached = await cacheGetBlob(id);
    if (cached?.blob) {
      const ok = await shareBlobFile(
        cached.blob,
        rec.n,
        rec.mime || cached.blob.type || 'application/octet-stream'
      );
      if (ok) {
        onToast('Membuka Quick Share');
        return;
      }
    }
    onToast('Perangkat ini tidak mendukung Quick Share langsung — buka Folder Download untuk berbagi');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="downloads-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl pb-safe kf-sheet-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-3 mb-1 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700 sm:hidden" />

        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h3
              id="downloads-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              File Sudah Diunduh
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {entries.length > 0
                ? `${entries.length} file tersimpan · ketuk untuk langsung membuka atau lihat lokasi`
                : 'Akses cepat ke folder Download perangkat ini'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup daftar unduhan"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Direct folder trigger */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          {caps.hasNativeOpenDownloads ? (
            <button
              type="button"
              onClick={handleOpenFolder}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 active:scale-[0.98] transition min-h-[44px]"
            >
              <FolderOpen className="h-4 w-4 shrink-0" />
              <span>Buka Folder Download</span>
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
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 transition min-h-[44px]"
            >
              <FolderOpen className="h-4 w-4 shrink-0" />
              <span>Buka Folder Download</span>
            </a>
          ) : (
            <div className="flex-1 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
              Di komputer, tekan <strong>Ctrl+J</strong> untuk membuka daftar unduhan browser langsung.
            </div>
          )}
          {entries.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              title="Bersihkan riwayat"
              aria-label="Bersihkan riwayat unduhan"
              className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition shrink-0"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Saved files list */}
        <div className="overflow-y-auto px-5 py-2 divide-y divide-slate-200 dark:divide-slate-800">
          {entries.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Belum ada file yang tercatat diunduh dari aplikasi ini.
            </div>
          ) : (
            entries.map(([id, rec]) => {
              const isApk =
                /\.apk$/i.test(rec.n || '') ||
                rec.mime === 'application/vnd.android.package-archive';
              const isHtml = /\.html?$/i.test(rec.n || '') || rec.mime?.startsWith('text/html');
              const Icon = isApk ? Package : isHtml ? FileCode2 : FolderOpen;
              const missingNative = checkNativeFileExists(rec.uri) === false;

              return (
                <div key={id} className="py-3 flex items-start gap-3">
                  <div
                    className={`flex h-10 w-10 items-center justify-center rounded-xl shrink-0 ${
                      missingNative
                        ? 'bg-slate-100/60 dark:bg-slate-800/50 text-slate-400'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-sm font-semibold break-all leading-snug ${
                        missingNative
                          ? 'text-slate-400 dark:text-slate-500 line-through'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {rec.n}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatBytes(rec.s || 0)} · {formatRelativeTime(rec.t)}
                      {missingNative ? ' · Dihapus dari folder' : ''}
                    </div>
                    {rec.path && !missingNative && (
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {rec.path}
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {!missingNative && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenItem(id, rec)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 transition min-h-[36px] whitespace-nowrap"
                          >
                            {isApk ? (
                              <Package className="h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>{isApk ? 'Pasang' : 'Buka'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuickShareItem(id, rec)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 px-3 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 transition min-h-[36px] whitespace-nowrap"
                          >
                            <Share2 className="h-3.5 w-3.5 shrink-0" />
                            <span>Quick Share</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onInspect(id);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[36px] whitespace-nowrap"
                      >
                        <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                        <span>Detail lokasi</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
