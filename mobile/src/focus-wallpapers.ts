export type Mode = 'dark' | 'light';
export type Wallpaper = {
  id: string;
  mode: Mode;
  name: string;
  preview?: string;
  url: string | null;
  textTheme: Mode;
  fallbackGradient: string;
};
const mist = (position: string, amount: number) =>
  'radial-gradient(ellipse at ' +
  position +
  ',color-mix(in oklab,var(--accent) ' +
  amount +
  '%,transparent),transparent 76%)';
const gradients: Wallpaper[] = [
  {
    id: 'dawn',
    name: '晨雾',
    mode: 'light',
    url: null,
    textTheme: 'dark',
    fallbackGradient:
      mist('16% 8%', 46) +
      ',radial-gradient(ellipse at 84% 62%,oklch(86% .08 350),transparent 70%),linear-gradient(165deg,oklch(96% .03 245),oklch(88% .06 285) 55%,oklch(59% .08 255))',
  },
  {
    id: 'tide',
    name: '浅湾',
    mode: 'light',
    url: null,
    textTheme: 'dark',
    fallbackGradient:
      mist('80% 2%', 55) +
      ',linear-gradient(148deg,oklch(94% .06 185),oklch(93% .04 100) 58%,oklch(56% .09 205))',
  },
  {
    id: 'twilight',
    name: '暮光',
    mode: 'dark',
    url: null,
    textTheme: 'light',
    fallbackGradient:
      mist('20% 15%', 56) +
      ',radial-gradient(ellipse at 96% 60%,oklch(53% .11 348),transparent 65%),linear-gradient(160deg,oklch(40% .09 265),oklch(28% .08 298) 65%,oklch(15% .04 254))',
  },
  {
    id: 'night',
    name: '极夜',
    mode: 'dark',
    url: null,
    textTheme: 'light',
    fallbackGradient:
      mist('86% 72%', 40) +
      ',radial-gradient(ellipse at 18% 8%,oklch(49% .1 194),transparent 66%),linear-gradient(155deg,oklch(23% .05 210),oklch(13% .04 266))',
  },
];
const artwork: [string, string, Mode, Mode][] = [
  ['1-8f5fa31f.webp', '松间白屋', 'light', 'light'],
  ['2-14a59633.webp', '星松', 'dark', 'light'],
  ['3-b002cc2b.webp', '湖畔', 'light', 'light'],
  ['4-6f878ff7.webp', '海角', 'light', 'dark'],
  ['5-cb4ec86c.webp', '金秋', 'light', 'dark'],
  ['6-700ac17b.webp', '深海', 'dark', 'light'],
  ['7-318c35c3.webp', '营火', 'dark', 'light'],
  ['8-82bbf34c.webp', '月湾', 'dark', 'light'],
  ['9-1f154a0b.webp', '赤霞', 'dark', 'light'],
  ['10-09e9383b.webp', '浅湾', 'light', 'dark'],
  ['11-10d81d0e.webp', '天光', 'light', 'dark'],
  ['12-d7a2ac66.webp', '云岛', 'light', 'dark'],
  ['13-be293c2d.webp', '暮光', 'dark', 'light'],
  ['14-5adcaf07.webp', '雪峰', 'light', 'dark'],
  ['15-141ba105.webp', '牧场', 'light', 'light'],
  ['16-3afe93b4.webp', '潮声', 'light', 'light'],
  ['17-fa9ee813.webp', '静滩', 'dark', 'light'],
  ['18-e1d45e19.webp', '蓝洞', 'dark', 'light'],
  ['19-a8b197f9.webp', '寒夜', 'dark', 'light'],
  ['20-8b93ae19.webp', '晨雾', 'light', 'dark'],
  ['21-0ae8848f.webp', '浮光', 'dark', 'light'],
  ['22-4d538bcb.webp', '碧海', 'light', 'light'],
  ['23-eac99956.webp', '海窗', 'dark', 'light'],
  ['24-31d5268a.webp', '极夜', 'dark', 'light'],
  ['25-17153f92.webp', '古城', 'dark', 'light'],
  ['26-b578c4d3.webp', '暮港', 'dark', 'light'],
  ['27-a0601169.webp', '晚风', 'light', 'dark'],
];
export const wallpapers: Wallpaper[] = artwork.map(([file, name, mode, textTheme]) => {
  const preset = gradients.find((g) => g.name === name);
  const folder = '/wallpapers/' + mode + '/';
  return {
    id: preset?.id ?? 'wall-' + file.split('-')[0],
    name,
    mode,
    textTheme,
    url: folder + file,
    preview: folder + 'sm-' + file,
    fallbackGradient: (preset ?? gradients.find((g) => g.mode === mode)!).fallbackGradient,
  };
});
export function choose(mode: Mode, previous?: string) {
  const group = wallpapers.filter((w) => w.mode === mode);
  const pool = group.length > 1 ? group.filter((w) => w.id !== previous) : group;
  return pool[Math.floor(Math.random() * pool.length)];
}
const cacheName = 'wb-focus-v1';
export async function cachedImage(url: string) {
  if (!('caches' in window)) return fetch(url);
  const cache = await caches.open(cacheName);
  const hit = await cache.match(url);
  if (hit) return hit;
  const res = await fetch(url);
  if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw Error();
  await cache.put(url, res.clone());
  return res;
}

// Persistent in-memory decoded preview cache so the wallpaper picker renders instantaneously
// without refetching or re-decoding every time the sheet opens.
const previewUrls = new Map<string, string>();
const previewInflight = new Map<string, Promise<string | undefined>>();
const decodedPreviews = new Set<HTMLImageElement>();
const previewBus = new EventTarget();

async function warmPreview(url: string): Promise<string | undefined> {
  const ready = previewUrls.get(url);
  if (ready) return ready;
  const pending = previewInflight.get(url);
  if (pending) return pending;
  const task = (async () => {
    try {
      const blob = await (await cachedImage(url)).blob();
      const objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.decoding = 'async';
      img.src = objectUrl;
      await img.decode().catch(() => {});
      previewUrls.set(url, objectUrl);
      decodedPreviews.add(img);
      previewBus.dispatchEvent(new Event('ready'));
      return objectUrl;
    } catch {
      return undefined;
    } finally {
      previewInflight.delete(url);
    }
  })();
  previewInflight.set(url, task);
  return task;
}

export function getPreviewUrl(url?: string | null) {
  if (!url) return undefined;
  const ready = previewUrls.get(url);
  if (ready) return ready;
  void warmPreview(url);
  return url;
}

export function isPreviewReady(url?: string | null) {
  return Boolean(url && previewUrls.has(url));
}

export function subscribePreviews(listener: () => void) {
  previewBus.addEventListener('ready', listener);
  return () => previewBus.removeEventListener('ready', listener);
}

// Sample the average color of the top edge of an image so iOS status bar / system chrome
// blends seamlessly with the wallpaper even when a WebView cannot draw behind the status bar.
export function sampleTopColor(img: HTMLImageElement): string | undefined {
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 4;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, w, Math.max(1, Math.round(h * 0.08)), 0, 0, 16, 4);
    const data = ctx.getImageData(0, 0, 16, 4).data;
    let r = 0,
      g = 0,
      b = 0;
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
    const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
    return '#' + hex(r) + hex(g) + hex(b);
  } catch {
    return undefined;
  }
}

// Small LRU memory cache for active full-resolution wallpapers so opening or restoring
// focus mode renders the wallpaper immediately on frame 0 without flashing the fallback.
export type FullImage = { id: string; url: string; ink: Mode; topColor?: string };
const fullCache = new Map<string, FullImage>();
const fullInflight = new Map<string, Promise<FullImage | undefined>>();
const MAX_FULL_CACHE = 6;

export function getCachedFull(id: string) {
  const hit = fullCache.get(id);
  if (!hit) return undefined;
  fullCache.delete(id);
  fullCache.set(id, hit);
  return hit;
}

export async function loadFullWallpaper(wall: Wallpaper): Promise<FullImage | undefined> {
  if (!wall.url) return undefined;
  const hit = getCachedFull(wall.id);
  if (hit) return hit;
  const pending = fullInflight.get(wall.id);
  if (pending) return pending;
  const task = (async () => {
    try {
      const blob = await (await cachedImage(wall.url!)).blob();
      const objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.src = objectUrl;
      await img.decode();
      const entry: FullImage = {
        id: wall.id,
        url: objectUrl,
        ink: wall.textTheme,
        topColor: sampleTopColor(img),
      };
      fullCache.set(wall.id, entry);
      if (fullCache.size > MAX_FULL_CACHE) {
        const oldestKey = fullCache.keys().next().value;
        if (oldestKey && oldestKey !== wall.id) {
          const oldest = fullCache.get(oldestKey);
          fullCache.delete(oldestKey);
          if (oldest) URL.revokeObjectURL(oldest.url);
        }
      }
      return entry;
    } finally {
      fullInflight.delete(wall.id);
    }
  })();
  fullInflight.set(wall.id, task);
  return task;
}

export function prefetch(mode: Mode, preferredWallId?: string) {
  let stopped = false;
  async function warmPreviews() {
    const themes: Mode[] = [mode, mode === 'dark' ? 'light' : 'dark'];
    for (const theme of themes) {
      const items = wallpapers.filter((w) => w.mode === theme && w.preview);
      // Warm thumbnails in small parallel batches (~594 KB total across all 27 previews).
      for (let i = 0; i < items.length; i += 4) {
        if (stopped) return;
        await Promise.all(items.slice(i, i + 4).map((w) => warmPreview(w.preview!)));
      }
    }
  }
  async function warmFull() {
    if (stopped || !('caches' in window)) return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const preferred =
      (preferredWallId && wallpapers.find((w) => w.id === preferredWallId)) || undefined;
    if (preferred && !stopped) {
      await loadFullWallpaper(preferred).catch(() => {});
    }
    for (const w of wallpapers) {
      if (stopped) return;
      if (w.mode === mode && w.url) await cachedImage(w.url).catch(() => {});
    }
  }
  let idleId = 0;
  let timerId = 0;
  const frame = requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (stopped) return;
      void warmPreviews().then(() => {
        if (stopped) return;
        if (window.requestIdleCallback)
          idleId = window.requestIdleCallback(() => void warmFull(), { timeout: 5000 });
        else timerId = window.setTimeout(() => void warmFull(), 1400);
      });
    }),
  );
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    if (idleId && window.cancelIdleCallback) window.cancelIdleCallback(idleId);
    if (timerId) clearTimeout(timerId);
  };
}
export type Photo = { blob: Blob; textTheme: Mode };
type StoredPhoto = { bytes: ArrayBuffer; type: string; textTheme: Mode };
export async function photoStore(key: string, value?: Photo | null): Promise<Photo | undefined> {
  try {
    const result = await store(key, value);
    if (result && 'bytes' in result)
      return { blob: new Blob([result.bytes], { type: result.type }), textTheme: result.textTheme };
    return result;
  } catch (error) {
    // Some WebKit private stores reject Blob values but accept their binary bytes.
    if (!value) throw error;
    await store(key, {
      bytes: await value.blob.arrayBuffer(),
      type: value.blob.type,
      textTheme: value.textTheme,
    });
  }
}
async function store(key: string, value?: Photo | StoredPhoto | null) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('wb-focus', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('photos');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<Photo | StoredPhoto | undefined>((resolve, reject) => {
      const tx = db.transaction('photos', value === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('photos');
      const r = value === null ? store.delete(key) : value ? store.put(value, key) : store.get(key);
      tx.oncomplete = () =>
        resolve(value === undefined ? (r.result as Photo | StoredPhoto | undefined) : undefined);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function compressPhoto(file: File): Promise<Photo> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const max = Math.min(2560, Math.max(innerWidth, innerHeight) * Math.min(devicePixelRatio, 3));
    const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error();
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const sample = ctx.getImageData(
      Math.floor(canvas.width * 0.35),
      Math.floor(canvas.height * 0.42),
      Math.max(1, Math.floor(canvas.width * 0.3)),
      Math.max(1, Math.floor(canvas.height * 0.16)),
    ).data;
    let total = 0;
    for (let i = 0; i < sample.length; i += 4)
      total += sample[i] * 0.213 + sample[i + 1] * 0.715 + sample[i + 2] * 0.072;
    let blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject()), 'image/webp', 0.85),
    );
    if (blob.type !== 'image/webp') {
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const worker = new Worker(new URL('./focus-encode.ts', import.meta.url), { type: 'module' });
      try {
        blob = await new Promise<Blob>((resolve, reject) => {
          worker.onmessage = (e) => (e.data ? resolve(e.data) : reject(Error('WebP')));
          worker.onerror = reject;
          worker.postMessage(pixels, [pixels.data.buffer]);
        });
      } finally {
        worker.terminate();
      }
    }
    return { blob, textTheme: (total * 4) / sample.length > 152 ? 'dark' : 'light' };
  } finally {
    URL.revokeObjectURL(url);
  }
}
