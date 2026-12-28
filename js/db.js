// Everything is stored on the device in IndexedDB.
const STORES = { docs: [], folders: [], pages: ['doc'], files: ['doc'], recs: ['doc'], text: ['doc'] };
let dbp;

function open() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('likho', 1) /* first name of the app: changing it would hide existing notes */;
    r.onupgradeneeded = () => {
      for (const [name, idx] of Object.entries(STORES)) {
        const s = r.result.createObjectStore(name, { keyPath: 'id' });
        idx.forEach(i => s.createIndex(i, i));
      }
    };
    r.onsuccess = () => {
      const db = r.result;
      // iPadOS can drop the connection in the background; reopen on next use.
      db.onclose = () => { dbp = null; };
      db.onversionchange = () => { db.close(); dbp = null; };
      res(db);
    };
    r.onerror = () => { dbp = null; rej(r.error); };
  });
}

async function run(store, mode, fn, retry = true) {
  const db = await open();
  let tx;
  try { tx = db.transaction(store, mode); }
  catch (e) {
    if (!retry) throw e;
    dbp = null;
    return run(store, mode, fn, false);
  }
  return new Promise((res, rej) => {
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => res(req?.result);
    tx.onerror = tx.onabort = () => rej(tx.error || new Error('Storage error'));
  });
}

export const uid = () => crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

export const db = {
  get: (s, id) => run(s, 'readonly', o => o.get(id)),
  all: s => run(s, 'readonly', o => o.getAll()),
  of: (s, doc) => run(s, 'readonly', o => o.index('doc').getAll(doc)),
  put: (s, v) => run(s, 'readwrite', o => o.put(v)),
  putAll: (s, list) => run(s, 'readwrite', o => { list.forEach(v => o.put(v)); }),
  del: (s, id) => run(s, 'readwrite', o => o.delete(id)),
  delAll: (s, ids) => run(s, 'readwrite', o => { ids.forEach(i => o.delete(i)); }),
  keysOf: (s, doc) => run(s, 'readonly', o => o.index('doc').getAllKeys(doc)),
};

export async function deleteDoc(id) {
  for (const s of ['pages', 'files', 'recs', 'text']) await db.delAll(s, await db.keysOf(s, id));
  await db.del('docs', id);
}

// Preferences are small, so they live in localStorage.
const DEF = {
  tool: 'pen', penKind: 'fountain', fingerDraw: false, holdShape: true, scribble: false, backToPen: false, pressure: 1,
  pen: { c: '#16203a', w: 2.2 }, pencil: { c: '#3a3f4a', w: 3 }, hl: { c: '#ffd84d', w: 20, straight: false },
  shape: { c: '#16203a', w: 2.4, dash: false }, tape: { c: '#f2a65a', w: 30 }, text: { c: '#16203a', s: 20, f: 'sans', b: false },
  eraser: { w: 18, mode: 'precise', only: 'all' }, laser: { c: '#e23b32', w: 5 },
  penColors: ['#16203a', '#2b50d8', '#d3372f', '#1f7a4d', '#c2701c'],
  hlColors: ['#ffd84d', '#8ee59b', '#8fd3ff', '#ffb0c8', '#d3b8ff'],
  tapeColors: ['#f2a65a', '#8fb8de', '#a5c882', '#e3a0b4', '#b9a7d9'],
  sort: 'updated', paper: { t: 'ruled', c: 'white' }, cover: 8, lastBackup: 0,
};
export const prefs = structuredClone(DEF);
try {
  const saved = JSON.parse(localStorage.getItem('likho') || '{}');
  for (const k in DEF) if (k in saved) prefs[k] = (DEF[k] && typeof DEF[k] === 'object' && !Array.isArray(DEF[k])) ? { ...DEF[k], ...saved[k] } : saved[k];
  if (!saved.themed) prefs.cover = 8; // the orange-red cover became the default
} catch { /* start with defaults */ }
export const savePrefs = () => { try { localStorage.setItem('likho', JSON.stringify({ ...prefs, themed: 1 })); } catch { /* full */ } };
