// Игровой профиль: что человек ценит в играх и что его отталкивает.
// Считается на устройстве по оценкам, статусам, часам и тегам игр из RAWG.

import { h, plural, ratingText, toast, ICONS } from './util.js';

// Теги RAWG → как назвать по-русски и к какому типу игрока они тянут
const TAGS = {
  'story rich': ['сильный сюжет', 'story'],
  'atmospheric': ['атмосфера', 'aesthetic'],
  'great soundtrack': ['хорошая музыка', 'aesthetic'],
  'beautiful': ['красивая картинка', 'aesthetic'],
  'pixel graphics': ['пиксель-арт', 'aesthetic'],
  'hand-drawn': ['рисованная графика', 'aesthetic'],
  'open world': ['открытый мир', 'explore'],
  'exploration': ['исследование мира', 'explore'],
  'sandbox': ['песочницы', 'explore'],
  'survival': ['выживание', 'explore'],
  'crafting': ['крафт', 'explore'],
  'base building': ['строительство базы', 'explore'],
  'metroidvania': ['метроидвании', 'explore'],
  'difficult': ['высокая сложность', 'challenge'],
  'souls-like': ['соулслайки', 'challenge'],
  'roguelike': ['рогалики', 'challenge'],
  'rogue-lite': ['рогалики', 'challenge'],
  'roguelite': ['рогалики', 'challenge'],
  'bullet hell': ['буллет-хеллы', 'challenge'],
  'choices matter': ['выборы с последствиями', 'story'],
  'multiple endings': ['несколько концовок', 'story'],
  'emotional': ['эмоциональные истории', 'story'],
  'mystery': ['тайны и загадки сюжета', 'story'],
  'detective': ['детективы', 'story'],
  'visual novel': ['визуальные новеллы', 'story'],
  'walking simulator': ['симуляторы ходьбы', 'story'],
  'nonlinear': ['нелинейность', 'story'],
  'jrpg': ['JRPG', 'story'],
  'horror': ['хорроры', 'horror'],
  'psychological horror': ['психологический хоррор', 'horror'],
  'survival horror': ['хорроры', 'horror'],
  'dark': ['мрачная атмосфера', 'horror'],
  'gore': ['жестокость и кровь', 'horror'],
  'zombies': ['зомби', 'horror'],
  'turn-based': ['пошаговость', 'strategy'],
  'turn-based combat': ['пошаговость', 'strategy'],
  'turn-based strategy': ['пошаговость', 'strategy'],
  'tactical': ['тактика', 'strategy'],
  'strategy': ['стратегии', 'strategy'],
  'rts': ['стратегии в реальном времени', 'strategy'],
  'card game': ['карточные игры', 'strategy'],
  'deckbuilding': ['колодостроение', 'strategy'],
  'city builder': ['градостроение', 'strategy'],
  'party-based rpg': ['партийные RPG', 'strategy'],
  'puzzle': ['головоломки', 'puzzle'],
  'point & click': ['point-and-click квесты', 'puzzle'],
  'physics': ['физические задачки', 'puzzle'],
  'fps': ['шутеры', 'action'],
  'shooter': ['шутеры', 'action'],
  'fast-paced': ['высокий темп', 'action'],
  'hack and slash': ['слэшеры', 'action'],
  'fighting': ['файтинги', 'action'],
  'racing': ['гонки', 'action'],
  'multiplayer': ['мультиплеер', 'social'],
  'online multiplayer': ['мультиплеер', 'social'],
  'massively multiplayer': ['MMO', 'social'],
  'mmo': ['MMO', 'social'],
  'co-op': ['кооператив', 'social'],
  'online co-op': ['кооператив', 'social'],
  'cooperative': ['кооператив', 'social'],
  'pvp': ['PvP', 'social'],
  'competitive': ['соревновательность', 'social'],
  'relaxing': ['спокойный темп', 'cozy'],
  'cute': ['милота', 'cozy'],
  'farming sim': ['фермы', 'cozy'],
  'life sim': ['симуляторы жизни', 'cozy'],
  'stealth': ['стелс', null],
  'funny': ['юмор', null],
  'comedy': ['юмор', null],
  'anime': ['аниме-стилистика', null],
  'sci-fi': ['научная фантастика', null],
  'fantasy': ['фэнтези', null],
  'dark fantasy': ['тёмное фэнтези', null],
  'cyberpunk': ['киберпанк', null],
  'post-apocalyptic': ['постапокалипсис', null],
  'space': ['космос', null],
  'historical': ['исторический сеттинг', null],
  'medieval': ['средневековье', null],
  'war': ['война', null],
  'female protagonist': ['героиня в главной роли', null],
  'first-person': ['вид от первого лица', null],
  'third person': ['вид от третьего лица', null],
  'isometric': ['изометрия', null],
  'platformer': ['платформеры', null],
  'action rpg': ['экшен-RPG', null],
  'character customization': ['настройка персонажа', null],
  'loot': ['сбор лута', null],
  'grind': ['гринд', null],
  'free to play': ['free-to-play', null],
  'replay value': ['реиграбельность', null],
  'rhythm': ['ритм-игры', null],
  'linear': ['линейность', null],
};

// Жанры (в игре они уже по-русски) → как назвать во фразе
const GENRES = {
  'Экшен': ['экшен', 'action'], 'RPG': ['RPG', null], 'Приключения': ['приключения', null], 'Шутер': ['шутеры', 'action'],
  'Инди': ['инди', null], 'Платформер': ['платформеры', null], 'Головоломка': ['головоломки', 'puzzle'], 'Гонки': ['гонки', 'action'],
  'Стратегия': ['стратегии', 'strategy'], 'Симулятор': ['симуляторы', null], 'Аркада': ['аркады', null], 'Файтинг': ['файтинги', 'action'],
  'Спорт': ['спортивные игры', null], 'Семейные': ['семейные игры', 'cozy'], 'Настольные': ['настольные игры', 'strategy'],
  'Карточные': ['карточные игры', 'strategy'], 'Казуальные': ['казуальные игры', 'cozy'], 'MMO': ['MMO', 'social'],
};

// [название типа, кто это — одной фразой]
const TYPES = {
  story: ['ценитель историй', 'Вы играете ради сюжета: вам важны персонажи, выборы и эмоции.'],
  challenge: ['любитель вызова', 'Вы любите, когда игра сложная и победу приходится заслужить.'],
  explore: ['исследователь', 'Вы любите большие миры, где можно гулять и заглядывать в каждый угол.'],
  strategy: ['стратег', 'Вы любите думать наперёд и просчитывать ходы.'],
  aesthetic: ['эстет', 'Вы выбираете игры за атмосферу, музыку и красивую картинку.'],
  action: ['любитель драйва', 'Вы любите быстрый темп и хорошие бои.'],
  social: ['командный игрок', 'Вам больше нравится играть с друзьями, чем одному.'],
  horror: ['любитель ужасов', 'Вы любите, когда в игре по-настоящему страшно.'],
  cozy: ['любитель уютных игр', 'Вы играете, чтобы отдохнуть и расслабиться.'],
  puzzle: ['любитель головоломок', 'Вы любите игры, где нужно подумать.'],
};

// Для подборки: по названию черты — какие жанры и теги искать в RAWG
const GENRE_SLUGS = {
  'Экшен': 'action', 'Приключения': 'adventure', 'RPG': 'role-playing-games-rpg', 'Шутер': 'shooter', 'Инди': 'indie',
  'Платформер': 'platformer', 'Головоломка': 'puzzle', 'Гонки': 'racing', 'Стратегия': 'strategy', 'Симулятор': 'simulation',
  'Аркада': 'arcade', 'Файтинг': 'fighting', 'Спорт': 'sports', 'Семейные': 'family', 'Настольные': 'board-games',
  'Обучающие': 'educational', 'Карточные': 'card', 'Казуальные': 'casual', 'MMO': 'massively-multiplayer',
};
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
const stars = (r10) => `${String(Math.round(r10 * 5) / 10).replace('.', ',')}★`;
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const games = (n) => `${n} ${plural(n, ['игра', 'игры', 'игр'])}`;
const pct = (x) => `${Math.round(x * 100)}%`;

function joinRu(list) {
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} и ${list[list.length - 1]}`;
}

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

  const buckets = [['короткие (до 10 ч)', (x) => x <= 10], ['средние (10–30 ч)', (x) => x > 10 && x <= 30], ['длинные (от 30 ч)', (x) => x > 30]]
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
    genres: [...genres.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru')),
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

export const whereLabel = (g) => (g.status === 'wishlist' ? 'вишлист' : g.status === 'unlaunched' ? 'есть в Steam, не запускалась' : 'бэклог');

export function evidence(f) {
  const parts = [games(f.n)];
  if (f.ratings.length) parts.push(`в среднем ${stars(avg(f.ratings))}`);
  if (f.dropped) parts.push(`бросили ${f.dropped}`);
  else if (f.completed === f.n) parts.push(f.n === 2 ? 'обе пройдены' : 'все пройдены');
  return parts.join(' · ');
}

// Связный текст о человеке — по абзацам: кто вы, что нравится, как играете, что в вишлисте
function summarize(r) {
  const paras = [];
  paras.push(r.type
    ? `Ваш тип — ${TYPES[r.type][0]}. ${TYPES[r.type][1]}`
    : 'У вас нет явного любимого жанра: вам интересно понемногу всё.');

  const union = (fs) => [...new Set(fs.flatMap((f) => f.games))];
  const taste = [];
  if (r.likes.length) {
    const top = r.likes.slice(0, 3);
    const rs = union(top).filter((g) => g.rating).map((g) => g.rating);
    taste.push(`Что вам нравится больше всего: ${joinRu(top.map((f) => f.label))}.${rs.length ? ` Таким играм вы в среднем ставите ${score(avg(rs))}.` : ''}`);
  }
  if (r.dislikes.length) {
    const bad = r.dislikes.slice(0, 2);
    const gs = union(bad);
    const d = gs.filter((g) => g.status === 'dropped').length;
    const n = gs.length;
    const what = `Что вам не заходит: ${joinRu(bad.map((f) => f.label))}.`;
    if (d === n) taste.push(`${what} ${n === 1 ? 'Единственную такую игру вы бросили.' : `Все ${n} ${plural(n, ['такую игру', 'такие игры', 'таких игр'])} вы бросили.`}`);
    else if (d) taste.push(`${what} Из ${n} ${plural(n, ['такой игры', 'таких игр', 'таких игр'])} вы бросили ${d}.`);
    else taste.push(`${what} Таким играм вы ставите оценки ниже обычного.`);
  }
  paras.push(...taste);

  if (r.length) {
    const best = r.length.best;
    const worst = r.length.worst;
    const b = best.label.split(' (')[0];
    const w = worst.label.split(' (')[0];
    paras.push(worst.rate === 0
      ? `${cap(b)} игры вы проходите до конца ${rateText(best.rate)}, а ${w} пока не прошли ни одной.`
      : `${cap(b)} игры вы проходите до конца ${rateText(best.rate)}, а ${w} — ${rateText(worst.rate)}.`);
  }

  const w = r.wish;
  if (w && w.count) {
    const parts = [];
    const g2 = w.genres.filter(([, n]) => n >= 2).slice(0, 2).map(([gn]) => gn.toLowerCase());
    parts.push(`В вишлисте ${games(w.count)}${g2.length ? `, в основном ${joinRu(g2)}` : ''}.`);
    const hot = w.hottest;
    if (hot.length) {
      parts.push(`Больше всего вы хотите ${joinRu(hot.map((g) => `«${g.title}»`))}: ${hot.length === 1 ? 'её' : 'их'} пройдёте сразу, как купите.`);
    }
    const hotIds = new Set(hot.map((g) => g.id));
    const fits = w.fits.filter((x) => x.g.status === 'wishlist' && !hotIds.has(x.g.id)).slice(0, 2).map((x) => `«${x.g.title}»`);
    if (fits.length) parts.push(`Под ваш вкус лучше всего ${fits.length === 1 ? 'подходит' : 'подходят'} ${joinRu(fits)}.`);
    paras.push(parts.join(' '));
  }
  return paras;
}

// «в 56% случаев», «почти всегда», «ни разу»
function rateText(x) {
  if (x === 0) return 'ни разу';
  if (x >= 0.95) return 'почти всегда';
  if (x >= 0.45 && x <= 0.55) return 'примерно в половине случаев';
  return `в ${pct(x)} случаев`;
}
const score = (r10) => `${String(Math.round(r10 * 5) / 10).replace('.', ',')} из 5`;

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function habits(r) {
  const items = [];
  if (r.completion != null) {
    const t = r.completion >= 0.8 ? 'Почти всегда проходите начатое до конца' : r.completion <= 0.5 ? 'Легко бросаете то, что не зацепило' : 'Чаще проходите начатое, чем бросаете';
    items.push(['Прохождение', `${t}: пройдено ${pct(r.completion)} игр.`]);
  }
  if (r.length) items.push(['Длина игр', `${cap(r.length.best.label)} проходите до конца ${rateText(r.length.best.rate)}, ${r.length.worst.label} — ${rateText(r.length.worst.rate)}.`]);
  if (r.critic) {
    const t = { generous: 'Оцениваете щедро: высокие оценки у вас не редкость', strict: 'Оцениваете строго: высокую оценку надо заслужить', balanced: 'Оцениваете ровно и пользуетесь всей шкалой' }[r.critic.style];
    items.push(['Оценки', `${t}. Средняя оценка — ${String(Math.round(r.critic.avg * 10) / 10).replace('.', ',')} из 5.`]);
  }
  if (r.studios && r.studios.length) {
    items.push(['Любимые студии', r.studios.map((s) => `${s.name} (${games(s.n)}${s.ratings.length ? `, ${stars(avg(s.ratings))}` : ''})`).join(', ') + '.']);
  }
  if (r.era) items.push(['Эпоха', `Больше всего вам нравятся игры ${r.era}-х.`]);
  if (r.backlog) {
    const y = r.backlog.years;
    const t = y < 1 ? `меньше чем на год` : `примерно на ${Math.round(y)} ${plural(Math.round(y), ['год', 'года', 'лет'])}`;
    items.push(['Бэклог', `${games(r.backlog.backlog)}. В вашем темпе (${r.backlog.pace} за последний год) этого хватит ${t}.`]);
  }
  return items;
}

// ---------- Отрисовка ----------

export function renderProfile(list, { enrich, onEnrich, onOpen }) {
  const r = analyze(list);
  const parts = [h('h2', {}, 'Ваш игровой профиль')];

  if (enrich && enrich.running) {
    parts.push(h('div', { class: 'results-msg' }, h('span', { class: 'spinner' }), `Подтягиваю из RAWG теги и студии игр: ${enrich.done} из ${enrich.total}…`));
  } else if (enrich && enrich.missing > 0 && onEnrich) {
    parts.push(h('button', { type: 'button', class: 'link-btn small', onclick: onEnrich }, h('span', { class: 'ic', html: ICONS.search }),
      `Подтянуть теги и студии для ${games(enrich.missing)} — профиль станет точнее`));
  }

  if (!r.enough) {
    const need = Math.max(0, 5 - r.played);
    parts.push(h('p', { class: 'muted' }, need
      ? `Профиль появится, когда наберётся хотя бы 5 сыгранных игр со статусами «Прошёл», «Играл», «Отложил» или «Бросил». Осталось добавить ${games(need)}. Оценки сделают выводы точнее.`
      : 'Мало данных о самих играх: нужны жанры и теги. Добавляйте игры через поиск по названию — тогда всё подтянется само.'));
    return h('section', { class: 'panel profile' }, parts);
  }

  parts.push(h('div', { class: 'profile-summary' }, r.summaryParts.map((t) => h('p', {}, t))));

  const col = (title, cls, items, empty) => h('div', { class: `profile-col ${cls}` },
    h('h3', {}, title),
    items.length
      ? h('ul', { class: 'trait-list' }, items.map((f) => h('li', {}, h('span', { class: 'trait-name' }, f.label), h('span', { class: 'trait-ev' }, evidence(f)))))
      : h('p', { class: 'muted small' }, empty));
  parts.push(h('div', { class: 'profile-cols' },
    col('Что вы цените', 'good', r.likes, 'Пока не видно явных любимых элементов — нужно больше игр с оценками.'),
    col('Что отталкивает', 'bad', r.dislikes, 'Явных антипатий пока не видно.')));

  const w = r.wish;
  if (w && (w.fits.length || w.warns.length)) {
    const row = (x, reason) => h('li', {},
      h('button', { type: 'button', class: 'trait-name link-btn', onclick: () => onOpen && onOpen(x.g.id) }, x.g.title),
      h('span', { class: 'trait-ev' }, `${whereLabel(x.g)} · ${reason}`));
    parts.push(h('div', { class: 'profile-cols wish-cols' },
      h('div', { class: 'profile-col good' }, h('h3', {}, 'Из вишлиста и бэклога, скорее всего, зайдут'),
        w.fits.length ? h('ul', { class: 'trait-list' }, w.fits.map((x) => row(x, `есть ${joinRu(x.pros.slice(0, 3))}`)))
          : h('p', { class: 'muted small' }, 'Явных попаданий во вкус пока не видно.')),
      h('div', { class: 'profile-col bad' }, h('h3', {}, 'Могут не зайти'),
        w.warns.length ? h('ul', { class: 'trait-list' }, w.warns.map((x) => row(x, `есть ${joinRu(x.cons.slice(0, 2))}`)))
          : h('p', { class: 'muted small' }, 'Ничего настораживающего не нашлось.'))));
  }

  const hb = habits(r);
  if (hb.length) {
    parts.push(h('div', { class: 'habits' }, h('h3', {}, 'Привычки'),
      h('dl', {}, hb.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))));
  }

  parts.push(h('div', { class: 'profile-foot' },
    h('p', { class: 'muted small' }, `Учтено ${games(r.played)}: оценки, статусы, часы и избранное, плюс жанры и теги из RAWG. Чем больше игр с оценками, тем точнее выводы.`),
    h('button', { type: 'button', class: 'btn ghost small', onclick: () => copyForClaude(list) }, h('span', { class: 'ic', html: ICONS.link }), 'Скопировать для Claude')));

  return h('section', { class: 'panel profile' }, parts);
}

// ---------- Текст для разбора в чате ----------

const GROUPS = [['completed', 'Прошёл'], ['played', 'Играл'], ['playing', 'Играю сейчас'], ['shelved', 'Отложил'], ['dropped', 'Бросил'], ['backlog', 'Хочу пройти'], ['wishlist', 'Хочу купить']];

export function promptText(list) {
  const lines = [
    'Вот мой список игр из личного трекера. Составь мой портрет как игрока: что я ценю в играх больше всего, какие элементы мне нравятся, что отталкивает и почему я бросаю игры. Опирайся на статусы, оценки (из 5), часы, жанры, теги и мои отзывы. Сделай короткое заключение и посоветуй 5 игр, которые мне, скорее всего, зайдут.',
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
      if (g.favorite) bits.push('в избранном');
      if (g.status === 'wishlist' && g.desire) bits.push(['хочу, но полежит в бэклоге', 'пройду почти сразу после покупки', 'пройду сразу после покупки'][g.desire - 1]);
      const kinds = [...new Set([...(g.genres || []), ...(g.tags || []).filter((t) => TAGS[String(t).toLowerCase()])])].slice(0, 8);
      if (kinds.length) bits.push(kinds.join(', '));
      let line = `- ${g.title}${bits.length ? ` (${bits.join('; ')})` : ''}`;
      const review = [g.review, g.notes].filter(Boolean).join(' / ').replace(/\s+/g, ' ').trim();
      if (review) line += ` — «${review.length > 400 ? review.slice(0, 400) + '…' : review}»`;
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
  toast('Скопировано — вставьте в чат с Claude');
}
