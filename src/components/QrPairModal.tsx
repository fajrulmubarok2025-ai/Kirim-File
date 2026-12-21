import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { SyncConfig } from '../types';
import { copyTextToClipboard, drawQrCanvas } from '../lib/utils';

interface QrPairModalProps {
  open: boolean;
  cfg: SyncConfig;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const QrPairModal: React.FC<QrPairModalProps> = ({ open, cfg, onClose, onToast }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [qrError, setQrError] = useState(false);

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    const ok = drawQrCanvas(canvasRef.current, `kf|${cfg.url.trim()}|${cfg.room.trim()}`);
    setQrError(!ok);
  }, [open, cfg.url, cfg.room]);

  if (!open) return null;

  const handleCopyRoom = async () => {
    const ok = await copyTextToClipboard(cfg.room);
    if (ok) {
      setCopied(true);
      onToast('Kode ruang disalin');
      setTimeout(() => setCopied(false), 1600);
    } else {
      onToast('Gagal menyalin kode ruang');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-pair-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700 sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div>
            <h3
              id="qr-pair-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Pasangkan Perangkat
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Pindai kode QR ini dari tab Pengaturan di HP atau PC lain.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog QR"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex justify-center rounded-2xl bg-white p-4 border border-slate-200">
          {qrError ? (
            <p className="py-10 text-center text-xs text-slate-500">
              URL database terlalu panjang untuk ditampilkan sebagai QR. Salin kode ruang di bawah.
            </p>
          ) : (
            <canvas ref={canvasRef} className="h-48 w-48 [image-rendering:pixelated]" />
          )}
        </div>

        <div className="mt-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
            Kode ruang aktif
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 truncate rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-2.5 font-mono text-xs text-slate-900 dark:text-slate-100">
              {cfg.room}
            </code>
            <button
              type="button"
              onClick={handleCopyRoom}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-sky-700 transition whitespace-nowrap shrink-0 min-h-[40px]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Disalin' : 'Salin'}</span>
            </button>
          </div>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          Kata sandi enkripsi AES-GCM tidak dimasukkan ke dalam QR demi keamanan.
        </p>
      </div>
    </div>
  );
};
