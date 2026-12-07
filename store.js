// Tiny IndexedDB key/value store (files and project settings survive restarts).
let dbp = null;
function open() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('reel-studio', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction('kv', mode); const req = fn(t.objectStore('kv'));
    t.oncomplete = () => res(req?.result); t.onerror = () => rej(t.error);
  });
}
export const get = (k) => tx('readonly', s => s.get(k));
export const put = (k, v) => tx('readwrite', s => s.put(v, k));
export const del = (k) => tx('readwrite', s => s.delete(k));
