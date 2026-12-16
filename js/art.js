// Обложки, награды и оценка игроков в Steam.
// Обложка — вертикальная картинка из библиотеки Steam (600×900, с названием игры), как на Backloggd.
// Если игры в Steam нет — обложка из Википедии. Награды — из Викиданных, самые престижные сверху.

import * as store from './store.js';
import { sync } from './sync.js';
import { normTitle } from './match.js';

const DAY = 864e5;
const ART_TTL = 30 * DAY; // обложку и оценку в Steam обновляем раз в месяц
const AWARDS_TTL = 90 * DAY;

// ---------- Steam: обложка и сводка отзывов (через функцию game-info) ----------

let steamDown = false; // функция старая или недоступна — в этот запуск больше не пробуем

export async function steamItems(appids) {
  const out = {};
  if (!appids.length || steamDown || !sync.configured) return out;
  for (let i = 0; i < appids.length; i += 30) {
    try {
      const res = await sync.callFunction('game-info', { action: 'steam-items', appids: appids.slice(i, i + 30) });
      Object.assign(out, (res && res.items) || {});
    } catch (e) {
      steamDown = true;
      console.warn('steam-items', e);
      break;
    }
  }
  return out;
}

// ---------- IGDB (база, на которой работает Backloggd): обложки и трейлеры для игр не из Steam ----------

let igdbDown = false; // ключа Twitch нет или функция старая — в этот запуск не пробуем

// items — [{ key, title, year }]; вернёт { key: { name, cover, videos: [{ id, name }] } }
export async function igdbItems(items) {
  const out = {};
  if (igdbDown || !sync.configured || !items.length) return out;
  for (let i = 0; i < items.length; i += 10) {
    let res;
    try {
      res = await sync.callFunction('game-info', { action: 'igdb', items: items.slice(i, i + 10) });
    } catch (e) {
      igdbDown = true;
      break;
    }
    if (res && res.error) {
      if (res.error === 'NO_IGDB' || res.error === 'BAD_IGDB') igdbDown = true;
      else console.warn('igdb', res);
      break;
    }
    Object.assign(out, (res && res.items) || {});
  }
  return out;
}
export const igdbAvailable = () => !igdbDown;

// ---------- Награды из Викиданных (по номеру игры в Steam) ----------

// Чем выше число, тем престижнее. Сначала главные «игры года» крупных премий,
// потом их же номинации, потом «игра года» от журналов и сайтов, Steam Awards — в самом конце.
const RULES = [
  [/vidya gaem/i, 0],
  [/the game awards?\b.*(game of the year|игра года)|игра года.*the game awards/i, 100],
  [/(d\.?\s?i\.?\s?c\.?\s?e\.?|interactive achievement|academy of interactive arts).*game of the year/i, 96],
  [/game developers'? choice.*game of the year/i, 92],
  [/british academy games award for best game|bafta.*best game|британской академии.*лучшую игру/i, 90],
  [/golden joystick.*(game of the year|игра года)/i, 82],
  [/japan game awards?.*grand/i, 80],
  [/the game awards?/i, 60],
  [/d\.?\s?i\.?\s?c\.?\s?e\.?|interactive achievement|academy of interactive arts/i, 55],
  [/game developers'? choice/i, 52],
  [/british academy games|bafta|британской академии/i, 50],
  [/golden joystick/i, 42],
  [/independent games festival|seumas mcnally/i, 40],
  [/game critics awards?/i, 38],
  [/new york game award/i, 37],
  [/game of the year|игра года/i, 35],
  [/japan game awards?/i, 34],
  [/steam awards?/i, 22],
];

export function awardScore(en, ru) {
  const text = `${en || ''} | ${ru || ''}`;
  for (const [re, s] of RULES) if (re.test(text)) return s;
  return 20;
}

const ORGS = [
  [/the game awards?/i, 'The Game Awards'],
  [/d\.?\s?i\.?\s?c\.?\s?e\.?|interactive achievement|academy of interactive arts/i, 'D.I.C.E. Awards'],
  [/game developers'? choice/i, 'Game Developers Choice Awards'],
  [/british academy games award|bafta|британской академии/i, 'BAFTA Games Awards'],
  [/golden joystick/i, 'Golden Joystick Awards'],
  [/steam award/i, 'Steam Awards'],
  [/japan game award/i, 'Japan Game Awards'],
  [/game critics award/i, 'Game Critics Awards'],
  [/independent games festival/i, 'Independent Games Festival'],
  [/sxsw/i, 'SXSW Gaming Awards'],
  [/new york game award/i, 'New York Game Awards'],
  [/german computer game award|deutscher computerspielpreis/i, 'Deutscher Computerspielpreis'],
  [/hugo award/i, 'Hugo Award'],
  [/nebula award/i, 'Nebula Award'],
  [/titanium award/i, 'Titanium Awards'],
  [/pégase|pegase/i, 'Pégase'],
];

const CATEGORIES = [
  [/ultimate game of the year|game of the year/i, 'Game of the Year'],
  [/best game/i, 'Best Game'],
  [/most anticipated/i, 'Most Anticipated Game'],
  [/narrative|story|writing/i, 'Best Narrative'],
  [/game direction/i, 'Best Game Direction'],
  [/art direction|artistic|visual|graphics/i, 'Best Art Direction'],
  [/audio design|sound design/i, 'Best Audio Design'],
  [/design/i, 'Best Game Design'],
  [/score|music|soundtrack/i, 'Best Score and Music'],
  [/audio|sound/i, 'Best Audio'],
  [/debut/i, 'Best Debut'],
  [/indie|independent/i, 'Best Independent Game'],
  [/action[- ]adventure/i, 'Best Action/Adventure'],
  [/action/i, 'Best Action'],
  [/role[- ]playing|\brpg\b/i, 'Best RPG'],
  [/strategy/i, 'Best Strategy'],
  [/family/i, 'Best Family Game'],
  [/multiplayer/i, 'Best Multiplayer'],
  [/innovation|technolog/i, 'Innovation'],
  [/supporting role/i, 'Best Supporting Performance'],
  [/perform/i, 'Best Performance'],
  [/ongoing|community support|evolving/i, 'Best Ongoing Game'],
  [/audience|player'?s'? voice|players' choice/i, 'Players’ Voice'],
  [/new intellectual property|original property/i, 'Best New IP'],
  [/impact/i, 'Games for Impact'],
];

const RU_CATEGORIES = [
  [/игр[уа] года/i, 'Game of the Year'],
  [/лучшую игру|лучшая игра/i, 'Best Game'],
  [/игровой дизайн|геймдизайн/i, 'Best Game Design'],
  [/сюжет|повествован|сценари/i, 'Best Narrative'],
  [/музык|саундтрек/i, 'Best Score and Music'],
  [/звук/i, 'Best Audio'],
  [/художествен|визуальн/i, 'Best Art Direction'],
  [/дебют/i, 'Best Debut'],
];


export function awardName(en, ru) {
  const label = en || ru || '';
  const org = ORGS.find(([re]) => re.test(label) || re.test(ru || ''));
  if (org) {
    // Категория — то, что после «for», «-», «–» или «—»
    const m = /(?:\bfor\b|\s[-–—\u2212]\s|:)\s*(.+)$/i.exec(en || '');
    const raw = m ? m[1].trim() : '';
    const cat = CATEGORIES.find(([re]) => re.test(raw)) || (!en && RU_CATEGORIES.find(([re]) => re.test(ru || '')));
    if (cat) return `${org[1]} — ${cat[1]}`;
    if (raw) return `${org[1]} — ${raw}`;
    return org[1];
  }
  return en || label;
}

const SPARQL = 'https://query.wikidata.org/sparql';

export async function awardsFor(appids) {
  const out = {};
  if (!appids.length) return out;
  const values = appids.map((a) => `"${String(a).replace(/\D/g, '')}"`).join(' ');
  const q = `SELECT ?app ?award ?en ?mul ?ru ?year WHERE {
    VALUES ?app { ${values} }
    ?game wdt:P1733 ?app .
    ?game p:P166 ?st . ?st ps:P166 ?award .
    OPTIONAL { ?st pq:P585 ?d . BIND(YEAR(?d) AS ?year) }
    OPTIONAL { ?award rdfs:label ?en FILTER(LANG(?en) = "en") }
    OPTIONAL { ?award rdfs:label ?mul FILTER(LANG(?mul) = "mul") }
    OPTIONAL { ?award rdfs:label ?ru FILTER(LANG(?ru) = "ru") }
  }`;
  const rows = await sparql(q);
  const seen = new Set();
  for (const b of rows) {
    const app = b.app.value;
    const key = `${app}|${b.award.value}|${b.year ? b.year.value : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const a = awardOf(b);
    if (a) (out[app] = out[app] || []).push(a);
  }
  for (const app of Object.keys(out)) out[app] = rank(out[app]);
  return out;
}

async function sparql(q) {
  const r = await fetch(`${SPARQL}?format=json&query=${encodeURIComponent(q)}`, { headers: { Accept: 'application/sparql-results+json' } });
  if (!r.ok) throw new Error(`wikidata ${r.status}`);
  const j = await r.json();
  return (j.results && j.results.bindings) || [];
}

function awardOf(b) {
  const en = b.en ? b.en.value : b.mul ? b.mul.value : '';
  const ru = b.ru ? b.ru.value : '';
  const y = b.year ? Number(b.year.value) : null;
  const s = awardScore(en, ru);
  return s ? { n: awardName(en, ru), y, s } : null;
}

const rank = (list) => list.sort((a, b) => b.s - a.s || (b.y || 0) - (a.y || 0)).slice(0, 12);

// Запасной путь: по названию игры (например, у издания «Final Cut» в Викиданных свой номер Steam без наград).
// games — [{ id, title, year }]; вернёт { id: [награды] }. Если под названием несколько игр — сверяем год выхода.
export async function awardsByTitle(games) {
  const out = {};
  const titles = new Map(); // текст названия → id игр
  for (const g of games) {
    const full = String(g.title || '').replace(/[™®©]/g, '').trim();
    const base = full.split(/\s*(?::|\s[-–—]\s)\s*/)[0];
    const calm = (x) => x.replace(/\b([A-Z])([A-Z]{2,})\b/g, (_m, a, b) => a + b.toLowerCase()); // DOOM → Doom
    for (const t of new Set([full, base, calm(full), calm(base)])) {
      if (t.length < 3 || /[а-яё]/i.test(t)) continue;
      if (!titles.has(t)) titles.set(t, []);
      titles.get(t).push(g);
    }
  }
  if (!titles.size) return out;
  const lit = (t) => `"${t.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"@en`;
  const q = `SELECT ?t ?game ?pub ?award ?en ?mul ?ru ?year WHERE {
    VALUES ?t { ${[...titles.keys()].flatMap((t) => [lit(t), lit(t).replace(/@en$/, '@mul')]).join(' ')} }
    ?game rdfs:label ?t ; wdt:P31 wd:Q7889 .
    OPTIONAL { ?game wdt:P577 ?pd . BIND(YEAR(?pd) AS ?pub) }
    ?game p:P166 ?st . ?st ps:P166 ?award .
    OPTIONAL { ?st pq:P585 ?d . BIND(YEAR(?d) AS ?year) }
    OPTIONAL { ?award rdfs:label ?en FILTER(LANG(?en) = "en") }
    OPTIONAL { ?award rdfs:label ?mul FILTER(LANG(?mul) = "mul") }
    OPTIONAL { ?award rdfs:label ?ru FILTER(LANG(?ru) = "ru") }
  }`;
  const rows = await sparql(q);
  // название → игра в Викиданных → { годы выхода, награды }
  const found = new Map();
  for (const b of rows) {
    const t = b.t.value;
    const gid = b.game.value;
    if (!found.has(t)) found.set(t, new Map());
    const m = found.get(t);
    if (!m.has(gid)) m.set(gid, { pubs: new Set(), awards: new Map() });
    const e = m.get(gid);
    if (b.pub) e.pubs.add(Number(b.pub.value));
    const a = awardOf(b);
    if (a) e.awards.set(`${b.award.value}|${a.y}`, a);
  }
  for (const [t, ids] of titles) {
    const m = found.get(t);
    if (!m) continue;
    for (const g of ids) {
      if (out[g.id]) continue;
      let cands = [...m.values()];
      if (g.year) cands = cands.filter((c) => !c.pubs.size || [...c.pubs].some((y) => Math.abs(y - g.year) <= 1));
      if (cands.length !== 1) continue; // не уверены, какая именно игра — лучше без награды, чем с чужой
      const list = rank([...cands[0].awards.values()]);
      if (list.length) out[g.id] = list;
    }
  }
  return out;
}

// ---------- Обложка из Википедии — для игр, которых нет в Steam ----------

export async function wikiCover(title, year) {
  const q = `${title} ${year || ''} video game`.trim();
  const u = `https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=4&prop=pageimages&piprop=original|thumbnail&pithumbsize=600&pilicense=any`;
  const r = await fetch(u);
  if (!r.ok) return null;
  const j = await r.json();
  const pages = Object.values((j.query && j.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  const k = normTitle(title);
  for (const p of pages) {
    const pt = normTitle(String(p.title || '').replace(/\(.*?\)/g, ''));
    if (!pt || !(pt === k || pt.startsWith(k) || k.startsWith(pt))) continue;
    const o = p.original || p.thumbnail;
    if (!o || !o.width || !o.height) continue;
    const ratio = o.height / o.width;
    if (ratio < 1.1 || ratio > 1.75) continue; // нужна вертикальная обложка, а не логотип или скриншот
    return (p.thumbnail && p.thumbnail.source) || o.source;
  }
  return null;
}

// ---------- Применить к играм ----------

const isPoorCover = (url) => !url || url.includes('media.rawg.io') || /\/header\.jpg|capsule_/.test(url);

function applyItem(g, it, now) {
  const next = { ...g, artAt: now };
  if (!it) return next;
  next.steamReviews = it.reviews ? { ...it.reviews, at: now } : null;
  // Чёткая версия (600×900), запасная — обычная
  const best = it.cover2x || it.cover;
  if (best && !g.coverManual && g.cover !== best) {
    next.cover = best;
    next.coverAlt = it.cover2x && it.cover ? it.cover : (it.header || '');
    next.images = [...new Set([best, it.cover, ...(g.images || [])].filter(Boolean))];
  }
  return next;
}

// Сохраняем только изменённые поля поверх свежей записи: пока шла загрузка, человек мог что-то поменять
function diff(a, b) {
  const out = {};
  for (const k of Object.keys(b)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out[k] = b[k];
  return out;
}

export async function savePatches(list) {
  const recs = [];
  for (const [id, patch] of list) {
    if (!patch || !Object.keys(patch).length) continue;
    const cur = store.games.get(id);
    if (!cur || cur.deleted) continue;
    // Обложку, которую человек успел выбрать сам, не трогаем
    const p = cur.coverManual ? Object.fromEntries(Object.entries(patch).filter(([k]) => !['cover', 'coverAlt', 'images'].includes(k))) : patch;
    recs.push({ ...cur, ...p });
  }
  if (recs.length) await store.saveMany(recs);
  return recs.length;
}

let running = false;
export const artRunning = () => running;

// Фоном: обложки, оценки и награды для всех игр, где их ещё нет или они устарели
export async function refreshArt({ ids = null, onProgress = () => {} } = {}) {
  if (running && !ids) return 0;
  if (!ids) running = true;
  let changed = 0;
  try {
    const now = Date.now();
    const pick = (g) => !ids || ids.includes(g.id);
    const list = store.visible().filter(pick);
    const steamGames = list.filter((g) => g.steamAppId && (!g.artAt || now - g.artAt > ART_TTL || !g.awardsAt || now - g.awardsAt > AWARDS_TTL));
    for (let i = 0; i < steamGames.length; i += 30) {
      onProgress(i, steamGames.length);
      const part = steamGames.slice(i, i + 30);
      const appids = [...new Set(part.map((g) => String(g.steamAppId)))];
      const items = await steamItems(appids);
      let awards = null;
      try {
        awards = await awardsFor(appids);
        // У кого по номеру Steam наград не нашлось — пробуем по названию
        const rest = part.filter((g) => !awards[String(g.steamAppId)]);
        if (rest.length) {
          const byTitle = await awardsByTitle(rest).catch(() => ({}));
          for (const g of rest) if (byTitle[g.id]) awards[`id:${g.id}`] = byTitle[g.id];
        }
      } catch (e) { console.warn('awards', e); }
      const patches = [];
      for (const g0 of part) {
        const g = store.games.get(g0.id);
        if (!g || g.deleted) continue;
        let next = { ...g };
        // Без подключения к серверу обложку и оценку не узнать — попробуем в другой раз
        if (sync.configured && !steamDown) next = applyItem(next, items[String(g.steamAppId)], now);
        if (awards) { next.awards = awards[String(g.steamAppId)] || awards[`id:${g.id}`] || []; next.awardsAt = now; }
        patches.push([g.id, diff(g, next)]);
      }
      changed += await savePatches(patches);
      if ((steamDown || !sync.configured) && !awards) break;
    }

    // Игры не из Steam: награды ищем по названию
    const noSteam = list.filter((g) => !g.steamAppId && (g.steamAppId === '' || g.rawgTried || !g.rawgId) && (!g.awardsAt || now - g.awardsAt > AWARDS_TTL));
    for (let i = 0; i < noSteam.length; i += 20) {
      const part = noSteam.slice(i, i + 20);
      let byTitle = null;
      try { byTitle = await awardsByTitle(part); } catch (e) { console.warn('awards', e); break; }
      changed += await savePatches(part.map((g) => [g.id, { awards: byTitle[g.id] || [], awardsAt: now }]));
    }

    // Игры не из Steam: обложка из IGDB (как на Backloggd), а если её нет — из Википедии
    const notOnSteam = (g) => !g.steamAppId && (g.steamAppId === '' || (!g.rawgId && g.rawgTried));
    const fromWiki = (url) => !!url && url.includes('wikimedia.org');
    const forIgdb = list.filter((g) => notOnSteam(g) && !g.coverManual && !g.igdbTried && (isPoorCover(g.cover) || fromWiki(g.cover)));
    for (let i = 0; i < forIgdb.length && !igdbDown && sync.configured; i += 10) {
      const part = forIgdb.slice(i, i + 10);
      const found = await igdbItems(part.map((g) => ({ key: g.id, title: g.title, year: g.year })));
      if (igdbDown) break;
      changed += await savePatches(part.map((g) => {
        const it = found[g.id];
        const patch = { igdbTried: true };
        if (it && it.cover) {
          patch.cover = it.cover;
          patch.coverAlt = g.cover && !g.cover.startsWith('data:') ? g.cover : '';
          patch.images = [...new Set([it.cover, ...(g.images || [])])];
        }
        return [g.id, patch];
      }));
    }
    const others = list.filter((g) => notOnSteam(g) && !g.coverManual && !g.wikiTried && isPoorCover(store.games.get(g.id) ? store.games.get(g.id).cover : g.cover));
    const manual = [];
    // Сохраняем пачками, чтобы экран не перерисовывался после каждой игры
    let batch = [];
    const flush = async () => { if (batch.length) { const b = batch; batch = []; changed += await savePatches(b); } };
    for (const g0 of [...new Set([...others, ...manual])]) {
      let url = null;
      try { url = await wikiCover(g0.title, g0.year); } catch { /* не страшно */ }
      const g = store.games.get(g0.id);
      if (!g || g.deleted) continue;
      const patch = { wikiTried: true };
      if (url) {
        patch.coverAlt = g.cover || '';
        patch.cover = url;
        patch.images = [...new Set([url, ...(g.images || [])])];
      }
      batch.push([g.id, patch]);
      if (batch.length >= 10) await flush();
      await new Promise((r) => setTimeout(r, 300));
    }
    await flush();
  } finally {
    if (!ids) running = false;
  }
  if (changed) sync.schedule();
  return changed;
}

// ---------- Подписи ----------

export function countText(n) {
  if (n >= 1e6) return `${Math.round(n / 1e5) / 10}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}K`;
  if (n >= 1e3) return `${Math.round(n / 100) / 10}K`;
  return String(n);
}

// Цвет как в Steam: положительные — синие, смешанные — жёлтые, отрицательные — красные
// Подпись отзывов Steam по-английски: по числу из Steam (1–9), а старые русские подписи переводим
const STEAM_LABELS = ['', 'Overwhelmingly Negative', 'Very Negative', 'Negative', 'Mostly Negative', 'Mixed', 'Mostly Positive', 'Positive', 'Very Positive', 'Overwhelmingly Positive'];
const STEAM_RU = { 'крайне отрицательные': 1, 'очень отрицательные': 2, 'отрицательные': 3, 'в основном отрицательные': 4, 'смешанные': 5, 'в основном положительные': 6, 'положительные': 7, 'очень положительные': 8, 'крайне положительные': 9 };
export function steamLabel(r) {
  if (!r) return '';
  if (r.score >= 1 && r.score <= 9) return STEAM_LABELS[r.score];
  const ru = STEAM_RU[String(r.label || '').toLowerCase()];
  if (ru) return STEAM_LABELS[ru];
  return /[а-яё]/i.test(r.label || '') ? '' : (r.label || '');
}

export const reviewTone = (r) => (!r || r.score == null ? 'mixed' : r.score >= 7 ? 'good' : r.score >= 5 ? 'mixed' : 'bad');
