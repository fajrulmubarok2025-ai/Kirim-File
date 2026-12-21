import { RawSyncItem, ResolvedMeta } from '../types';
import { base64ToUint8, blobToBase64 } from './utils';

export const isCryptoSupported = (): boolean =>
  typeof window !== 'undefined' && Boolean(window.crypto && window.crypto.subtle);

let cachedKey: { key: CryptoKey | null; sig: string } = { key: null, sig: '' };

export const clearCryptoCache = (): void => {
  cachedKey = { key: null, sig: '' };
};

export async function deriveRoomKey(pass: string, room: string): Promise<CryptoKey | null> {
  if (!pass) return null;
  if (!isCryptoSupported()) {
    throw new Error('Enkripsi Web Crypto tidak didukung browser/WebView ini');
  }
  const sig = `${pass}\0${room}`;
  if (cachedKey.sig === sig && cachedKey.key) return cachedKey.key;
  const te = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', te.encode(pass), 'PBKDF2', false, [
    'deriveKey',
  ]);
  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: te.encode(`kf2:${room}`),
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  cachedKey = { key, sig };
  return key;
}

export async function encryptBytes(
  u8: Uint8Array,
  pass: string,
  room: string
): Promise<Uint8Array> {
  const key = await deriveRoomKey(pass, room);
  if (!key) return u8;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, u8 as BufferSource)
  );
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return out;
}

export async function decryptBytes(
  u8: Uint8Array,
  pass: string,
  room: string
): Promise<Uint8Array> {
  const key = await deriveRoomKey(pass, room);
  if (!key) throw new Error('Isi kata sandi ruang di Pengaturan');
  if (u8.length < 13) throw new Error('Data terenkripsi rusak');
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: u8.subarray(0, 12) as BufferSource },
        key,
        u8.subarray(12) as BufferSource
      )
    );
  } catch {
    throw new Error('Kata sandi salah');
  }
}

export async function encryptMeta(
  obj: Record<string, unknown>,
  pass: string,
  room: string
): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(obj));
  const enc = await encryptBytes(raw, pass, room);
  return blobToBase64(new Blob([enc as BlobPart]));
}

export async function decryptMeta(
  b64: string,
  pass: string,
  room: string
): Promise<Partial<ResolvedMeta>> {
  const dec = await decryptBytes(base64ToUint8(b64), pass, room);
  return JSON.parse(new TextDecoder().decode(dec)) as Partial<ResolvedMeta>;
}

export const toResolvedMeta = (d: Partial<ResolvedMeta> | RawSyncItem): ResolvedMeta => ({
  ok: true,
  name: typeof d.name === 'string' && d.name ? d.name : 'file',
  type: typeof d.type === 'string' && d.type ? d.type : 'application/octet-stream',
  size: typeof d.size === 'number' ? d.size : 0,
  text: typeof d.text === 'string' ? d.text : '',
  th: typeof d.th === 'string' ? d.th : '',
  h: typeof d.h === 'string' ? d.h : '',
});
