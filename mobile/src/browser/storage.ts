import { emptyData, type Data, type Snapshot } from '../../../src/domain/model';
import type { AccountProfile } from '../../../src/data/session';
import type { AgentOperation, OperationPresentation, AgentStep } from '../../../src/domain/agent';
import type { ChatMessage, Conversation } from '../../../src/domain/assistant';

export type LocalAccount = {
  profile: AccountProfile;
  password: string;
  salt: string;
  recovery: string[];
};
export type Session = { token: string; uid: string; expires: number; remember: boolean };
export type Registry = {
  accounts: LocalAccount[];
  sessions: Session[];
  attempts: Record<string, { count: number; until: number }>;
};
export type Workspace = {
  data: Data;
  settings: Record<string, string>;
  conversations: Conversation[];
  messages: ChatMessage[];
  operations: AgentOperation[];
  presentations: OperationPresentation[];
  steps: (AgentStep & { conversationId: string })[];
  intents?: Record<string, string>;
  backups: Snapshot[];
};
export const emptyWorkspace = (): Workspace => ({
  data: structuredClone(emptyData),
  settings: { theme: 'dark' },
  conversations: [],
  messages: [],
  operations: [],
  presentations: [],
  steps: [],
  backups: [],
});
export const emptyRegistry = (): Registry => ({ accounts: [], sessions: [], attempts: {} });

let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('local-workbench-mobile', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('local');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = undefined;
      reject(request.error);
    };
  }));
}

async function access<T, R>(key: string, initial: () => T, edit: (state: T) => R, write: boolean) {
  const db = await openDatabase();
  return new Promise<R>((resolve, reject) => {
    const transaction = db.transaction('local', write ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('local');
    const found = store.get(key);
    let result: R;
    found.onsuccess = () => {
      try {
        const state = (found.result as T | undefined) ?? initial();
        result = edit(state);
        if (write) store.put(state, key);
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error('本机数据事务已取消'));
  });
}

export const registry = <R>(fn: (value: Registry) => R, write = false) =>
  access('accounts', emptyRegistry, fn, write);
export const workspace = <R>(uid: string, fn: (value: Workspace) => R, write = false) =>
  access(`workspace:${uid}`, emptyWorkspace, fn, write);
export const now = () => new Date().toISOString();
