/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  FolderOpen,
  Lock,
  Moon,
  QrCode,
  Settings,
  Share2,
  Smartphone,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import {
  CHUNK_SIZE,
  DEFAULT_ROOM,
  DEFAULT_URL,
  DownloadRecord,
  MAX_SERVER_FILE_SIZE,
  RawSyncItem,
  ResolvedMeta,
  SyncConfig,
  SyncStatusKind,
  TransferState,
  UploadTask,
} from './types';
import {
  clearCryptoCache,
  decryptBytes,
  decryptMeta,
  deriveRoomKey,
  encryptBytes,
  encryptMeta,
  isCryptoSupported,
  toResolvedMeta,
} from './lib/crypto';
import { cacheDeleteBlob, cacheGetBlob, cacheSaveBlob } from './lib/idb';
import {
  getCapabilities,
  installNativeSavedApk,
  installViaLegacyNative,
  saveViaNativeChunked,
  setNativeKeepScreenOn,
} from './lib/nativeBridge';
import {
  base64ToUint8,
  compressImageIfNeeded,
  copyTextToClipboard,
  createThumbnail,
  formatBytes,
  formatSpeed,
  getDefaultDeviceName,
  getPlatform,
  getPreviewKind,
  isApkFile,
  lsGet,
  lsSet,
  makeZipFromFiles,
  randomId,
  readUint8,
  retryAsync,
  sha256Hex,
  triggerAnchorDownload,
  uint8ToBase64,
} from './lib/utils';
import { ConfirmModal } from './components/ConfirmModal';
import { FileLocationModal } from './components/FileLocationModal';
import { DownloadsModal } from './components/DownloadsModal';
import { QuickShareModal } from './components/QuickShareModal';
import { OfflineBanner } from './components/PWAInstallButton';
import { QrPairModal } from './components/QrPairModal';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { ComposerPanel } from './components/ComposerPanel';
import { FilterCounts, FilterMode, InboxPanel, VisibleSyncItem } from './components/InboxPanel';
import { PreviewEntry } from './components/SyncItemRow';

const ApkCenterView = lazy(() =>
  import('./components/ApkCenterView').then((m) => ({ default: m.ApkCenterView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);

type TabId = 'sync' | 'apk' | 'settings';
const TAB_ORDER: readonly TabId[] = ['sync', 'apk', 'settings'];

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

function loadInitialConfig(): SyncConfig {
  const defName = getDefaultDeviceName();
  const base: SyncConfig = {
    url: DEFAULT_URL,
    room: DEFAULT_ROOM,
    auto: false,
    cmp: false,
    zip: false,
    p2p: false,
    burn: false,
    blurTxt: false,
    name: defName,
    pass: '',
    theme: '',
  };
  try {
    const raw = lsGet('kf2');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SyncConfig>;
      Object.assign(base, parsed);
    }
  } catch {
    // ignore corrupt storage
  }
  if (!base.name) base.name = defName;
  return base;
}

function loadDownloadMap(): Record<string, DownloadRecord> {
  try {
    const raw = lsGet('kf_dl');
    return raw ? (JSON.parse(raw) as Record<string, DownloadRecord>) : {};
  } catch {
    return {};
  }
}

function applySseEvent(
  prev: Record<string, RawSyncItem>,
  path: string,
  data: unknown,
  isPatch: boolean
): Record<string, RawSyncItem> {
  const next: Record<string, RawSyncItem> = { ...prev };
  const seg = path.split('/').filter(Boolean);
  if (!seg.length) {
    if (isPatch) {
      const obj = (data as Record<string, RawSyncItem | null>) || {};
      for (const k of Object.keys(obj)) {
        if (obj[k] === null) delete next[k];
        else next[k] = obj[k] as RawSyncItem;
      }
      return next;
    }
    return (data as Record<string, RawSyncItem>) || {};
  }
  const id = seg[0];
  if (seg.length === 1) {
    if (isPatch) {
      next[id] = { ...(next[id] || { ts: Date.now() }), ...(data as Partial<RawSyncItem>) };
    } else if (data === null) {
      delete next[id];
    } else {
      next[id] = data as RawSyncItem;
    }
    return next;
  }
  const field = seg[1];
  if (data === null) {
    if (next[id]) {
      const copy = { ...next[id] };
      delete copy[field];
      next[id] = copy;
    }
  } else {
    next[id] = { ...(next[id] || { ts: Date.now() }), [field]: data };
  }
  return next;
}

const isItemReady = (m: RawSyncItem | undefined): boolean =>
  Boolean(
    m &&
      m.ts &&
      (m.kind === 'text'
        ? m.text !== undefined || (m.enc && m.meta)
        : (m.name || (m.enc && m.meta)) && m.n)
  );

function getSystemDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  );
}

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}

export default function App() {
  const isOnline = useOnlineStatus();
  const [tab, setTab] = useState<TabId>('sync');
  const [tabDir, setTabDir] = useState<'left' | 'right'>('right');
  const [cfg, setCfg] = useState<SyncConfig>(loadInitialConfig);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  const switchTab = useCallback((next: TabId) => {
    setTab((prev) => {
      if (prev === next) return prev;
      try {
        navigator.vibrate?.(8);
      } catch {
        // ignore unsupported vibration
      }
      setTabDir(TAB_ORDER.indexOf(next) > TAB_ORDER.indexOf(prev) ? 'right' : 'left');
      return next;
    });
  }, []);

  const devIdRef = useRef<string>('');
  if (!devIdRef.current) {
    let id = lsGet('kf2dev');
    if (!id) {
      id = randomId(8);
      lsSet('kf2dev', id);
    }
    devIdRef.current = id;
  }
  const tabIdRef = useRef<string>(randomId(6));

  const [files, setFiles] = useState<Record<string, RawSyncItem>>({});
  const filesRef = useRef(files);
  filesRef.current = files;

  const [metaVersion, setMetaVersion] = useState(0);
  const metaCacheRef = useRef<Map<string, { raw: string; pass: string; res: ResolvedMeta }>>(
    new Map()
  );
  const pendingDecRef = useRef<Set<string>>(new Set());

  const [dlMap, setDlMap] = useState<Record<string, DownloadRecord>>(loadDownloadMap);
  const dlMapRef = useRef(dlMap);
  dlMapRef.current = dlMap;

  const [transfers, setTransfers] = useState<Record<string, TransferState>>({});
  const transfersRef = useRef(transfers);
  transfersRef.current = transfers;

  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [previews, setPreviews] = useState<Record<string, PreviewEntry>>({});
  const previewsRef = useRef(previews);
  previewsRef.current = previews;

  const [statusText, setStatusText] = useState('Menghubungkan…');
  const [statusKind, setStatusKind] = useState<SyncStatusKind>('wait');
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef<number | null>(null);

  const [sendingText, setSendingText] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [dragging, setDragging] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [blurredSet, setBlurredSet] = useState<Set<string>>(new Set());
  const [unblurredSet, setUnblurredSet] = useState<Set<string>>(new Set());
  const [locModalId, setLocModalId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showDownloads, setShowDownloads] = useState(false);
  const [showQuickShare, setShowQuickShare] = useState(false);
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);
  const [activeDevices, setActiveDevices] = useState<string[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [roomCopied, setRoomCopied] = useState(false);
  const [sysDark, setSysDark] = useState(getSystemDark);
  const dragDepthRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const esRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const rulesBlockedRef = useRef(false);
  const firstLoadRef = useRef(true);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const bcRef = useRef<BroadcastChannel | null>(null);
  const claimedAutoRef = useRef<Set<string>>(new Set());
  const p2pFilesRef = useRef<Map<string, File>>(new Map());
  const p2pTimersRef = useRef<Map<string, number>>(new Map());
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const wakeCountRef = useRef(0);
  const uploadQueueRef = useRef<File[]>([]);
  const uploadRunningRef = useRef(false);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(''), 3200);
  }, []);

  const updateConfig = useCallback((next: SyncConfig) => {
    setCfg(next);
    lsSet('kf2', JSON.stringify(next));
  }, []);

  const quickUpdateConfig = useCallback((patch: Partial<SyncConfig>) => {
    if (patch.blurTxt !== undefined) {
      setBlurredSet(new Set());
      setUnblurredSet(new Set());
    }
    setCfg((prev) => {
      const next = { ...prev, ...patch };
      lsSet('kf2', JSON.stringify(next));
      return next;
    });
  }, []);

  // Theme management (Tailwind v4 `.dark` class)
  const isDark = cfg.theme === 'dark' || (!cfg.theme && sysDark);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSysDark(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  const toggleTheme = useCallback(() => {
    setCfg((prev) => {
      const curDark = prev.theme === 'dark' || (!prev.theme && getSystemDark());
      const next: SyncConfig = { ...prev, theme: curDark ? 'light' : 'dark' };
      lsSet('kf2', JSON.stringify(next));
      return next;
    });
  }, []);

  const getBaseUrl = useCallback(
    () => `${cfgRef.current.url.replace(/\/+$/, '')}/rooms/${cfgRef.current.room}`,
    []
  );

  const api = useCallback(
    async <T = unknown,>(
      path: string,
      method = 'GET',
      body?: unknown,
      signal?: AbortSignal
    ): Promise<T> => {
      const resp = await fetch(`${getBaseUrl()}${path}.json`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
      if (resp.status === 401 || resp.status === 403) throw new Error('RULES');
      if (!resp.ok) throw new Error(`Error ${resp.status}`);
      return (await resp.json()) as T;
    },
    [getBaseUrl]
  );

  const saveDownloadRecord = useCallback((id: string, record: DownloadRecord) => {
    setDlMap((prev) => {
      const next = { ...prev, [id]: record };
      const keys = Object.keys(next).sort((a, b) => next[b].t - next[a].t);
      for (const oldKey of keys.slice(40)) delete next[oldKey];
      lsSet('kf_dl', JSON.stringify(next));
      return next;
    });
  }, []);

  const wake = useCallback(async (delta: number) => {
    wakeCountRef.current = Math.max(0, wakeCountRef.current + delta);
    setNativeKeepScreenOn(wakeCountRef.current > 0);
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinel> };
      };
      if (wakeCountRef.current > 0 && !wakeLockRef.current && nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      } else if (wakeCountRef.current === 0 && wakeLockRef.current) {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
    } catch {
      wakeLockRef.current = null;
    }
  }, []);

  const resolveMetaSync = useCallback((id: string, m: RawSyncItem): ResolvedMeta => {
    if (!m.enc) return toResolvedMeta(m);
    const pass = cfgRef.current.pass;
    const room = cfgRef.current.room;
    if (!pass) {
      return {
        ok: false,
        name: '',
        type: '',
        size: 0,
        text: '',
        th: '',
        h: '',
        msg: 'Terenkripsi — isi kata sandi di Pengaturan',
      };
    }
    const rawMeta = m.meta || '';
    const cached = metaCacheRef.current.get(id);
    if (cached && cached.raw === rawMeta && cached.pass === pass) return cached.res;
    if (!pendingDecRef.current.has(id)) {
      pendingDecRef.current.add(id);
      decryptMeta(rawMeta, pass, room)
        .then((d) => toResolvedMeta(d))
        .catch((err) => ({
          ok: false,
          name: '',
          type: '',
          size: 0,
          text: '',
          th: '',
          h: '',
          msg: (err as Error).message,
        }))
        .then((res) => {
          metaCacheRef.current.set(id, { raw: rawMeta, pass, res });
          pendingDecRef.current.delete(id);
          setMetaVersion((v) => v + 1);
        });
    }
    return {
      ok: false,
      name: '',
      type: '',
      size: 0,
      text: '',
      th: '',
      h: '',
      msg: 'Membuka enkripsi…',
    };
  }, []);

  const resolveMetaAsync = useCallback(async (id: string, m: RawSyncItem): Promise<ResolvedMeta> => {
    if (!m.enc) return toResolvedMeta(m);
    const pass = cfgRef.current.pass;
    const room = cfgRef.current.room;
    if (!pass) {
      return {
        ok: false,
        name: '',
        type: '',
        size: 0,
        text: '',
        th: '',
        h: '',
        msg: 'Isi kata sandi ruang di Pengaturan',
      };
    }
    const rawMeta = m.meta || '';
    const cached = metaCacheRef.current.get(id);
    if (cached && cached.raw === rawMeta && cached.pass === pass) return cached.res;
    try {
      const res = toResolvedMeta(await decryptMeta(rawMeta, pass, room));
      metaCacheRef.current.set(id, { raw: rawMeta, pass, res });
      return res;
    } catch (err) {
      const res: ResolvedMeta = {
        ok: false,
        name: '',
        type: '',
        size: 0,
        text: '',
        th: '',
        h: '',
        msg: (err as Error).message,
      };
      metaCacheRef.current.set(id, { raw: rawMeta, pass, res });
      return res;
    }
  }, []);

  const stopAllP2p = useCallback(() => {
    p2pTimersRef.current.forEach((timerId) => window.clearInterval(timerId));
    p2pTimersRef.current.clear();
    p2pFilesRef.current.clear();
  }, []);

  const waitIce = (pc: RTCPeerConnection) =>
    new Promise<void>((resolve) => {
      if (pc.iceGatheringState === 'complete') {
        resolve();
        return;
      }
      const t = window.setTimeout(resolve, 4000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          window.clearTimeout(t);
          resolve();
        }
      };
    });

  const p2pServe = useCallback(
    (id: string) => {
      const handled = new Set<string>();
      const prevTimer = p2pTimersRef.current.get(id);
      if (prevTimer !== undefined) window.clearInterval(prevTimer);

      const timerId = window.setInterval(async () => {
        const f = p2pFilesRef.current.get(id);
        if (!f || !filesRef.current[id]) {
          window.clearInterval(timerId);
          p2pTimersRef.current.delete(id);
          p2pFilesRef.current.delete(id);
          return;
        }
        try {
          const offers = await api<Record<string, { offer?: string; answer?: string }> | null>(
            `/p2p/${id}`
          );
          if (!offers) return;
          for (const rd of Object.keys(offers)) {
            if (handled.has(rd) || !offers[rd]?.offer || offers[rd]?.answer) continue;
            handled.add(rd);
            const pc = new RTCPeerConnection(ICE_CONFIG);
            pc.ondatachannel = (ev) => {
              const ch = ev.channel;
              ch.bufferedAmountLowThreshold = 1 << 20;
              ch.onopen = async () => {
                wake(1);
                try {
                  for (let p = 0; p < f.size; p += 1048576) {
                    const u = await readUint8(f.slice(p, p + 1048576));
                    for (let q = 0; q < u.length; q += 16384) {
                      if (ch.bufferedAmount > 4 << 20) {
                        await new Promise<void>((res) =>
                          ch.addEventListener('bufferedamountlow', () => res(), { once: true })
                        );
                      }
                      ch.send(u.subarray(q, q + 16384) as Uint8Array<ArrayBuffer>);
                    }
                  }
                } catch {
                  // connection closed
                }
                wake(-1);
              };
            };
            await pc.setRemoteDescription(JSON.parse(offers[rd].offer!));
            await pc.setLocalDescription(await pc.createAnswer());
            await waitIce(pc);
            await api(`/p2p/${id}/${rd}/answer`, 'PUT', JSON.stringify(pc.localDescription));
          }
        } catch {
          // ignore transient poll errors
        }
      }, 1500);

      p2pTimersRef.current.set(id, timerId);
    },
    [api, wake]
  );

  const p2pGet = useCallback(
    async (
      id: string,
      meta: ResolvedMeta,
      ac: AbortController,
      t0: number,
      onUpdate: (pct: number, text: string) => void
    ): Promise<Blob> => {
      const pc = new RTCPeerConnection(ICE_CONFIG);
      const dc = pc.createDataChannel('f');
      dc.binaryType = 'arraybuffer';
      const parts: ArrayBuffer[] = [];
      let got = 0;
      let lastEmit = 0;
      const done = new Promise<void>((resolve, reject) => {
        dc.onmessage = (ev) => {
          const buf = ev.data as ArrayBuffer;
          parts.push(buf);
          got += buf.byteLength;
          const now = Date.now();
          if (got >= meta.size || now - lastEmit >= 100) {
            lastEmit = now;
            const pct = Math.round((got / Math.max(1, meta.size)) * 100);
            onUpdate(Math.min(99, pct), `P2P ${pct}%${formatSpeed(t0, got, meta.size)}`);
          }
          if (got >= meta.size) resolve();
        };
        dc.onclose = () => {
          if (got < meta.size) {
            reject(new Error('Koneksi P2P terputus atau jaringan tidak mendukung koneksi langsung'));
          }
        };
        ac.signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
      });
      done.catch(() => undefined);

      try {
        await pc.setLocalDescription(await pc.createOffer());
        await waitIce(pc);
        await api(`/p2p/${id}/${devIdRef.current}`, 'PUT', {
          offer: JSON.stringify(pc.localDescription),
        });
        onUpdate(0, 'Menunggu pengirim online…');
        let ans: string | null = null;
        for (let i = 0; i < 40 && !ans; i++) {
          if (ac.signal.aborted) throw new DOMException('', 'AbortError');
          await new Promise((r) => setTimeout(r, 1500));
          ans = await api<string | null>(`/p2p/${id}/${devIdRef.current}/answer`);
        }
        if (!ans) throw new Error('Pengirim tidak merespons');
        await pc.setRemoteDescription(JSON.parse(ans));
        const guard = window.setTimeout(() => {
          if (!got) pc.close();
        }, 30000);
        await done;
        window.clearTimeout(guard);
        return new Blob(parts, { type: meta.type || 'application/octet-stream' });
      } finally {
        try {
          pc.close();
        } catch {
          // ignore
        }
        api(`/p2p/${id}/${devIdRef.current}`, 'DELETE').catch(() => undefined);
      }
    },
    [api]
  );

  const sweepExpired = useCallback(async () => {
    const limit = Date.now() - 24 * 3600 * 1000;
    const current = filesRef.current;
    for (const id of Object.keys(current)) {
      const m = current[id];
      if (m && m.ts && m.ts < limit) {
        try {
          await api(`/files/${id}`, 'DELETE');
          if (m.kind !== 'text') await api(`/chunks/${id}`, 'DELETE');
        } catch {
          // ignore
        }
      }
    }
  }, [api]);

  const burnCheck = useCallback(
    async (id: string, m: RawSyncItem) => {
      try {
        await api(`/files/${id}/dl_${devIdRef.current}`, 'PUT', true);
        const [item, devices] = await Promise.all([
          api<Record<string, unknown> | null>(`/files/${id}`),
          api<Record<string, { ts?: number }> | null>('/devices'),
        ]);
        const need = Object.keys(devices || {}).filter(
          (k) => k !== m.d && (devices?.[k]?.ts || 0) > Date.now() - 3 * 86400 * 1000
        );
        if (need.every((k) => item && item[`dl_${k}`])) {
          await api(`/files/${id}`, 'DELETE');
          await api(`/chunks/${id}`, 'DELETE');
          api(`/p2p/${id}`, 'DELETE').catch(() => undefined);
          setFiles((prev) => {
            const copy = { ...prev };
            delete copy[id];
            return copy;
          });
          toast('Semua perangkat sudah mengunduh — file dihapus dari server');
        } else {
          toast('Diunduh. Dihapus otomatis setelah perangkat lain selesai mengunduh');
        }
      } catch {
        toast('File diunduh, gagal memeriksa status hapus otomatis di server');
      }
    },
    [api, toast]
  );

  const downloadOrPreview = useCallback(
    async (id: string, viewMode: boolean, actionMode?: 'install') => {
      const m = filesRef.current[id];
      if (!m || transfersRef.current[id]) return;

      const meta = await resolveMetaAsync(id, m);
      if (!meta.ok) {
        setErrorMsg(meta.msg || 'Gagal membaca metadata');
        return;
      }

      const isInstall = actionMode === 'install';
      const effectiveMime = isInstall
        ? 'application/vnd.android.package-archive'
        : meta.type || 'application/octet-stream';

      if (isInstall && window.KirimNative?.canInstallPackages) {
        try {
          if (!window.KirimNative.canInstallPackages()) {
            toast('Aktifkan izin Sumber tidak dikenal untuk Kirim File, lalu ketuk Pasang APK lagi');
            window.KirimNative.openInstallSettings?.();
            return;
          }
        } catch {
          // continue normally
        }
      }
      const existingDl = dlMapRef.current[id];
      if (isInstall && existingDl?.uri && window.KirimNative?.installSavedUri) {
        if (installNativeSavedApk(existingDl)) {
          toast('Membuka pemasang paket Android…');
          return;
        }
      }

      const runTransfer = async () => {
        const ac = new AbortController();
        let lastEmit = 0;
        setTransfers((prev) => ({
          ...prev,
          [id]: { progress: 0, statusText: 'Menyiapkan…', controller: ac },
        }));
        const updateProg = (progress: number, text: string, force = false) => {
          const now = Date.now();
          if (!force && progress < 100 && now - lastEmit < 100) return;
          lastEmit = now;
          setTransfers((prev) =>
            prev[id] ? { ...prev, [id]: { ...prev[id], progress, statusText: text } } : prev
          );
        };

        wake(1);
        const t0 = Date.now();
        let downloadedOk = false;

        try {
          const cached = await cacheGetBlob(id);
          let blob: Blob | null = cached?.blob || null;

          if (!blob) {
            if (m.kind === 'p2p') {
              blob = await p2pGet(id, meta, ac, t0, (pct, txt) => updateProg(pct, txt));
            } else {
              const n = m.n || 1;
              const parts: Uint8Array[] = [];
              let got = 0;
              for (let i = 0; i < n; i += 4) {
                const indices = Array.from({ length: Math.min(4, n - i) }, (_, k) => i + k);
                const chunkList = await Promise.all(
                  indices.map((k) =>
                    retryAsync(() =>
                      api<string | null>(`/chunks/${id}/${k}`, 'GET', undefined, ac.signal)
                    )
                  )
                );
                for (const s of chunkList) {
                  if (s == null) throw new Error('Data file di server belum lengkap');
                  const raw = base64ToUint8(s);
                  const dec = m.enc
                    ? await decryptBytes(raw, cfgRef.current.pass, cfgRef.current.room)
                    : raw;
                  parts.push(dec);
                  got += dec.length;
                }
                const pct = Math.round((parts.length / n) * 100);
                updateProg(pct, `Mengunduh ${pct}%${formatSpeed(t0, got, meta.size)}`, pct >= 100);
              }
              blob = new Blob(parts as BlobPart[], { type: effectiveMime });
            }

            if (meta.h && isCryptoSupported()) {
              updateProg(99, 'Memverifikasi SHA-256…', true);
              const hash = await sha256Hex(blob);
              if (hash !== meta.h) {
                throw new Error('Hash SHA-256 tidak cocok — file rusak, silakan unduh ulang');
              }
            }

            await cacheSaveBlob(id, meta.name, effectiveMime, blob);
          }

          if (viewMode) {
            const pKind = getPreviewKind(meta);
            if (!pKind) {
              toast('Tipe file ini tidak mendukung pratinjau langsung');
              return;
            }
            const url = URL.createObjectURL(blob);
            const prevUrl = previewsRef.current[id]?.url;
            if (prevUrl) URL.revokeObjectURL(prevUrl);
            const textPreview =
              pKind === 'text'
                ? (await blob.slice(0, 204800).text()) +
                  (blob.size > 204800 ? '\n… (ditampilkan 200 KB pertama)' : '')
                : undefined;
            setPreviews((prev) => ({
              ...prev,
              [id]: { url, kind: pKind, name: meta.name, text: textPreview },
            }));
          } else {
            const caps = getCapabilities();
            if (caps.hasNativeChunkedSave) {
              const res = await saveViaNativeChunked(
                id,
                blob,
                meta.name,
                effectiveMime,
                isInstall,
                (pct) => updateProg(pct, `Menyimpan ke HP ${pct}%`, pct >= 100)
              );
              if (!res.ok) throw new Error(res.message);
              saveDownloadRecord(id, {
                n: meta.name,
                s: blob.size,
                t: Date.now(),
                mime: effectiveMime,
                uri: res.uri,
                path: res.path,
                cached: true,
                source: 'native',
                platform: getPlatform(),
              });
              toast(res.message);
              downloadedOk = true;
            } else if (isInstall && caps.hasNativeLegacyInstall) {
              await installViaLegacyNative(blob, meta.name);
              saveDownloadRecord(id, {
                n: meta.name,
                s: blob.size,
                t: Date.now(),
                mime: effectiveMime,
                path: `Download/${meta.name}`,
                cached: true,
                source: 'native',
                platform: getPlatform(),
              });
              toast('Membuka pemasang paket Android…');
              downloadedOk = true;
            } else {
              triggerAnchorDownload(blob, meta.name);
              saveDownloadRecord(id, {
                n: meta.name,
                s: blob.size,
                t: Date.now(),
                mime: effectiveMime,
                path: caps.isAndroid
                  ? `Penyimpanan Internal / Download / ${meta.name}`
                  : 'Folder Download browser komputer',
                cached: true,
                source: 'browser',
                platform: getPlatform(),
              });
              if (isInstall) {
                toast('APK tersimpan — ketuk "Lokasi file" untuk membuka folder Download');
                setLocModalId(id);
              } else {
                toast(`Terunduh: ${meta.name}`);
              }
              downloadedOk = true;
            }
          }
        } catch (err) {
          const e = err as Error;
          if (e.name === 'AbortError') {
            toast('Unduhan dibatalkan');
          } else {
            setErrorMsg(`Gagal: ${e.message}`);
          }
        } finally {
          wake(-1);
          setTransfers((prev) => {
            const copy = { ...prev };
            delete copy[id];
            return copy;
          });
        }

        if (downloadedOk && cfgRef.current.burn) {
          burnCheck(id, m);
        }
      };

      if (isInstall) {
        setConfirmState({
          title: 'Pasang APK',
          message: `Lanjutkan memasang "${meta.name}" (${formatBytes(meta.size)})?\nPastikan Anda mempercayai pengirim file ini.`,
          confirmLabel: 'Lanjut pasang',
          cancelLabel: 'Batal',
          danger: false,
          onConfirm: () => {
            setConfirmState(null);
            runTransfer();
          },
        });
      } else {
        await runTransfer();
      }
    },
    [api, burnCheck, p2pGet, resolveMetaAsync, saveDownloadRecord, toast, wake]
  );

  const handleNewFiles = useCallback(
    async (data: Record<string, RawSyncItem>, isInitial: boolean) => {
      for (const id of Object.keys(data)) {
        const m = data[id];
        if (!isItemReady(m) || seenIdsRef.current.has(id)) continue;
        seenIdsRef.current.add(id);
        if (!isInitial && !firstLoadRef.current && m.d !== devIdRef.current) {
          const res = await resolveMetaAsync(id, m);
          if (m.kind === 'text') {
            toast(`Teks baru dari ${m.from || 'perangkat lain'}`);
          } else {
            toast(
              `File baru dari ${m.from || 'perangkat lain'}: ${res.ok ? res.name : 'file terenkripsi'}`
            );
            if (cfgRef.current.auto && res.ok && !isApkFile(res)) {
              if (document.hidden) await new Promise((r) => setTimeout(r, 250));
              if (!claimedAutoRef.current.has(id) && lsGet('kf2_last_auto') !== id) {
                claimedAutoRef.current.add(id);
                lsSet('kf2_last_auto', id);
                try {
                  bcRef.current?.postMessage({ type: 'CLAIM', id, tabId: tabIdRef.current });
                } catch {
                  // ignore
                }
                downloadOrPreview(id, false);
              }
            }
          }
        }
      }
      if (isInitial) {
        firstLoadRef.current = false;
        sweepExpired();
      }
    },
    [downloadOrPreview, resolveMetaAsync, sweepExpired, toast]
  );

  const handleRulesError = useCallback(() => {
    rulesBlockedRef.current = true;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    setStatusText('Akses ditolak');
    setStatusKind('off');
    setErrorMsg(
      'Rules Firebase belum dipasang atau kode ruang ditolak. Periksa Realtime Database → Rules → Publish.'
    );
  }, []);

  const refreshPresence = useCallback(() => {
    const myName =
      (cfgRef.current.name || getDefaultDeviceName()).trim() || getDefaultDeviceName();
    api(`/devices/${devIdRef.current}`, 'PUT', { name: myName, ts: Date.now() })
      .then(() => api<Record<string, { name?: string; ts?: number }> | null>('/devices'))
      .then((devs) => {
        if (!devs) return;
        const lim = Date.now() - 10 * 60 * 1000;
        const names = Object.values(devs)
          .filter((d) => d && (d.ts || 0) > lim)
          .map((d) => (d.name || 'Perangkat').trim());
        setActiveDevices(Array.from(new Set(names)));
      })
      .catch(() => undefined);
  }, [api]);

  const connect = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    rulesBlockedRef.current = false;
    stopAllP2p();
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    const c = cfgRef.current;
    if (!c.url || !/^[a-zA-Z0-9_-]{12,}$/.test(c.room)) {
      setStatusText('Belum diatur');
      setStatusKind('off');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatusText('Offline');
      setStatusKind('off');
      return;
    }
    setStatusText('Menghubungkan…');
    setStatusKind('wait');
    firstLoadRef.current = true;
    seenIdsRef.current = new Set();
    setFiles({});
    filesRef.current = {};

    refreshPresence();

    const es = new EventSource(`${getBaseUrl()}/files.json`);
    esRef.current = es;

    es.onopen = () => {
      setStatusText('Tersinkron');
      setStatusKind('on');
      setErrorMsg('');
    };

    es.addEventListener('put', (ev: MessageEvent) => {
      try {
        const msg = JSON.parse(ev.data) as { path: string; data: unknown };
        const init = msg.path === '/';
        const next = applySseEvent(filesRef.current, msg.path, msg.data, false);
        filesRef.current = next;
        setFiles(next);
        handleNewFiles(next, init && firstLoadRef.current);
      } catch {
        // ignore malformed event
      }
    });

    es.addEventListener('patch', (ev: MessageEvent) => {
      try {
        const msg = JSON.parse(ev.data) as { path: string; data: unknown };
        const next = applySseEvent(filesRef.current, msg.path, msg.data, true);
        filesRef.current = next;
        setFiles(next);
        handleNewFiles(next, false);
      } catch {
        // ignore malformed event
      }
    });

    es.addEventListener('cancel', () => handleRulesError());

    es.onerror = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatusText('Offline');
        setStatusKind('off');
        return;
      }
      setStatusText('Menyambung ulang…');
      setStatusKind('wait');
      if (es.readyState === 2) {
        try {
          const r = await fetch(`${getBaseUrl()}/files.json?shallow=true`);
          if (r.status === 401 || r.status === 403) {
            handleRulesError();
            return;
          }
        } catch {
          // ignore
        }
        reconnectTimerRef.current = window.setTimeout(connect, 3000);
      }
    };
  }, [getBaseUrl, handleNewFiles, handleRulesError, refreshPresence, stopAllP2p]);

  useEffect(() => {
    connect();
    return () => {
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      if (esRef.current) esRef.current.close();
      stopAllP2p();
    };
  }, [cfg.url, cfg.room, isOnline, connect, stopAllP2p]);

  useEffect(() => {
    if (typeof window.BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel('kf2_sync');
    bcRef.current = bc;
    bc.onmessage = (ev) => {
      const d = ev.data || {};
      if (d.tabId === tabIdRef.current) return;
      if (d.type === 'HELLO') bc.postMessage({ type: 'ALIVE', tabId: tabIdRef.current });
      else if (d.type === 'CLAIM' && d.id) claimedAutoRef.current.add(d.id);
    };
    bc.postMessage({ type: 'HELLO', tabId: tabIdRef.current });
    return () => bc.close();
  }, []);

  useEffect(() => {
    const poll = window.setInterval(async () => {
      if (
        document.hidden ||
        rulesBlockedRef.current ||
        (esRef.current && esRef.current.readyState === 1) ||
        !cfgRef.current.url ||
        !/^[a-zA-Z0-9_-]{12,}$/.test(cfgRef.current.room)
      ) {
        return;
      }
      try {
        const data = await api<Record<string, RawSyncItem> | null>('/files');
        const next = data || {};
        filesRef.current = next;
        setFiles(next);
        handleNewFiles(next, false);
        setStatusText('Tersinkron (polling)');
        setStatusKind('on');
      } catch (err) {
        if ((err as Error).message === 'RULES') handleRulesError();
      }
    }, 8000);

    const ping = window.setInterval(refreshPresence, 240000);
    const sweep = window.setInterval(sweepExpired, 3600000);

    const onVis = () => {
      if (
        !document.hidden &&
        !rulesBlockedRef.current &&
        (!esRef.current || esRef.current.readyState !== 1)
      ) {
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      window.clearInterval(poll);
      window.clearInterval(ping);
      window.clearInterval(sweep);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [api, connect, handleNewFiles, handleRulesError, refreshPresence, sweepExpired]);

  const uploadOne = useCallback(
    async (rawFile: File, skipCompress = false, resumeId?: string) => {
      const f = skipCompress ? rawFile : await compressImageIfNeeded(rawFile, cfgRef.current.cmp);
      const useP2p = Boolean(cfgRef.current.p2p || f.size > MAX_SERVER_FILE_SIZE);
      if (useP2p && typeof window.RTCPeerConnection === 'undefined') {
        setErrorMsg(
          `${f.name} melebihi ${formatBytes(MAX_SERVER_FILE_SIZE)} dan browser ini tidak mendukung P2P.`
        );
        return;
      }

      const id = resumeId || `${Date.now().toString(36)}${randomId(4)}`;
      const totalChunks = useP2p ? 1 : Math.max(1, Math.ceil(f.size / CHUNK_SIZE));
      const ac = new AbortController();
      let lastEmit = 0;

      setUploadTasks((prev) => [
        {
          id,
          file: f,
          name: f.name || 'file',
          size: f.size,
          type: f.type || 'application/octet-stream',
          progress: 0,
          statusText: 'Menyiapkan…',
          failed: false,
          controller: ac,
        },
        ...prev.filter((t) => t.id !== id),
      ]);

      const setTaskState = (patch: Partial<UploadTask>, force = false) => {
        const now = Date.now();
        if (!force && patch.progress !== undefined && patch.progress < 100 && now - lastEmit < 100) {
          return;
        }
        lastEmit = now;
        setUploadTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
      };

      wake(1);
      try {
        const pass = cfgRef.current.pass;
        const room = cfgRef.current.room;
        if (pass) await deriveRoomKey(pass, room);

        const th = await createThumbnail(f);
        const h = f.size <= MAX_SERVER_FILE_SIZE && isCryptoSupported() ? await sha256Hex(f) : '';
        const t0 = Date.now();

        if (!useP2p) {
          const have = new Set<number>();
          if (resumeId) {
            try {
              const res = await fetch(`${getBaseUrl()}/chunks/${id}.json?shallow=true`);
              const keys = (await res.json()) as Record<string, unknown> | null;
              Object.keys(keys || {}).forEach((k) => have.add(Number(k)));
            } catch {
              // ignore
            }
          }
          const todo = Array.from({ length: totalChunks }, (_, k) => k).filter((k) => !have.has(k));
          let done = have.size;
          let bytes = 0;
          for (let i = 0; i < todo.length; i += 3) {
            await Promise.all(
              todo.slice(i, i + 3).map(async (k) => {
                let u8 = await readUint8(f.slice(k * CHUNK_SIZE, (k + 1) * CHUNK_SIZE));
                if (pass) u8 = await encryptBytes(u8, pass, room);
                // Fast synchronous base64 conversion avoids extra Blob + FileReader overhead
                const s = uint8ToBase64(u8);
                await retryAsync(() => api(`/chunks/${id}/${k}`, 'PUT', s, ac.signal));
                done++;
                bytes += u8.length;
                const pct = Math.round((done / totalChunks) * 100);
                setTaskState(
                  {
                    progress: pct,
                    statusText: `Mengunggah ${pct}%${formatSpeed(t0, bytes, todo.length * CHUNK_SIZE)}`,
                  },
                  pct >= 100
                );
              })
            );
          }
        }

        const myName =
          (cfgRef.current.name || getDefaultDeviceName()).trim() || getDefaultDeviceName();
        const metaObj = {
          name: f.name || `file-${Date.now()}`,
          size: f.size,
          type: f.type || 'application/octet-stream',
          th,
          h,
        };
        const kind = useP2p ? 'p2p' : 'file';
        const payload: RawSyncItem = pass
          ? {
              kind,
              enc: 1,
              meta: await encryptMeta(metaObj, pass, room),
              n: totalChunks,
              ts: Date.now(),
              from: myName,
              d: devIdRef.current,
            }
          : {
              kind,
              ...metaObj,
              n: totalChunks,
              ts: Date.now(),
              from: myName,
              d: devIdRef.current,
            };

        await api(`/files/${id}`, 'PUT', payload, ac.signal);
        seenIdsRef.current.add(id);
        setFiles((prev) => ({ ...prev, [id]: payload }));
        if (useP2p) {
          p2pFilesRef.current.set(id, f);
          p2pServe(id);
        }
        setUploadTasks((prev) => prev.filter((t) => t.id !== id));
        toast(useP2p ? `Siap P2P: ${metaObj.name} (biarkan halaman terbuka)` : `Terkirim: ${metaObj.name}`);
      } catch (err) {
        const e = err as Error;
        setTaskState(
          {
            failed: true,
            cancelled: e.name === 'AbortError',
            error: e.name === 'AbortError' ? 'Dibatalkan' : e.message,
            statusText: e.name === 'AbortError' ? 'Dibatalkan' : `Gagal: ${e.message}`,
          },
          true
        );
        if (e.message === 'RULES') handleRulesError();
        else if (e.name !== 'AbortError') setErrorMsg(e.message);
      } finally {
        wake(-1);
      }
    },
    [api, getBaseUrl, handleRulesError, p2pServe, toast, wake]
  );

  const enqueueFiles = useCallback(
    async (rawFiles: File[], forceZip = false) => {
      if (!rawFiles.length) return;
      let list = rawFiles;
      if ((forceZip || cfgRef.current.zip) && list.length > 1) {
        try {
          toast('Menggabungkan file menjadi ZIP…');
          list = [await makeZipFromFiles(list)];
        } catch (err) {
          setErrorMsg(`Gagal membuat ZIP: ${(err as Error).message}`);
        }
      }
      uploadQueueRef.current.push(...list);
      if (!uploadRunningRef.current) {
        uploadRunningRef.current = true;
        while (uploadQueueRef.current.length) {
          const nextFile = uploadQueueRef.current.shift()!;
          await uploadOne(nextFile, false);
        }
        uploadRunningRef.current = false;
      }
    },
    [toast, uploadOne]
  );

  const sendText = useCallback(
    async (value: string): Promise<boolean> => {
      if (!value.trim()) return false;
      const id = `${Date.now().toString(36)}${randomId(4)}`;
      setSendingText(true);
      try {
        const pass = cfgRef.current.pass;
        const room = cfgRef.current.room;
        const myName =
          (cfgRef.current.name || getDefaultDeviceName()).trim() || getDefaultDeviceName();
        const payload: RawSyncItem = pass
          ? {
              kind: 'text',
              enc: 1,
              meta: await encryptMeta({ text: value }, pass, room),
              ts: Date.now(),
              from: myName,
              d: devIdRef.current,
            }
          : {
              kind: 'text',
              text: value,
              ts: Date.now(),
              from: myName,
              d: devIdRef.current,
            };
        await api(`/files/${id}`, 'PUT', payload);
        seenIdsRef.current.add(id);
        setFiles((prev) => ({ ...prev, [id]: payload }));
        toast('Teks terkirim');
        return true;
      } catch (err) {
        const e = err as Error;
        if (e.message === 'RULES') handleRulesError();
        else setErrorMsg(e.message);
        return false;
      } finally {
        setSendingText(false);
      }
    },
    [api, handleRulesError, toast]
  );

  const handleClipboardSend = useCallback(async () => {
    try {
      if (navigator.clipboard && 'read' in navigator.clipboard) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const ext = imgType.split('/')[1] || 'png';
            enqueueFiles([new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imgType })]);
            return;
          }
        }
      }
      const txt = await navigator.clipboard.readText();
      if (!txt.trim()) {
        toast('Clipboard kosong');
        return;
      }
      sendText(txt);
    } catch {
      toast('Izinkan akses clipboard pada browser ini');
    }
  }, [enqueueFiles, sendText, toast]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = Array.from(e.clipboardData?.files || []);
      if (pasted.length) enqueueFiles(pasted);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA';
      if ((e.key === '/' && !inInput) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        if (searchInputRef.current) {
          e.preventDefault();
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
      } else if (e.key === 'Escape') {
        setLocModalId(null);
        setConfirmState(null);
        setShowQrModal(false);
        setShowDownloads(false);
        setShowQuickShare(false);
        setLightbox(null);
      }
    };
    const onWinDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      dragDepthRef.current++;
      setDragging(true);
    };
    const onWinDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
    };
    const onWinDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragging(false);
    };
    const onWinDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragging(false);
      enqueueFiles(Array.from(e.dataTransfer.files));
    };
    document.addEventListener('paste', onPaste);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('dragenter', onWinDragEnter);
    window.addEventListener('dragover', onWinDragOver);
    window.addEventListener('dragleave', onWinDragLeave);
    window.addEventListener('drop', onWinDrop);
    return () => {
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('dragenter', onWinDragEnter);
      window.removeEventListener('dragover', onWinDragOver);
      window.removeEventListener('dragleave', onWinDragLeave);
      window.removeEventListener('drop', onWinDrop);
    };
  }, [enqueueFiles]);

  const deleteItem = useCallback(
    (id: string) => {
      setConfirmState({
        title: 'Hapus kiriman',
        message: 'Hapus kiriman ini dari server secara permanen?',
        confirmLabel: 'Hapus',
        danger: true,
        onConfirm: async () => {
          setConfirmState(null);
          const m = filesRef.current[id];
          try {
            await api(`/files/${id}`, 'DELETE');
            if (!m || m.kind !== 'text') {
              await api(`/chunks/${id}`, 'DELETE');
              api(`/p2p/${id}`, 'DELETE').catch(() => undefined);
            }
            await cacheDeleteBlob(id);
            setFiles((prev) => {
              const copy = { ...prev };
              delete copy[id];
              return copy;
            });
            setPreviews((prev) => {
              if (prev[id]) URL.revokeObjectURL(prev[id].url);
              const copy = { ...prev };
              delete copy[id];
              return copy;
            });
            toast('Kiriman dihapus');
          } catch (err) {
            const e = err as Error;
            setErrorMsg(e.message === 'RULES' ? 'Ditolak Firebase (cek Rules)' : e.message);
          }
        },
      });
    },
    [api, toast]
  );

  const deleteAllItems = useCallback(() => {
    const count = Object.keys(filesRef.current).filter((k) =>
      isItemReady(filesRef.current[k])
    ).length;
    if (!count) {
      toast('Ruang sudah kosong');
      return;
    }
    setConfirmState({
      title: 'Hapus semua kiriman',
      message: `Hapus semua (${count} kiriman) di ruang ini dari server?`,
      confirmLabel: 'Hapus semua',
      danger: true,
      onConfirm: async () => {
        setConfirmState(null);
        try {
          await api('/files', 'DELETE');
          await api('/chunks', 'DELETE');
          api('/p2p', 'DELETE').catch(() => undefined);
          Object.values(previewsRef.current).forEach((p) => URL.revokeObjectURL(p.url));
          setPreviews({});
          setFiles({});
          toast('Semua kiriman dihapus');
        } catch (err) {
          setErrorMsg((err as Error).message);
        }
      },
    });
  }, [api, toast]);

  const isBlurred = useCallback(
    (id: string) => (cfg.blurTxt ? !unblurredSet.has(id) : blurredSet.has(id)),
    [blurredSet, cfg.blurTxt, unblurredSet]
  );

  const toggleBlur = useCallback(
    (id: string) => {
      const currentlyBlurred = cfgRef.current.blurTxt
        ? !unblurredSet.has(id)
        : blurredSet.has(id);
      if (currentlyBlurred) {
        setBlurredSet((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        setUnblurredSet((prev) => new Set(prev).add(id));
      } else {
        setUnblurredSet((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        setBlurredSet((prev) => new Set(prev).add(id));
      }
    },
    [blurredSet, unblurredSet]
  );

  const closePreview = useCallback((id: string) => {
    setPreviews((prev) => {
      if (prev[id]) URL.revokeObjectURL(prev[id].url);
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
  }, []);

  const handleCopied = useCallback((id: string) => {
    setCopiedId(id);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopiedId(null), 1500);
  }, []);

  const handleOpenLightbox = useCallback((url: string, name: string) => {
    setLightbox({ url, name });
  }, []);

  const handleRetryUpload = useCallback(
    (task: UploadTask) => {
      uploadOne(task.file, true, task.id);
    },
    [uploadOne]
  );

  const handleDismissUpload = useCallback(
    (taskId: string) => {
      api(`/chunks/${taskId}`, 'DELETE').catch(() => undefined);
      setUploadTasks((prev) => prev.filter((t) => t.id !== taskId));
    },
    [api]
  );

  const { visibleItems, counts, totalBytes } = useMemo(() => {
    void metaVersion;
    const allIds = Object.keys(files)
      .filter((k) => isItemReady(files[k]))
      .sort((a, b) => files[b].ts - files[a].ts);
    const q = searchQuery.trim().toLowerCase();
    let bytes = 0;
    const nextCounts: FilterCounts = { all: allIds.length, file: 0, image: 0, apk: 0, text: 0 };
    const list: VisibleSyncItem[] = [];

    for (const id of allIds) {
      const raw = files[id];
      const meta = resolveMetaSync(id, raw);
      const isTxt = raw.kind === 'text';
      const isImg = !isTxt && meta.ok && /^image\//.test(meta.type || '');
      const isApkItem = !isTxt && isApkFile(meta);
      if (isTxt) nextCounts.text++;
      else {
        nextCounts.file++;
        if (meta.ok) bytes += meta.size || 0;
        if (isImg) nextCounts.image++;
        if (isApkItem) nextCounts.apk++;
      }

      if (filterMode === 'file' && isTxt) continue;
      if (filterMode === 'image' && !isImg) continue;
      if (filterMode === 'apk' && !isApkItem) continue;
      if (filterMode === 'text' && !isTxt) continue;
      if (q) {
        const hay = [raw.from || '', isTxt ? (meta.ok ? meta.text : '') : meta.ok ? meta.name : '']
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }
      list.push({ id, raw, meta });
    }
    return { visibleItems: list, counts: nextCounts, totalBytes: bytes };
  }, [files, filterMode, metaVersion, resolveMetaSync, searchQuery]);

  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const [data, devs] = await Promise.all([
        api<Record<string, RawSyncItem> | null>('/files'),
        api<Record<string, { name?: string; ts?: number }> | null>('/devices').catch(() => null),
      ]);
      const next = data || {};
      filesRef.current = next;
      setFiles(next);
      handleNewFiles(next, false);
      if (devs) {
        const lim = Date.now() - 10 * 60 * 1000;
        const names = Object.values(devs)
          .filter((d) => d && (d.ts || 0) > lim)
          .map((d) => (d.name || 'Perangkat').trim());
        setActiveDevices(Array.from(new Set(names)));
      }
      setStatusText('Tersinkron');
      setStatusKind('on');
      toast('Daftar diperbarui');
    } catch (err) {
      if ((err as Error).message === 'RULES') handleRulesError();
      else toast(`Gagal memuat ulang: ${(err as Error).message}`);
    } finally {
      setRefreshing(false);
    }
  }, [api, handleNewFiles, handleRulesError, toast]);

  const handleCopyRoomInline = async () => {
    const ok = await copyTextToClipboard(cfg.room);
    if (ok) {
      setRoomCopied(true);
      toast('Kode ruang disalin');
      setTimeout(() => setRoomCopied(false), 1500);
    } else {
      toast('Gagal menyalin kode ruang');
    }
  };

  const savedCount = useMemo(() => Object.keys(dlMap).length, [dlMap]);

  const handleSaveSettings = useCallback(
    (next: SyncConfig) => {
      metaCacheRef.current.clear();
      clearCryptoCache();
      updateConfig(next);
      if (next.url === cfgRef.current.url && next.room === cfgRef.current.room) {
        connect();
      }
    },
    [connect, updateConfig]
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 transition-colors">
      {/* Full-window drag-and-drop overlay */}
      {dragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-sky-600/15 dark:bg-sky-500/20 backdrop-blur-xs pointer-events-none p-6">
          <div className="rounded-3xl border-2 border-dashed border-sky-600 dark:border-sky-400 bg-white/95 dark:bg-slate-900/95 px-10 py-8 text-center shadow-2xl">
            <Upload className="mx-auto h-10 w-10 text-sky-600 dark:text-sky-400 mb-3" />
            <div className="text-lg font-semibold text-slate-900 dark:text-white">
              Lepas file untuk langsung mengirim
            </div>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              File &gt; {formatBytes(MAX_SERVER_FILE_SIZE)} otomatis memakai transfer P2P.
            </p>
          </div>
        </div>
      )}

      {/* Clean 3-zone top bar (48px mobile / 56px desktop) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/92 dark:bg-slate-950/92 backdrop-blur-md">
        <div className="mx-auto flex h-12 md:h-14 max-w-6xl items-center justify-between gap-8 px-4">
          <button
            type="button"
            onClick={() => switchTab('sync')}
            className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            Kirim File
          </button>

          <nav className="relative hidden md:grid grid-cols-3 w-72 text-sm font-medium">
            {(
              [
                { id: 'sync', label: 'Kirim' },
                { id: 'apk', label: 'APK & PC' },
                { id: 'settings', label: 'Pengaturan' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => switchTab(item.id)}
                className={`py-1.5 text-center whitespace-nowrap shrink-0 transition-colors ${
                  tab === item.id
                    ? 'text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-[11px] left-0 h-0.5 w-1/3 rounded-full bg-sky-600 dark:bg-sky-400 kf-nav-spring"
              style={{ transform: `translate3d(${Math.max(0, TAB_ORDER.indexOf(tab)) * 100}%, 0, 0)` }}
            />
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Mode terang' : 'Mode gelap'}
              title={isDark ? 'Mode terang' : 'Mode gelap'}
              className="inline-flex h-9 w-9 md:h-10 md:w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-4 md:py-5 pb-20 md:pb-10">
        {/* Streamlined 2-row room bar (single clean row on desktop) */}
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center justify-between gap-3 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                {cfg.name}
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleCopyRoomInline}
                title="Salin kode ruang"
                className="inline-flex items-center gap-1 font-mono text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0"
              >
                <span>
                  {cfg.room.slice(0, 6)}…{cfg.room.slice(-4)}
                </span>
                {roomCopied ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
              {cfg.pass && (
                <Lock
                  aria-label="Terenkripsi AES-GCM"
                  className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                />
              )}
              {activeDevices.length > 1 && (
                <span className="hidden lg:inline tabular-nums text-slate-500 dark:text-slate-400 truncate">
                  · {activeDevices.length} aktif
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={connect}
              title="Ketuk untuk menyambung ulang"
              className={`sm:hidden inline-flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0 ${
                statusKind === 'on'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : statusKind === 'off'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  statusKind === 'on'
                    ? 'bg-emerald-500'
                    : statusKind === 'off'
                      ? 'bg-red-500'
                      : 'bg-amber-500'
                }`}
              />
              <span>{statusText}</span>
            </button>
          </div>

          <div className="flex items-center gap-3 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setShowQuickShare(true)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[32px] ${
                !isOnline
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'bg-sky-50 text-sky-700 hover:bg-sky-100 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60'
              }`}
            >
              <Share2 className="h-3.5 w-3.5 shrink-0" />
              <span>Quick Share</span>
            </button>
            <button
              type="button"
              onClick={() => setShowDownloads(true)}
              className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0 tabular-nums py-1"
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0" />
              <span>File tersimpan{savedCount > 0 ? ` (${savedCount})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowQrModal(true)}
              className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0 py-1"
            >
              <QrCode className="h-3.5 w-3.5 shrink-0" />
              <span>QR</span>
            </button>
            <button
              type="button"
              onClick={connect}
              title="Ketuk untuk menyambung ulang"
              className={`hidden sm:inline-flex items-center gap-1.5 font-medium transition-opacity hover:opacity-80 whitespace-nowrap shrink-0 pl-1 border-l border-slate-200 dark:border-slate-800 ${
                statusKind === 'on'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : statusKind === 'off'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  statusKind === 'on'
                    ? 'bg-emerald-500'
                    : statusKind === 'off'
                      ? 'bg-red-500'
                      : 'bg-amber-500'
                }`}
              />
              <span>{statusText}</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm text-red-700 dark:text-red-300"
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg('')}
              aria-label="Tutup pesan error"
              className="rounded-lg p-1 hover:bg-red-100 dark:hover:bg-red-900/50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div
          key={tab}
          className={tabDir === 'right' ? 'kf-tab-enter-right' : 'kf-tab-enter-left'}
        >
          {tab === 'sync' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <ComposerPanel
                cfg={cfg}
                sendingText={sendingText}
                onQuickUpdate={quickUpdateConfig}
                onEnqueueFiles={enqueueFiles}
                onSendText={sendText}
                onClipboardSend={handleClipboardSend}
                onOpenQuickShare={() => setShowQuickShare(true)}
                onToast={toast}
              />
              <InboxPanel
                visibleItems={visibleItems}
                counts={counts}
                totalBytes={totalBytes}
                searchQuery={searchQuery}
                filterMode={filterMode}
                refreshing={refreshing}
                uploadTasks={uploadTasks}
                myDevId={devIdRef.current}
                burnEnabled={cfg.burn}
                copiedId={copiedId}
                dlMap={dlMap}
                transfers={transfers}
                previews={previews}
                isBlurred={isBlurred}
                searchInputRef={searchInputRef}
                onSearchChange={setSearchQuery}
                onFilterChange={setFilterMode}
                onRefresh={handleManualRefresh}
                onDeleteAll={deleteAllItems}
                onRetryUpload={handleRetryUpload}
                onDismissUpload={handleDismissUpload}
                onDownload={downloadOrPreview}
                onClosePreview={closePreview}
                onOpenLocation={setLocModalId}
                onOpenLightbox={handleOpenLightbox}
                onDelete={deleteItem}
                onToggleBlur={toggleBlur}
                onCopied={handleCopied}
                onToast={toast}
              />
            </div>
          )}

          {tab !== 'sync' && (
            <Suspense
              fallback={
                <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
                  Memuat…
                </div>
              }
            >
              {tab === 'apk' && (
                <ApkCenterView
                  cfg={cfg}
                  onSavedDownload={saveDownloadRecord}
                  onOpenLocation={setLocModalId}
                  onToast={toast}
                />
              )}
              {tab === 'settings' && (
                <SettingsView
                  cfg={cfg}
                  onSave={handleSaveSettings}
                  onQuickUpdate={quickUpdateConfig}
                  onToast={toast}
                  onError={setErrorMsg}
                />
              )}
            </Suspense>
          )}
        </div>
      </main>

      {/* Mobile bottom navigation with gliding active indicator */}
      <nav
        aria-label="Navigasi utama"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md md:hidden pb-safe"
      >
        <div className="relative grid grid-cols-3 h-14">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 h-full w-1/3 flex justify-center kf-nav-spring"
            style={{ transform: `translate3d(${Math.max(0, TAB_ORDER.indexOf(tab)) * 100}%, 0, 0)` }}
          >
            <span className="h-[3px] w-12 rounded-b-full bg-sky-600 dark:bg-sky-400" />
          </div>
          {(
            [
              { id: 'sync', label: 'Kirim', Icon: ArrowLeftRight },
              { id: 'apk', label: 'APK & PC', Icon: Smartphone },
              { id: 'settings', label: 'Pengaturan', Icon: Settings },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => switchTab(id)}
                className={`relative z-10 flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold active:scale-95 transition-[color,transform] duration-200 ${
                  active
                    ? 'text-sky-600 dark:text-sky-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span
                  className={`inline-flex h-6 w-10 items-center justify-center rounded-full transition-colors duration-200 ${
                    active ? 'bg-sky-100/80 dark:bg-sky-950/70' : 'bg-transparent'
                  }`}
                >
                  <Icon
                    className={`h-[18px] w-[18px] kf-nav-spring ${
                      active ? '-translate-y-[0.5px] scale-105' : 'scale-100'
                    }`}
                  />
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Toast notification */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 md:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] rounded-xl bg-slate-900 dark:bg-slate-800 px-4 py-2.5 text-sm font-medium text-white shadow-xl border border-slate-700/60"
        >
          {toastMsg}
        </div>
      )}

      {/* Image Lightbox */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.name}
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
        >
          <div className="mb-3 flex w-full max-w-4xl items-center justify-between gap-3 text-white">
            <span className="truncate text-sm font-medium">{lightbox.name}</span>
            <button
              type="button"
              onClick={() => setLightbox(null)}
              aria-label="Tutup gambar"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 transition-colors shrink-0"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <img
            src={lightbox.url}
            alt={lightbox.name}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-full rounded-xl object-contain"
          />
        </div>
      )}

      <OfflineBanner onOpenQuickShare={() => setShowQuickShare(true)} />

      <QrPairModal
        open={showQrModal}
        cfg={cfg}
        onClose={() => setShowQrModal(false)}
        onToast={toast}
      />

      <FileLocationModal
        id={locModalId}
        record={locModalId ? dlMap[locModalId] || null : null}
        onClose={() => setLocModalId(null)}
        onUpdateRecord={saveDownloadRecord}
        onToast={toast}
      />

      <DownloadsModal
        open={showDownloads}
        dlMap={dlMap}
        onClose={() => setShowDownloads(false)}
        onInspect={setLocModalId}
        onClearHistory={() => {
          setDlMap({});
          lsSet('kf_dl', '{}');
          toast('Riwayat unduhan dibersihkan');
        }}
        onToast={toast}
      />

      <QuickShareModal
        open={showQuickShare}
        isOnline={isOnline}
        dlMap={dlMap}
        onClose={() => setShowQuickShare(false)}
        onSavedDownload={saveDownloadRecord}
        onOpenLocation={setLocModalId}
        onToast={toast}
      />

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        confirmLabel={confirmState?.confirmLabel}
        cancelLabel={confirmState?.cancelLabel}
        danger={confirmState?.danger}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
