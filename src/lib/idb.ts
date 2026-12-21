// IndexedDB cache so downloaded files & APKs can be reopened, shared, or installed
// immediately without re-downloading from Firebase Realtime Database.

const DB_NAME = 'kirim_file_cache_v1';
const STORE_NAME = 'blobs';
const MAX_ENTRIES = 25;

interface CachedEntry {
  id: string;
  name: string;
  mime: string;
  size: number;
  ts: number;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Gagal membuka cache'));
  });
}

export async function cacheSaveBlob(
  id: string,
  name: string,
  mime: string,
  blob: Blob
): Promise<boolean> {
  // Skip caching extremely huge blobs (> 60 MB) to protect mobile storage quota
  if (blob.size > 60 * 1024 * 1024) return false;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const entry: CachedEntry = {
        id,
        name,
        mime: mime || blob.type || 'application/octet-stream',
        size: blob.size,
        ts: Date.now(),
        blob,
      };
      store.put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    // Prune oldest items beyond MAX_ENTRIES
    const all = await new Promise<Array<{ id: string; ts: number }>>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () =>
        resolve(
          ((req.result || []) as CachedEntry[]).map((e) => ({ id: e.id, ts: e.ts }))
        );
      req.onerror = () => resolve([]);
    });
    if (all.length > MAX_ENTRIES) {
      const toRemove = all.sort((a, b) => b.ts - a.ts).slice(MAX_ENTRIES);
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        toRemove.forEach((x) => store.delete(x.id));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function cacheGetBlob(id: string): Promise<CachedEntry | null> {
  try {
    const db = await openDb();
    const res = await new Promise<CachedEntry | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as CachedEntry) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export async function cacheDeleteBlob(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function cacheClearAll(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore
  }
}
