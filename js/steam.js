// Синхронизация со Steam: вставили ссылку на профиль — игры, статусы и обложки подтягиваются сами.
// Список игр отдаёт только Steam API с ключом, поэтому запросы идут через функцию game-info в Supabase:
// ключ лежит там в секрете STEAM_API_KEY и в приложение не попадает.

import * as store from './store.js';
import { sync } from './sync.js';
import { findSame } from './match.js';

const FN = 'game-info';
const ACH_CACHE = 'igroteka.steamAch';
const AUTO_EVERY = 12 * 60 * 60 * 1000; // сама обновляется не чаще, чем раз в 12 часов

export class SteamError extends Error {
  constructor(code, detail = '') { super(code); this.code = code; this.detail = detail; }
}

export const STEAM_ERRORS = {
  NOT_SIGNED: 'Sign in to your account first — Steam sync works through it.',
  AUTH: 'The server refused access. Please sign in again.',
  OLD_FUNCTION: 'Supabase has an old version of the game-info function. Update it (step 10 of the setup guide).',
  NO_KEY: 'No Steam key in Supabase. Add the STEAM_API_KEY secret (step 10 of the setup guide).',
  BAD_KEY: 'Steam rejected the key in the STEAM_API_KEY secret. Copy it again from steamcommunity.com/dev/apikey — 32 characters, no spaces or quotes.',
  NOT_FOUND: 'Couldn’t find that Steam profile. Open your profile in Steam and copy the whole link from the address bar.',
  PRIVATE: 'Steam is hiding your games. In Steam, open Privacy Settings and set “Game details” to Public.',
  PLAYTIME_HIDDEN: 'Steam is hiding your playtime, so there’s no way to tell what you’ve played. In Steam’s Privacy Settings, uncheck the option that hides total playtime, then press Refresh.',
  NETWORK: 'Couldn’t reach the server. If you’re online, check that Supabase has a function named game-info (step 10 of the setup guide).',
  STEAM: 'Steam returned an error. Try again in a minute.',
};
export const steamErrorText = (e) => STEAM_ERRORS[(e && e.code) || 'STEAM'] || STEAM_ERRORS.STEAM;

async function call(body) {
  if (!sync.configured || !sync.user) throw new SteamError('NOT_SIGNED');
  let data;
  try {
    data = await sync.callFunction(FN, body);
  } catch (e) {
    const res = e && e.context;
    const status = res && res.status;
    let payload = null;
    try { payload = res && typeof res.json === 'function' ? await res.json() : null; } catch { /* не JSON */ }
    if (payload && payload.error === 'bad appid') throw new SteamError('OLD_FUNCTION');
    if (payload && STEAM_ERRORS[payload.error]) throw new SteamError(payload.error, payload.detail);
    if (status === 401) throw new SteamError('AUTH');
    if (status === 404) throw new SteamError('OLD_FUNCTION');
    throw new SteamError('NETWORK', e && e.message);
  }
  if (data && data.error) throw new SteamError(STEAM_ERRORS[data.error] ? data.error : 'STEAM', data.detail);
  return data;
}

// ---------- Ссылка на профиль: хранится в аккаунте, поэтому одна на всех устройствах ----------

export const savedProfile = () => sync.steamProfile;

async function rememberProfile(url) {
  if (sync.steamProfile !== url) {
    try { await sync.setSteamProfile(url); } catch (e) { console.warn('steam profile save', e); }
  }
}

export async function forgetProfile() {
  try { await sync.setSteamProfile(''); } catch { /* не страшно */ }
  await store.metaSet('steamSync', null);
}

// Итог последней синхронизации на этом устройстве (для этого аккаунта)
export async function lastSync() {
  const r = await store.metaGet('steamSync');
  return r && sync.user && r.user === sync.user.id ? r : null;
}

// ---------- Разбор библиотеки ----------

export const steamCovers = (appid) => [
  `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/library_600x900.jpg`,
  `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_600x900.jpg`,
  `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`,
];
const day = (t) => (t ? new Date(t * 1000).toISOString().slice(0, 10) : '');

// Какой статус поставить по данным Steam
export function classify(g, a) {
  if (a && a.total >= 3 && a.done === a.total) return { status: 'completed', fin: day(a.last) };
  if (a && a.hint) return { status: 'completed', fin: day(a.hintAt) };
  if (g.recent > 0) return { status: 'playing' };
  if (g.minutes > 0) return { status: 'played' };
  return { status: 'unlaunched' };
}

function readCache(steamid) {
  try {
    const c = JSON.parse(localStorage.getItem(ACH_CACHE) || 'null');
    return c && c.steamid === steamid ? c.ach || {} : {};
  } catch { return {}; }
}
function writeCache(steamid, ach) {
  try { localStorage.setItem(ACH_CACHE, JSON.stringify({ steamid, ach })); } catch { /* места нет — не страшно */ }
}

let running = null;
export const isRunning = () => !!running;

// deps — помощники из app.js: newGame(fields), beforeMatch() (узнать номера Steam у уже добавленных игр), afterImport()
export function syncSteam(profile, deps, onProgress = () => {}) {
  if (running) return running;
  running = doSync(profile, deps, onProgress).finally(() => { running = null; });
  return running;
}

async function doSync(profile, deps, onProgress) {
  const link = String(profile || '').trim();
  if (!link) throw new SteamError('NOT_FOUND');
  onProgress('Loading your Steam library…');
  const lib = await call({ action: 'steam-library', profile: link });
  // Если Steam прячет время в играх, все игры выглядели бы незапущенными — лучше сказать об этом
  if (lib.games.length >= 5 && lib.games.every((g) => !g.minutes)) throw new SteamError('PLAYTIME_HIDDEN');
  await rememberProfile(link);

  onProgress('Matching with your gameTrack library…');
  await sync.settle(); // сначала забираем с сервера то, что добавлено на других устройствах
  await deps.beforeMatch();

  // Решаем, что делать с каждой игрой: связать с уже добавленной, обновить статус или добавить новую
  const all = [...store.games.values()];
  const plan = [];
  for (const g of lib.games) {
    const rec = findSame(all, { title: g.name, steamAppId: String(g.appid) }, { loose: true });
    if (rec && rec.deleted) continue; // удалённую из Игротеки игру больше не добавляем
    plan.push({ g, rec });
  }

  // Достижения нужны, чтобы понять, пройдена ли игра. Не трогаем игры, статус которых выбирали вы сами.
  const cache = readCache(lib.steamid);
  const ach = {};
  const need = [];
  for (const { g, rec } of plan) {
    if (!g.minutes) continue;
    if (rec && !rec.steamAuto) continue;
    if (rec && rec.status === 'completed') continue;
    const c = cache[g.appid];
    if (c && c.m === g.minutes) ach[g.appid] = c.a;
    else need.push(g);
  }
  for (let i = 0; i < need.length; i += 30) {
    onProgress(`Checking achievements: ${i} of ${need.length}…`);
    const part = need.slice(i, i + 30);
    const res = await call({ action: 'steam-achievements', steamid: lib.steamid, appids: part.map((x) => x.appid) });
    for (const x of part) {
      const a = (res.achievements && res.achievements[x.appid]) || null;
      ach[x.appid] = a;
      cache[x.appid] = { m: x.minutes, a };
    }
    writeCache(lib.steamid, cache);
  }

  // Сохраняем
  const toSave = [];
  let added = 0;
  let updated = 0;
  let linked = 0;
  for (const { g, rec } of plan) {
    const appid = String(g.appid);
    const covers = steamCovers(appid);
    if (!rec) {
      const c = classify(g, ach[g.appid]);
      toSave.push(deps.newGame({
        title: g.name, status: c.status, platform: 'PC', platforms: ['PC'],
        cover: covers[0], coverAlt: covers[1], images: covers,
        steamAppId: appid, steamAuto: true,
        finishedAt: c.fin || '', startedAt: c.status === 'playing' ? day(g.last) : '',
      }));
      added++;
      continue;
    }
    const next = { ...rec };
    let changed = false;
    if (!rec.steamAppId) { next.steamAppId = appid; changed = true; linked++; }
    if (!rec.cover) { next.cover = covers[0]; next.coverAlt = covers[1]; next.images = [...covers, ...(rec.images || [])]; changed = true; }
    if (rec.steamAuto && rec.status !== 'completed') {
      const c = classify(g, ach[g.appid]);
      if (c.status !== rec.status && !(c.status === 'unlaunched' && rec.status !== 'unlaunched')) {
        next.status = c.status;
        if (c.status === 'completed' && !next.finishedAt) next.finishedAt = c.fin || '';
        if (c.status === 'playing' && !next.startedAt) next.startedAt = day(g.last);
        changed = true;
        updated++;
      }
    }
    if (changed) toSave.push(next);
  }
  for (let i = 0; i < toSave.length; i += 200) {
    onProgress(`Saving: ${Math.min(i + 200, toSave.length)} of ${toSave.length}…`);
    await store.saveMany(toSave.slice(i, i + 200));
  }
  if (toSave.length) sync.schedule();

  const result = { at: Date.now(), user: sync.user && sync.user.id, name: lib.name || '', total: lib.games.length, added, updated, linked };
  await store.metaSet('steamSync', result);
  if (added || linked) deps.afterImport();
  return result;
}

// Тихая синхронизация при запуске: если ссылка сохранена, а последний раз был давно
export async function autoSync(deps) {
  const profile = savedProfile();
  if (!profile || running || !sync.user) return null;
  const last = await lastSync();
  if (last && last.at && Date.now() - last.at < AUTO_EVERY) return null;
  try {
    return await syncSteam(profile, deps);
  } catch (e) {
    console.warn('steam auto sync', e);
    return null;
  }
}
