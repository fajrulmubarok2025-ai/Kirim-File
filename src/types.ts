export interface SyncConfig {
  url: string;
  room: string;
  auto: boolean;
  cmp: boolean;
  zip: boolean;
  p2p: boolean;
  burn: boolean;
  blurTxt: boolean;
  name: string;
  pass: string;
  theme: '' | 'light' | 'dark';
}

export type ItemKind = 'file' | 'text' | 'p2p';

export interface RawSyncItem {
  kind?: ItemKind;
  enc?: number;
  meta?: string;
  name?: string;
  type?: string;
  size?: number;
  text?: string;
  th?: string;
  h?: string;
  n?: number;
  ts: number;
  from?: string;
  d?: string;
  [key: string]: unknown;
}

export interface ResolvedMeta {
  ok: boolean;
  name: string;
  type: string;
  size: number;
  text: string;
  th: string;
  h: string;
  msg?: string;
}

export interface DownloadRecord {
  n: string;
  s: number;
  t: number;
  mime?: string;
  uri?: string;
  path?: string;
  cached?: boolean;
  source?: 'native' | 'fsa' | 'browser';
  platform?: 'android' | 'ios' | 'desktop';
}

export interface UploadTask {
  id: string;
  file: File;
  name: string;
  size: number;
  type: string;
  progress: number;
  statusText: string;
  failed: boolean;
  error?: string;
  cancelled?: boolean;
  controller?: AbortController;
}

export interface TransferState {
  progress: number;
  statusText: string;
  controller: AbortController;
}

export type SyncStatusKind = 'wait' | 'on' | 'off';

export interface KirimNativeBridge {
  // v4 chunked bridge (prevents OutOfMemoryError for large APKs)
  beginSave?: (id: string, fileName: string, mimeType: string) => boolean | string;
  appendChunk?: (id: string, base64Chunk: string) => boolean;
  finishSave?: (id: string, openInstaller: boolean) => string;
  finishShare?: (id: string, title: string) => string;
  abortSave?: (id: string) => void;
  // v4 direct helpers
  saveFile?: (fileName: string, base64Data: string, mimeType: string) => string;
  shareSavedUri?: (uri: string, mimeType: string, title: string) => boolean;
  shareText?: (text: string, title: string) => boolean;
  installSavedUri?: (uri: string) => boolean | string;
  openFile?: (uri: string, mimeType: string) => boolean | string;
  openDownloads?: () => boolean;
  fileExists?: (uri: string) => boolean;
  setKeepScreenOn?: (enabled: boolean) => void;
  canInstallPackages?: () => boolean;
  openInstallSettings?: () => boolean;
  getAppInfo?: () => string;
  // legacy v3 bridge
  installApk?: (fileName: string, base64Data: string) => void;
  [key: string]: unknown;
}

declare global {
  interface Window {
    KirimNative?: KirimNativeBridge;
    AndroidAPI?: Record<string, unknown>;
    Android?: Record<string, unknown>;
    Capacitor?: Record<string, unknown>;
    showSaveFilePicker?: (options?: {
      suggestedName?: string;
      types?: Array<{ description?: string; accept: Record<string, string[]> }>;
    }) => Promise<{
      name: string;
      createWritable: () => Promise<{
        write: (data: Blob) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  }
}

export const DEFAULT_URL =
  'https://kirim-file-c6594-default-rtdb.asia-southeast1.firebasedatabase.app';
export const DEFAULT_ROOM = '9ve4qw4guhqbwgrgap';
export const TTL_HOURS = 24;
export const CHUNK_SIZE = 200 * 1024;
export const MAX_SERVER_FILE_SIZE = 25 * 1024 * 1024;
export const INTENT_VIEW_DOWNLOADS =
  'intent:#Intent;action=android.intent.action.VIEW_DOWNLOADS;end';
