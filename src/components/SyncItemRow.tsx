import React from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  File as FileIcon,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  Music,
  Package,
  Trash2,
  X,
} from 'lucide-react';
import { DownloadRecord, RawSyncItem, ResolvedMeta, TransferState } from '../types';
import {
  copyTextToClipboard,
  formatBytes,
  formatRelativeTime,
  getPreviewKind,
  isApkFile,
  isHttpUrl,
  isSafeImageDataUrl,
} from '../lib/utils';

export interface PreviewEntry {
  url: string;
  kind: 'image' | 'video' | 'audio' | 'pdf' | 'text';
  name: string;
  text?: string;
}

interface SyncItemRowProps {
  id: string;
  raw: RawSyncItem;
  meta: ResolvedMeta;
  isMine: boolean;
  burnEnabled: boolean;
  isBlurred: boolean;
  isCopied: boolean;
  dl?: DownloadRecord;
  transfer?: TransferState;
  preview?: PreviewEntry;
  onDownload: (id: string, viewMode: boolean, actionMode?: 'install') => void;
  onClosePreview: (id: string) => void;
  onOpenLocation: (id: string) => void;
  onOpenLightbox: (url: string, name: string) => void;
  onDelete: (id: string) => void;
  onToggleBlur: (id: string) => void;
  onCopied: (id: string) => void;
  onToast: (msg: string) => void;
}

export const SyncItemRow: React.FC<SyncItemRowProps> = React.memo(
  ({
    id,
    raw,
    meta,
    isMine,
    burnEnabled,
    isBlurred,
    isCopied,
    dl,
    transfer,
    preview,
    onDownload,
    onClosePreview,
    onOpenLocation,
    onOpenLightbox,
    onDelete,
    onToggleBlur,
    onCopied,
    onToast,
  }) => {
    const isTxt = raw.kind === 'text';
    const isApk = !isTxt && isApkFile(meta);
    const isImg = !isTxt && meta.ok && /^image\//.test(meta.type || '');
    const isUrl = isTxt && meta.ok && isHttpUrl(meta.text);
    const pKind = !isTxt ? getPreviewKind(meta) : '';
    const relTime = formatRelativeTime(raw.ts);
    const fullTime = new Date(raw.ts).toLocaleString('id-ID');

    const renderIcon = () => {
      if (meta.ok && isSafeImageDataUrl(meta.th)) {
        const imgEl = (
          <img
            src={meta.th}
            alt={meta.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-11 w-11 rounded-xl object-cover border border-slate-200 dark:border-slate-800"
          />
        );
        if (isImg) {
          return (
            <button
              type="button"
              onClick={() =>
                preview?.kind === 'image'
                  ? onOpenLightbox(preview.url, meta.name)
                  : onDownload(id, true)
              }
              title="Lihat gambar"
              className="shrink-0 rounded-xl cursor-zoom-in transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
            >
              {imgEl}
            </button>
          );
        }
        return <div className="shrink-0">{imgEl}</div>;
      }

      let Icon = FileIcon;
      let tint = 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
      if (!meta.ok) {
        Icon = Lock;
        tint = 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400';
      } else if (isTxt) {
        Icon = FileText;
        tint = 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300';
      } else if (isApk) {
        Icon = Package;
        tint = 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300';
      } else if (isImg) {
        Icon = ImageIcon;
        tint = 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300';
      } else if (/^video\//.test(meta.type)) {
        Icon = Film;
        tint = 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300';
      } else if (/^audio\//.test(meta.type)) {
        Icon = Music;
        tint = 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300';
      }

      return (
        <div className={`flex h-11 w-11 items-center justify-center rounded-xl shrink-0 ${tint}`}>
          <Icon className="h-5 w-5" />
        </div>
      );
    };

    const handleCopy = async () => {
      const ok = await copyTextToClipboard(meta.text);
      if (ok) onCopied(id);
      else onToast('Gagal menyalin teks');
    };

    return (
      <article className="py-4 first:pt-2 last:pb-1">
        <div className="flex items-start gap-3">
          {renderIcon()}
          <div className="min-w-0 flex-1">
            {isTxt ? (
              <p
                className="text-xs text-slate-500 dark:text-slate-400 tabular-nums"
                title={fullTime}
              >
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {raw.from || 'Perangkat'}
                </span>{' '}
                · {isMine ? 'Terkirim' : 'Diterima'} · {relTime}
              </p>
            ) : (
              <>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words leading-snug">
                  {meta.ok ? meta.name : meta.msg}
                </h3>
                <p
                  className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums"
                  title={fullTime}
                >
                  <span>{isMine ? 'Terkirim' : 'Diterima'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{raw.from || 'Perangkat'}</span>
                  {meta.ok && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(meta.size)}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{relTime}</span>
                  {dl && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                        <Check className="h-3 w-3" />
                        Tersimpan
                      </span>
                    </>
                  )}
                </p>
              </>
            )}

            {isTxt && (
              <div
                onClick={isBlurred ? () => onToggleBlur(id) : undefined}
                className={`mt-2 whitespace-pre-wrap break-words rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 text-sm leading-relaxed max-h-56 overflow-auto ${
                  isBlurred ? 'blur-sm select-none cursor-pointer' : ''
                }`}
              >
                {meta.ok ? meta.text : meta.msg}
              </div>
            )}

            {transfer && (
              <div className="mt-2.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full w-full origin-left rounded-full kf-bar-fill transition-transform duration-150"
                    style={{ transform: `scaleX(${Math.max(0.02, transfer.progress / 100)})` }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  <span className="truncate">{transfer.statusText}</span>
                  <button
                    type="button"
                    onClick={() => transfer.controller.abort()}
                    className="font-semibold text-red-600 dark:text-red-400 hover:underline whitespace-nowrap py-0.5"
                  >
                    Batal
                  </button>
                </div>
              </div>
            )}

            {!transfer && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {isTxt && meta.ok && (
                  <>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700 active:scale-[0.98] transition min-h-[40px] whitespace-nowrap"
                    >
                      {isCopied ? (
                        <Check className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{isCopied ? 'Disalin' : 'Salin'}</span>
                    </button>
                    {isUrl && (
                      <a
                        href={meta.text.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px] whitespace-nowrap"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        <span>Buka link</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onToggleBlur(id)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px] whitespace-nowrap"
                    >
                      {isBlurred ? (
                        <Eye className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{isBlurred ? 'Buka' : 'Sensor'}</span>
                    </button>
                  </>
                )}

                {!isTxt && meta.ok && (
                  <>
                    {isApk ? (
                      <button
                        type="button"
                        onClick={() => onDownload(id, false, 'install')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 active:scale-[0.98] transition min-h-[40px] whitespace-nowrap"
                      >
                        <Package className="h-3.5 w-3.5 shrink-0" />
                        <span>Pasang APK</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onDownload(id, false)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700 active:scale-[0.98] transition min-h-[40px] whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {raw.kind === 'p2p' ? 'P2P · ' : ''}
                          {burnEnabled ? 'Unduh & Hapus' : 'Unduh'}
                        </span>
                      </button>
                    )}

                    {isApk && (
                      <button
                        type="button"
                        onClick={() => onDownload(id, false)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px] whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5 shrink-0" />
                        <span>Unduh</span>
                      </button>
                    )}

                    {dl && (
                      <button
                        type="button"
                        onClick={() => onOpenLocation(id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[40px] whitespace-nowrap"
                      >
                        <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                        <span>Lokasi file</span>
                      </button>
                    )}

                    {pKind && (
                      <button
                        type="button"
                        onClick={() => (preview ? onClosePreview(id) : onDownload(id, true))}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition min-h-[40px] whitespace-nowrap ${
                          preview
                            ? 'border-sky-600 bg-sky-50 text-sky-700 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5 shrink-0" />
                        <span>{preview ? 'Tutup' : 'Lihat'}</span>
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={() => onDelete(id)}
                  aria-label="Hapus kiriman"
                  title="Hapus"
                  className="ml-auto inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}

            {preview && (
              <div className="mt-3 space-y-2">
                {preview.kind === 'image' && (
                  <button
                    type="button"
                    onClick={() => onOpenLightbox(preview.url, preview.name)}
                    className="block rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 cursor-zoom-in"
                  >
                    <img
                      src={preview.url}
                      alt={preview.name}
                      referrerPolicy="no-referrer"
                      className="max-h-72 object-contain"
                    />
                  </button>
                )}
                {preview.kind === 'video' && (
                  <video
                    src={preview.url}
                    controls
                    className="max-h-80 w-full rounded-xl bg-black"
                  />
                )}
                {preview.kind === 'audio' && (
                  <audio src={preview.url} controls className="w-full" />
                )}
                {preview.kind === 'pdf' && (
                  <iframe
                    src={preview.url}
                    title={preview.name}
                    className="h-96 w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                  />
                )}
                {preview.kind === 'text' && (
                  <pre className="max-h-72 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                    {preview.text}
                  </pre>
                )}
                <button
                  type="button"
                  onClick={() => onClosePreview(id)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[36px]"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Tutup preview</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </article>
    );
  }
);
SyncItemRow.displayName = 'SyncItemRow';
