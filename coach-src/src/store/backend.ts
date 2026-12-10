/**
 * Where the studio's documents live.
 *
 * Inside Claude the app keeps them in the viewer's private cloud space (the `db` capability), so they follow the
 * coach across devices. Installed to a home screen as a standalone web app it keeps them on the device (IndexedDB).
 * Both look the same to the rest of the app: a small tree of JSON documents addressed by path.
 */

import { clone, uid } from '../lib/util';

export interface Listed { id: string; data: any; }
export interface FileStore {
  /** Store a file and return a durable reference to it. */
  put(blob: Blob): Promise<string>;
  /** A URL an <img> can show. */
  url(ref: string): Promise<string>;
  remove(ref: string): Promise<void>;
}
export interface Backend {
  kind: 'cloud' | 'local';
  /** Read one document. Resolves null only when storage has confirmed there is none. */
  get(path: string): Promise<any | null>;
  /** Read every document directly inside a collection. */
  list(col: string): Promise<Listed[]>;
  set(path: string, data: any): Promise<void>;
  remove(path: string): Promise<void>;
  files: FileStore | null;
  /** true when a read had to fall back to a saved copy that storage has not confirmed */
  stale(): boolean;
}

export class StoreError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; this.name = 'StoreError'; }
  /** worth trying again later */
  get transient(): boolean { return this.code === 'unavailable' || this.code === 'resource_exhausted' || this.code === 'timeout'; }
  /** storage is gone for this visit */
  get fatal(): boolean { return ['revoked', 'not_granted', 'capability_disabled', 'capability_removed', 'signed_out'].includes(this.code); }
}

export function toStoreError(e: unknown): StoreError {
  if (e instanceof StoreError) return e;
  const any = e as { code?: string; message?: string } | null;
  const known = ['invalid_argument', 'resource_exhausted', 'quota_exceeded', 'unavailable', 'revoked', 'not_granted', 'capability_disabled', 'capability_removed', 'transform_error'];
  const code = any && typeof any.code === 'string' && known.includes(any.code) ? any.code : 'unavailable';
  return new StoreError(code === 'transform_error' ? 'invalid_argument' : code, (any && any.message) || String(e));
}

declare global {
  interface Window { claude?: { use(name: string): Promise<any> }; }
}

export const inClaude = (): boolean => typeof window !== 'undefined' && typeof window.claude?.use === 'function';

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new StoreError('timeout', `${what} took too long to answer.`)), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

/** Run at most `max` calls at once. */
function limiter(max: number) {
  let active = 0; const queue: (() => void)[] = [];
  const next = () => { active--; queue.shift()?.(); };
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>(r => queue.push(r));
    active++;
    try { return await fn(); } finally { next(); }
  };
}

// ------------------------------------------------------------------ cloud

const CONFIRM_MS = 10_000;
const SIGNED_OUT = 'Your studio keeps its data in your Claude account. Open the app inside Claude while you are signed in.';

export async function cloudBackend(): Promise<Backend> {
  const claude = window.claude!;
  const [db, user] = await withTimeout(Promise.all([claude.use('db'), claude.use('user')]), 75_000, 'Claude');
  if (!db || !user) throw new StoreError('signed_out', SIGNED_OUT);
  const id = await user.id();
  if (!id || typeof id !== 'string') throw new StoreError('signed_out', SIGNED_OUT);
  const root = `data/users/${id}/sable`;
  const run = limiter(6);
  let stale = false;

  /** One call with the store's retry rules: once for a transient failure, a few slow tries when rate-limited. */
  async function call<T>(fn: () => Promise<T>): Promise<T> {
    return run(async () => {
      for (let attempt = 0; ; attempt++) {
        try { return await fn(); } catch (raw) {
          const e = toStoreError(raw);
          if (e.code === 'unavailable' && attempt < 1) { await sleep(300 + Math.random() * 600); continue; }
          if (e.code === 'resource_exhausted' && attempt < 3) { await sleep(1500 * Math.pow(2, attempt) + Math.random() * 500); continue; }
          throw e;
        }
      }
    });
  }

  async function get(path: string): Promise<any | null> {
    const ref = db.doc(`${root}/${path}`);
    const snap = await call<any>(() => ref.get());
    if (!snap.metadata?.fromCache) return snap.exists ? clone(snap.data()) : null;
    // A saved copy, not yet confirmed: wait for the store itself to answer.
    return new Promise<any | null>((resolve, reject) => {
      let done = false, cached = snap;
      let unsub: () => void = () => {};
      const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); try { unsub(); } catch { /* ignore */ } fn(); };
      const timer = setTimeout(() => finish(() => {
        if (cached.exists) { stale = true; resolve(clone(cached.data())); } else reject(new StoreError('unavailable', "Can't reach your data yet."));
      }), CONFIRM_MS);
      try {
        unsub = ref.onSnapshot((s: any) => {
          cached = s;
          if (!s.metadata?.fromCache) finish(() => resolve(s.exists ? clone(s.data()) : null));
        }, (e: unknown) => finish(() => reject(toStoreError(e))));
      } catch (e) { finish(() => reject(toStoreError(e))); }
      if (done) { try { unsub(); } catch { /* ignore */ } }
    });
  }

  const pack = (snap: any): Listed[] => (snap.docs as any[]).filter(d => d.exists).map(d => ({ id: d.id as string, data: clone(d.data()) }));

  async function list(col: string): Promise<Listed[]> {
    const query = db.collection(`${root}/${col}`).limit(1000);
    const snap = await call<any>(() => query.get());
    if (!snap.metadata?.fromCache) return pack(snap);
    return new Promise<Listed[]>((resolve, reject) => {
      let done = false, cached = snap;
      let unsub: () => void = () => {};
      const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); try { unsub(); } catch { /* ignore */ } fn(); };
      const timer = setTimeout(() => finish(() => {
        if (cached.docs.length) { stale = true; resolve(pack(cached)); } else reject(new StoreError('unavailable', "Can't reach your data yet."));
      }), CONFIRM_MS);
      try {
        unsub = query.onSnapshot((s: any) => {
          cached = s;
          if (!s.metadata?.fromCache) finish(() => resolve(pack(s)));
        }, (e: unknown) => finish(() => reject(toStoreError(e))));
      } catch (e) { finish(() => reject(toStoreError(e))); }
      if (done) { try { unsub(); } catch { /* ignore */ } }
    });
  }

  let files: FileStore | null = null;
  try {
    const assets = await withTimeout(claude.use('assets'), 20_000, 'Photo storage');
    if (assets) {
      files = {
        async put(blob) {
          const res = await assets.upload(blob, blob.type ? undefined : { type: 'image/jpeg' });
          return res.id as string;
        },
        async url(ref) { return '/_blob/' + ref; },
        async remove(ref) { await assets.delete(ref); },
      };
    }
  } catch { files = null; }

  return {
    kind: 'cloud',
    get, list,
    set: (path, data) => call(() => db.doc(`${root}/${path}`).set(data)),
    remove: (path) => call(() => db.doc(`${root}/${path}`).delete()),
    files,
    stale: () => stale,
  };
}

// ------------------------------------------------------------------ on this device

const DB_NAME = 'sable-coach';

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(new StoreError('capability_disabled', 'This browser will not let the app keep data on the device.')); return; }
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs');
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new StoreError('capability_disabled', 'This browser will not let the app keep data on the device (private browsing blocks it).'));
    req.onblocked = () => reject(new StoreError('unavailable', 'The app is open in another tab that needs to be closed first.'));
  });
}

export async function localBackend(): Promise<Backend> {
  const idb = await openIDB();
  idb.onversionchange = () => idb.close();
  try { void navigator.storage?.persist?.(); } catch { /* optional */ }

  function tx<T>(store: 'docs' | 'files', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let t: IDBTransaction;
      try { t = idb.transaction(store, mode); } catch (e) { reject(new StoreError('unavailable', 'Device storage is busy.')); return; }
      const req = fn(t.objectStore(store));
      let result!: T;
      req.onsuccess = () => { result = req.result; if (mode === 'readonly') resolve(result); };
      req.onerror = () => reject(new StoreError(req.error?.name === 'QuotaExceededError' ? 'quota_exceeded' : 'unavailable', req.error?.message || 'Device storage failed.'));
      if (mode !== 'readonly') {
        t.oncomplete = () => resolve(result);
        t.onabort = () => reject(new StoreError(t.error?.name === 'QuotaExceededError' ? 'quota_exceeded' : 'unavailable', t.error?.message || 'Device storage failed.'));
      }
    });
  }

  const urls = new Map<string, string>();
  const files: FileStore = {
    async put(blob) { const ref = 'f' + uid(14); await tx('files', 'readwrite', s => s.put(blob, ref)); return ref; },
    async url(ref) {
      const hit = urls.get(ref); if (hit) return hit;
      const blob = await tx<Blob | undefined>('files', 'readonly', s => s.get(ref));
      if (!blob) throw new StoreError('invalid_argument', 'That photo is no longer on this device.');
      const u = URL.createObjectURL(blob); urls.set(ref, u); return u;
    },
    async remove(ref) {
      const u = urls.get(ref); if (u) { URL.revokeObjectURL(u); urls.delete(ref); }
      await tx('files', 'readwrite', s => s.delete(ref));
    },
  };

  return {
    kind: 'local',
    async get(path) { const v = await tx<any>('docs', 'readonly', s => s.get(path)); return v === undefined ? null : v; },
    async list(col) {
      const range = IDBKeyRange.bound(col + '/', col + '/￿');
      const [keys, values] = await Promise.all([
        tx<IDBValidKey[]>('docs', 'readonly', s => s.getAllKeys(range)),
        tx<any[]>('docs', 'readonly', s => s.getAll(range)),
      ]);
      const out: Listed[] = [];
      keys.forEach((k, i) => { const rest = String(k).slice(col.length + 1); if (!rest.includes('/')) out.push({ id: rest, data: values[i] }); });
      return out;
    },
    async set(path, data) { await tx('docs', 'readwrite', s => s.put(data, path)); },
    async remove(path) { await tx('docs', 'readwrite', s => s.delete(path)); },
    files,
    stale: () => false,
  };
}

export async function createBackend(): Promise<Backend> {
  return inClaude() ? cloudBackend() : localBackend();
}
