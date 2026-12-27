// Last successful avatar per account. Failures must never delay authentication.
export type AvatarSnapshot = { image: string | null; image_etag: string };
function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('wb-avatar-cache', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('avatars');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}
export async function readAvatar(uid: string) {
  try {
    const db = await open();
    const req = db.transaction('avatars').objectStore('avatars').get(uid);
    db.close();
    return await new Promise<AvatarSnapshot | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}
export async function cacheAvatar(uid: string, value?: AvatarSnapshot) {
  try {
    const db = await open();
    const store = db.transaction('avatars', 'readwrite').objectStore('avatars');
    if (value) store.put(value, uid);
    else store.delete(uid);
    db.close();
  } catch {
    /* Private browsing or quota exhaustion. */
  }
}
export function warmImage(src?: string) {
  if (!src) return;
  const image = new Image();
  image.fetchPriority = 'high';
  image.src = src;
  void image.decode?.().catch(() => {});
}
