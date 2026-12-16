// Поиск игр, обложек и данных в базе RAWG (rawg.io). Нужен бесплатный ключ.

const BASE = 'https://api.rawg.io/api';

export class RawgError extends Error {
  constructor(kind, status) {
    super(kind);
    this.kind = kind; // 'key' | 'http' | 'network'
    this.status = status;
  }
}

async function get(path, key, params = {}, signal) {
  const qs = new URLSearchParams({ key, ...params });
  let r;
  try {
    r = await fetch(`${BASE}${path}?${qs}`, { signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new RawgError('network');
  }
  if (r.status === 401 || r.status === 403) throw new RawgError('key', r.status);
  if (!r.ok) throw new RawgError('http', r.status);
  return r.json();
}

// Жанры показываем как в RAWG (по-английски). Раньше они сохранялись по-русски —
// GENRES_FROM_RU переводит старые записи обратно.
export const GENRES_FROM_RU = {
  'Экшен': 'Action', 'Приключения': 'Adventure', 'Шутер': 'Shooter', 'Инди': 'Indie',
  'Платформер': 'Platformer', 'Головоломка': 'Puzzle', 'Гонки': 'Racing', 'Стратегия': 'Strategy',
  'Симулятор': 'Simulation', 'Аркада': 'Arcade', 'Файтинг': 'Fighting', 'Спорт': 'Sports',
  'Семейные': 'Family', 'Настольные': 'Board Games', 'Обучающие': 'Educational', 'Карточные': 'Card',
  'Казуальные': 'Casual',
};
export const genreRu = (g) => (g === 'Massively Multiplayer' ? 'MMO' : g);

function normalize(x) {
  const image = x.background_image || '';
  return {
    rawgId: x.id,
    rawgSlug: x.slug,
    title: x.name,
    year: x.released ? Number(x.released.slice(0, 4)) : null,
    released: x.released || '',
    image,
    shots: (x.short_screenshots || []).map((s) => s.image).filter((u) => u && u !== image).slice(0, 6),
    platforms: (x.platforms || []).map((p) => p.platform && p.platform.name).filter(Boolean),
    genres: (x.genres || []).map((g) => genreRu(g.name)),
    tags: tagNames(x.tags),
    rawgPlaytime: x.playtime || null,
    rawgRating: x.rating || 0,
    ratingsCount: x.ratings_count || 0,
    metacritic: x.metacritic || null,
  };
}

// Английские названия тегов (по ним строится игровой профиль)
function tagNames(tags) {
  return (tags || []).filter((t) => !t.language || t.language === 'eng').map((t) => t.name).filter(Boolean);
}

// Подробности об игре: теги, студии, средняя длительность
export async function gameDetails(key, rawgId, signal) {
  const x = await get(`/games/${rawgId}`, key, {}, signal);
  return {
    tags: tagNames(x.tags),
    developers: (x.developers || []).map((d) => d.name).filter(Boolean),
    rawgPlaytime: x.playtime || null,
    genres: (x.genres || []).map((g) => genreRu(g.name)),
    year: x.released ? Number(x.released.slice(0, 4)) : null,
    released: x.released || '',
  };
}

export async function searchGames(key, query, signal) {
  const j = await get('/games', key, { search: query, page_size: '12' }, signal);
  return (j.results || []).map(normalize);
}

export async function checkKey(key) {
  await get('/platforms', key, { page_size: '1' });
  return true;
}

// Номер игры в Steam (если она там есть) — для ссылки на магазин и вертикальной обложки.
// findSteamAppId: '' — игры в Steam нет; ошибка сети — исключение (проверим в другой раз).
export async function findSteamAppId(key, rawgId) {
  const j = await get(`/games/${rawgId}/stores`, key);
  for (const s of j.results || []) {
    const m = /store\.steampowered\.com\/app\/(\d+)/.exec(s.url || '');
    if (m) return m[1];
  }
  return '';
}

export async function steamAppId(key, rawgId) {
  try { return (await findSteamAppId(key, rawgId)) || null; } catch { return null; }
}

export const steamPage = (appId) => `https://store.steampowered.com/app/${appId}/`;
export const steamSearch = (title) => `https://store.steampowered.com/search/?term=${encodeURIComponent(title || '')}`;

export const steamPosters = (appId) => [
  `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900.jpg`,
  `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`,
];

// Просим у RAWG уменьшенную копию картинки, чтобы список грузился быстро
export function sized(url, w = 420) {
  if (!url || !url.includes('media.rawg.io/media/')) return url;
  if (url.includes('/media/resize/') || url.includes('/media/crop/')) return url;
  return url.replace('media.rawg.io/media/', `media.rawg.io/media/resize/${w}/-/`);
}

// Скриншоты игры (полный размер; уменьшенные копии — через sized)
export async function screenshots(key, rawgId, signal) {
  const j = await get(`/games/${rawgId}/screenshots`, key, { page_size: '12' }, signal);
  return (j.results || []).filter((x) => !x.is_deleted).map((x) => x.image).filter(Boolean);
}

export const rawgPage = (slug) => `https://rawg.io/games/${encodeURIComponent(slug)}`;

// ----- Для ленты рекомендаций -----

// Подборка игр по жанру или тегу
export async function discover(key, params, signal) {
  const j = await get('/games', key, { page_size: '20', exclude_additions: 'true', ...params }, signal);
  return { items: (j.results || []).map(normalize), more: !!j.next };
}

// Описание игры (на английском — так его отдаёт RAWG) и студии
export async function aboutGame(key, rawgId, signal) {
  const x = await get(`/games/${rawgId}`, key, {}, signal);
  return {
    description: String(x.description_raw || '').replace(/\r/g, '').trim(),
    developers: (x.developers || []).map((d) => d.name).filter(Boolean),
    metacritic: x.metacritic || null,
    tags: tagNames(x.tags),
    rawgPlaytime: x.playtime || null,
  };
}

// Трейлеры (видео из Steam, если RAWG их знает)
export async function trailers(key, rawgId, signal) {
  try {
    const j = await get(`/games/${rawgId}/movies`, key, {}, signal);
    return (j.results || [])
      .map((m) => ({ name: m.name || '', preview: https(m.preview), src: https((m.data && (m.data['480'] || m.data.max)) || '') }))
      .filter((m) => m.src);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    return [];
  }
}

const https = (u) => (u ? String(u).replace(/^http:\/\//, 'https://') : '');
