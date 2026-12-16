// Хранилище игр на самом устройстве (IndexedDB). Работает и без интернета.

const DB_NAME = 'igroteka';
const DB_VERSION = 1;

export const STATUSES = {
  playing:   { label: 'Playing', group: 'library',  color: 'var(--st-playing)' },
  completed: { label: 'Completed', group: 'library',  color: 'var(--st-completed)' },
  played:    { label: 'Played', group: 'library',  color: 'var(--st-played)' },
  shelved:   { label: 'Shelved', group: 'library',  color: 'var(--st-shelved)' },
  dropped:   { label: 'Dropped', group: 'library',  color: 'var(--st-dropped)' },
  backlog:   { label: 'Backlog', group: 'backlog',  color: 'var(--st-backlog)' },
  unlaunched: { label: 'Never launched', group: 'backlog', color: 'var(--st-unlaunched)' },
  wishlist:  { label: 'Wishlist', group: 'wishlist', color: 'var(--st-wishlist)' },
};

export const games = new Map();
const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
export const emit = () => listeners.forEach((fn) => fn());

let dbPromise;
function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('games')) db.createObjectStore('games', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const s = t.objectStore(storeName);
    let out;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function loadAll() {
  const all = (await tx('games', 'readonly', (s) => s.getAll())) || [];
  games.clear();
  for (const g of all) games.set(g.id, g);
}

// Записать без пометки «изменено» (используется синхронизацией)
export async function putRaw(list) {
  if (!list.length) return;
  await tx('games', 'readwrite', (s) => { for (const g of list) s.put(g); });
  for (const g of list) games.set(g.id, g);
}

// Сохранить изменения пользователя
export async function saveGame(g) {
  const now = Date.now();
  const rec = { ...g, updatedAt: Math.max(now, (g.updatedAt || 0) + 1), dirty: true };
  if (!rec.createdAt) rec.createdAt = now;
  await putRaw([rec]);
  emit();
  return rec;
}

export async function saveMany(list) {
  const now = Date.now();
  const recs = list.map((g) => ({ ...g, updatedAt: Math.max(now, (g.updatedAt || 0) + 1), dirty: true, createdAt: g.createdAt || now }));
  await putRaw(recs);
  emit();
}

export async function deleteGame(id) {
  const g = games.get(id);
  if (!g) return;
  await saveGame({ ...g, deleted: true });
}

// Очистить список на устройстве (например, вошёл другой аккаунт)
export async function clearGames() {
  await tx('games', 'readwrite', (s) => s.clear());
  games.clear();
  emit();
}

export async function metaGet(k) {
  const r = await tx('meta', 'readonly', (s) => s.get(k));
  return r ? r.v : undefined;
}
export async function metaSet(k, v) {
  await tx('meta', 'readwrite', (s) => s.put({ k, v }));
}

export const visible = () => [...games.values()].filter((g) => !g.deleted);

// Убирает служебные поля перед выгрузкой/отправкой
export function clean(g) {
  const { dirty, ...rest } = g;
  return rest;
}
