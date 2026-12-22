import { ResolvedMeta } from '../types';

export const lsGet = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const lsSet = (key: string, value: string): void => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
};

export const randomId = (length: number): string => {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) {
    out += alphabet[b % alphabet.length];
  }
  return out;
};

export const formatBytes = (n: number): string => {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
};

export const formatSpeed = (t0: number, bytes: number, total: number): string => {
  const sec = (Date.now() - t0) / 1000;
  if (sec < 1 || !bytes) return '';
  const rate = bytes / sec;
  const eta = total > bytes ? ` · ±${Math.ceil((total - bytes) / rate)} dtk` : '';
  return ` · ${formatBytes(rate)}/dtk${eta}`;
};

export const formatRelativeTime = (ts: number): string => {
  const diff = Math.max(0, Date.now() - ts);
  const sec = Math.floor(diff / 1000);
  if (sec < 45) return 'Baru saja';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} mnt lalu`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} jam lalu`;
  return new Date(ts).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
};

export const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      resolve(res.split(',')[1] || '');
    };
    reader.onerror = () => reject(reader.error || new Error('Gagal membaca file'));
    reader.readAsDataURL(blob);
  });

export const uint8ToBase64 = (u8: Uint8Array): string => {
  let bin = '';
  const step = 8192;
  for (let i = 0; i < u8.length; i += step) {
    bin += String.fromCharCode(...u8.subarray(i, i + step));
  }
  return btoa(bin);
};

export const base64ToUint8 = (b64: string): Uint8Array => {
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
};

export const readUint8 = (blob: Blob): Promise<Uint8Array> =>
  blob.arrayBuffer
    ? blob.arrayBuffer().then((ab) => new Uint8Array(ab))
    : new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = () => reject(reader.error || new Error('Gagal membaca data'));
        reader.readAsArrayBuffer(blob);
      });

export const sha256Hex = async (blob: Blob): Promise<string> => {
  const ab = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', ab);
  return Array.from(new Uint8Array(digest))
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
};

export async function retryAsync<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const e = err as Error;
      if (e.name === 'AbortError' || e.message === 'RULES' || i >= maxAttempts - 1) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600 * 2 ** i));
    }
  }
}

export const isHttpUrl = (value: string): boolean => {
  try {
    const u = new URL((value || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
};

export const isSafeImageDataUrl = (value?: string): boolean =>
  typeof value === 'string' && /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value);

export const isApkFile = (meta: Pick<ResolvedMeta, 'ok' | 'name' | 'type'> | null | undefined): boolean =>
  Boolean(
    meta &&
      meta.ok &&
      (/\.apk$/i.test(meta.name || '') ||
        meta.type === 'application/vnd.android.package-archive')
  );

export type PreviewKind = '' | 'image' | 'video' | 'audio' | 'pdf' | 'text';

export const getPreviewKind = (meta: ResolvedMeta | null | undefined): PreviewKind => {
  if (!meta || !meta.ok) return '';
  const t = meta.type || '';
  const n = meta.name || '';
  if (/^(image|video|audio)\//.test(t)) return t.split('/')[0] as PreviewKind;
  if (t === 'application/pdf' || /\.pdf$/i.test(n)) return 'pdf';
  if (
    /^text\//.test(t) ||
    /json|xml|csv|javascript/.test(t) ||
    /\.(txt|md|csv|json|xml|log|js|ts|tsx|jsx|css|html?|ini|ya?ml|sql|py|java|kt)$/i.test(n)
  ) {
    return 'text';
  }
  return '';
};

export const copyTextToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
};

export const getDefaultDeviceName = (): string =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? 'HP' : 'PC';

export const getPlatform = (): 'android' | 'ios' | 'desktop' => {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'desktop';
};

export async function compressImageIfNeeded(file: File, enabled: boolean): Promise<File> {
  if (!enabled || !/^image\/(jpeg|png|webp)$/i.test(file.type || '')) return file;
  let url: string | null = null;
  try {
    url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url!;
    });
    const MAXD = 1600;
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (w > MAXD || h > MAXD) {
      if (w >= h) {
        h = Math.round((h * MAXD) / w);
        w = MAXD;
      } else {
        w = Math.round((w * MAXD) / h);
        h = MAXD;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.82)
    );
    if (!blob || blob.size >= file.size) return file;
    const name = (file.name || 'gambar.jpg').replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  } catch {
    return file;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

export async function createThumbnail(file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type || '')) return '';
  let url: string | null = null;
  try {
    url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url!;
    });
    const scale = Math.min(1, 96 / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.6);
  } catch {
    return '';
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

// CRC32 + Uncompressed ZIP builder (used for multi-file ZIP upload & Android APK project generator)
const crcTable = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

const crc32 = (u: Uint8Array): number => {
  let c = -1;
  for (let i = 0; i < u.length; i++) {
    c = crcTable[(c ^ u[i]) & 255] ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
};

const leBytes = (...pairs: Array<[number, number]>): Uint8Array => {
  const out: number[] = [];
  for (const [val, len] of pairs) {
    for (let i = 0; i < len; i++) {
      out.push((val >>> (8 * i)) & 255);
    }
  }
  return new Uint8Array(out);
};

export interface ZipEntry {
  path: string;
  data: Uint8Array | string;
}

export function buildZipBlob(entries: ZipEntry[]): Blob {
  const te = new TextEncoder();
  const parts: Uint8Array[] = [];
  const cd: Uint8Array[] = [];
  const d = new Date();
  let off = 0;
  const dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const tm = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);

  for (const entry of entries) {
    const nm = te.encode(entry.path.replace(/^\/+/, ''));
    const u = typeof entry.data === 'string' ? te.encode(entry.data) : entry.data;
    const c = crc32(u);
    const lh = leBytes(
      [0x04034b50, 4],
      [20, 2],
      [0x800, 2],
      [0, 2],
      [tm, 2],
      [dt, 2],
      [c, 4],
      [u.length, 4],
      [u.length, 4],
      [nm.length, 2],
      [0, 2]
    );
    parts.push(lh, nm, u);
    cd.push(
      leBytes(
        [0x02014b50, 4],
        [20, 2],
        [20, 2],
        [0x800, 2],
        [0, 2],
        [tm, 2],
        [dt, 2],
        [c, 4],
        [u.length, 4],
        [u.length, 4],
        [nm.length, 2],
        [0, 2],
        [0, 2],
        [0, 2],
        [0, 2],
        [0, 4],
        [off, 4]
      ),
      nm
    );
    off += lh.length + nm.length + u.length;
  }

  const cs = cd.reduce((sum, x) => sum + x.length, 0);
  const eocd = leBytes(
    [0x06054b50, 4],
    [0, 2],
    [0, 2],
    [entries.length, 2],
    [entries.length, 2],
    [cs, 4],
    [off, 4],
    [0, 2]
  );

  return new Blob([...parts, ...cd, eocd] as BlobPart[], { type: 'application/zip' });
}

export async function makeZipFromFiles(files: File[]): Promise<File> {
  const entries: ZipEntry[] = [];
  for (const f of files) {
    entries.push({
      path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
      data: await readUint8(f),
    });
  }
  const blob = buildZipBlob(entries);
  return new File([blob], `kirim-${Date.now().toString(36)}.zip`, { type: 'application/zip' });
}

// QR Code Encoder (v1–v6, ECC level L)
export function qrMatrix(text: string): boolean[][] | null {
  const d = new TextEncoder().encode(text);
  const V: Array<[number, number, number, number]> = [
    [0, 0, 0, 0],
    [1, 19, 7, 1],
    [2, 34, 10, 1],
    [3, 55, 15, 1],
    [4, 80, 20, 1],
    [5, 108, 26, 1],
    [6, 136, 18, 2],
  ];
  let v = 0;
  for (let i = 1; i <= 6; i++) {
    if (d.length + 2 <= V[i][1]) {
      v = i;
      break;
    }
  }
  if (!v) return null;
  const [, cap, ecl, nb] = V[v];
  const sz = 17 + 4 * v;
  const bits: number[] = [];
  const put = (x: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1);
  };
  put(4, 4);
  put(d.length, 8);
  d.forEach((b) => put(b, 8));
  for (let i = 0; i < 4 && bits.length < cap * 8; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const cw: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    cw.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  }
  for (let p = 0xec; cw.length < cap; p ^= 0xec ^ 0x11) cw.push(p);
  const mul = (x: number, y: number) => {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  };
  const dv = Array<number>(ecl - 1).fill(0).concat([1]);
  let r = 1;
  for (let i = 0; i < ecl; i++) {
    for (let j = 0; j < dv.length; j++) {
      dv[j] = mul(dv[j], r);
      if (j + 1 < dv.length) dv[j] ^= dv[j + 1];
    }
    r = mul(r, 2);
  }
  const per = cap / nb;
  const blocks: number[][] = [];
  const ecs: number[][] = [];
  for (let b = 0; b < nb; b++) {
    const k = cw.slice(b * per, (b + 1) * per);
    blocks.push(k);
    const e = Array<number>(ecl).fill(0);
    for (const x of k) {
      const f = x ^ (e.shift() || 0);
      e.push(0);
      for (let i = 0; i < ecl; i++) e[i] ^= mul(dv[i], f);
    }
    ecs.push(e);
  }
  const all: number[] = [];
  for (let i = 0; i < per; i++) blocks.forEach((b) => all.push(b[i]));
  for (let i = 0; i < ecl; i++) ecs.forEach((e) => all.push(e[i]));
  const m = Array.from({ length: sz }, () => Array<boolean>(sz).fill(false));
  const fn = Array.from({ length: sz }, () => Array<boolean>(sz).fill(false));
  const set = (x: number, y: number, k: boolean) => {
    if (x >= 0 && y >= 0 && x < sz && y < sz) {
      m[y][x] = k;
      fn[y][x] = true;
    }
  };
  for (let i = 0; i < sz; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [sz - 4, 3],
    [3, sz - 4],
  ]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const q = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, q !== 2 && q !== 4);
      }
    }
  }
  if (v >= 2) {
    const p = [0, 0, 18, 22, 26, 30, 34][v];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        set(p + dx, p + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  const F = 0x77c4;
  const bt = (i: number) => ((F >> i) & 1) === 1;
  for (let i = 0; i < 6; i++) set(8, i, bt(i));
  set(8, 7, bt(6));
  set(8, 8, bt(7));
  set(7, 8, bt(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bt(i));
  for (let i = 0; i < 8; i++) set(sz - 1 - i, 8, bt(i));
  for (let i = 8; i < 15; i++) set(8, sz - 15 + i, bt(i));
  set(8, sz - 8, true);
  let idx = 0;
  for (let right = sz - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vt = 0; vt < sz; vt++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const up = ((right + 1) & 2) === 0;
        const y = up ? sz - 1 - vt : vt;
        if (!fn[y][x] && idx < all.length * 8) {
          m[y][x] = ((all[idx >> 3] >> (7 - (idx & 7))) & 1) === 1;
          idx++;
        }
      }
    }
  }
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      if (!fn[y][x] && (x + y) % 2 === 0) m[y][x] = !m[y][x];
    }
  }
  return m;
}

export function drawQrCanvas(canvas: HTMLCanvasElement, text: string): boolean {
  const m = qrMatrix(text);
  if (!m) return false;
  const s = 6;
  const q = 3;
  const n = m.length + q * 2;
  canvas.width = canvas.height = n * s;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, n * s, n * s);
  ctx.fillStyle = '#0f172a';
  m.forEach((row, y) =>
    row.forEach((on, x) => {
      if (on) ctx.fillRect((x + q) * s, (y + q) * s, s, s);
    })
  );
  return true;
}

export function triggerAnchorDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Longer timeout so mobile browsers/WebViews finish initiating download before revoke
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
