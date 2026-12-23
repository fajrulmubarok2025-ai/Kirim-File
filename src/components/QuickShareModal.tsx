import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  FileUp,
  FolderOpen,
  Radio,
  RotateCcw,
  Send,
  Share2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { DownloadRecord } from '../types';
import { cacheGetBlob, cacheSaveBlob } from '../lib/idb';
import {
  checkNativeFileExists,
  getCapabilities,
  saveViaNativeChunked,
  shareBlobFile,
  shareSavedRecordOffline,
  shareTextOffline,
} from '../lib/nativeBridge';
import {
  copyTextToClipboard,
  drawQrCanvas,
  formatBytes,
  getPlatform,
  readUint8,
  triggerAnchorDownload,
} from '../lib/utils';

type ShareMode = 'system' | 'direct';
type DirectRole = 'send' | 'receive';
type DirectStage =
  | 'idle'
  | 'gathering'
  | 'wait-answer'
  | 'wait-connect'
  | 'transferring'
  | 'done'
  | 'error';

interface QuickShareModalProps {
  open: boolean;
  isOnline: boolean;
  dlMap: Record<string, DownloadRecord>;
  initialFile?: { blob: Blob; name: string; mime: string } | null;
  onClose: () => void;
  onSavedDownload: (id: string, record: DownloadRecord) => void;
  onOpenLocation: (id: string) => void;
  onToast: (msg: string) => void;
}

const OFFLINE_RTC_CONFIG: RTCConfiguration = { iceServers: [] };
const DC_CHUNK_SIZE = 16384;

function encodeSignal(obj: unknown): string {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeSignal(raw: string): RTCSessionDescriptionInit {
  const clean = raw.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const bin = atob(clean + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes)) as RTCSessionDescriptionInit;
}

function waitLocalIce(pc: RTCPeerConnection, timeoutMs = 2500): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const timer = window.setTimeout(resolve, timeoutMs);
    const onState = () => {
      if (pc.iceGatheringState === 'complete') {
        window.clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onState);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', onState);
  });
}

export const QuickShareModal: React.FC<QuickShareModalProps> = ({
  open,
  isOnline,
  dlMap,
  initialFile,
  onClose,
  onSavedDownload,
  onOpenLocation,
  onToast,
}) => {
  const [mode, setMode] = useState<ShareMode>('system');
  const [modeDir, setModeDir] = useState<'left' | 'right'>('right');
  const [role, setRole] = useState<DirectRole>('send');
  const [stage, setStage] = useState<DirectStage>('idle');
  const [statusNote, setStatusNote] = useState('');
  const [progress, setProgress] = useState(0);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [shareText, setShareText] = useState('');
  const [sharingBusy, setSharingBusy] = useState(false);

  const [offerCode, setOfferCode] = useState('');
  const [answerCode, setAnswerCode] = useState('');
  const [remoteInput, setRemoteInput] = useState('');
  const [copiedCode, setCopiedCode] = useState<'offer' | 'answer' | null>(null);
  const [savedReceiveId, setSavedReceiveId] = useState<string | null>(null);
  const [qrFits, setQrFits] = useState(false);
  const [scanningQr, setScanningQr] = useState(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const qrRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanStreamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const sysFileInputRef = useRef<HTMLInputElement | null>(null);
  const directFileInputRef = useRef<HTMLInputElement | null>(null);

  const stopQrScan = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (scanStreamRef.current) {
      scanStreamRef.current.getTracks().forEach((t) => t.stop());
      scanStreamRef.current = null;
    }
    setScanningQr(false);
  }, []);

  const closeRtc = useCallback(() => {
    try {
      dcRef.current?.close();
    } catch {
      // ignore
    }
    try {
      pcRef.current?.close();
    } catch {
      // ignore
    }
    dcRef.current = null;
    pcRef.current = null;
  }, []);

  const resetDirect = useCallback(() => {
    stopQrScan();
    closeRtc();
    setStage('idle');
    setStatusNote('');
    setProgress(0);
    setOfferCode('');
    setAnswerCode('');
    setRemoteInput('');
    setSavedReceiveId(null);
    setQrFits(false);
  }, [closeRtc, stopQrScan]);

  useEffect(() => {
    if (!open) {
      resetDirect();
      return;
    }
    if (initialFile) {
      setSelectedFile(new File([initialFile.blob], initialFile.name, { type: initialFile.mime }));
    }
  }, [open, initialFile, resetDirect]);

  useEffect(() => {
    return () => {
      stopQrScan();
      closeRtc();
    };
  }, [closeRtc, stopQrScan]);

  const activeQrCode = role === 'send' ? offerCode : answerCode;
  useEffect(() => {
    if (!open || mode !== 'direct' || !activeQrCode || !qrRef.current) {
      setQrFits(false);
      return;
    }
    // Only render QR when payload fits safely inside standard canvas QR version limits
    if (activeQrCode.length <= 1200) {
      const ok = drawQrCanvas(qrRef.current, activeQrCode);
      setQrFits(ok);
    } else {
      setQrFits(false);
    }
  }, [open, mode, activeQrCode]);

  const caps = getCapabilities();
  const hasWebRtc = typeof window !== 'undefined' && typeof window.RTCPeerConnection !== 'undefined';
  const hasBarcodeDetector =
    typeof window !== 'undefined' && 'BarcodeDetector' in window && Boolean(navigator.mediaDevices);
  const savedEntries = Object.entries(dlMap)
    .filter(([, rec]) => checkNativeFileExists(rec.uri) !== false)
    .sort((a, b) => b[1].t - a[1].t)
    .slice(0, 6);

  const startQrScan = async () => {
    if (scanningQr) {
      stopQrScan();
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
      onToast('Pemindai QR tidak tersedia — tempel kode secara manual');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      scanStreamRef.current = stream;
      setScanningQr(true);
      await new Promise((r) => setTimeout(r, 60));
      const video = videoRef.current;
      if (!video) {
        stopQrScan();
        return;
      }
      video.srcObject = stream;
      await video.play();
      const detector = new BD({ formats: ['qr_code'] });
      const loop = async () => {
        if (!scanStreamRef.current || !videoRef.current) return;
        try {
          const hits = await detector.detect(videoRef.current);
          const raw = hits[0]?.rawValue?.trim() || '';
          if (raw.length > 40) {
            decodeSignal(raw);
            setRemoteInput(raw);
            stopQrScan();
            onToast('Kode QR berhasil dipindai');
            return;
          }
        } catch {
          // keep scanning until valid signal QR is found
        }
        scanTimerRef.current = window.setTimeout(loop, 280);
      };
      loop();
    } catch {
      stopQrScan();
      onToast('Izin kamera ditolak atau tidak tersedia');
    }
  };

  const switchMode = (next: ShareMode) => {
    if (next === mode) return;
    stopQrScan();
    setModeDir(next === 'direct' ? 'right' : 'left');
    setMode(next);
  };

  const handleSystemShareFile = async (file: File) => {
    setSharingBusy(true);
    try {
      const ok = await shareBlobFile(
        file,
        file.name,
        file.type || 'application/octet-stream'
      );
      if (ok) {
        onToast('Membuka Quick Share / menu berbagi perangkat');
      } else {
        onToast('Perangkat/browser ini tidak mendukung Quick Share file langsung — coba tab Wi-Fi / Hotspot');
      }
    } finally {
      setSharingBusy(false);
    }
  };

  const handleSystemShareSaved = async (id: string, rec: DownloadRecord) => {
    setSharingBusy(true);
    try {
      if (shareSavedRecordOffline(rec)) {
        onToast('Membuka Quick Share untuk file tersimpan');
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
      onToast('File tidak tersedia di cache lokal — buka Folder Download untuk membagikan lewat Quick Share');
    } finally {
      setSharingBusy(false);
    }
  };

  const handleSystemShareText = async () => {
    if (!shareText.trim()) return;
    setSharingBusy(true);
    try {
      const ok = await shareTextOffline(shareText, 'Quick Share · Kirim File');
      if (ok) {
        onToast('Membuka menu berbagi teks offline');
      } else {
        const copied = await copyTextToClipboard(shareText);
        onToast(
          copied
            ? 'Teks disalin (browser ini tidak mendukung share sheet langsung)'
            : 'Gagal membagikan teks'
        );
      }
    } finally {
      setSharingBusy(false);
    }
  };

  const sendFileOverChannel = async (dc: RTCDataChannel, file: File) => {
    setStage('transferring');
    setProgress(0);
    setStatusNote(`Mengirim ${file.name}…`);
    dc.bufferedAmountLowThreshold = 256 * 1024;

    const meta = {
      type: 'kf-meta',
      name: file.name || `file-${Date.now()}`,
      size: file.size,
      mime: file.type || 'application/octet-stream',
    };
    dc.send(JSON.stringify(meta));

    let sent = 0;
    let lastEmit = 0;
    for (let offset = 0; offset < file.size; offset += 262144) {
      const u8 = await readUint8(file.slice(offset, Math.min(file.size, offset + 262144)));
      for (let q = 0; q < u8.length; q += DC_CHUNK_SIZE) {
        if (dc.readyState !== 'open') throw new Error('Koneksi langsung terputus');
        if (dc.bufferedAmount > 1024 * 1024) {
          await new Promise<void>((res) =>
            dc.addEventListener('bufferedamountlow', () => res(), { once: true })
          );
        }
        dc.send(u8.subarray(q, q + DC_CHUNK_SIZE) as Uint8Array<ArrayBuffer>);
        sent += Math.min(DC_CHUNK_SIZE, u8.length - q);
        const now = Date.now();
        if (sent >= file.size || now - lastEmit >= 100) {
          lastEmit = now;
          const pct = Math.min(100, Math.round((sent / Math.max(1, file.size)) * 100));
          setProgress(pct);
          setStatusNote(`Mengirim langsung ${pct}% (${formatBytes(sent)} / ${formatBytes(file.size)})`);
        }
      }
    }
    dc.send(JSON.stringify({ type: 'kf-done' }));
    setProgress(100);
    setStage('done');
    setStatusNote(`Terkirim offline: ${file.name} (${formatBytes(file.size)})`);
    onToast(`Berhasil mengirim ${file.name} tanpa internet`);
  };

  const handleStartSend = async (file: File) => {
    if (!hasWebRtc) {
      setStage('error');
      setStatusNote('Browser ini tidak mendukung koneksi langsung WebRTC.');
      return;
    }
    resetDirect();
    setSelectedFile(file);
    setRole('send');
    setStage('gathering');
    setStatusNote('Menyiapkan kode sambung lokal (tanpa internet)…');

    try {
      const pc = new RTCPeerConnection(OFFLINE_RTC_CONFIG);
      pcRef.current = pc;
      const dc = pc.createDataChannel('kf-offline', { ordered: true });
      dc.binaryType = 'arraybuffer';
      dcRef.current = dc;

      dc.onopen = () => {
        sendFileOverChannel(dc, file).catch((err) => {
          closeRtc();
          setStage('error');
          setStatusNote((err as Error).message || 'Gagal mengirim file');
        });
      };
      dc.onerror = () => {
        closeRtc();
        setStage('error');
        setStatusNote('Gagal tersambung — pastikan kedua perangkat di Wi-Fi atau Hotspot yang sama.');
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
          closeRtc();
          setStage('error');
          setStatusNote('Koneksi gagal. Pastikan kedua perangkat terhubung ke Hotspot / Wi-Fi lokal yang sama.');
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitLocalIce(pc, 2500);
      if (!pc.localDescription) throw new Error('Gagal membuat kode sambung');
      setOfferCode(encodeSignal(pc.localDescription));
      setStage('wait-answer');
      setStatusNote('Bagikan Kode Kirim ke penerima, lalu tempel Kode Jawab di bawah.');
    } catch (err) {
      setStage('error');
      setStatusNote((err as Error).message || 'Gagal memulai koneksi offline');
    }
  };

  const handleApplyAnswer = async () => {
    if (!pcRef.current || !remoteInput.trim()) return;
    try {
      const ans = decodeSignal(remoteInput);
      setStage('wait-connect');
      setStatusNote('Menghubungkan langsung lewat jaringan lokal…');
      await pcRef.current.setRemoteDescription(ans);
    } catch {
      setStage('error');
      setStatusNote('Kode Jawab tidak valid. Pastikan seluruh teks disalin utuh.');
    }
  };

  const handleAcceptOffer = async () => {
    if (!hasWebRtc) {
      setStage('error');
      setStatusNote('Browser ini tidak mendukung koneksi langsung WebRTC.');
      return;
    }
    if (!remoteInput.trim()) {
      onToast('Tempel Kode Kirim dari pengirim terlebih dahulu');
      return;
    }
    closeRtc();
    setStage('gathering');
    setStatusNote('Membuat Kode Jawab lokal…');
    setSavedReceiveId(null);

    try {
      const offer = decodeSignal(remoteInput);
      const pc = new RTCPeerConnection(OFFLINE_RTC_CONFIG);
      pcRef.current = pc;

      let meta: { name: string; size: number; mime: string } | null = null;
      const chunks: ArrayBuffer[] = [];
      let received = 0;
      let lastEmit = 0;

      const finalizeReceived = async () => {
        if (!meta) return;
        const blob = new Blob(chunks, { type: meta.mime || 'application/octet-stream' });
        const id = `qs-${Date.now()}`;
        await cacheSaveBlob(id, meta.name, meta.mime, blob);

        if (caps.hasNativeChunkedSave) {
          const res = await saveViaNativeChunked(
            id,
            blob,
            meta.name,
            meta.mime,
            false,
            (pct) => {
              setProgress(pct);
              setStatusNote(`Menyimpan ke Download ${pct}%`);
            }
          );
          if (!res.ok) throw new Error(res.message);
          onSavedDownload(id, {
            n: meta.name,
            s: blob.size,
            t: Date.now(),
            mime: meta.mime,
            uri: res.uri,
            path: res.path,
            cached: true,
            source: 'native',
            platform: getPlatform(),
          });
          setStatusNote(`Tersimpan offline di ${res.path || `Download/${meta.name}`}`);
        } else {
          triggerAnchorDownload(blob, meta.name);
          onSavedDownload(id, {
            n: meta.name,
            s: blob.size,
            t: Date.now(),
            mime: meta.mime,
            path: caps.isAndroid
              ? `Penyimpanan Internal / Download / ${meta.name}`
              : 'Folder Download browser komputer',
            cached: true,
            source: 'browser',
            platform: getPlatform(),
          });
          setStatusNote(`Diterima & disimpan: ${meta.name}`);
        }
        setSavedReceiveId(id);
        setProgress(100);
        setStage('done');
        onToast(`File offline diterima: ${meta.name}`);
      };

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        dc.binaryType = 'arraybuffer';
        dcRef.current = dc;
        dc.onopen = () => {
          setStage('transferring');
          setStatusNote('Tersambung! Menunggu file masuk…');
        };
        dc.onmessage = (msg) => {
          if (typeof msg.data === 'string') {
            try {
              const info = JSON.parse(msg.data) as {
                type: string;
                name?: string;
                size?: number;
                mime?: string;
              };
              if (info.type === 'kf-meta') {
                meta = {
                  name: info.name || `file-${Date.now()}`,
                  size: info.size || 0,
                  mime: info.mime || 'application/octet-stream',
                };
                chunks.length = 0;
                received = 0;
                setStatusNote(`Menerima ${meta.name}…`);
              } else if (info.type === 'kf-done') {
                finalizeReceived().catch((e) => {
                  setStage('error');
                  setStatusNote((e as Error).message || 'Gagal menyimpan file');
                });
              }
            } catch {
              // ignore bad control frame
            }
          } else if (msg.data instanceof ArrayBuffer) {
            chunks.push(msg.data);
            received += msg.data.byteLength;
            const total = meta?.size || 1;
            const now = Date.now();
            if (received >= total || now - lastEmit >= 100) {
              lastEmit = now;
              const pct = Math.min(99, Math.round((received / Math.max(1, total)) * 100));
              setProgress(pct);
              setStatusNote(
                `Menerima ${meta?.name || 'file'} · ${pct}% (${formatBytes(received)} / ${formatBytes(total)})`
              );
            }
          }
        };
      };

      await pc.setRemoteDescription(offer);
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      await waitLocalIce(pc, 2500);
      if (!pc.localDescription) throw new Error('Gagal membuat Kode Jawab');
      setAnswerCode(encodeSignal(pc.localDescription));
      setStage('wait-connect');
      setStatusNote('Kirim Kode Jawab ini ke pengirim (lewat chat offline / Bluetooth / tempel).');
    } catch {
      setStage('error');
      setStatusNote('Kode Kirim tidak valid atau tidak lengkap.');
    }
  };

  const handleCopyCode = async (kind: 'offer' | 'answer', value: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedCode(kind);
      onToast(kind === 'offer' ? 'Kode Kirim disalin' : 'Kode Jawab disalin');
      setTimeout(() => setCopiedCode(null), 1500);
    } else {
      onToast('Gagal menyalin kode');
    }
  };

  if (!open) return null;

  const modeIdx = mode === 'system' ? 0 : 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-share-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl pb-safe kf-sheet-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-3 mb-1 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700 sm:hidden" />

        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h3
              id="quick-share-title"
              className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              <Share2 className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span>Quick Share Offline</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {isOnline
                ? 'Kirim file tanpa kuota lewat Quick Share, Bluetooth, atau Hotspot lokal'
                : 'Sedang offline — bagikan file lewat Bluetooth, Quick Share, atau Hotspot'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Quick Share"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Animated segmented mode switcher */}
        <div className="px-5 pt-3">
          <div className="relative grid grid-cols-2 rounded-xl bg-slate-100 dark:bg-slate-950 p-1">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-white dark:bg-slate-800 shadow-xs kf-nav-spring"
              style={{ transform: `translate3d(${modeIdx * 100}%, 0, 0)` }}
            />
            <button
              type="button"
              onClick={() => switchMode('system')}
              className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors min-h-[40px] whitespace-nowrap ${
                mode === 'system'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Radio className="h-3.5 w-3.5 shrink-0" />
              <span>Quick Share / BT</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode('direct')}
              className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors min-h-[40px] whitespace-nowrap ${
                mode === 'direct'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Wifi className="h-3.5 w-3.5 shrink-0" />
              <span>Hotspot / Wi-Fi</span>
            </button>
          </div>
        </div>

        {/* Mode content */}
        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {mode === 'system' ? (
            <div
              key="qs-system"
              className={`space-y-4 ${
                modeDir === 'right' ? 'kf-tab-enter-right' : 'kf-tab-enter-left'
              }`}
            >
              {!isOnline && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                  <WifiOff className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    Tidak ada koneksi internet. Gunakan Quick Share, Nearby Share, Bluetooth, atau
                    AirDrop bawaan perangkat — 100% offline.
                  </span>
                </div>
              )}

              <div className="space-y-2.5">
                <input
                  ref={sysFileInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setSelectedFile(f);
                      handleSystemShareFile(f);
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={sharingBusy}
                  onClick={() => sysFileInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-3 text-sm font-semibold text-white hover:bg-sky-700 active:scale-[0.98] disabled:opacity-60 transition min-h-[48px]"
                >
                  <FileUp className="h-4 w-4 shrink-0" />
                  <span>{sharingBusy ? 'Menyiapkan Quick Share…' : 'Pilih & Bagikan File (Offline)'}</span>
                </button>
                {selectedFile && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2 text-xs">
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {selectedFile.name} · {formatBytes(selectedFile.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSystemShareFile(selectedFile)}
                      className="font-semibold text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Bagikan lagi
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3.5">
                <label
                  htmlFor="qs-text-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Bagikan teks atau catatan offline
                </label>
                <div className="flex gap-2">
                  <input
                    id="qs-text-input"
                    type="text"
                    value={shareText}
                    onChange={(e) => setShareText(e.target.value)}
                    placeholder="Ketik pesan atau tempel tautan…"
                    className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    disabled={sharingBusy || !shareText.trim()}
                    onClick={handleSystemShareText}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 px-3.5 py-2.5 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-45 transition whitespace-nowrap shrink-0 min-h-[44px]"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Kirim</span>
                  </button>
                </div>
              </div>

              {savedEntries.length > 0 && (
                <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    File tersimpan di perangkat ini
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    {savedEntries.map(([id, rec]) => (
                      <div
                        key={id}
                        className="flex items-center justify-between gap-3 bg-white dark:bg-slate-950/60 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {rec.n}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatBytes(rec.s || 0)}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={sharingBusy}
                          onClick={() => handleSystemShareSaved(id, rec)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/50 transition whitespace-nowrap shrink-0 min-h-[34px]"
                        >
                          <Share2 className="h-3 w-3" />
                          <span>Share</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {caps.hasNativeQuickShare || caps.hasWebShareFiles
                  ? 'Saat menu berbagi muncul, pilih Quick Share (Android), Bluetooth, atau AirDrop (iOS) untuk mengirim langsung ke perangkat terdekat tanpa internet.'
                  : 'Di komputer tanpa menu Quick Share bawaan, gunakan tab "Hotspot / Wi-Fi" untuk mengirim file langsung antar PC dan HP tanpa internet.'}
              </p>
            </div>
          ) : (
            <div
              key="qs-direct"
              className={`space-y-4 ${
                modeDir === 'right' ? 'kf-tab-enter-right' : 'kf-tab-enter-left'
              }`}
            >
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Sambungkan HP &amp; PC ke <strong>Wi-Fi atau Hotspot yang sama</strong> (tidak perlu
                kuota/internet). Transfer berjalan langsung antar perangkat.
              </p>

              {/* Role toggle */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    resetDirect();
                    setRole('send');
                  }}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition min-h-[40px] ${
                    role === 'send'
                      ? 'border-sky-600 bg-sky-50 text-sky-700 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Saya Pengirim
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetDirect();
                    setRole('receive');
                  }}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition min-h-[40px] ${
                    role === 'receive'
                      ? 'border-sky-600 bg-sky-50 text-sky-700 dark:border-sky-500 dark:bg-sky-950/60 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Saya Penerima
                </button>
              </div>

              {role === 'send' ? (
                <div className="space-y-3">
                  <input
                    ref={directFileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleStartSend(f);
                      e.target.value = '';
                    }}
                  />
                  {stage === 'idle' || stage === 'error' || stage === 'done' ? (
                    <button
                      type="button"
                      onClick={() => directFileInputRef.current?.click()}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-3 text-sm font-semibold text-white hover:bg-sky-700 active:scale-[0.98] transition min-h-[46px]"
                    >
                      <FileUp className="h-4 w-4 shrink-0" />
                      <span>Pilih File untuk Dikirim Offline</span>
                    </button>
                  ) : null}

                  {offerCode && (
                    <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          1. Kode Kirim (salin ke penerima)
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyCode('offer', offerCode)}
                          className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 transition whitespace-nowrap"
                        >
                          {copiedCode === 'offer' ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedCode === 'offer' ? 'Disalin' : 'Salin'}</span>
                        </button>
                      </div>
                      {qrFits && (
                        <div className="flex justify-center rounded-xl bg-white p-2 border border-slate-200">
                          <canvas ref={qrRef} className="h-36 w-36 [image-rendering:pixelated]" />
                        </div>
                      )}
                      <textarea
                        readOnly
                        value={offerCode}
                        rows={2}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 font-mono text-[10px] text-slate-700 dark:text-slate-300 resize-none"
                      />
                    </div>
                  )}

                  {stage === 'wait-answer' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="qs-answer-input"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          2. Tempel Kode Jawab dari penerima
                        </label>
                        {hasBarcodeDetector && (
                          <button
                            type="button"
                            onClick={startQrScan}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Camera className="h-3 w-3" />
                            <span>{scanningQr ? 'Stop' : 'Pindai QR'}</span>
                          </button>
                        )}
                      </div>
                      {scanningQr && (
                        <video
                          ref={videoRef}
                          playsInline
                          muted
                          onClick={stopQrScan}
                          className="w-full max-h-44 rounded-xl object-cover bg-slate-950 cursor-pointer"
                        />
                      )}
                      <textarea
                        id="qs-answer-input"
                        value={remoteInput}
                        onChange={(e) => setRemoteInput(e.target.value)}
                        rows={2}
                        placeholder="Tempel kode jawab di sini…"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2.5 font-mono text-[11px] text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 resize-none"
                      />
                      <button
                        type="button"
                        disabled={!remoteInput.trim()}
                        onClick={handleApplyAnswer}
                        className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 transition min-h-[44px]"
                      >
                        Hubungkan &amp; Kirim File
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {stage === 'idle' || stage === 'error' ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="qs-offer-input"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          1. Tempel Kode Kirim dari pengirim
                        </label>
                        {hasBarcodeDetector && (
                          <button
                            type="button"
                            onClick={startQrScan}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Camera className="h-3 w-3" />
                            <span>{scanningQr ? 'Stop' : 'Pindai QR'}</span>
                          </button>
                        )}
                      </div>
                      {scanningQr && (
                        <video
                          ref={videoRef}
                          playsInline
                          muted
                          onClick={stopQrScan}
                          className="w-full max-h-44 rounded-xl object-cover bg-slate-950 cursor-pointer"
                        />
                      )}
                      <textarea
                        id="qs-offer-input"
                        value={remoteInput}
                        onChange={(e) => setRemoteInput(e.target.value)}
                        rows={3}
                        placeholder="Tempel kode kirim di sini…"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2.5 font-mono text-[11px] text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 resize-none"
                      />
                      <button
                        type="button"
                        disabled={!remoteInput.trim()}
                        onClick={handleAcceptOffer}
                        className="w-full rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-45 transition min-h-[44px]"
                      >
                        Buat Kode Jawab
                      </button>
                    </div>
                  ) : null}

                  {answerCode && stage !== 'done' && (
                    <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          2. Kode Jawab (salin ke pengirim)
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyCode('answer', answerCode)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition whitespace-nowrap"
                        >
                          {copiedCode === 'answer' ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedCode === 'answer' ? 'Disalin' : 'Salin'}</span>
                        </button>
                      </div>
                      {qrFits && (
                        <div className="flex justify-center rounded-xl bg-white p-2 border border-slate-200">
                          <canvas ref={qrRef} className="h-36 w-36 [image-rendering:pixelated]" />
                        </div>
                      )}
                      <textarea
                        readOnly
                        value={answerCode}
                        rows={2}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 font-mono text-[10px] text-slate-700 dark:text-slate-300 resize-none"
                      />
                    </div>
                  )}
                </div>
              )}

              {(statusNote || stage === 'transferring') && (
                <div className="space-y-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                  {stage === 'transferring' && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div
                        className="h-full w-full origin-left rounded-full kf-bar-fill transition-transform duration-150"
                        style={{ transform: `scaleX(${Math.max(0.03, progress / 100)})` }}
                      />
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={
                        stage === 'error'
                          ? 'text-red-600 dark:text-red-400 font-medium'
                          : stage === 'done'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-slate-600 dark:text-slate-300'
                      }
                    >
                      {statusNote}
                    </span>
                    {stage !== 'idle' && (
                      <button
                        type="button"
                        onClick={resetDirect}
                        className="inline-flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300 hover:text-sky-600 whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                  {savedReceiveId && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenLocation(savedReceiveId);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700 transition min-h-[38px]"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>Lihat Lokasi File</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
