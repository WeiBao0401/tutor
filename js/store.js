// Everything the app remembers lives on this phone, in IndexedDB 'tutor' (the other apps of this site have their
// own databases under other names: never open those).
//   stores: kv (settings, spend, profile), threads (拍一道题 / 问一问), papers (试卷), quizzes (练习卷), images (照片)
//   openStore({ indexedDB, name }) -> Promise<{ get(store, id), put(store, obj), del(store, id), all(store), kv: { get, set }, clear(), memory }>
// Photos are stored as JPEG dataURL strings (blobs in IndexedDB have been flaky on iOS).
// Without IndexedDB (node tests, a locked-down browser) it falls back to memory, so the app still runs for the session.
import { DB_NAME, DB_VERSION } from './config.js';

export const STORES = ['kv', 'threads', 'papers', 'quizzes', 'images'];

function memoryStore() {
  const data = Object.fromEntries(STORES.map(s => [s, new Map()]));
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    memory: true,
    async get(store, id) { return clone(data[store].get(id)); },
    async put(store, obj) { data[store].set(obj.id, clone(obj)); return obj; },
    async del(store, id) { data[store].delete(id); },
    async all(store) { return [...data[store].values()].map(clone); },
    async clear() { for (const s of STORES) data[s].clear(); },
    kv: {
      async get(key) { const r = data.kv.get(key); return r ? clone(r.value) : undefined; },
      async set(key, value) { data.kv.set(key, { id: key, value: clone(value) }); },
    },
  };
}

const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export async function openStore({ indexedDB = globalThis.indexedDB, name = DB_NAME } = {}) {
  if (!indexedDB) return memoryStore();
  let db;
  try {
    db = await new Promise((resolve, reject) => {
      const r = indexedDB.open(name, DB_VERSION);
      r.onupgradeneeded = () => {
        for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('blocked'));
    });
  } catch (e) {
    console.warn('store: IndexedDB 打不开，这次只记在内存里', e);
    return memoryStore();
  }
  const os = (store, mode = 'readonly') => db.transaction(store, mode).objectStore(store);
  const api = {
    memory: false,
    get: (store, id) => req(os(store).get(id)),
    put: (store, obj) => req(os(store, 'readwrite').put(obj)).then(() => obj),
    del: (store, id) => req(os(store, 'readwrite').delete(id)),
    all: store => req(os(store).getAll()),
    async clear() { for (const s of STORES) await req(os(s, 'readwrite').clear()); },
    kv: {
      get: key => req(os('kv').get(key)).then(r => (r ? r.value : undefined)),
      set: (key, value) => req(os('kv', 'readwrite').put({ id: key, value })),
    },
  };
  return api;
}

let seq = 0;
// Sortable, unique enough for one phone: time + counter + a little randomness
export const newId = (prefix = 'x') => `${prefix}${Date.now().toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
