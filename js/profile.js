// Игровой профиль: что человек ценит в играх и что его отталкивает.
// Считается на устройстве по оценкам, статусам, часам и тегам игр из RAWG.

import { h, plural, ratingText, toast, ICONS } from './util.js';
import { GENRES_FROM_RU } from './rawg.js';

// Теги RAWG → как назвать по-русски и к какому типу игрока они тянут
const TAGS = {
  'story rich': ['strong story', 'story'],
  'atmospheric': ['atmosphere', 'aesthetic'],
  'great soundtrack': ['great music', 'aesthetic'],
  'beautiful': ['beautiful visuals', 'aesthetic'],
  'pixel graphics': ['pixel art', 'aesthetic'],
  'hand-drawn': ['hand-drawn art', 'aesthetic'],
  'open world': ['open world', 'explore'],
  'exploration': ['exploration', 'explore'],
  'sandbox': ['sandboxes', 'explore'],
  'survival': ['survival', 'explore'],
  'crafting': ['crafting', 'explore'],
  'base building': ['base building', 'explore'],
  'metroidvania': ['metroidvanias', 'explore'],
  'difficult': ['high difficulty', 'challenge'],
  'souls-like': ['soulslikes', 'challenge'],
  'roguelike': ['roguelikes', 'challenge'],
  'rogue-lite': ['roguelikes', 'challenge'],
  'roguelite': ['roguelikes', 'challenge'],
  'bullet hell': ['bullet hells', 'challenge'],
  'choices matter': ['choices that matter', 'story'],
  'multiple endings': ['multiple endings', 'story'],
  'emotional': ['emotional stories', 'story'],
  'mystery': ['mysteries', 'story'],
  'detective': ['detective stories', 'story'],
  'visual novel': ['visual novels', 'story'],
  'walking simulator': ['walking sims', 'story'],
  'nonlinear': ['nonlinearity', 'story'],
  'jrpg': ['JRPG', 'story'],
  'horror': ['horror', 'horror'],
  'psychological horror': ['psychological horror', 'horror'],
  'survival horror': ['horror', 'horror'],
  'dark': ['dark atmosphere', 'horror'],
  'gore': ['gore', 'horror'],
  'zombies': ['zombies', 'horror'],
  'turn-based': ['turn-based play', 'strategy'],
  'turn-based combat': ['turn-based play', 'strategy'],
  'turn-based strategy': ['turn-based play', 'strategy'],
  'tactical': ['tactics', 'strategy'],
  'strategy': ['strategy games', 'strategy'],
  'rts': ['real-time strategy', 'strategy'],
  'card game': ['card games', 'strategy'],
  'deckbuilding': ['deckbuilding', 'strategy'],
  'city builder': ['city building', 'strategy'],
  'party-based rpg': ['party-based RPGs', 'strategy'],
  'puzzle': ['puzzles', 'puzzle'],
  'point & click': ['point-and-click adventures', 'puzzle'],
  'physics': ['physics puzzles', 'puzzle'],
  'fps': ['shooters', 'action'],
  'shooter': ['shooters', 'action'],
  'fast-paced': ['fast pace', 'action'],
  'hack and slash': ['hack-and-slash', 'action'],
  'fighting': ['fighting games', 'action'],
  'racing': ['racing', 'action'],
  'multiplayer': ['multiplayer', 'social'],
  'online multiplayer': ['multiplayer', 'social'],
  'massively multiplayer': ['MMO', 'social'],
  'mmo': ['MMO', 'social'],
  'co-op': ['co-op', 'social'],
  'online co-op': ['co-op', 'social'],
  'cooperative': ['co-op', 'social'],
  'pvp': ['PvP', 'social'],
  'competitive': ['competition', 'social'],
  'relaxing': ['relaxed pace', 'cozy'],
  'cute': ['cuteness', 'cozy'],
  'farming sim': ['farming', 'cozy'],
  'life sim': ['life sims', 'cozy'],
  'stealth': ['stealth', null],
  'funny': ['humor', null],
  'comedy': ['humor', null],
  'anime': ['anime style', null],
  'sci-fi': ['sci-fi', null],
  'fantasy': ['fantasy', null],
  'dark fantasy': ['dark fantasy', null],
  'cyberpunk': ['cyberpunk', null],
  'post-apocalyptic': ['post-apocalypse', null],
  'space': ['space', null],
  'historical': ['historical setting', null],
  'medieval': ['medieval setting', null],
  'war': ['war', null],
  'female protagonist': ['female lead', null],
  'first-person': ['first-person view', null],
  'third person': ['third-person view', null],
  'isometric': ['isometric view', null],
  'platformer': ['platformers', null],
  'action rpg': ['action RPGs', null],
  'character customization': ['character customization', null],
  'loot': ['loot', null],
  'grind': ['grinding', null],
  'free to play': ['free-to-play', null],
  'replay value': ['replay value', null],
  'rhythm': ['rhythm games', null],
  'linear': ['linearity', null],
};

// Жанры RAWG → как назвать во фразе (старые записи хранили жанры по-русски — их тоже понимаем)
const GENRES_EN = {
  Action: ['action', 'action'], RPG: ['RPG', null], Adventure: ['adventure', null], Shooter: ['shooters', 'action'],
  Indie: ['indie', null], Platformer: ['platformers', null], Puzzle: ['puzzles', 'puzzle'], Racing: ['racing', 'action'],
  Strategy: ['strategy games', 'strategy'], Simulation: ['simulators', null], Arcade: ['arcade games', null], Fighting: ['fighting games', 'action'],
  Sports: ['sports games', null], Family: ['family games', 'cozy'], 'Board Games': ['board games', 'strategy'],
  Card: ['card games', 'strategy'], Casual: ['casual games', 'cozy'], MMO: ['MMO', 'social'], 'Massively Multiplayer': ['MMO', 'social'],
};
const GENRES = { ...GENRES_EN, ...Object.fromEntries(Object.entries(GENRES_FROM_RU).map(([ru, en]) => [ru, GENRES_EN[en]]).filter(([, v]) => v)) };

// [название типа, кто это — одной фразой]
const TYPES = {
  story: ['story lover', 'You play for the story: characters, choices and emotions matter to you.'],
  challenge: ['challenge seeker', 'You like it when a game is hard and victory has to be earned.'],
  explore: ['explorer', 'You love big worlds where you can wander and peek into every corner.'],
  strategy: ['strategist', 'You like thinking ahead and planning your moves.'],
  aesthetic: ['aesthete', 'You pick games for their atmosphere, music and visuals.'],
  action: ['adrenaline junkie', 'You love a fast pace and good fights.'],
  social: ['team player', 'You’d rather play with friends than alone.'],
  horror: ['horror fan', 'You like it when a game is genuinely scary.'],
  cozy: ['cozy gamer', 'You play to unwind and relax.'],
  puzzle: ['puzzle lover', 'You like games that make you think.'],
};

// Для подборки: по названию черты — какие жанры и теги искать в RAWG
const GENRE_SLUGS_EN = {
  Action: 'action', Adventure: 'adventure', RPG: 'role-playing-games-rpg', Shooter: 'shooter', Indie: 'indie',
  Platformer: 'platformer', Puzzle: 'puzzle', Racing: 'racing', Strategy: 'strategy', Simulation: 'simulation',
  Arcade: 'arcade', Fighting: 'fighting', Sports: 'sports', Family: 'family', 'Board Games': 'board-games',
  Educational: 'educational', Card: 'card', Casual: 'casual', MMO: 'massively-multiplayer', 'Massively Multiplayer': 'massively-multiplayer',
};
const GENRE_SLUGS = { ...GENRE_SLUGS_EN, ...Object.fromEntries(Object.entries(GENRES_FROM_RU).map(([ru, en]) => [ru, GENRE_SLUGS_EN[en]]).filter(([, v]) => v)) };
export function slugsFor(label) {
  const out = [];
  for (const [en, [l]] of Object.entries(TAGS)) if (l === label) out.push({ kind: 'tags', slug: en.replace(/\s+/g, '-') });
  for (const [ru, [l]] of Object.entries(GENRES)) if (l === label && GENRE_SLUGS[ru]) out.push({ kind: 'genres', slug: GENRE_SLUGS[ru] });
  if (!out.length && GENRE_SLUGS[label]) out.push({ kind: 'genres', slug: GENRE_SLUGS[label] });
  return out;
}
export const genreSlug = (ru) => GENRE_SLUGS[ru] || null;
export const labelsOf = (g) => [...featuresOf(g).keys()];

export const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v[0].charAt(0).toUpperCase() + v[0].slice(1)]));
const PLAYED = new Set(['completed', 'played', 'dropped', 'shelved']);
const stars = (r10) => `${Math.round(r10 * 5) / 10}★`;
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const games = (n) => `${n} ${plural(n, ['game', 'games'])}`;
const pct = (x) => `${Math.round(x * 100)}%`;

function joinRu(list) {
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}
const aOrAn = (w) => (/^[aeiou]/i.test(w) ? `an ${w}` : `a ${w}`);

// Насколько игра понравилась: от −1 до +1
function sentiment(g) {
  if (!PLAYED.has(g.status)) return null;
  let s = g.rating ? (g.rating - 6) / 4 : null;
  if (g.status === 'dropped') s = s == null ? -0.8 : (s - 0.8) / 2;
  else if (s == null) s = g.status === 'completed' ? 0.3 : g.status === 'shelved' ? -0.2 : 0.1;
  if (g.favorite) s += 0.3;
  return Math.max(-1, Math.min(1, s));
}

function featuresOf(g) {
  const out = new Map(); // подпись → тип игрока
  for (const t of g.tags || []) {
    const m = TAGS[String(t).toLowerCase()];
    if (m) out.set(m[0], m[1]);
  }
  for (const gn of g.genres || []) {
    const m = GENRES[gn] || [String(gn).toLowerCase(), null];
    if (!out.has(m[0])) out.set(m[0], m[1]);
  }
  return out;
}

function hoursOf(g) {
  if (g.rawgPlaytime) return g.rawgPlaytime;
  return null;
}

export function analyze(list) {
  const played = list.filter((g) => PLAYED.has(g.status)).map((g) => ({ g, s: sentiment(g), f: featuresOf(g) }));
  const withFeatures = played.filter((x) => x.f.size);
  const result = { played: played.length, withFeatures: withFeatures.length, enough: played.length >= 5 && withFeatures.length >= 4 };
  if (!result.enough) return result;

  const base = avg(played.map((x) => x.s));
  const feats = new Map();
  for (const x of withFeatures) {
    for (const [label, type] of x.f) {
      if (!feats.has(label)) feats.set(label, { label, type, n: 0, dev: 0, ratings: [], dropped: 0, completed: 0, games: [] });
      const f = feats.get(label);
      f.n++;
      f.games.push(x.g);
      f.dev += x.s - base;
      if (x.g.rating) f.ratings.push(x.g.rating);
      if (x.g.status === 'dropped') f.dropped++;
      if (x.g.status === 'completed') f.completed++;
    }
  }
  const all = [...feats.values()].filter((f) => f.n >= 2).map((f) => ({ ...f, score: f.dev / (f.n + 2) }));
  result.scores = new Map(all.map((f) => [f.label, f.score]));
  result.likes = all.filter((f) => f.score >= 0.08).sort((a, b) => b.score - a.score).slice(0, 6);
  result.dislikes = all.filter((f) => f.score <= -0.08).sort((a, b) => a.score - b.score).slice(0, 5);

  // Тип игрока
  const typeScore = {};
  for (const f of all) if (f.type && f.score > 0) typeScore[f.type] = (typeScore[f.type] || 0) + f.score * Math.sqrt(f.n);
  const bestType = Object.entries(typeScore).sort((a, b) => b[1] - a[1])[0];
  result.type = bestType && bestType[1] >= 0.25 ? bestType[0] : null;

  // Привычки
  const closed = list.filter((g) => ['completed', 'dropped', 'shelved'].includes(g.status));
  if (closed.length >= 4) result.completion = closed.filter((g) => g.status === 'completed').length / closed.length;

  const buckets = [['short (under 10 h)', (x) => x <= 10], ['medium (10–30 h)', (x) => x > 10 && x <= 30], ['long (30 h+)', (x) => x > 30]]
    .map(([label, test]) => {
      const gs = closed.filter((g) => { const hh = hoursOf(g); return hh != null && test(hh); });
      return { label, n: gs.length, rate: gs.length ? gs.filter((g) => g.status === 'completed').length / gs.length : 0 };
    })
    .filter((b) => b.n >= 2);
  if (buckets.length >= 2) {
    const sorted = [...buckets].sort((a, b) => b.rate - a.rate);
    if (sorted[0].rate - sorted[sorted.length - 1].rate >= 0.25) result.length = { best: sorted[0], worst: sorted[sorted.length - 1] };
  }


  const rated = list.filter((g) => g.rating);
  if (rated.length >= 5) {
    const m = avg(rated.map((g) => g.rating)) / 2;
    result.critic = { avg: m, style: m >= 4.1 ? 'generous' : m <= 2.9 ? 'strict' : 'balanced' };
  }

  const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const pace = list.filter((g) => g.status === 'completed' && g.finishedAt && g.finishedAt >= yearAgo).length;
  const backlog = list.filter((g) => g.status === 'backlog').length;
  if (pace >= 2 && backlog >= 3) result.backlog = { pace, backlog, years: backlog / pace };

  const studios = new Map();
  for (const x of played) for (const d of x.g.developers || []) {
    if (!studios.has(d)) studios.set(d, { name: d, n: 0, dev: 0, ratings: [] });
    const st = studios.get(d);
    st.n++; st.dev += x.s - base; if (x.g.rating) st.ratings.push(x.g.rating);
  }
  result.studios = [...studios.values()].filter((st) => st.n >= 2 && st.dev / (st.n + 2) > 0.05).sort((a, b) => b.n - a.n || b.dev - a.dev).slice(0, 3);

  const eras = new Map();
  for (const x of played) if (x.g.year) {
    const e = Math.floor(x.g.year / 10) * 10;
    if (!eras.has(e)) eras.set(e, { e, n: 0, dev: 0 });
    const er = eras.get(e); er.n++; er.dev += x.s - base;
  }
  const bestEra = [...eras.values()].filter((e) => e.n >= 3).map((e) => ({ ...e, score: e.dev / (e.n + 2) })).sort((a, b) => b.score - a.score)[0];
  if (bestEra && bestEra.score >= 0.12 && eras.size > 1) result.era = bestEra.e;

  result.wish = wishInfo(list, result);
  result.summaryParts = summarize(result);
  result.summary = result.summaryParts.join('\n\n');
  return result;
}

// Насколько игра подходит под вкус: сумма оценок её жанров и тегов
export function fitOf(g, scores, bias = null) {
  const f = featuresOf(g);
  let score = 0;
  const pros = [];
  const cons = [];
  for (const label of f.keys()) {
    const sc = (scores ? scores.get(label) || 0 : 0) + (bias && bias[label] ? bias[label] : 0);
    if (!sc) continue;
    score += sc;
    if (sc >= 0.08) pros.push([label, sc]);
    if (sc <= -0.08) cons.push([label, sc]);
  }
  pros.sort((a, b) => b[1] - a[1]);
  cons.sort((a, b) => a[1] - b[1]);
  return { score, pros: pros.map((x) => x[0]), cons: cons.map((x) => x[0]) };
}

// Самые желанные из вишлиста: по оценке желания, при равенстве — что лучше подходит под вкус
export function mostWanted(list, r = null, n = 5) {
  const scores = r && r.scores;
  return list.filter((g) => g.status === 'wishlist' && g.desire)
    .map((g) => ({ g, ...fitOf(g, scores) }))
    .sort((a, b) => b.g.desire - a.g.desire || b.score - a.score || (b.g.createdAt || 0) - (a.g.createdAt || 0))
    .slice(0, n);
}

// Вишлист и бэклог: что там лежит и что из этого, судя по вкусам, зайдёт
export function wishInfo(list, r = null) {
  const wish = list.filter((g) => g.status === 'wishlist');
  const backlog = list.filter((g) => g.status === 'backlog');
  const unlaunched = list.filter((g) => g.status === 'unlaunched'); // куплено в Steam, но ни разу не запускалось
  const thisYear = new Date().getFullYear();
  const genres = new Map();
  for (const g of wish) for (const gn of g.genres || []) genres.set(gn, (genres.get(gn) || 0) + 1);
  const info = {
    count: wish.length,
    backlog: backlog.length,
    genres: [...genres.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en')),
    upcoming: wish.filter((g) => g.year && g.year > thisYear).length,
    hottest: wish.filter((g) => g.desire === 3).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 2),
    fits: [],
    warns: [],
  };
  if (r && r.scores && r.scores.size) {
    const rated = [...wish, ...backlog, ...unlaunched].map((g) => ({ g, ...fitOf(g, r.scores) }));
    info.fits = rated.filter((x) => x.score >= 0.1 && x.pros.length).sort((a, b) => b.score - a.score).slice(0, 5);
    info.warns = rated.filter((x) => x.score <= -0.1 && x.cons.length).sort((a, b) => a.score - b.score).slice(0, 3);
  }
  return info;
}

export const whereLabel = (g) => (g.status === 'wishlist' ? 'wishlist' : g.status === 'unlaunched' ? 'owned on Steam, never launched' : 'backlog');

export function evidence(f) {
  const parts = [games(f.n)];
  if (f.ratings.length) parts.push(`avg ${stars(avg(f.ratings))}`);
  if (f.dropped) parts.push(`${f.dropped} dropped`);
  else if (f.completed === f.n) parts.push(f.n === 2 ? 'both completed' : 'all completed');
  return parts.join(' · ');
}

// Связный текст о человеке — по абзацам: кто вы, что нравится, как играете, что в вишлисте
function summarize(r) {
  const paras = [];
  paras.push(r.type
    ? `You’re ${aOrAn(TYPES[r.type][0])}. ${TYPES[r.type][1]}`
    : 'You don’t have one clear favorite: you’re into a bit of everything.');

  const union = (fs) => [...new Set(fs.flatMap((f) => f.games))];
  const taste = [];
  if (r.likes.length) {
    const top = r.likes.slice(0, 3);
    const rs = union(top).filter((g) => g.rating).map((g) => g.rating);
    taste.push(`What you like most: ${joinRu(top.map((f) => f.label))}.${rs.length ? ` You rate games like these ${score(avg(rs))} on average.` : ''}`);
  }
  if (r.dislikes.length) {
    const bad = r.dislikes.slice(0, 2);
    const gs = union(bad);
    const d = gs.filter((g) => g.status === 'dropped').length;
    const n = gs.length;
    const what = `What doesn’t click for you: ${joinRu(bad.map((f) => f.label))}.`;
    if (d === n) taste.push(`${what} ${n === 1 ? 'You dropped the only game like that.' : `You dropped all ${n} games like that.`}`);
    else if (d) taste.push(`${what} You dropped ${d} of ${n} games like that.`);
    else taste.push(`${what} You rate games like these lower than usual.`);
  }
  paras.push(...taste);

  if (r.length) {
    const best = r.length.best;
    const worst = r.length.worst;
    const b = best.label.split(' (')[0];
    const w = worst.label.split(' (')[0];
    paras.push(worst.rate === 0
      ? `You finish ${b} games ${rateText(best.rate)}, but you haven’t finished a single ${w} one yet.`
      : `You finish ${b} games ${rateText(best.rate)}, and ${w} ones ${rateText(worst.rate)}.`);
  }

  const w = r.wish;
  if (w && w.count) {
    const parts = [];
    const g2 = w.genres.filter(([, n]) => n >= 2).slice(0, 2).map(([gn]) => (GENRES[gn] ? GENRES[gn][0] : gn));
    parts.push(`${games(w.count)} in your wishlist${g2.length ? `, mostly ${joinRu(g2)}` : ''}.`);
    const hot = w.hottest;
    if (hot.length) {
      parts.push(`You want ${joinRu(hot.map((g) => `“${g.title}”`))} the most — you’ll play ${hot.length === 1 ? 'it' : 'them'} right after buying.`);
    }
    const hotIds = new Set(hot.map((g) => g.id));
    const fits = w.fits.filter((x) => x.g.status === 'wishlist' && !hotIds.has(x.g.id)).slice(0, 2).map((x) => `“${x.g.title}”`);
    if (fits.length) parts.push(`${joinRu(fits)} ${fits.length === 1 ? 'fits' : 'fit'} your taste best.`);
    paras.push(parts.join(' '));
  }
  return paras;
}

// «в 56% случаев», «почти всегда», «ни разу»
function rateText(x) {
  if (x === 0) return 'never';
  if (x >= 0.95) return 'almost always';
  if (x >= 0.45 && x <= 0.55) return 'about half the time';
  return `${pct(x)} of the time`;
}
const score = (r10) => `${Math.round(r10 * 5) / 10} out of 5`;

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function habits(r) {
  const items = [];
  if (r.completion != null) {
    const t = r.completion >= 0.8 ? 'You almost always finish what you start' : r.completion <= 0.5 ? 'You easily drop games that don’t grab you' : 'You finish more games than you drop';
    items.push(['Finishing', `${t}: ${pct(r.completion)} of games completed.`]);
  }
  if (r.length) items.push(['Game length', `${cap(r.length.best.label)}: finished ${rateText(r.length.best.rate)}; ${r.length.worst.label}: ${rateText(r.length.worst.rate)}.`]);
  if (r.critic) {
    const t = { generous: 'You rate generously: high scores are common for you', strict: 'You rate strictly: a high score has to be earned', balanced: 'You rate evenly and use the whole scale' }[r.critic.style];
    items.push(['Ratings', `${t}. Average rating: ${Math.round(r.critic.avg * 10) / 10} out of 5.`]);
  }
  if (r.studios && r.studios.length) {
    items.push(['Favorite studios', r.studios.map((s) => `${s.name} (${games(s.n)}${s.ratings.length ? `, ${stars(avg(s.ratings))}` : ''})`).join(', ') + '.']);
  }
  if (r.era) items.push(['Era', `You like games from the ${r.era}s the most.`]);
  if (r.backlog) {
    const y = r.backlog.years;
    const t = y < 1 ? 'less than a year' : `about ${Math.round(y)} ${plural(Math.round(y), ['year', 'years'])}`;
    items.push(['Backlog', `${games(r.backlog.backlog)}. At your pace (${r.backlog.pace} in the last year) that’s ${t} of playing.`]);
  }
  return items;
}

// ---------- Отрисовка ----------

export function renderProfile(list, { enrich, onEnrich, onOpen }) {
  const r = analyze(list);
  const parts = [h('h2', {}, 'Your gaming profile')];

  if (enrich && enrich.running) {
    parts.push(h('div', { class: 'results-msg' }, h('span', { class: 'spinner' }), `Fetching tags and studios from RAWG: ${enrich.done} of ${enrich.total}…`));
  } else if (enrich && enrich.missing > 0 && onEnrich) {
    parts.push(h('button', { type: 'button', class: 'link-btn small', onclick: onEnrich }, h('span', { class: 'ic', html: ICONS.search }),
      `Fetch tags and studios for ${games(enrich.missing)} to make the profile more accurate`));
  }

  if (!r.enough) {
    const need = Math.max(0, 5 - r.played);
    parts.push(h('p', { class: 'muted' }, need
      ? `Your profile appears once you have at least 5 played games marked Completed, Played, Shelved or Dropped. Add ${games(need)} more. Ratings make it more accurate.`
      : 'Not enough data about the games themselves: genres and tags are needed. Add games through title search and everything fills in automatically.'));
    return h('section', { class: 'panel profile' }, parts);
  }

  parts.push(h('div', { class: 'profile-summary' }, r.summaryParts.map((t) => h('p', {}, t))));

  const col = (title, cls, items, empty) => h('div', { class: `profile-col ${cls}` },
    h('h3', {}, title),
    items.length
      ? h('ul', { class: 'trait-list' }, items.map((f) => h('li', {}, h('span', { class: 'trait-name' }, f.label), h('span', { class: 'trait-ev' }, evidence(f)))))
      : h('p', { class: 'muted small' }, empty));
  parts.push(h('div', { class: 'profile-cols' },
    col('What you value', 'good', r.likes, 'No clear favorites yet — rate more games.'),
    col('What puts you off', 'bad', r.dislikes, 'No clear dislikes yet.')));

  const w = r.wish;
  if (w && (w.fits.length || w.warns.length)) {
    const row = (x, reason) => h('li', {},
      h('button', { type: 'button', class: 'trait-name link-btn', onclick: () => onOpen && onOpen(x.g.id) }, x.g.title),
      h('span', { class: 'trait-ev' }, `${whereLabel(x.g)} · ${reason}`));
    parts.push(h('div', { class: 'profile-cols wish-cols' },
      h('div', { class: 'profile-col good' }, h('h3', {}, 'From your wishlist and backlog, likely to click'),
        w.fits.length ? h('ul', { class: 'trait-list' }, w.fits.map((x) => row(x, `has ${joinRu(x.pros.slice(0, 3))}`)))
          : h('p', { class: 'muted small' }, 'No clear matches yet.')),
      h('div', { class: 'profile-col bad' }, h('h3', {}, 'Might not click'),
        w.warns.length ? h('ul', { class: 'trait-list' }, w.warns.map((x) => row(x, `has ${joinRu(x.cons.slice(0, 2))}`)))
          : h('p', { class: 'muted small' }, 'Nothing worrying found.'))));
  }

  const hb = habits(r);
  if (hb.length) {
    parts.push(h('div', { class: 'habits' }, h('h3', {}, 'Habits'),
      h('dl', {}, hb.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))));
  }

  parts.push(h('div', { class: 'profile-foot' },
    h('p', { class: 'muted small' }, `Based on ${games(r.played)}: ratings, statuses, hours and favorites, plus genres and tags from RAWG. The more rated games, the more accurate it gets.`),
    h('button', { type: 'button', class: 'btn ghost small', onclick: () => copyForClaude(list) }, h('span', { class: 'ic', html: ICONS.link }), 'Copy for Claude')));

  return h('section', { class: 'panel profile' }, parts);
}

// ---------- Текст для разбора в чате ----------

const GROUPS = [['completed', 'Completed'], ['played', 'Played'], ['playing', 'Playing now'], ['shelved', 'Shelved'], ['dropped', 'Dropped'], ['backlog', 'Want to play'], ['unlaunched', 'Own on Steam, never launched'], ['wishlist', 'Want to buy']];

export function promptText(list) {
  const lines = [
    'Here’s my game list from my personal tracker. Build a profile of me as a player: what I value most in games, which elements I enjoy, what puts me off and why I drop games. Use the statuses, ratings (out of 5), hours, genres, tags and my reviews. Write a short conclusion and recommend 5 games I’m likely to enjoy.',
    '',
  ];
  for (const [st, title] of GROUPS) {
    const gs = list.filter((g) => g.status === st);
    if (!gs.length) continue;
    lines.push(`${title}:`);
    for (const g of gs) {
      const bits = [];
      if (g.year) bits.push(String(g.year));
      if (g.rating) bits.push(`${ratingText(g.rating)}/5`);
      if (g.favorite) bits.push('favorite');
      if (g.status === 'wishlist' && g.desire) bits.push(['want it, but it can wait', 'will play it soon after buying', 'will play it right after buying'][g.desire - 1]);
      const kinds = [...new Set([...(g.genres || []), ...(g.tags || []).filter((t) => TAGS[String(t).toLowerCase()])])].slice(0, 8);
      if (kinds.length) bits.push(kinds.join(', '));
      let line = `- ${g.title}${bits.length ? ` (${bits.join('; ')})` : ''}`;
      const review = [g.review, g.notes].filter(Boolean).join(' / ').replace(/\s+/g, ' ').trim();
      if (review) line += ` — “${review.length > 400 ? review.slice(0, 400) + '…' : review}”`;
      lines.push(line);
    }
    lines.push('');
  }
  return lines.join('\n').slice(0, 30000);
}

async function copyForClaude(list) {
  const text = promptText(list);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }, text);
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Copied — paste it into a chat with Claude');
}
