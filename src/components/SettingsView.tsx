import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Copy,
  Eye,
  EyeOff,
  QrCode,
  RefreshCw,
  RotateCcw,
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
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  cfg,
  onSave,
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
    const BD = (window as unknown as {
      BarcodeDetector?: new (opts: { formats: string[] }) => {
        detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
      };
    }).BarcodeDetector;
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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <form
        onSubmit={handleSave}
        className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Koneksi &amp; Ruang Sinkron
          </h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Pastikan URL database dan kode ruang sama persis di komputer (HTML) dan HP (PWA / APK).
          </p>
        </div>

        <div>
          <label htmlFor="cfg-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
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
          <label htmlFor="cfg-url" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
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
          <label htmlFor="cfg-room" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Kode ruang (min. 12 karakter)
          </label>
          <input
            id="cfg-room"
            type="text"
            value={room}
            onChange={(e) => setRoom(e.target.value)}
            autoCapitalize="off"
            spellCheck={false}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setRoom(randomId(18));
                onToast('Kode acak dibuat — tekan Simpan untuk menerapkan');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[38px]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Buat kode acak</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyTextToClipboard(room.trim());
                onToast(ok ? 'Kode ruang disalin' : 'Gagal menyalin kode ruang');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[38px]"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Salin kode</span>
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="cfg-pass" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Kata sandi enkripsi AES-GCM (opsional)
          </label>
          <div className="flex items-center gap-2">
            <input
              id="cfg-pass"
              type={showPass ? 'text' : 'password'}
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              placeholder="Kosongkan jika tanpa enkripsi"
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
            <button
              type="button"
              onClick={() => setShowPass((v) => !v)}
              aria-label={showPass ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 w-11 h-11 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
            >
              {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 transition min-h-[44px]"
          >
            <span>Simpan &amp; sambung ulang</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Kembalikan bawaan</span>
          </button>
        </div>
      </form>

      <div className="lg:col-span-5 space-y-5">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Pasangkan Perangkat (QR)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Kata sandi enkripsi tidak ikut dimasukkan ke dalam kode QR demi keamanan.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowQr((v) => !v)}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
            >
              <QrCode className="h-4 w-4" />
              <span>{showQr ? 'Tutup QR' : 'Tampilkan QR'}</span>
            </button>
            <button
              type="button"
              onClick={handleScanQr}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
            >
              <Camera className="h-4 w-4" />
              <span>{scanning ? 'Stop Kamera' : 'Pindai QR'}</span>
            </button>
          </div>

          {showQr && (
            <div className="flex justify-center rounded-xl bg-white p-4 border border-slate-200">
              <canvas ref={qrCanvasRef} className="w-48 h-48 [image-rendering:pixelated]" />
            </div>
          )}

          {scanning && (
            <video
              ref={videoRef}
              playsInline
              muted
              onClick={stopScanner}
              className="w-full max-h-60 rounded-xl object-cover bg-slate-950 cursor-pointer"
            />
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Pemeliharaan Server &amp; Cache
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Bersihkan potongan file (chunk) yatim yang gagal terhapus di Firebase atau kosongkan
            cache file lokal pada perangkat ini.
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={cleaning}
              onClick={handleCleanOrphans}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 transition min-h-[44px]"
            >
              <Trash2 className="h-4 w-4" />
              <span>{cleaning ? 'Membersihkan…' : 'Bersihkan sampah server'}</span>
            </button>
            <button
              type="button"
              onClick={handleClearCache}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition min-h-[44px]"
            >
              <span>Kosongkan cache lokal</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
