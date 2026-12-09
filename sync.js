// Offline queue (IndexedDB) + sync. Shared by the employee page and the service worker,
// so pending records are sent even when the app is closed (Background Sync on Android).
const GA_DB = 'ga-attendance';
function gaOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(GA_DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('records', { keyPath: 'id' });
      req.result.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function gaTx(store, mode, fn) {
  const db = await gaOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => { db.close(); resolve(req && req.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
const gaPut = rec => gaTx('records', 'readwrite', s => s.put(rec));
const gaAll = () => gaTx('records', 'readonly', s => s.getAll());
const gaGetMeta = key => gaTx('meta', 'readonly', s => s.get(key));
const gaSetMeta = (key, val) => gaTx('meta', 'readwrite', s => s.put(val, key));

let gaSyncing = null;
function gaSync() {
  if (gaSyncing) return gaSyncing;
  gaSyncing = (async () => {
    const token = await gaGetMeta('token');
    if (!token) return { sent: 0, pending: 0 };
    const pending = (await gaAll()).filter(r => !r.synced);
    if (!pending.length) return { sent: 0, pending: 0 };
    const records = pending.map(({ synced, result, syncedAt, ...r }) => r);
    const data = await gaRpc('att_sync', { p_token: token, p_records: records });
    if (data.error) { await gaSetMeta('blocked', true); throw new Error(data.error); }
    for (const res of data.results) {
      const rec = pending.find(p => p.id === res.id);
      if (!rec) continue;
      rec.synced = true; rec.result = res; rec.syncedAt = Date.now();
      await gaPut(rec);
    }
    await gaSetMeta('blocked', false);
    return { sent: data.results.length, pending: 0 };
  })().finally(() => { gaSyncing = null; });
  return gaSyncing;
}
