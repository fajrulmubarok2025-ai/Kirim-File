import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Copy,
  Eye,
  EyeOff,
  Monitor,
  Moon,
  QrCode,
  RefreshCw,
  RotateCcw,
  Sun,
  Trash2,
} from 'lucide-react';
import { DEFAULT_ROOM, DEFAULT_URL, SyncConfig } from '../types';
import { clearCryptoCache, isCryptoSupported } from '../lib/crypto';
import { cacheClearAll } from '../lib/idb';
import {
  copyTextToClipboard,
  drawQrCanvas,
  getDefaultDeviceName,
  randomId,
} from '../lib/utils';

interface SettingsViewProps {
  cfg: SyncConfig;
  onSave: (next: SyncConfig) => void;
  onQuickUpdate: (patch: Partial<SyncConfig>) => void;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  cfg,
  onSave,
  onQuickUpdate,
  onToast,
  onError,
}) => {
  const [name, setName] = useState(cfg.name);
  const [url, setUrl] = useState(cfg.url);
  const [room, setRoom] = useState(cfg.room);
  const [pass, setPass] = useState(cfg.pass);
  const [showPass, setShowPass] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setName(cfg.name);
    setUrl(cfg.url);
    setRoom(cfg.room);
    setPass(cfg.pass);
  }, [cfg.name, cfg.url, cfg.room, cfg.pass]);

  useEffect(() => {
    if (showQr && qrCanvasRef.current) {
      const ok = drawQrCanvas(qrCanvasRef.current, `kf|${url.trim()}|${room.trim()}`);
      if (!ok) {
        onToast('URL terlalu panjang untuk QR Code');
        setShowQr(false);
      }
    }
  }, [showQr, url, room, onToast]);

  const stopScanner = () => {
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setScanning(false);
  };

  useEffect(() => () => stopScanner(), []);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const u = url.trim();
    const r = room.trim();
    if (!/^https:\/\//.test(u)) {
      onError('URL Realtime Database harus diawali https://');
      return;
    }
    if (!/^[a-zA-Z0-9_-]{12,}$/.test(r)) {
      onError('Kode ruang minimal 12 karakter (huruf, angka, _ atau -).');
      return;
    }
    if (pass && !isCryptoSupported()) {
      onError('Browser/WebView ini tidak mendukung Web Crypto untuk enkripsi.');
      return;
    }
    clearCryptoCache();
    onSave({
      ...cfg,
      name: name.trim() || getDefaultDeviceName(),
      url: u,
      room: r,
      pass,
    });
    onError('');
    onToast('Pengaturan disimpan & menyambung ulang');
  };

  const handleReset = () => {
    const defName = getDefaultDeviceName();
    setUrl(DEFAULT_URL);
    setRoom(DEFAULT_ROOM);
    setName(defName);
    setPass('');
    clearCryptoCache();
    onSave({
      ...cfg,
      url: DEFAULT_URL,
      room: DEFAULT_ROOM,
      name: defName,
      pass: '',
      theme: '',
    });
    onToast('Pengaturan dikembalikan ke bawaan');
  };

  const handleScanQr = async () => {
    if (scanning) {
      stopScanner();
      return;
    }
    const BD = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;
    if (!BD || !navigator.mediaDevices) {
      onToast('Pemindai QR tidak didukung browser ini — isi kode ruang manual');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setScanning(true);
      await new Promise((r) => setTimeout(r, 50));
      const video = videoRef.current;
      if (!video) {
        stopScanner();
        return;
      }
      video.srcObject = stream;
      await video.play();
      const detector = new BD({ formats: ['qr_code'] });
      const loop = async () => {
        if (!streamRef.current || !videoRef.current) return;
        try {
          const res = await detector.detect(videoRef.current);
          const raw = res[0]?.rawValue || '';
          if (raw.startsWith('kf|')) {
            const parts = raw.split('|');
            if (parts[1] && parts[2]) {
              stopScanner();
              setUrl(parts[1]);
              setRoom(parts[2]);
              clearCryptoCache();
              onSave({ ...cfg, url: parts[1], room: parts[2] });
              onToast('Perangkat berhasil dipasangkan lewat QR');
              return;
            }
          }
        } catch {
          // keep scanning
        }
        scanTimerRef.current = window.setTimeout(loop, 300);
      };
      loop();
    } catch {
      stopScanner();
      onToast('Izin kamera ditolak atau tidak tersedia');
    }
  };

  const handleCleanOrphans = async () => {
    setCleaning(true);
    try {
      const base = `${cfg.url.replace(/\/+$/, '')}/rooms/${cfg.room}`;
      const [fRes, cRes] = await Promise.all([
        fetch(`${base}/files.json?shallow=true`),
        fetch(`${base}/chunks.json?shallow=true`),
      ]);
      if (fRes.status === 401 || fRes.status === 403 || cRes.status === 401 || cRes.status === 403) {
        onError('Akses Firebase ditolak. Periksa Rules Realtime Database.');
        return;
      }
      const fKeys = ((await fRes.json()) as Record<string, unknown> | null) || {};
      const cKeys = ((await cRes.json()) as Record<string, unknown> | null) || {};
      const orphans = Object.keys(cKeys).filter((k) => !fKeys[k]);
      if (!orphans.length) {
        onToast('Server bersih — tidak ada sampah chunk');
        return;
      }
      for (const k of orphans) {
        await fetch(`${base}/chunks/${k}.json`, { method: 'DELETE' });
      }
      onToast(`${orphans.length} sampah chunk berhasil dibersihkan`);
    } catch (err) {
      onError(`Gagal membersihkan server: ${(err as Error).message}`);
    } finally {
      setCleaning(false);
    }
  };

  const handleClearCache = async () => {
    await cacheClearAll();
    onToast('Cache file lokal (IndexedDB) dikosongkan');
  };

  const themeOptions: Array<{ value: '' | 'light' | 'dark'; label: string; icon: React.ReactNode }> = [
    { value: '', label: 'Sistem', icon: <Monitor className="h-3.5 w-3.5" /> },
    { value: 'light', label: 'Terang', icon: <Sun className="h-3.5 w-3.5" /> },
    { value: 'dark', label: 'Gelap', icon: <Moon className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Connection & security */}
      <form
        onSubmit={handleSave}
        className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Koneksi &amp; Ruang Sinkron
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Pastikan URL database dan kode ruang sama persis di komputer dan HP agar terhubung otomatis.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <label
              htmlFor="cfg-name"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Nama perangkat ini
            </label>
            <input
              id="cfg-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: HP Utama / Laptop Kerja"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-url"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              URL Firebase Realtime Database
            </label>
            <input
              id="cfg-url"
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              autoCapitalize="off"
              spellCheck={false}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-room"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Kode ruang (minimal 12 karakter)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="cfg-room"
                type="text"
                value={room}
                onChange={(e) => setRoom(e.target.value)}
                autoCapitalize="off"
                spellCheck={false}
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
              />
              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setRoom(randomId(18));
                    onToast('Kode acak dibuat — tekan Simpan untuk menerapkan');
                  }}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[42px] whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Acak</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyTextToClipboard(room.trim());
                    onToast(ok ? 'Kode ruang disalin' : 'Gagal menyalin kode ruang');
                  }}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[42px] whitespace-nowrap"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Salin</span>
                </button>
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="cfg-pass"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Kata sandi enkripsi AES-GCM (opsional)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="cfg-pass"
                type={showPass ? 'text' : 'password'}
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                placeholder="Kosongkan jika tidak perlu enkripsi"
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
              >
                {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="submit"
            className="inline-flex items-center justify-center rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 transition min-h-[44px]"
          >
            Simpan &amp; sambung ulang
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Bawaan</span>
          </button>
        </div>
      </form>

      {/* Right: Preferences, QR pairing, maintenance */}
      <div className="lg:col-span-5 space-y-5">
        {/* Transfer behavior & theme */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Tampilan &amp; Perilaku
          </h2>

          <div>
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">
              Tema aplikasi
            </div>
            <div className="relative grid grid-cols-3 rounded-xl bg-slate-100 dark:bg-slate-950 p-1">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(33.333%-3px)] rounded-lg bg-white dark:bg-slate-800 shadow-xs kf-nav-spring"
                style={{
                  transform: `translate3d(${Math.max(
                    0,
                    themeOptions.findIndex((o) => o.value === cfg.theme)
                  ) * 100}%, 0, 0)`,
                }}
              />
              {themeOptions.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => onQuickUpdate({ theme: opt.value })}
                  className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors min-h-[38px] whitespace-nowrap ${
                    cfg.theme === opt.value
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800 pt-1">
            <label className="flex items-start gap-3 py-3 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={cfg.auto}
                onChange={(e) => onQuickUpdate({ auto: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded accent-sky-600 shrink-0"
              />
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Unduh otomatis file masuk
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  File non-APK dari perangkat lain langsung diunduh otomatis.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 py-3 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={cfg.burn}
                onChange={(e) => onQuickUpdate({ burn: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded accent-sky-600 shrink-0"
              />
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Hapus otomatis setelah diterima semua
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Menghemat ruang server Firebase setelah seluruh perangkat mengunduh.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 py-3 pb-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={cfg.blurTxt}
                onChange={(e) => onQuickUpdate({ blurTxt: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded accent-sky-600 shrink-0"
              />
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Sensor teks secara bawaan
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Sembunyikan isi pesan sampai Anda mengetuknya.
                </div>
              </div>
            </label>
          </div>
        </section>

        {/* QR pairing */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Pasangkan Perangkat (QR)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Kata sandi enkripsi tidak ikut dimasukkan ke dalam kode QR.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setShowQr((v) => !v)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px] whitespace-nowrap"
            >
              <QrCode className="h-4 w-4 shrink-0" />
              <span>{showQr ? 'Tutup QR' : 'Tampilkan'}</span>
            </button>
            <button
              type="button"
              onClick={handleScanQr}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px] whitespace-nowrap"
            >
              <Camera className="h-4 w-4 shrink-0" />
              <span>{scanning ? 'Stop' : 'Pindai QR'}</span>
            </button>
          </div>

          {showQr && (
            <div className="flex justify-center rounded-xl bg-white p-4 border border-slate-200">
              <canvas ref={qrCanvasRef} className="w-44 h-44 [image-rendering:pixelated]" />
            </div>
          )}

          {scanning && (
            <video
              ref={videoRef}
              playsInline
              muted
              onClick={stopScanner}
              className="w-full max-h-56 rounded-xl object-cover bg-slate-950 cursor-pointer"
            />
          )}
        </section>

        {/* Maintenance */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Pemeliharaan
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
            <button
              type="button"
              disabled={cleaning}
              onClick={handleCleanOrphans}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 transition min-h-[44px]"
            >
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>{cleaning ? 'Membersihkan…' : 'Bersihkan sampah server'}</span>
            </button>
            <button
              type="button"
              onClick={handleClearCache}
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
            >
              Kosongkan cache lokal
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
