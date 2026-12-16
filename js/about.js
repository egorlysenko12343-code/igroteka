// Карточка игры: скриншоты, оценки Backloggd и OpenCritic, студия и короткое описание с Backloggd.
// Оценки достаёт функция game-info (сайты не пускают браузер напрямую), скриншоты — RAWG или Steam.
// Всё найденное сохраняется в записи игры, так что второй раз карточка открывается сразу.

import { sync } from './sync.js';
import * as rawg from './rawg.js';
import { savePatches } from './art.js';

const DAY = 864e5;
let scoresDown = ''; // 'old' — в Supabase старая функция game-info, в этот запуск больше не спрашиваем

export const scoresProblem = () => scoresDown;

export function needScores(g) {
  if (!g || !g.title || scoresDown || !sync.configured) return false;
  if (!g.scoresAt) return true;
  const empty = !g.scores || (!g.scores.bl && !g.scores.oc);
  return Date.now() - g.scoresAt > (empty ? 3 : 21) * DAY;
}

export async function loadScores(g) {
  let res;
  try {
    res = await sync.callFunction('game-info', { action: 'scores', title: g.title, year: g.year || null, steam: g.steamAppId || '' });
  } catch (e) {
    const r = e && e.context;
    let payload = null;
    try { payload = r && typeof r.json === 'function' ? await r.json() : null; } catch { /* не JSON */ }
    if ((payload && payload.error === 'bad appid') || (r && r.status === 404)) scoresDown = 'old';
    console.warn('scores', e);
    return null;
  }
  if (!res || res.error) return null;
  const scores = { bl: res.bl || null, oc: res.oc || null };
  await savePatches([[g.id, { scores, scoresAt: Date.now() }]]);
  return scores;
}

// Скриншоты, которые уже есть в записи (из поиска RAWG): широкие картинки, кроме обложки
export function knownShots(g) {
  if (Array.isArray(g.shots) && g.shots.length) return g.shots;
  const skip = new Set([g.cover, g.coverAlt].filter(Boolean));
  return (g.images || []).filter((u) => u && !skip.has(u) && !u.startsWith('data:') && /media\.rawg\.io\/media\/(games|screenshots)\//.test(u));
}

export const needShots = (g) => !!g && !g.shotsAt && (!!g.rawgId || !!g.steamAppId);

export async function loadShots(g, rawgKey) {
  let shots = [];
  try {
    if (g.rawgId && rawgKey) shots = await rawg.screenshots(rawgKey, g.rawgId);
    if (!shots.length && g.steamAppId && sync.configured) {
      const res = await sync.callFunction('game-info', { appid: g.steamAppId });
      shots = (res && res.shots) || [];
    }
  } catch (e) {
    console.warn('shots', e);
    return null; // сеть — попробуем в следующий раз
  }
  await savePatches([[g.id, { shots, shotsAt: Date.now() }]]);
  return shots;
}

// Студия: с Backloggd (первая в строке «by …» — разработчик), иначе из RAWG
export function developerOf(g) {
  const by = g.scores && g.scores.bl && g.scores.bl.by;
  if (by && by.length) return by[0];
  return (g.developers || []).slice(0, 2).join(', ');
}

const TIERS = { Mighty: 'Могучая', Strong: 'Сильная', Fair: 'Средняя', Weak: 'Слабая' };
export const tierRu = (t) => TIERS[t] || t || '';
export const ocTone = (oc) => (oc.score >= 75 ? 'good' : oc.score >= 67 ? 'mixed' : 'bad'); // Mighty и Strong — хорошо
export const blTone = (bl) => (bl.rating >= 3.8 ? 'good' : bl.rating >= 3 ? 'mixed' : 'bad');
export const blPage = (bl) => `https://backloggd.com/games/${encodeURIComponent(bl.slug)}/`;
