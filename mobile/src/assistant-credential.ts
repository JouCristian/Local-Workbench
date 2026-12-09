import { deepSeekModels, validDeepSeekKey, type DeepSeekModel } from './assistant-deepseek';

type Credential = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };
const database = 'workbench:mobile-ai';
const bucket = 'credentials';

async function access<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(bucket);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(bucket, mode);
      const request = action(transaction.objectStore(bucket));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

export async function readDeepSeekCredential(scope: string) {
  const saved: Credential | undefined = await access('readonly', (store) => store.get(scope));
  if (!saved) return null;
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: saved.iv, additionalData: new TextEncoder().encode(scope) },
    saved.key,
    saved.ciphertext,
  );
  const key = new TextDecoder().decode(plaintext);
  return validDeepSeekKey(key) ? key : null;
}

export async function writeDeepSeekCredential(scope: string, secret: string | null) {
  if (secret === null) {
    await access('readwrite', (store) => store.delete(scope));
    return;
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(scope) },
    key,
    new TextEncoder().encode(secret),
  );
  await access('readwrite', (store) => store.put({ key, iv, ciphertext } satisfies Credential, scope));
}

const modelStorageKey = (scope: string) => `workbench:mobile-ai-model:${scope}`;

export function readDeepSeekModel(scope: string): DeepSeekModel {
  try {
    const saved = localStorage.getItem(modelStorageKey(scope));
    const model = deepSeekModels.find(({ id }) => id === saved);
    if (model) return model.id;
  } catch { /* Storage can be unavailable in private sessions. */ }
  return deepSeekModels[0].id;
}

export function rememberDeepSeekModel(scope: string, model: DeepSeekModel) {
  try {
    localStorage.setItem(modelStorageKey(scope), model);
  } catch { /* Keep the model available for this run. */ }
}
