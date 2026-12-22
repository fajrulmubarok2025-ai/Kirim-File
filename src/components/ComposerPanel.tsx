import React, { useRef, useState } from 'react';
import { Clipboard, FolderUp, Send, Share2, Upload, X } from 'lucide-react';
import { MAX_SERVER_FILE_SIZE, SyncConfig } from '../types';
import { formatBytes } from '../lib/utils';

type ComposerTab = 'file' | 'text';

interface ComposerPanelProps {
  cfg: SyncConfig;
  sendingText: boolean;
  onQuickUpdate: (patch: Partial<SyncConfig>) => void;
  onEnqueueFiles: (files: File[], forceZip?: boolean) => void;
  onSendText: (text: string) => Promise<boolean>;
  onClipboardSend: () => void;
  onOpenQuickShare: () => void;
  onToast: (msg: string) => void;
}

export const ComposerPanel: React.FC<ComposerPanelProps> = React.memo(
  ({
    cfg,
    sendingText,
    onQuickUpdate,
    onEnqueueFiles,
    onSendText,
    onClipboardSend,
    onOpenQuickShare,
    onToast,
  }) => {
    const [composerTab, setComposerTab] = useState<ComposerTab>('file');
    const [textInput, setTextInput] = useState('');
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const folderInputRef = useRef<HTMLInputElement | null>(null);

    const handleSubmitText = async () => {
      if (!textInput.trim() || sendingText) return;
      const ok = await onSendText(textInput);
      if (ok) setTextInput('');
    };

    const handlePasteIntoBox = async () => {
      try {
        const txt = await navigator.clipboard.readText();
        if (!txt) {
          onToast('Clipboard kosong');
          return;
        }
        setTextInput((prev) => (prev ? `${prev}\n${txt}` : txt));
      } catch {
        onToast('Izinkan akses clipboard pada browser ini');
      }
    };

    return (
      <section className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
        {/* Mobile segmented switcher with sliding indicator */}
        <div
          className="relative grid grid-cols-2 rounded-xl bg-slate-100 dark:bg-slate-950 p-1 lg:hidden"
          role="tablist"
          aria-label="Jenis kiriman"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-white dark:bg-slate-800 shadow-xs kf-nav-spring"
            style={{
              transform: `translate3d(${composerTab === 'file' ? 0 : 100}%, 0, 0)`,
            }}
          />
          <button
            type="button"
            role="tab"
            aria-selected={composerTab === 'file'}
            onClick={() => setComposerTab('file')}
            className={`relative z-10 rounded-lg py-2 text-xs font-semibold transition-colors min-h-[40px] whitespace-nowrap ${
              composerTab === 'file'
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Kirim File
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={composerTab === 'text'}
            onClick={() => setComposerTab('text')}
            className={`relative z-10 rounded-lg py-2 text-xs font-semibold transition-colors min-h-[40px] whitespace-nowrap ${
              composerTab === 'text'
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Kirim Teks
          </button>
        </div>

        {/* File composer */}
        <div className={`space-y-3 ${composerTab === 'text' ? 'hidden lg:block' : ''}`}>
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 px-4 py-6 text-center cursor-pointer transition-colors hover:border-sky-500 dark:hover:border-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
          >
            <Upload className="h-6 w-6 text-sky-600 dark:text-sky-400 mb-2" />
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pilih atau seret file
            </span>
            <span className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Maks. {formatBytes(MAX_SERVER_FILE_SIZE)} · lebih besar otomatis P2P
            </span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              onEnqueueFiles(Array.from(e.target.files || []));
              e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            className="hidden"
            {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
            onChange={(e) => {
              onEnqueueFiles(Array.from(e.target.files || []), true);
              e.target.value = '';
            }}
          />

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-[0.98] transition min-h-[44px] whitespace-nowrap"
            >
              <FolderUp className="h-4 w-4 shrink-0" />
              <span>Folder</span>
            </button>
            <button
              type="button"
              onClick={onClipboardSend}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-[0.98] transition min-h-[44px] whitespace-nowrap"
            >
              <Clipboard className="h-4 w-4 shrink-0" />
              <span>Clipboard</span>
            </button>
            <button
              type="button"
              onClick={onOpenQuickShare}
              title="Berbagi file tanpa internet (Quick Share / Bluetooth / Hotspot)"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 px-2.5 py-2 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 active:scale-[0.98] transition min-h-[44px] whitespace-nowrap"
            >
              <Share2 className="h-4 w-4 shrink-0" />
              <span>Offline</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Opsi kirim file">
            {(
              [
                { key: 'cmp', label: 'Kompres', active: cfg.cmp, title: 'Kompres foto otomatis' },
                { key: 'zip', label: 'ZIP', active: cfg.zip, title: 'Gabungkan banyak file jadi ZIP' },
                { key: 'p2p', label: 'P2P', active: cfg.p2p, title: 'Kirim langsung tanpa server' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                title={opt.title}
                aria-pressed={opt.active}
                onClick={() => onQuickUpdate({ [opt.key]: !opt.active })}
                className={`rounded-xl border px-2 py-2 text-xs font-semibold transition-colors min-h-[40px] whitespace-nowrap ${
                  opt.active
                    ? 'border-sky-600 bg-sky-50 text-sky-700 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Text composer */}
        <div
          className={`border-t border-slate-200 dark:border-slate-800 pt-4 ${
            composerTab === 'file' ? 'hidden lg:block' : 'border-t-0 pt-0 lg:border-t lg:pt-4'
          }`}
        >
          <div className="relative">
            <textarea
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSubmitText();
                }
              }}
              placeholder="Tulis teks, catatan, atau tempel tautan…"
              rows={3}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 pr-9 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 resize-y"
            />
            {textInput && (
              <button
                type="button"
                onClick={() => setTextInput('')}
                aria-label="Hapus teks"
                className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {!textInput ? (
                <button
                  type="button"
                  onClick={handlePasteIntoBox}
                  className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap py-1"
                >
                  Tempel teks
                </button>
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                  {textInput.length} karakter
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={sendingText || !textInput.trim()}
              onClick={handleSubmitText}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 active:scale-[0.98] disabled:opacity-45 transition min-h-[42px] whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>{sendingText ? 'Mengirim…' : 'Kirim Teks'}</span>
            </button>
          </div>
        </div>
      </section>
    );
  }
);
ComposerPanel.displayName = 'ComposerPanel';
