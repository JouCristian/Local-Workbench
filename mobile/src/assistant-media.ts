const DB_NAME = 'workbench-assistant-media';
const STORE_NAME = 'images';
const MAX_IMAGES = 120;

type StoredImageRecord = {
  key: string;
  threadId: string;
  name: string;
  thumbBytes: ArrayBuffer;
  thumbType: string;
  previewBytes: ArrayBuffer;
  previewType: string;
  createdAt: number;
};

const thumbUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase> | null = null;

function openMediaDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('byThread', 'threadId', { unique: false });
        store.createIndex('byCreated', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open media DB'));
    };
  });
  return dbPromise;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), mime, quality));
}

async function renderImageBlobs(file: File): Promise<{ thumbBlob: Blob; previewBlob: Blob } | null> {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    await img.decode();
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return null;

    // 1. Center-cropped square 180x180 thumbnail for crisp 2x/3x chat tiles.
    const side = Math.min(w, h);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 180;
    thumbCanvas.height = 180;
    const tCtx = thumbCanvas.getContext('2d');
    if (!tCtx) return null;
    tCtx.fillStyle = '#000';
    tCtx.fillRect(0, 0, 180, 180);
    tCtx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 180, 180);
    const thumbBlob =
      (await canvasToBlob(thumbCanvas, 'image/jpeg', 0.82)) ??
      (await canvasToBlob(thumbCanvas, 'image/png', 0.82));
    if (!thumbBlob) return null;

    // 2. Aspect-preserved max 1440px preview for full-screen tap-to-expand.
    const scale = Math.min(1, 1440 / Math.max(w, h));
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));
    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = pw;
    previewCanvas.height = ph;
    const pCtx = previewCanvas.getContext('2d');
    if (!pCtx) return { thumbBlob, previewBlob: thumbBlob };
    pCtx.fillStyle = '#000';
    pCtx.fillRect(0, 0, pw, ph);
    pCtx.drawImage(img, 0, 0, pw, ph);
    const previewBlob = (await canvasToBlob(previewCanvas, 'image/jpeg', 0.86)) ?? thumbBlob;
    return { thumbBlob, previewBlob };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(src);
  }
}

async function pruneOldImages(db: IDBDatabase) {
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const index = tx.objectStore(STORE_NAME).index('byCreated');
      const countReq = index.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - MAX_IMAGES;
        if (excess <= 0) return;
        let removed = 0;
        const cursorReq = index.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || removed >= excess) return;
          const rec = cursor.value as StoredImageRecord;
          const cached = thumbUrlCache.get(rec.key);
          if (cached) {
            URL.revokeObjectURL(cached);
            thumbUrlCache.delete(rec.key);
          }
          cursor.delete();
          removed++;
          cursor.continue();
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function getCachedAssistantThumb(key: string): string | undefined {
  return thumbUrlCache.get(key);
}

export async function saveAssistantImage(
  key: string,
  threadId: string,
  name: string,
  file: File,
): Promise<string | null> {
  const blobs = await renderImageBlobs(file);
  if (!blobs) return null;
  const thumbUrl = URL.createObjectURL(blobs.thumbBlob);
  const existing = thumbUrlCache.get(key);
  if (existing) URL.revokeObjectURL(existing);
  thumbUrlCache.set(key, thumbUrl);
  try {
    const [thumbBytes, previewBytes] = await Promise.all([
      blobs.thumbBlob.arrayBuffer(),
      blobs.previewBlob.arrayBuffer(),
    ]);
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const record: StoredImageRecord = {
        key,
        threadId,
        name,
        thumbBytes,
        thumbType: blobs.thumbBlob.type || 'image/jpeg',
        previewBytes,
        previewType: blobs.previewBlob.type || 'image/jpeg',
        createdAt: Date.now(),
      };
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    void pruneOldImages(db);
  } catch {
    // Even if IndexedDB is blocked in private mode, keep in-memory thumb URL working.
  }
  return thumbUrl;
}

export async function loadAssistantImageThumb(key: string): Promise<string | null> {
  const cached = thumbUrlCache.get(key);
  if (cached) return cached;
  try {
    const db = await openMediaDb();
    const record = await new Promise<StoredImageRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as StoredImageRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!record?.thumbBytes) return null;
    const blob = new Blob([record.thumbBytes], { type: record.thumbType || 'image/jpeg' });
    const url = URL.createObjectURL(blob);
    thumbUrlCache.set(key, url);
    return url;
  } catch {
    return null;
  }
}

export async function loadAssistantImagePreview(
  key: string,
): Promise<{ url: string; name: string } | null> {
  try {
    const db = await openMediaDb();
    const record = await new Promise<StoredImageRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as StoredImageRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    const bytes = record?.previewBytes ?? record?.thumbBytes;
    if (!bytes) return null;
    const blob = new Blob([bytes], {
      type: record?.previewType || record?.thumbType || 'image/jpeg',
    });
    return { url: URL.createObjectURL(blob), name: record?.name ?? '' };
  } catch {
    return null;
  }
}

export async function deleteAssistantThreadMedia(threadId: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const index = tx.objectStore(STORE_NAME).index('byThread');
      const req = index.openCursor(IDBKeyRange.only(threadId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const rec = cursor.value as StoredImageRecord;
        const cached = thumbUrlCache.get(rec.key);
        if (cached) {
          URL.revokeObjectURL(cached);
          thumbUrlCache.delete(rec.key);
        }
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Ignore IndexedDB cleanup errors.
  }
}
