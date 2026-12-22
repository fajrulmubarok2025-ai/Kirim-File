import React from 'react';
import {
  ArrowLeftRight,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DownloadRecord,
  RawSyncItem,
  ResolvedMeta,
  TTL_HOURS,
  TransferState,
  UploadTask,
} from '../types';
import { formatBytes } from '../lib/utils';
import { PreviewEntry, SyncItemRow } from './SyncItemRow';

export type FilterMode = 'all' | 'file' | 'image' | 'apk' | 'text';

export interface FilterCounts {
  all: number;
  file: number;
  image: number;
  apk: number;
  text: number;
}

export interface VisibleSyncItem {
  id: string;
  raw: RawSyncItem;
  meta: ResolvedMeta;
}

interface InboxPanelProps {
  visibleItems: VisibleSyncItem[];
  counts: FilterCounts;
  totalBytes: number;
  searchQuery: string;
  filterMode: FilterMode;
  refreshing: boolean;
  uploadTasks: UploadTask[];
  myDevId: string;
  burnEnabled: boolean;
  copiedId: string | null;
  dlMap: Record<string, DownloadRecord>;
  transfers: Record<string, TransferState>;
  previews: Record<string, PreviewEntry>;
  isBlurred: (id: string) => boolean;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onSearchChange: (value: string) => void;
  onFilterChange: (mode: FilterMode) => void;
  onRefresh: () => void;
  onDeleteAll: () => void;
  onRetryUpload: (task: UploadTask) => void;
  onDismissUpload: (taskId: string) => void;
  onDownload: (id: string, viewMode: boolean, actionMode?: 'install') => void;
  onClosePreview: (id: string) => void;
  onOpenLocation: (id: string) => void;
  onOpenLightbox: (url: string, name: string) => void;
  onDelete: (id: string) => void;
  onToggleBlur: (id: string) => void;
  onCopied: (id: string) => void;
  onToast: (msg: string) => void;
}

const FILTER_TABS: Array<{ id: FilterMode; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'file', label: 'File' },
  { id: 'image', label: 'Foto' },
  { id: 'apk', label: 'APK' },
  { id: 'text', label: 'Teks' },
];

export const InboxPanel: React.FC<InboxPanelProps> = React.memo(
  ({
    visibleItems,
    counts,
    totalBytes,
    searchQuery,
    filterMode,
    refreshing,
    uploadTasks,
    myDevId,
    burnEnabled,
    copiedId,
    dlMap,
    transfers,
    previews,
    isBlurred,
    searchInputRef,
    onSearchChange,
    onFilterChange,
    onRefresh,
    onDeleteAll,
    onRetryUpload,
    onDismissUpload,
    onDownload,
    onClosePreview,
    onOpenLocation,
    onOpenLightbox,
    onDelete,
    onToggleBlur,
    onCopied,
    onToast,
  }) => {
    return (
      <section className="lg:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Daftar Kiriman
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {counts.all > 0
                ? `${counts.all} item${totalBytes > 0 ? ` · ${formatBytes(totalBytes)}` : ''} · kedaluwarsa ${TTL_HOURS} jam`
                : 'Sinkron real-time dengan PC & HP di ruang ini'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label="Muat ulang daftar"
              title="Muat ulang daftar"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            {counts.all > 0 && (
              <button
                type="button"
                onClick={onDeleteAll}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors min-h-[40px] whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>Hapus semua</span>
              </button>
            )}
          </div>
        </div>

        {counts.all > 0 && (
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Cari file, teks, atau pengirim… (/)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-9 py-2 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 min-h-[42px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div
              className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-xl bg-slate-100 dark:bg-slate-950 p-1 shrink-0"
              role="tablist"
              aria-label="Filter kiriman"
            >
              {FILTER_TABS.map((mode) => {
                const count = counts[mode.id];
                const active = filterMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onFilterChange(mode.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[34px] whitespace-nowrap shrink-0 tabular-nums ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {mode.label}
                    {mode.id !== 'all' && count > 0 ? ` (${count})` : ''}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Active / failed uploads */}
        {uploadTasks.length > 0 && (
          <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 pb-2">
            {uploadTasks.map((task) => (
              <div key={task.id} className="py-3 first:pt-1">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 shrink-0">
                    <Upload className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-all">
                      {task.name}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatBytes(task.size)} · {task.statusText}
                    </div>
                    {!task.failed && (
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div
                          className="h-full w-full origin-left rounded-full kf-bar-fill transition-transform duration-150"
                          style={{ transform: `scaleX(${Math.max(0.02, task.progress / 100)})` }}
                        />
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {!task.failed ? (
                        <button
                          type="button"
                          onClick={() => task.controller?.abort()}
                          className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 min-h-[36px]"
                        >
                          Batal
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onRetryUpload(task)}
                            className="rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 min-h-[36px]"
                          >
                            Lanjutkan
                          </button>
                          <button
                            type="button"
                            onClick={() => onDismissUpload(task.id)}
                            className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 min-h-[36px]"
                          >
                            Tutup
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Empty state */}
        {counts.all === 0 && uploadTasks.length === 0 && (
          <div className="py-16 text-center">
            <ArrowLeftRight className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-700 mb-3" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Ruang masih kosong
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              Kirim file, foto, APK, atau teks dari komputer atau HP — akan langsung tampil di sini.
            </p>
          </div>
        )}

        {counts.all > 0 && visibleItems.length === 0 && (
          <div className="py-12 text-center space-y-2">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Tidak ada kiriman yang cocok dengan pencarian atau filter.
            </p>
            {(searchQuery || filterMode !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  onFilterChange('all');
                }}
                className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline"
              >
                Reset filter
              </button>
            )}
          </div>
        )}

        {/* Item list */}
        {visibleItems.length > 0 && (
          <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
            {visibleItems.map(({ id, raw, meta }) => (
              <SyncItemRow
                key={id}
                id={id}
                raw={raw}
                meta={meta}
                isMine={raw.d === myDevId}
                burnEnabled={burnEnabled}
                isBlurred={isBlurred(id)}
                isCopied={copiedId === id}
                dl={dlMap[id]}
                transfer={transfers[id]}
                preview={previews[id]}
                onDownload={onDownload}
                onClosePreview={onClosePreview}
                onOpenLocation={onOpenLocation}
                onOpenLightbox={onOpenLightbox}
                onDelete={onDelete}
                onToggleBlur={onToggleBlur}
                onCopied={onCopied}
                onToast={onToast}
              />
            ))}
          </div>
        )}
      </section>
    );
  }
);
InboxPanel.displayName = 'InboxPanel';
