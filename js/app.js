// Игротека — трекер пройденных игр. Главный файл: экраны и окна.

import * as store from './store.js';
import { STATUSES } from './store.js';
import * as rawg from './rawg.js';
import { sync } from './sync.js';
import { renderStats } from './stats.js';
import { renderProfile } from './profile.js';
import { PRESETS, presetSvg, avatarEl, fileToAvatar } from './avatars.js';
import { desireInput, desireMini, DESIRE } from './desire.js';
import { renderFeed, leaveFeed, feedDataChanged } from './feed.js';
import { favTop, topCandidates, placeInTop, TOP_SIZE } from './favorites.js';
import { findSame } from './match.js';
import * as steamSync from './steam.js';
import { refreshArt, reviewTone, countText, igdbItems, steamLabel } from './art.js';
import * as about from './about.js';
import {
  $, $$, h, uid, plural, debounce, fmtDate, todayISO, norm, hashHue,
  ratingText, starsText, saveFile, fileToCover, probeImage, toast, ICONS,
} from './util.js';

const VERSION = '1.16.2';

// Запущено ли как приложение для Android (APK), а не в браузере
const isNativeApp = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
let buildInfo = null; // в APK: версия сборки и ссылка на свежий APK
const NATIVE_AUTH_URL = 'com.igroteka.app://auth'; // ссылки из писем открывают приложение для Android или Windows
const desktopVersion = (navigator.userAgent.match(/IgrotekaDesktop\/([\d.]+)/) || [])[1] || '';
const isDesktopApp = !!desktopVersion; // приложение для Windows (окно с этим же сайтом)
const authReturnUrl = () => (isNativeApp || isDesktopApp ? NATIVE_AUTH_URL : siteUrl());

// ---------- Настройки ----------

let CONFIG = {};
let configBroken = false;
try {
  CONFIG = (await import('../config.js')).CONFIG || {};
} catch (e) {
  configBroken = true;
  console.warn('config.js could not be read', e);
}

const LS_KEY = 'igroteka.settings';
function readLocal() {
  try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; }
}
let local = readLocal();
function saveLocal(patch) {
  local = { ...local, ...patch };
  for (const k of Object.keys(local)) if (local[k] === '' || local[k] == null) delete local[k];
  localStorage.setItem(LS_KEY, JSON.stringify(local));
}
const cfg = {
  get rawgKey() { return String(local.rawgKey || CONFIG.RAWG_KEY || '').trim(); },
  // Сервер синхронизации задаётся в config.js; поля в Настройках — только пока config.js пуст
  get supabaseUrl() { return String(CONFIG.SUPABASE_URL || local.supabaseUrl || '').trim(); },
  get supabaseKey() { return String(CONFIG.SUPABASE_URL ? CONFIG.SUPABASE_KEY || '' : local.supabaseKey || '').trim(); },
  get theme() { return local.theme || 'system'; },
};

// ---------- Тема ----------

const mqLight = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const t = cfg.theme === 'system' ? (mqLight.matches ? 'light' : 'dark') : cfg.theme;
  document.documentElement.dataset.theme = t;
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'light' ? '#f4f5f8' : '#101218');
  // В Android-приложении — цвет значков в строке состояния под тему
  const bars = isNativeApp && window.Capacitor.Plugins && window.Capacitor.Plugins.SystemBars;
  if (bars && bars.setStyle) bars.setStyle({ style: t === 'light' ? 'LIGHT' : 'DARK' }).catch(() => {});
}

// Ссылка на APK: из сборки, из config.js или по адресу сайта на GitHub Pages
// Установщик для Windows лежит в том же разделе Releases, что и APK
const exeUrl = () => apkUrl().replace(/igroteka\.apk$/, 'igroteka-setup.exe');

function apkUrl() {
  if (buildInfo && buildInfo.apkUrl) return buildInfo.apkUrl;
  if (CONFIG.APK_URL) return CONFIG.APK_URL;
  const host = location.hostname;
  const repo = location.pathname.split('/').filter(Boolean)[0];
  if (host.endsWith('.github.io') && repo) {
    return `https://github.com/${host.split('.')[0]}/${repo}/releases/latest/download/igroteka.apk`;
  }
  return '';
}
mqLight.addEventListener('change', applyTheme);

// ---------- Состояние экранов ----------

// Лента «Для вас» пока выключена: код остаётся, вернём, когда доработаем.
// Включить у себя для проверки: localStorage['igroteka.feedOn'] = '1'
const FEED_ON = (() => { try { return localStorage.getItem('igroteka.feedOn') === '1'; } catch { return false; } })();
if (FEED_ON) document.querySelectorAll('[data-nav="feed"]').forEach((a) => { a.hidden = false; });
const VIEWS = { library: 'Library', backlog: 'Backlog', wishlist: 'Wishlist', ...(FEED_ON ? { feed: 'For you' } : {}), stats: 'Stats', settings: 'Settings' };
const ui = {
  library: { q: '', status: 'all', sort: 'updated', platform: '', genre: '', release: '' },
  backlog: { q: '', status: 'all', sort: 'added', platform: '', genre: '', release: '' },
  wishlist: { q: '', sort: 'desire', platform: '', genre: '', release: '' },
};
let listCtx = null;
let editorCtx = null;
let syncReady = null; // подключение к Supabase при запуске

const currentView = () => {
  const r = location.hash.replace(/^#\/?/, '');
  return VIEWS[r] ? r : 'library';
};

const byTitle = (a, b) => a.title.localeCompare(b.title, 'en');
const releaseKey = (g) => g.released || (g.year ? `${g.year}-00` : '');
const SORTS = [
  ['desire', 'Most wanted first'],
  ['updated', 'Recently updated'],
  ['added', 'Recently added'],
  ['finished', 'By completion date'],
  ['rating', 'By rating'],
  ['title', 'By title'],
  ['year', 'By release date'],
];
const SORTERS = {
  desire: (a, b) => (b.desire || 0) - (a.desire || 0) || (b.createdAt || 0) - (a.createdAt || 0),
  updated: (a, b) => b.updatedAt - a.updatedAt,
  added: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
  finished: (a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || '') || byTitle(a, b),
  rating: (a, b) => (b.rating || 0) - (a.rating || 0) || byTitle(a, b),
  title: byTitle,
  // Сначала новые; если известен только год — после игр с точной датой того же года, без даты — в конце
  year: (a, b) => releaseKey(b).localeCompare(releaseKey(a)) || byTitle(a, b),
};

const COMMON_PLATFORMS = ['PC', 'PlayStation 5', 'PlayStation 4', 'Xbox Series S/X', 'Xbox One', 'Nintendo Switch', 'Nintendo Switch 2', 'Steam Deck', 'iOS', 'Android', 'macOS'];

// Сохранение изменений + синхронизация
async function persist(g) {
  const rec = await store.saveGame(g);
  sync.schedule();
  return rec;
}

// Интерфейс стал английским (1.16): жанры, сохранённые по-русски, переводим обратно,
// а награды с русскими названиями загружаем заново (в Викиданных есть английские)
async function migrateToEnglish() {
  const fix = [];
  for (const g of store.games.values()) {
    if (g.deleted) continue;
    const p = {};
    if ((g.genres || []).some((x) => rawg.GENRES_FROM_RU[x])) {
      p.genres = [...new Set(g.genres.map((x) => rawg.genreRu(rawg.GENRES_FROM_RU[x] || x)))];
    }
    if ((g.awards || []).some((a) => /[а-яё]/i.test(a.n || ''))) p.awardsAt = 0;
    if (Object.keys(p).length) fix.push({ ...g, ...p });
  }
  if (fix.length) await store.saveMany(fix);
}

// ---------- Отрисовка ----------

function render() {
  const v = currentView();
  $$('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === v;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = `${VIEWS[v]} · gameTrack`;
  if (document.body.dataset.view === 'feed' && v !== 'feed') leaveFeed();
  if (v !== 'stats') favUi.editing = false;
  document.body.dataset.view = v;
  const root = $('#view');
  if (v === 'feed') { listCtx = null; renderFeedView(root); }
  else if (v === 'stats') { listCtx = null; renderStatsView(root); }
  else if (v === 'settings') { listCtx = null; renderSettings(root); }
  else renderList(root, v);
}

function onDataChange() {
  const v = currentView();
  if (v === 'feed') feedDataChanged();
  else if (v === 'stats') renderStatsView($('#view'));
  else if (v === 'settings') refreshDataSection();
  else if (listCtx && listCtx.view === v) updateList();
  else render();
}

// ----- Списки: библиотека, бэклог, вишлист -----

function renderList(root, view) {
  const f = ui[view];
  const search = h('input', {
    type: 'search', class: 'search-input', placeholder: 'Search by title', value: f.q,
    'aria-label': 'Search by title', autocomplete: 'off',
    oninput: (e) => { f.q = e.target.value; updateList(); },
  });
  const sorts = SORTS.filter(([k]) => (view === 'library' || k !== 'finished') && (view === 'wishlist' ? k !== 'rating' : k !== 'desire'));
  const sortSel = h('select', { class: 'select', 'aria-label': 'Sort', onchange: (e) => { f.sort = e.target.value; updateList(); } },
    sorts.map(([k, l]) => h('option', { value: k, selected: k === f.sort }, l)));
  const platformSel = h('select', { class: 'select', 'aria-label': 'Platform', onchange: (e) => { f.platform = e.target.value; updateList(); } });
  const genreSel = h('select', { class: 'select', 'aria-label': 'Genre', onchange: (e) => { f.genre = e.target.value; updateList(); } });
  const releaseSel = h('select', { class: 'select', 'aria-label': 'Release year', onchange: (e) => { f.release = e.target.value; updateList(); } });
  const chipsEl = view === 'library' || view === 'backlog' ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Status' }) : null;
  const countEl = h('div', { class: 'count' });
  const gridEl = h('div', { class: 'grid' });
  root.replaceChildren(...[
    h('div', { class: 'view-head' }, h('h1', {}, VIEWS[view]), countEl),
    h('div', { class: 'toolbar' },
      h('label', { class: 'search' }, h('span', { class: 'search-icon', html: ICONS.search }), search),
      h('div', { class: 'toolbar-selects' }, sortSel, genreSel, releaseSel, platformSel)),
    chipsEl,
    gridEl].filter(Boolean));
  listCtx = { view, chipsEl, gridEl, countEl, platformSel, genreSel, releaseSel };
  updateList();
}

function fillSelect(sel, options, value) {
  if (!sel) return;
  const has = options.some(([v]) => v === value);
  sel.replaceChildren(...options.map(([v, l]) => h('option', { value: v, selected: v === (has ? value : '') }, l)));
  return has ? value : '';
}

function fillReleaseSelect(sel, games, value) {
  const years = [...new Set(games.map((g) => g.year).filter(Boolean))].sort((a, b) => b - a);
  const decades = [...new Set(years.map((y) => Math.floor(y / 10) * 10))];
  const valid = new Set(['', ...decades.map((d) => `d${d}`), ...years.map((y) => `y${y}`)]);
  const v = valid.has(value) ? value : '';
  sel.replaceChildren(
    h('option', { value: '', selected: v === '' }, 'Any release year'),
    ...decades.map((d) => h('optgroup', { label: `${d}s` },
      h('option', { value: `d${d}`, selected: v === `d${d}` }, `All ${d}s`),
      ...years.filter((y) => Math.floor(y / 10) * 10 === d).map((y) => h('option', { value: `y${y}`, selected: v === `y${y}` }, `${y}`)))));
  sel.hidden = years.length === 0;
  return v;
}

function updateList() {
  if (!listCtx) return;
  const { view, chipsEl, gridEl, countEl, platformSel, genreSel, releaseSel } = listCtx;
  const f = ui[view];
  const all = store.visible().filter((g) => STATUSES[g.status] && STATUSES[g.status].group === view);

  if (chipsEl && view === 'backlog') {
    // Бэклог: свои планы и игры из Steam, которые ни разу не запускались
    const n = (st) => all.filter((g) => g.status === st).length;
    const show = n('unlaunched') > 0;
    chipsEl.hidden = !show;
    if (!show) f.status = 'all';
    chipsEl.replaceChildren(...[
      ['all', 'All', all.length, null],
      ['backlog', 'Backlog', n('backlog'), STATUSES.backlog.color],
      ['unlaunched', 'Never launched', n('unlaunched'), STATUSES.unlaunched.color],
    ].map(([k, label, cnt, color]) => h('button', {
      type: 'button', class: 'chip' + (f.status === k ? ' active' : ''), 'aria-pressed': String(f.status === k),
      onclick: () => { f.status = k; updateList(); },
    }, color ? h('i', { class: 'dot', style: { background: color } }) : null, label, h('span', { class: 'chip-n' }, cnt))));
  } else if (chipsEl) {
    const n = (fn) => all.filter(fn).length;
    const defs = [
      ['all', 'All', all.length, null],
      ['playing', 'Playing', n((g) => g.status === 'playing'), STATUSES.playing.color],
      ['completed', 'Completed', n((g) => g.status === 'completed'), STATUSES.completed.color],
      ['played', 'Played', n((g) => g.status === 'played'), STATUSES.played.color],
      ['shelved', 'Shelved', n((g) => g.status === 'shelved'), STATUSES.shelved.color],
      ['dropped', 'Dropped', n((g) => g.status === 'dropped'), STATUSES.dropped.color],
      ['fav', 'Favorites', n((g) => g.favorite), null],
    ];
    chipsEl.replaceChildren(...defs.map(([k, label, cnt, color]) => h('button', {
      type: 'button', class: 'chip' + (f.status === k ? ' active' : ''), 'aria-pressed': String(f.status === k),
      onclick: () => { f.status = k; updateList(); },
    },
    color ? h('i', { class: 'dot', style: { background: color } }) : k === 'fav' ? h('span', { class: 'chip-ic', html: ICONS.heartFill }) : null,
    label, h('span', { class: 'chip-n' }, cnt))));
  }

  const platforms = [...new Set(all.map((g) => g.platform).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
  f.platform = fillSelect(platformSel, [['', 'All platforms'], ...platforms.map((p) => [p, p])], f.platform);
  platformSel.hidden = platforms.length === 0;

  // Жанр: только те, что есть в этом списке, с количеством игр
  const genreCount = new Map();
  for (const g of all) for (const gn of g.genres || []) genreCount.set(gn, (genreCount.get(gn) || 0) + 1);
  const genres = [...genreCount.keys()].sort((a, b) => a.localeCompare(b, 'en'));
  f.genre = fillSelect(genreSel, [['', 'All genres'], ...genres.map((gn) => [gn, `${gn} (${genreCount.get(gn)})`])], f.genre);
  genreSel.hidden = genres.length === 0;

  // Год выхода: по десятилетиям и по годам
  f.release = fillReleaseSelect(releaseSel, all, f.release);

  let list = all;
  if ((view === 'library' || view === 'backlog') && f.status && f.status !== 'all') {
    list = f.status === 'fav' ? list.filter((g) => g.favorite) : list.filter((g) => g.status === f.status);
  }
  if (f.q) { const q = norm(f.q); list = list.filter((g) => norm(g.title).includes(q)); }
  if (f.platform) list = list.filter((g) => g.platform === f.platform);
  if (f.genre) list = list.filter((g) => (g.genres || []).includes(f.genre));
  if (f.release) {
    const n = Number(f.release.slice(1));
    list = list.filter((g) => g.year && (f.release[0] === 'd' ? Math.floor(g.year / 10) * 10 === n : g.year === n));
  }
  list.sort(SORTERS[f.sort] || SORTERS.updated);

  countEl.textContent = all.length ? `${list.length} ${plural(list.length, ['game', 'games'])}` : '';
  gridEl.replaceChildren(...(list.length ? list.map((g) => card(g, view)) : [emptyState(view, all.length)]));
}

function emptyState(view, total) {
  if (total) {
    return h('div', { class: 'empty' }, h('p', {}, 'Nothing found. Try a different search or filters.'));
  }
  const texts = {
    library: ['Nothing here yet', 'Add games you’ve finished, are playing now or dropped. You can rate them and set the platform.'],
    backlog: ['Your backlog is empty', 'Put games here that you own and want to play. When you start one, press “Start”.'],
    wishlist: ['Your wishlist is empty', 'Put games here that you want to buy. Bought one? Move it to the backlog with one tap.'],
  }[view];
  return h('div', { class: 'empty' },
    h('div', { class: 'empty-ic', html: ICONS.gamepad }),
    h('div', { class: 'empty-title' }, texts[0]),
    h('p', {}, texts[1]),
    h('button', { type: 'button', class: 'btn primary', onclick: startAdd }, h('span', { class: 'ic', html: ICONS.plus }), 'Add a game'),
    sync.state === 'signedout' && view === 'library'
      ? h('p', { class: 'muted small' }, 'Already keep a list on another device? Sign in under ', h('a', { href: '#/settings' }, 'Settings'), ' and your games will sync.')
      : null,
    !cfg.rawgKey && view === 'library'
      ? h('p', { class: 'muted small' }, 'To find games by title with covers, add a RAWG key in ', h('a', { href: '#/settings' }, 'Settings'), '.')
      : null);
}

function coverEl(g, w = 420) {
  const ph = () => h('div', { class: 'ph', style: { '--hue': String(hashHue(g.title)) } }, h('span', {}, g.title));
  if (!g.cover) return ph();
  // Если картинка не открылась — пробуем запасные, потом заглушка с названием
  const chain = [...new Set([g.cover, g.coverAlt, ...(g.images || [])].filter(Boolean))];
  let i = 0;
  const img = h('img', { src: rawg.sized(chain[0], w), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => {
    i++;
    if (chain[i]) img.src = rawg.sized(chain[i], w);
    else img.replaceWith(ph());
  });
  return img;
}

function card(g, view) {
  const st = STATUSES[g.status];
  // На карточке — год выхода игры и платформа
  const meta = [];
  if (g.year) meta.push(String(g.year));
  if (g.platform) meta.push(g.platform);
  const quick = view === 'backlog'
    ? { label: 'Start', icon: ICONS.play, run: () => quickStatus(g, 'playing') }
    : view === 'wishlist'
      ? { label: 'Bought → backlog', icon: ICONS.check, run: () => quickStatus(g, 'backlog') }
      : null;
  return h('article', { class: 'card' },
    h('button', { type: 'button', class: 'card-hit', onclick: () => openEditor(g), 'aria-label': `${g.title}: ${st.label}${view === 'wishlist' ? (g.desire ? `, ${DESIRE[g.desire].label}` : '') : g.rating ? `, rated ${ratingText(g.rating)}` : ''}` },
      h('div', { class: 'cover' },
        coverEl(g),
        view === 'library' || g.status === 'unlaunched' ? h('span', { class: 'badge' }, h('i', { class: 'dot', style: { background: st.color } }), st.label) : null,
        g.favorite ? h('span', { class: 'fav', html: ICONS.heartFill }) : null),
      h('div', { class: 'card-title' }, g.title),
      h('div', { class: 'card-meta' },
        view === 'wishlist' ? desireMini(g.desire) : g.rating ? h('span', { class: 'stars-mini' }, starsText(g.rating)) : null,
        meta.length ? h('span', { class: 'card-meta-text' }, meta.join(' · ')) : null)),
    g.steamAppId ? h('a', { class: 'card-steam', href: rawg.steamPage(g.steamAppId), target: '_blank', rel: 'noopener', title: 'Open on Steam', 'aria-label': `“${g.title}” on Steam` }, 'Steam', h('span', { class: 'ic', html: ICONS.external })) : null,
    quick ? h('button', { type: 'button', class: 'card-quick', onclick: quick.run }, h('span', { class: 'ic', html: quick.icon }), quick.label) : null);
}

async function quickStatus(g, status) {
  const before = { ...g };
  const next = { ...g, status, steamAuto: false };
  if (status === 'playing' && !next.startedAt) next.startedAt = todayISO();
  await persist(next);
  toast(`“${g.title}”: ${STATUSES[status].label}`, { label: 'Undo', run: () => persist({ ...store.games.get(g.id), status: before.status, startedAt: before.startedAt }) });
}

// ----- Добавление и поиск -----

function newGame(patch) {
  return {
    id: uid(), title: '', status: 'completed', rating: 0, platform: '', platforms: [], genres: [],
    year: null, cover: '', coverAlt: '', images: [], rawgId: null, rawgSlug: '',
    startedAt: '', finishedAt: '', hours: null, favorite: false, review: '', notes: '', deleted: false,
    ...patch,
  };
}

function favouritePlatform() {
  const m = new Map();
  for (const g of store.visible()) if (g.platform) m.set(g.platform, (m.get(g.platform) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

function fromRawg(r, status) {
  const fav = favouritePlatform();
  const platform = r.platforms.length === 1 ? r.platforms[0] : (r.platforms.includes(fav) ? fav : '');
  return newGame({
    title: r.title, status, platform, platforms: r.platforms, genres: r.genres, year: r.year, released: r.released || '',
    cover: r.image, images: [r.image, ...r.shots].filter(Boolean), rawgId: r.rawgId, rawgSlug: r.rawgSlug,
    tags: r.tags, rawgPlaytime: r.rawgPlaytime,
  });
}

function startAdd() {
  const v = currentView();
  const status = v === 'backlog' ? 'backlog' : v === 'wishlist' ? 'wishlist' : 'completed';
  openSearch({
    dialog: $('#modal'),
    title: 'Add a game',
    onPick: (r) => {
      const existing = findSame(store.visible(), { title: r.title, rawgId: r.rawgId });
      if (existing) { alreadyThere(existing); return; }
      const g = fromRawg(r, status);
      openEditor(g, { isNew: true });
      enrichSteam(g);
    },
    onManual: (q) => {
      const existing = q && findSame(store.visible(), { title: q });
      if (existing) { alreadyThere(existing); return; }
      openEditor(newGame({ title: q, status }), { isNew: true });
    },
  });
}

// Одну игру дважды не добавляем: открываем ту, что уже есть
function alreadyThere(g) {
  openEditor(g);
  toast(`“${g.title}” is already on your list: ${STATUSES[g.status] ? STATUSES[g.status].label : ''}`);
}

function openSearch({ dialog, title, initial = '', onPick, onManual, linking = false }) {
  const key = cfg.rawgKey;
  let ctrl = null;
  let lastQ = '';
  const input = h('input', { type: 'search', class: 'search-input', placeholder: 'Game title', value: initial, autocomplete: 'off', 'aria-label': 'Game title' });
  const results = h('div', { class: 'results', 'aria-live': 'polite' });
  const manualBtn = onManual
    ? h('button', { type: 'button', class: 'btn ghost wide', onclick: () => onManual(input.value.trim()) }, 'Add manually')
    : null;

  const setManualLabel = () => {
    if (!manualBtn) return;
    const q = input.value.trim();
    manualBtn.textContent = q ? `Add manually: “${q}”` : 'Add manually';
  };

  const message = (text, ...extra) => results.replaceChildren(h('div', { class: 'results-msg' }, h('p', {}, text), extra));

  const run = async () => {
    const q = input.value.trim();
    setManualLabel();
    if (!key) return;
    if (q.length < 2) { results.replaceChildren(); return; }
    if (q === lastQ) return;
    lastQ = q;
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    results.replaceChildren(h('div', { class: 'results-msg' }, h('span', { class: 'spinner' }), 'Searching…'));
    try {
      const list = await rawg.searchGames(key, q, ctrl.signal);
      if (q !== input.value.trim()) return;
      if (!list.length) { message('Nothing found. Try spelling the title differently or add the game manually.'); return; }
      results.replaceChildren(...list.map((r) => resultRow(r)));
    } catch (e) {
      if (e.name === 'AbortError') return;
      lastQ = '';
      if (e.kind === 'key') message('The RAWG key didn’t work. Check it in Settings.', h('a', { href: '#/settings', onclick: () => dialog.close() }, 'Open Settings'));
      else message('Couldn’t reach RAWG. Check your connection — or add the game manually.');
    }
  };

  function resultRow(r) {
    const existing = !linking && findSame(store.visible(), { title: r.title, rawgId: r.rawgId });
    return h('button', { type: 'button', class: 'result', onclick: () => onPick(r) },
      h('span', { class: 'result-thumb' }, r.image ? h('img', { src: rawg.sized(r.image, 200), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null),
      h('span', { class: 'result-text' },
        h('span', { class: 'result-title' }, r.title),
        h('span', { class: 'result-sub' }, [r.year, r.platforms.slice(0, 4).join(', ') + (r.platforms.length > 4 ? '…' : '')].filter(Boolean).join(' · '))),
      existing ? h('span', { class: 'tag' }, `already added: ${STATUSES[existing.status].label}`) : null);
  }

  const debounced = debounce(run, 380);
  input.addEventListener('input', () => { setManualLabel(); debounced(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); debounced.cancel(); run(); } });

  if (!key) {
    message(
      'Search with covers isn’t set up: it needs a free RAWG key. Add it in Settings — the setup guide explains how to get one. Meanwhile you can add the game manually.',
      h('a', { href: '#/settings', onclick: () => dialog.close() }, 'Open Settings'));
  }

  dialog.replaceChildren(h('div', { class: 'sheet search-sheet' },
    sheetHead(title, dialog),
    h('div', { class: 'sheet-body' },
      h('label', { class: 'search big' }, h('span', { class: 'search-icon', html: ICONS.search }), input),
      results,
      manualBtn,
      key ? h('p', { class: 'muted small attribution' }, 'Data and images: ', h('a', { href: 'https://rawg.io', target: '_blank', rel: 'noopener' }, 'RAWG.io')) : null)));
  showDialog(dialog);
  setManualLabel();
  setTimeout(() => input.focus(), 50);
  if (initial) run();
}

// Номер игры в Steam (для ссылки на магазин) и вертикальная обложка оттуда, если игра там есть
async function enrichSteam(draft) {
  const key = cfg.rawgKey;
  if (!key || !draft.rawgId) return;
  let appId;
  try { appId = await rawg.findSteamAppId(key, draft.rawgId); } catch { return; }
  const inEditor = () => editorCtx && editorCtx.draft.id === draft.id && editorCtx.draft.rawgId === draft.rawgId;
  if (inEditor()) { editorCtx.draft.steamAppId = appId; editorCtx.refreshLinks(); editorCtx.refreshExtra(); }
  let poster = null;
  if (appId) {
    for (const url of rawg.steamPosters(appId)) {
      if (await probeImage(url)) { poster = url; break; }
    }
  }
  const apply = (g) => {
    const bg = (g.images || []).find((u) => u.includes('rawg.io')) || g.cover;
    g.images = [poster, ...(g.images || []).filter((u) => u !== poster)];
    if (!g.cover || g.cover === bg) { g.cover = poster; g.coverAlt = bg; }
  };
  if (poster && inEditor()) {
    apply(editorCtx.draft);
    editorCtx.refreshCover();
  }
  const saved = store.games.get(draft.id);
  if (!saved || saved.deleted || saved.rawgId !== draft.rawgId) return;
  const copy = { ...saved, steamAppId: appId };
  const newPoster = poster && !(saved.images || []).includes(poster);
  if (newPoster) apply(copy);
  if (newPoster || saved.steamAppId !== appId) await persist(copy);
  if (appId) refreshArt({ ids: [draft.id] }).catch(() => {});
}

// Для игр, добавленных раньше, номер в Steam узнаём потихоньку в фоне
const steamFill = { running: false, failedAt: 0 };
const needsSteamId = (g) => g.rawgId && g.steamAppId === undefined;

// Точная дата выхода (для сортировки) — у игр, добавленных до 1.16.2, был только год
const relFill = { running: false, failedAt: 0 };
async function fillReleaseDates() {
  const key = cfg.rawgKey;
  if (!key || relFill.running || Date.now() - relFill.failedAt < 10 * 60 * 1000) return;
  const todo = store.visible().filter((g) => g.rawgId && g.released === undefined).map((g) => g.id);
  if (!todo.length) return;
  relFill.running = true;
  let found = [];
  const flush = async () => {
    if (!found.length) return;
    const recs = found.map(([id, released, year]) => {
      const g = store.games.get(id);
      return g && !g.deleted && g.released === undefined ? { ...g, released, year: g.year || year } : null;
    }).filter(Boolean);
    found = [];
    if (recs.length) { await store.saveMany(recs); sync.schedule(); }
  };
  try {
    for (const id of todo) {
      const g = store.games.get(id);
      if (!g || g.deleted || g.released !== undefined) continue;
      let d;
      try { d = await rawg.gameDetails(key, g.rawgId); } catch (e) {
        if (e.status === 404) d = { released: '', year: null }; else throw e;
      }
      found.push([id, d.released || '', d.year]);
      if (found.length >= 10) await flush();
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch { relFill.failedAt = Date.now(); }
  await flush();
  relFill.running = false;
}

async function fillSteamIds() {
  const key = cfg.rawgKey;
  if (!key || steamFill.running || Date.now() - steamFill.failedAt < 10 * 60 * 1000) return;
  const todo = store.visible().filter(needsSteamId).map((g) => g.id);
  if (!todo.length) return;
  steamFill.running = true;
  let found = [];
  const flush = async () => {
    if (!found.length) return;
    const recs = found.map(([id, appId, rawgId]) => store.games.get(id))
      .map((g, i) => (g && !g.deleted && g.rawgId === found[i][2] && g.steamAppId === undefined ? { ...g, steamAppId: found[i][1] } : null))
      .filter(Boolean);
    found = [];
    if (recs.length) { await store.saveMany(recs); sync.schedule(); }
  };
  try {
    for (const id of todo) {
      const g = store.games.get(id);
      if (!g || g.deleted || !needsSteamId(g)) continue;
      let appId;
      try { appId = await rawg.findSteamAppId(key, g.rawgId); } catch (e) {
        if (e.status === 404) appId = ''; else throw e; // игру убрали из RAWG — значит, и ссылки не будет
      }
      found.push([id, appId, g.rawgId]);
      if (found.length >= 10) await flush();
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch { steamFill.failedAt = Date.now(); }
  await flush();
  steamFill.running = false;
  refreshArt().catch((e) => console.warn('art', e));
}

// Ссылка на игру в Steam: страница магазина, а если номер неизвестен — поиск по названию
function steamLink(g) {
  if (g.steamAppId) return { href: rawg.steamPage(g.steamAppId), label: 'Steam page' };
  if (g.steamAppId === '' ) return null; // по данным RAWG, в Steam игры нет
  return g.title ? { href: rawg.steamSearch(g.title), label: 'Find on Steam' } : null;
}

// ----- Карточка игры (редактор) -----

function openEditor(game, { isNew = false } = {}) {
  const dialog = $('#modal');
  const draft = JSON.parse(JSON.stringify(game));
  const startStatus = game.status;
  editorCtx = { draft, refreshCover: () => {}, refreshLinks: () => {}, refreshExtra: () => {}, refreshAbout: () => {}, refreshShots: () => {} };
  let confirmDelete = false;
  let steamAsked = false;
  let artAsked = false;
  const load = { scores: false, shots: false, scoresAsked: false, shotsAsked: false };

  const rerender = () => {
    const scroll = $('.sheet-body', dialog)?.scrollTop || 0;
    dialog.replaceChildren(view());
    const body = $('.sheet-body', dialog);
    if (body) body.scrollTop = scroll;
  };

  function view() {
    const coverBox = h('div', { class: 'cover big' }, coverEl(draft, 640));
    editorCtx.refreshCover = () => coverBox.replaceChildren(coverEl(draft, 640));
    const linksBox = h('div', { class: 'editor-links' });
    const ext = (href, label, cls = '') => h('a', { class: `muted small ext ${cls}`.trim(), href, target: '_blank', rel: 'noopener' }, label, h('span', { class: 'ic', html: ICONS.external }));
    editorCtx.refreshLinks = () => {
      const st = steamLink(draft);
      linksBox.replaceChildren(...[
        st ? ext(st.href, st.label, 'steam-link') : null,
        draft.rawgSlug ? ext(rawg.rawgPage(draft.rawgSlug), 'RAWG page') : null,
      ].filter(Boolean));
    };
    editorCtx.refreshLinks();
    // Слева под обложкой: главная награда и оценка игроков в Steam
    const extraBox = h('div', { class: 'editor-extra' });
    editorCtx.refreshExtra = () => paintExtra(extraBox, draft, load);
    editorCtx.refreshExtra();
    // Под названием: разработчик и короткое описание с Backloggd
    const aboutBox = h('div', { class: 'editor-about' });
    editorCtx.refreshAbout = () => paintAbout(aboutBox, draft, load);
    editorCtx.refreshAbout();
    // Скриншоты игры
    const shotsBox = h('div', { class: 'field editor-shots' });
    editorCtx.refreshShots = () => paintShots(shotsBox, draft, load, dialog);
    editorCtx.refreshShots();
    const mine = () => editorCtx && editorCtx.draft === draft;
    if (!isNew && !load.scoresAsked && about.needScores(draft)) {
      load.scoresAsked = true;
      load.scores = true;
      editorCtx.refreshExtra(); editorCtx.refreshAbout();
      about.loadScores(draft).then((sc) => {
        load.scores = false;
        if (!mine()) return;
        if (sc) { draft.scores = sc; draft.scoresAt = store.games.get(draft.id)?.scoresAt || Date.now(); }
        editorCtx.refreshExtra(); editorCtx.refreshAbout();
      });
    }
    if (!isNew && !load.shotsAsked && about.needShots(draft)) {
      load.shotsAsked = true;
      load.shots = true;
      editorCtx.refreshShots();
      about.loadShots(draft, cfg.rawgKey).then((list) => {
        load.shots = false;
        if (!mine()) return;
        if (list) { draft.shots = list; draft.shotsAt = store.games.get(draft.id)?.shotsAt || Date.now(); }
        editorCtx.refreshShots();
      });
    }
    if (!isNew && draft.steamAppId && (!draft.artAt || !draft.awardsAt) && !artAsked) {
      artAsked = true;
      refreshArt({ ids: [draft.id] }).then(() => {
        const g = store.games.get(draft.id);
        if (!g || !editorCtx || editorCtx.draft !== draft) return;
        for (const k of ['steamReviews', 'awards', 'artAt', 'awardsAt']) if (g[k] !== undefined) draft[k] = g[k];
        if (!draft.coverManual && g.cover && g.cover !== draft.cover) {
          draft.cover = g.cover; draft.coverAlt = g.coverAlt; draft.images = g.images;
          editorCtx.refreshCover();
        }
        editorCtx.refreshExtra();
      }).catch(() => {});
    }
    if (!isNew && needsSteamId(draft) && cfg.rawgKey && !steamAsked) {
      steamAsked = true;
      enrichSteam(draft);
    }

    const title = h('input', {
      type: 'text', class: 'input', value: draft.title, required: true, 'aria-label': 'Title',
      oninput: (e) => { draft.title = e.target.value; e.target.classList.remove('invalid'); },
    });


    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Status' });
    const paintSeg = () => $$('button', seg).forEach((b) => {
      const on = b.dataset.v === draft.status;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    });
    for (const [k, st] of Object.entries(STATUSES)) {
      seg.append(h('button', {
        type: 'button', role: 'radio', 'data-v': k,
        onclick: () => {
          const prev = draft.status;
          draft.status = k;
          // Даты ставятся сами (для статистики по годам): начал играть — сегодня; прошёл или бросил после «Играю» — сегодня
          if (k === 'playing' && !draft.startedAt && (prev === 'backlog' || prev === 'wishlist' || prev === 'unlaunched')) draft.startedAt = todayISO();
          if ((k === 'completed' || k === 'dropped') && !draft.finishedAt && (startStatus === 'playing' || startStatus === 'shelved') && !isNew) draft.finishedAt = todayISO();
          paintSeg();
          paintRate();
        },
      }, h('i', { class: 'dot', style: { background: st.color } }), st.label));
    }
    paintSeg();

    // В вишлисте игру ещё не оценить — только сказать, насколько она нужна
    const rateBox = h('div', { class: 'field' });
    function paintRate() {
      const wish = draft.status === 'wishlist';
      rateBox.replaceChildren(
        h('span', { class: 'field-label' }, wish ? 'How much you want it' : 'Rating'),
        wish ? desireInput(draft.desire || 0, (v) => { draft.desire = v; }) : starInput(draft.rating || 0, (v) => { draft.rating = v; }));
    }
    paintRate();

    const platformList = [...new Set([...(draft.platforms || []), ...store.visible().map((g) => g.platform).filter(Boolean), ...COMMON_PLATFORMS])];
    const datalistId = 'platforms-dl';

    const body = h('div', { class: 'sheet-body editor' },
      h('div', { class: 'editor-cover' },
        coverBox,
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => openCoverPicker(draft, () => editorCtx.refreshCover()) },
          h('span', { class: 'ic', html: ICONS.image }), 'Change cover'),
        linksBox),
      h('div', { class: 'editor-fields' },
        field('Title', title),
        // Год выхода и жанры берутся из базы RAWG, руками их не меняют
        draft.year || (draft.genres || []).length
          ? h('div', { class: 'editor-facts' }, [draft.year, (draft.genres || []).join(', ')].filter(Boolean).join(' · '))
          : null,
        aboutBox,
        !draft.rawgId && cfg.rawgKey
          ? h('button', { type: 'button', class: 'link-btn', onclick: () => linkRawg(draft, rerender) }, h('span', { class: 'ic', html: ICONS.search }), 'Find it on RAWG to fill in the cover, year and genres')
          : null,
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Status'), seg),
        rateBox,
        field('Platform', h('input', { type: 'text', class: 'input', list: datalistId, value: draft.platform || '', placeholder: 'e.g. PC', oninput: (e) => { draft.platform = e.target.value.trim(); } }),
          h('datalist', { id: datalistId }, platformList.map((p) => h('option', { value: p })))),
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: !!draft.favorite, onchange: (e) => { draft.favorite = e.target.checked; } }),
          h('span', { class: 'check-heart', html: ICONS.heartFill }), 'Favorite'),
        shotsBox),
      extraBox);

    const save = async () => {
      draft.title = draft.title.trim();
      if (!draft.title) { title.classList.add('invalid'); title.focus(); return; }
      const twin = findSame(store.visible().filter((g) => g.id !== draft.id), draft);
      if (twin && (isNew || !store.games.get(draft.id))) { dialog.close(); alreadyThere(twin); return; }
      if (draft.status !== startStatus) draft.steamAuto = false;
      await persist(draft);
      dialog.close();
      toast(isNew ? `Added: “${draft.title}” — ${STATUSES[draft.status].label}` : 'Saved');
    };

    const foot = h('div', { class: 'sheet-foot' });
    if (confirmDelete) {
      foot.append(
        h('span', { class: 'confirm-text' }, 'Remove this game from your list?'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { confirmDelete = false; rerender(); } }, 'No'),
        h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          await store.deleteGame(draft.id);
          sync.schedule();
          dialog.close();
          toast(`“${draft.title}” removed`, { label: 'Undo', run: () => persist({ ...store.games.get(draft.id), deleted: false }) });
        } }, 'Remove'));
    } else {
      if (!isNew) foot.append(h('button', { type: 'button', class: 'icon-btn danger-text', 'aria-label': 'Remove game', title: 'Remove', onclick: () => { confirmDelete = true; rerender(); }, html: ICONS.trash }));
      foot.append(h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => dialog.close() }, 'Cancel'),
        h('button', { type: 'button', class: 'btn primary', onclick: save }, isNew ? 'Add' : 'Save'));
    }

    return h('form', { class: 'sheet', onsubmit: (e) => { e.preventDefault(); save(); } },
      sheetHead(isNew ? 'New game' : draft.title || 'Game', dialog),
      body,
      foot);
  }

  dialog.onclose = () => { if (editorCtx && editorCtx.draft === draft) editorCtx = null; };
  rerender();
  showDialog(dialog);
}

function field(label, ...control) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control);
}

// Главная награда игры и оценка игроков в Steam (левая колонка карточки игры)
function paintExtra(box, g, load = {}) {
  const parts = [];
  const aw = (g.awards || []).filter((a) => !/[а-яё]/i.test(a.n || '')); // старые русские названия — пока не обновятся
  const yearOf = (a) => (a.y ? `, ${a.y}` : '');
  if (aw.length) {
    const top = aw[0];
    parts.push(h('div', { class: 'award' },
      h('span', { class: 'award-ic', html: ICONS.trophy }),
      h('div', { class: 'award-text' },
        h('div', { class: 'extra-cap' }, 'Top award'),
        h('div', { class: 'award-name' }, top.n + yearOf(top)))));
    if (aw.length > 1) {
      parts.push(h('details', { class: 'award-more' },
        h('summary', {}, `${aw.length - 1} more ${plural(aw.length - 1, ['award', 'awards'])}`),
        h('ul', {}, aw.slice(1).map((a) => h('li', {}, a.n + yearOf(a))))));
    }
  }
  const r = g.steamReviews;
  if (r && r.count) {
    parts.push(h('a', {
      class: `steam-score ${reviewTone(r)}`, href: `${rawg.steamPage(g.steamAppId)}#app_reviews_hash`, target: '_blank', rel: 'noopener',
      title: 'Player reviews on Steam',
    },
    h('div', { class: 'extra-cap' }, 'Steam reviews'),
    h('div', { class: 'steam-score-main' }, r.percent != null ? h('b', {}, `${r.percent}%`) : null, steamLabel(r) ? ` ${steamLabel(r)}` : ''),
    h('div', { class: 'steam-score-count' }, countWords(r.count, ['review', 'reviews']))));
  } else if (g.steamAppId && (!g.artAt || !g.awardsAt)) {
    parts.push(h('div', { class: 'muted small extra-wait' }, 'Loading awards and Steam score…'));
  }
  // Оценки критиков (OpenCritic) и игроков Backloggd
  const sc = g.scores || {};
  const card = (cls, href, title, cap, main, sub) => h('a', { class: `steam-score score-card ${cls}`, href, target: '_blank', rel: 'noopener', title },
    h('div', { class: 'extra-cap' }, cap), h('div', { class: 'steam-score-main' }, main), sub ? h('div', { class: 'steam-score-count' }, sub) : null);
  if (sc.oc && sc.oc.score != null) {
    const oc = sc.oc;
    parts.push(card(`tone-${about.ocTone(oc)}`, oc.url, 'Critic reviews on OpenCritic', 'Critics · OpenCritic',
      [h('b', {}, String(oc.score)), oc.tier ? ` ${about.tierRu(oc.tier)}` : ''],
      [oc.pct != null ? `${oc.pct}% recommend` : '', oc.count ? `${oc.count} ${plural(oc.count, ['review', 'reviews'])}` : ''].filter(Boolean).join(' · ')));
  }
  if (sc.bl && sc.bl.rating != null) {
    const bl = sc.bl;
    parts.push(card(`tone-${about.blTone(bl)}`, about.blPage(bl), 'Player ratings on Backloggd', 'Players · Backloggd',
      [h('span', { class: 'bl-star', html: ICONS.star }), h('b', {}, bl.rating.toFixed(1)), ' / 5'],
      bl.count ? countWords(bl.count, ['rating', 'ratings']) : ''));
  }
  if (load.scores && !sc.oc && !sc.bl) parts.push(h('div', { class: 'muted small extra-wait' }, 'Loading Backloggd and OpenCritic scores…'));
  else if (about.scoresProblem() === 'old' && !g.scoresAt) {
    parts.push(h('div', { class: 'muted small extra-wait' }, 'Backloggd and OpenCritic scores will appear once you update the game-info function in Supabase.'));
  }
  box.replaceChildren(...parts);
  box.hidden = !parts.length;
}

// «12K reviews», «1 review»
const countWords = (n, forms) => `${countText(n)} ${plural(n, forms)}`;

// Разработчик и короткое описание с Backloggd (описание там на английском)
function paintAbout(box, g, load = {}) {
  const dev = about.developerOf(g);
  const bl = g.scores && g.scores.bl;
  const desc = bl && bl.desc ? bl.desc : '';
  const parts = [];
  if (dev) parts.push(h('div', { class: 'about-dev' }, h('span', { class: 'muted' }, 'Developer: '), dev));
  if (desc) {
    const text = h('div', { class: 'about-desc clamp', lang: 'en' }, desc.split(/\n{2,}/).map((p) => h('p', {}, p)));
    parts.push(text);
    if (desc.length > 260) {
      const more = h('button', { type: 'button', class: 'link-btn about-more', onclick: () => {
        const open = text.classList.toggle('clamp');
        more.textContent = open ? 'Show more' : 'Show less';
      } }, 'Show more');
      parts.push(more);
    }
  } else if (load.scores) {
    parts.push(h('div', { class: 'muted small' }, 'Loading description…'));
  }
  box.replaceChildren(...parts);
  box.hidden = !parts.length;
}

// Полоса скриншотов; нажатие открывает картинку на весь экран
const thumbOf = (u) => (u.includes('media.rawg.io') ? rawg.sized(u, 640) : u.replace(/\.1920x1080\.jpg/, '.600x338.jpg'));
function paintShots(box, g, load, dialog) {
  const list = about.knownShots(g);
  if (!list.length) {
    box.replaceChildren(...(load.shots ? [h('span', { class: 'field-label' }, 'Screenshots'), h('div', { class: 'shots-strip' }, [0, 1, 2].map(() => h('div', { class: 'shot skeleton' })))] : []));
    box.hidden = !load.shots;
    return;
  }
  box.hidden = false;
  box.replaceChildren(
    h('span', { class: 'field-label' }, `Screenshots · ${list.length}`),
    h('div', { class: 'shots-strip' }, list.map((u, i) => h('button', {
      type: 'button', class: 'shot', 'aria-label': `Screenshot ${i + 1} of ${list.length}`,
      onclick: () => openShots(dialog, list, i),
    }, h('img', { src: thumbOf(u), alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => { e.target.closest('.shot').remove(); } })))));
}

function openShots(_parent, list, start) {
  // Отдельное окно поверх карточки: Esc и «назад» закрывают только его
  let i = start;
  const img = h('img', { class: 'shot-full', alt: '' });
  const count = h('div', { class: 'shot-count' });
  const show = () => { img.src = list[i]; count.textContent = `${i + 1} / ${list.length}`; };
  const go = (d) => { i = (i + d + list.length) % list.length; show(); };
  let x0 = null;
  const box = h('dialog', {
    class: 'shot-viewer', 'aria-label': 'Screenshots', tabindex: '-1',
    onclick: (e) => { if (e.target === box || e.target === img) box.close(); },
    onkeydown: (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    },
    ontouchstart: (e) => { x0 = e.touches[0].clientX; },
    ontouchend: (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); },
    onclose: () => box.remove(),
  },
  img, count,
  list.length > 1 ? h('button', { type: 'button', class: 'icon-btn shot-nav prev', 'aria-label': 'Previous', onclick: (e) => { e.stopPropagation(); go(-1); }, html: ICONS.left }) : null,
  list.length > 1 ? h('button', { type: 'button', class: 'icon-btn shot-nav next', 'aria-label': 'Next', onclick: (e) => { e.stopPropagation(); go(1); }, html: ICONS.right }) : null,
  h('button', { type: 'button', class: 'icon-btn shot-close', 'aria-label': 'Close', onclick: (e) => { e.stopPropagation(); box.close(); }, html: ICONS.close }));
  show();
  document.body.append(box);
  box.showModal();
  box.focus(); // без рамки фокуса на первой кнопке; стрелки и Esc работают сразу
}

function sheetHead(title, dialog) {
  return h('div', { class: 'sheet-head' },
    h('h2', {}, title),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => dialog.close(), html: ICONS.close }));
}

function showDialog(d) {
  if (!d.open) d.showModal();
}

// Звёзды с половинками: клик по левой половине звезды — половинка
function starInput(value, onChange) {
  let val = value;
  const row = h('div', { class: 'stars-row' });
  const stars = [];
  for (let i = 0; i < 5; i++) {
    const fill = h('span', { class: 'star-fill', html: ICONS.star });
    const s = h('span', { class: 'star' }, h('span', { class: 'star-empty', html: ICONS.star }), fill);
    stars.push(fill);
    row.append(s);
  }
  const label = h('span', { class: 'stars-label' });
  const clear = h('button', { type: 'button', class: 'link-btn small', onclick: () => { val = 0; paint(0); onChange(0); } }, 'clear');
  const wrap = h('div', {
    class: 'stars-input', role: 'slider', tabindex: '0', 'aria-label': 'Rating from 0 to 5',
    'aria-valuemin': '0', 'aria-valuemax': '5',
  }, row, label, clear);

  function paint(v) {
    stars.forEach((f, i) => { f.style.width = `${Math.max(0, Math.min(2, v - i * 2)) * 50}%`; });
    label.textContent = v ? `${ratingText(v)} / 5` : 'not rated';
    wrap.setAttribute('aria-valuenow', String(v / 2));
    wrap.setAttribute('aria-valuetext', v ? `${ratingText(v)} out of 5` : 'not rated');
    clear.hidden = !val;
  }
  function fromEvent(e) {
    const r = row.getBoundingClientRect();
    const x = Math.min(Math.max(e.clientX - r.left, 0), r.width - 0.01);
    return Math.floor((x / r.width) * 10) + 1;
  }
  row.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') paint(fromEvent(e)); });
  row.addEventListener('pointerleave', () => paint(val));
  row.addEventListener('click', (e) => {
    const v = fromEvent(e);
    val = v === val ? 0 : v;
    paint(val);
    onChange(val);
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') val = Math.min(10, val + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') val = Math.max(0, val - 1);
    else if (e.key === 'Delete' || e.key === 'Backspace' || e.key === '0') val = 0;
    else return;
    e.preventDefault();
    paint(val);
    onChange(val);
  });
  paint(val);
  return wrap;
}

function linkRawg(draft, rerender) {
  const d2 = $('#modal2');
  openSearch({
    dialog: d2,
    title: 'Find on RAWG',
    initial: draft.title,
    linking: true,
    onPick: (r) => {
      draft.rawgId = r.rawgId;
      draft.rawgSlug = r.rawgSlug;
      delete draft.steamAppId;
      if (!draft.year) draft.year = r.year;
      if (!draft.released) draft.released = r.released || '';
      if (!(draft.genres || []).length) draft.genres = r.genres;
      draft.platforms = r.platforms;
      draft.tags = r.tags;
      draft.rawgPlaytime = r.rawgPlaytime;
      delete draft.detailsAt;
      if (!draft.platform && r.platforms.length === 1) draft.platform = r.platforms[0];
      draft.images = [r.image, ...r.shots].filter(Boolean);
      if (!draft.cover) draft.cover = r.image;
      d2.close();
      rerender();
      enrichSteam(draft);
    },
  });
}

// ----- Выбор обложки -----

function openCoverPicker(draft, onDone) {
  const d = $('#modal2');
  const remote = [...new Set([...(draft.images || []), draft.cover].filter((u) => u && !u.startsWith('data:')))];
  const own = draft.cover && draft.cover.startsWith('data:') ? draft.cover : null;
  const bg = (draft.images || []).find((u) => u.includes('rawg.io')) || '';

  const choose = (url) => {
    draft.cover = url;
    draft.coverManual = true; // выбрано руками — автоматически больше не меняем
    draft.coverAlt = url && url !== bg && !url.startsWith('data:') ? bg : '';
    d.close();
    onDone();
  };

  const tile = (url, label) => h('button', {
    type: 'button', class: 'pick' + (url === draft.cover ? ' active' : ''), onclick: () => choose(url), 'aria-label': label,
  }, h('img', { src: url.startsWith('data:') ? url : rawg.sized(url, 300), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.closest('.pick').remove() }));

  const fileInput = h('input', {
    type: 'file', accept: 'image/*', hidden: true,
    onchange: async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try { choose(await fileToCover(f)); } catch { toast('Couldn’t open the image'); }
    },
  });
  const urlInput = h('input', { type: 'url', class: 'input', placeholder: 'https://…/cover.jpg', 'aria-label': 'Image link' });
  const urlRow = h('div', { class: 'url-row', hidden: true },
    urlInput,
    h('button', { type: 'button', class: 'btn primary', onclick: () => {
      const u = urlInput.value.trim();
      if (!/^https?:\/\//i.test(u)) { urlInput.classList.add('invalid'); return; }
      choose(u);
    } }, 'Apply'));

  d.replaceChildren(h('div', { class: 'sheet picker-sheet' },
    sheetHead('Cover', d),
    h('div', { class: 'sheet-body' },
      remote.length || own
        ? h('div', { class: 'picks' }, own ? tile(own, 'Your image') : null, remote.map((u, i) => tile(u, `Option ${i + 1}`)))
        : h('p', { class: 'muted' }, draft.rawgId || !cfg.rawgKey ? 'No ready-made options — upload an image or paste a link.' : 'No ready-made options. Find the game on RAWG (button on the game card) — or upload your own image.'),
      h('div', { class: 'picker-actions' },
        h('button', { type: 'button', class: 'btn ghost', onclick: () => fileInput.click() }, h('span', { class: 'ic', html: ICONS.upload }), 'Upload from device'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { urlRow.hidden = false; urlInput.focus(); } }, h('span', { class: 'ic', html: ICONS.link }), 'From a link'),
        draft.cover ? h('button', { type: 'button', class: 'btn ghost', onclick: () => choose('') }, 'No cover') : null,
        fileInput),
      urlRow)));
  showDialog(d);
}

// ----- Статистика -----

function renderStatsView(root) {
  if (cfg.rawgKey && !details.running && !details.autoStarted && missingDetails().length) {
    details.autoStarted = true;
    setTimeout(() => runDetails(), 0);
  }
  renderStats(root, store.visible(), {
    profile: renderProfile(store.visible(), {
      enrich: cfg.rawgKey ? { running: details.running, done: details.done, total: details.total, missing: missingDetails().length } : null,
      onEnrich: () => runDetails(),
      onOpen: (id) => openEditor(store.games.get(id)),
    }),
    onOpen: (id) => openEditor(store.games.get(id)),
    cover: coverEl,
    actions: store.visible().length ? reportButtons() : null,
    favs: favControls(root),
  });
}

// ----- Любимые игры: свой порядок в топ-5 -----

const favUi = { editing: false };

// Сохранить новый топ: ids — 5 мест (id игры или null). У остальных игр место снимается.
async function saveTop(ids) {
  const want = new Map(ids.map((id, i) => [id, i + 1]).filter(([id]) => id));
  const recs = [];
  for (const g of store.visible()) {
    const top = want.get(g.id) || 0;
    if ((g.top || 0) === top) continue;
    recs.push({ ...g, top });
  }
  if (!recs.length) return;
  await store.saveMany(recs);
  sync.schedule();
}

function favControls(root) {
  const rerender = () => renderStatsView(root);
  return {
    editing: favUi.editing,
    toggle: async (ids, manual) => {
      if (!favUi.editing && !manual && ids.some(Boolean)) await saveTop(ids); // закрепляем то, что было подобрано само
      favUi.editing = !favUi.editing;
      rerender();
    },
    move: (ids, i, d) => {
      const j = i + d;
      if (j < 0 || j >= TOP_SIZE) return;
      const next = ids.slice();
      [next[i], next[j]] = [next[j], next[i]];
      saveTop(next);
    },
    remove: (ids, i) => {
      const next = ids.slice();
      next[i] = null;
      saveTop(next);
    },
    pick: (rank, ids) => openTopPicker(rank, ids),
  };
}

function openTopPicker(rank, ids) {
  const d = $('#modal2');
  const all = topCandidates(store.visible());
  const placeOf = new Map(ids.map((id, i) => [id, i + 1]).filter(([id]) => id));
  const input = h('input', { type: 'search', class: 'search-input', placeholder: 'Game title', autocomplete: 'off', 'aria-label': 'Find a game in your library' });
  const results = h('div', { class: 'results' });

  const choose = async (g) => {
    d.close();
    await saveTop(placeInTop(ids, rank, g.id));
  };

  const row = (g) => {
    const place = placeOf.get(g.id);
    const sub = [STATUSES[g.status].label, g.year, g.rating ? `${ratingText(g.rating)} / 5` : ''].filter(Boolean).join(' · ');
    return h('button', { type: 'button', class: 'result', onclick: () => choose(g), 'aria-label': `${g.title}${place ? `, currently #${place}` : ''}` },
      h('span', { class: 'best-cover' }, coverEl(g, 120)),
      h('span', { class: 'result-text' },
        h('span', { class: 'result-title' }, g.title),
        h('span', { class: 'result-sub' }, sub)),
      place ? h('span', { class: 'tag fav-pick-place' }, place === rank ? 'in this spot' : `now #${place}`) : null);
  };

  const paint = () => {
    const q = input.value.trim().toLowerCase();
    const found = q ? all.filter((g) => g.title.toLowerCase().includes(q)) : all;
    if (!all.length) {
      results.replaceChildren(h('div', { class: 'results-msg' }, h('p', {}, 'No games in your library yet. Mark a game as completed or playing and you can put it in your top.')));
    } else if (!found.length) {
      results.replaceChildren(h('div', { class: 'results-msg' }, h('p', {}, 'No such game in your library.')));
    } else {
      results.replaceChildren(...found.map(row));
    }
  };
  input.addEventListener('input', paint);
  paint();

  d.replaceChildren(h('div', { class: 'sheet search-sheet' },
    sheetHead(`#${rank} in your top`, d),
    h('div', { class: 'sheet-body' },
      h('div', { class: 'search' }, h('span', { class: 'search-icon', html: ICONS.search }), input),
      results)));
  showDialog(d);
  if (matchMedia('(pointer: fine)').matches) setTimeout(() => input.focus(), 30);
}

// ----- Лента «Для вас» -----

function renderFeedView(root) {
  renderFeed(root, {
    key: () => cfg.rawgKey,
    list: () => store.visible(),
    onWish: async (r) => {
      const existing = findSame(store.visible(), { title: r.title, rawgId: r.rawgId });
      if (existing) {
        if (existing.status !== 'wishlist') await persist({ ...existing, status: 'wishlist', steamAuto: false });
        return existing.id;
      }
      const g = fromRawg(r, 'wishlist');
      await persist(g);
      enrichSteam(g);
      return g.id;
    },
    onDesire: async (id, v) => {
      const g = store.games.get(id);
      if (g) await persist({ ...g, desire: v });
    },
    onPlayed: async (r) => {
      const existing = findSame(store.visible(), { title: r.title, rawgId: r.rawgId });
      if (existing) {
        if (STATUSES[existing.status].group !== 'library') await persist({ ...existing, status: 'played', steamAuto: false });
        return existing.id;
      }
      const g = fromRawg(r, 'played');
      await persist(g);
      enrichSteam(g);
      return g.id;
    },
    onOpen: (id) => { const g = store.games.get(id); if (g) openEditor(g); },
    onRate: async (id, patch) => {
      const g = store.games.get(id);
      if (g) await persist({ ...g, ...patch, ...(patch.status && patch.status !== g.status ? { steamAuto: false } : {}) });
    },
    starInput,
    // Описание на русском и трейлеры из Steam — через функцию game-info в Supabase.
    // Подключение к Supabase может ещё готовиться (лента открыта сразу при запуске) — ждём его
    steamInfo: async (appid) => {
      if (syncReady) await Promise.race([syncReady, new Promise((r) => setTimeout(r, 6000))]);
      if (!sync.configured) return null;
      return sync.callFunction('game-info', { appid });
    },
    // Трейлер для игр, которых нет в Steam (Nintendo и др.) — из IGDB, ролик с YouTube
    igdbInfo: async ({ title, year }) => {
      if (syncReady) await Promise.race([syncReady, new Promise((r) => setTimeout(r, 6000))]);
      if (!sync.configured) return null;
      const m = await igdbItems([{ key: 'x', title, year }]);
      return m.x || null;
    },
  });
}

// ----- Настройки -----

let deferredInstall = null;

function renderSettings(root) {
  root.replaceChildren(...[
    h('div', { class: 'view-head' }, h('h1', {}, 'Settings')),
    configBroken ? h('div', { class: 'notice error' }, 'config.js is broken, so its keys couldn’t be read. Most likely a quote or comma is missing — compare it with the example in the setup guide.') : null,
    h('div', { class: 'settings' },
      h('section', { class: 'panel', id: 'me-section' }),
      h('section', { class: 'panel', id: 'sync-section' }),
      h('section', { class: 'panel', id: 'steam-section' }),
      CONFIG.RAWG_KEY ? null : rawgSection(),
      installSection(),
      themeSection(),
      h('section', { class: 'panel', id: 'data-section' }),
      h('p', { class: 'muted small about' }, `gameTrack ${VERSION}. Game data and images: `, h('a', { href: 'https://rawg.io', target: '_blank', rel: 'noopener' }, 'RAWG.io'), '. Covers: Steam and ', h('a', { href: 'https://www.igdb.com', target: '_blank', rel: 'noopener' }, 'IGDB'), '. Scores: Steam, OpenCritic and Backloggd.'))].filter(Boolean));
  refreshMeSection();
  refreshSyncSection();
  refreshSteamSection();
  refreshDataSection();
}

// ----- Steam: вставил ссылку на профиль — и всё -----

const steamUi = { busy: false, progress: '', error: '', input: null, last: null, autoTried: false };

const steamDeps = {
  newGame,
  // Перед сверкой узнаём номера Steam у уже добавленных игр, чтобы не было дублей
  beforeMatch: async () => {
    steamFill.failedAt = 0;
    await fillSteamIds();
    while (steamFill.running) await new Promise((r) => setTimeout(r, 300));
  },
  // Год и жанры для новых игр подтянутся из RAWG в фоне
  afterImport: () => {
    refreshArt().catch((e) => console.warn('art', e));
    if (cfg.rawgKey) runDetails();
  },
};

const gamesWord = (n) => `${n} ${plural(n, ['game', 'games'])}`;

function steamSummary(r) {
  const parts = [];
  if (r.added) parts.push(`${gamesWord(r.added)} added`);
  if (r.updated) parts.push(`${r.updated} status ${r.updated === 1 ? 'update' : 'updates'}`);
  if (r.linked) parts.push(`${r.linked} matched with games already on your list`);
  return parts.length ? parts.join(', ') : 'no new games, everything’s up to date';
}

async function runSteamSync(profile) {
  if (steamUi.busy || steamSync.isRunning()) return;
  steamUi.busy = true;
  steamUi.error = '';
  steamUi.progress = 'Starting…';
  refreshSteamSection();
  try {
    const r = await steamSync.syncSteam(profile, steamDeps, (msg) => { steamUi.progress = msg; refreshSteamSection(); });
    steamUi.last = r;
    steamUi.typed = undefined;
    toast(`Steam: ${steamSummary(r)}`);
  } catch (e) {
    console.warn('steam', e);
    steamUi.error = steamSync.steamErrorText(e);
  } finally {
    steamUi.busy = false;
    steamUi.progress = '';
    refreshSteamSection();
  }
}

// При запуске: если ссылка сохранена, раз в 12 часов обновляемся сами
async function autoSteam() {
  if (steamUi.autoTried || !sync.user) return;
  steamUi.autoTried = true;
  steamUi.last = await steamSync.lastSync();
  const r = await steamSync.autoSync(steamDeps);
  if (r) {
    steamUi.last = r;
    if (r.added || r.updated) toast(`Steam: ${steamSummary(r)}`);
  }
  if (currentView() === 'settings') refreshSteamSection();
}

function refreshSteamSection() {
  const el = $('#steam-section');
  if (!el) return;
  if (!steamUi.lastLoaded && sync.user) {
    steamUi.lastLoaded = true;
    steamSync.lastSync().then((r) => { if (r && !steamUi.last) { steamUi.last = r; refreshSteamSection(); } });
  }
  const hadFocus = steamUi.input && document.activeElement === steamUi.input;
  const signedIn = !!sync.user;
  const busy = steamUi.busy || steamSync.isRunning();
  const saved = steamSync.savedProfile();
  // Что человек уже начал вписывать — не теряем при перерисовке; иначе показываем сохранённую ссылку
  const input = h('input', {
    type: 'url', class: 'input', inputmode: 'url', autocomplete: 'off', spellcheck: 'false',
    placeholder: 'https://steamcommunity.com/id/…', 'aria-label': 'Steam profile link',
    value: steamUi.typed !== undefined ? steamUi.typed : saved, disabled: !signedIn || busy,
    oninput: (e) => { steamUi.typed = e.target.value; },
  });
  steamUi.input = input;
  const go = (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) { input.classList.add('invalid'); input.focus(); return; }
    runSteamSync(v);
  };
  const last = steamUi.last;
  const when = last && last.at ? new Date(last.at).toLocaleString('en-US', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '';

  el.replaceChildren(...[
    h('h2', {}, 'Steam'),
    h('p', {}, 'Paste a link to your Steam profile — your games, statuses and covers fill in automatically. After that the list updates itself whenever you open the app.'),
    !signedIn ? h('p', { class: 'muted' }, 'Sign in to your account above first: Steam sync works through it.') : null,
    h('form', { class: 'url-row steam-row', onsubmit: go },
      input,
      h('button', { type: 'submit', class: 'btn primary', disabled: !signedIn || busy }, busy ? 'Syncing…' : saved ? 'Refresh' : 'Sync')),
    busy ? h('div', { class: 'results-msg steam-progress' }, h('span', { class: 'spinner' }), steamUi.progress || 'Syncing with Steam…') : null,
    steamUi.error ? h('div', { class: 'notice error steam-error' }, steamUi.error,
      /privacy/i.test(steamUi.error) ? h('div', {}, h('a', { href: 'https://steamcommunity.com/my/edit/settings', target: '_blank', rel: 'noopener' }, 'Open Steam privacy settings')) : null) : null,
    !busy && !steamUi.error && last && when ? h('p', { class: 'muted small steam-last' }, `Last synced ${when}${last.name ? ` · ${last.name}` : ''}: ${gamesWord(last.total)} on Steam, ${steamSummary(last)}.`) : null,
    h('details', { class: 'steam-how' },
      h('summary', {}, 'How statuses are set'),
      h('ul', {},
        h('li', {}, 'An ending achievement or all achievements unlocked — Completed.'),
        h('li', {}, 'Played in the last two weeks — Playing.'),
        h('li', {}, 'Launched at some point — Played.'),
        h('li', {}, 'Never launched — Never launched, in the Backlog.'),
        h('li', {}, 'Games already in gameTrack aren’t duplicated and keep your status. A status you changed yourself is never touched by sync again.'),
        h('li', {}, 'Your Steam profile and “Game details” must be public.'))),
    saved && !busy ? h('button', {
      type: 'button', class: 'link-btn small',
      onclick: async () => { await steamSync.forgetProfile(); steamUi.last = null; steamUi.error = ''; steamUi.typed = undefined; refreshSteamSection(); toast('Steam unlinked. Your games stay on the list'); },
    }, 'Unlink Steam') : null,
  ].filter(Boolean));
  if (hadFocus && !input.disabled) { input.focus(); const n = input.value.length; try { input.setSelectionRange(n, n); } catch { /* type=url */ } }
}

// Куда ведут ссылки из писем (подтверждение почты, сброс пароля)
function siteUrl() {
  if (buildInfo && buildInfo.siteUrl) return buildInfo.siteUrl;
  return location.origin + location.pathname;
}

const authUi = { mode: 'login', msg: '', err: '' };

function authErrorText(ex) {
  const m = (ex && ex.message) || String(ex);
  if (/invalid login|invalid credentials/i.test(m)) return 'Wrong email or password.';
  if (/email not confirmed/i.test(m)) return 'Your email isn’t confirmed yet — open the link in the email.';
  if (/already registered|already been registered|user already exists/i.test(m)) return 'This account already exists — sign in or reset your password.';
  if (/signups not allowed|signup.*disabled/i.test(m)) return 'Sign-ups are closed right now.';
  if (/password.*(at least|short|weak)/i.test(m)) return 'Password too short: use at least 6 characters.';
  if (/rate limit|too many/i.test(m)) return 'Too many attempts or emails. Wait a bit and try again.';
  return `Something went wrong: ${m}`;
}

function refreshSyncSection() {
  const el = $('#sync-section');
  if (!el) return;
  const s = sync.state;
  const parts = [h('h2', {}, 'Account')];

  if (s === 'off') {
    parts.push(
      h('p', {}, 'Right now your list lives only on this device. To get accounts and the same list on your phone and computer, connect a free Supabase database — see the setup guide.'),
      connectionForm(true));
  } else if (s === 'error' && !sync.configured) {
    parts.push(h('p', { class: 'error-text' }, sync.error), connectionForm(true));
  } else if (s === 'signedout') {
    parts.push(h('p', {}, 'Sign in or create an account to keep the same list on all your devices.'));

    const mode = authUi.mode;
    if (mode !== 'reset') {
      parts.push(h('div', { class: 'seg auth-tabs', role: 'tablist' },
        [['login', 'Sign in'], ['register', 'Sign up']].map(([k, l]) => h('button', {
          type: 'button', role: 'tab', class: mode === k ? 'active' : '', 'aria-selected': String(mode === k),
          onclick: () => { authUi.mode = k; authUi.err = ''; authUi.msg = ''; refreshSyncSection(); },
        }, l))));
    }
    const email = h('input', { type: 'email', class: 'input', autocomplete: 'username', placeholder: 'email', 'aria-label': 'Email', required: true, value: authUi.email || '', oninput: (e) => { authUi.email = e.target.value.trim(); } });
    const pass = h('input', { type: 'password', class: 'input', autocomplete: mode === 'register' ? 'new-password' : 'current-password', placeholder: mode === 'register' ? 'password, 6+ characters' : 'password', 'aria-label': 'Password', required: true, minlength: mode === 'register' ? '6' : null });
    const btn = h('button', { type: 'submit', class: 'btn primary' }, { login: 'Sign in', register: 'Create account', reset: 'Send link' }[mode]);
    const busy = (on) => { btn.disabled = on; };
    parts.push(h('form', {
      class: 'login', onsubmit: async (e) => {
        e.preventDefault();
        authUi.err = ''; authUi.msg = '';
        authUi.email = email.value.trim();
        busy(true);
        try {
          if (mode === 'login') await sync.signIn(email.value, pass.value);
          else if (mode === 'register') {
            const needConfirm = await sync.signUp(email.value, pass.value, authReturnUrl());
            if (needConfirm) { authUi.msg = `Almost done! We sent an email to ${email.value.trim()} — open the link in it to confirm your address. If you aren’t signed in automatically afterwards, sign in here with this password.`; authUi.mode = 'login'; }
          } else {
            await sync.resetPassword(email.value, `${authReturnUrl()}?reset=1`);
            authUi.msg = 'We sent you a link to set a new password. Open it on this same device.';
            authUi.mode = 'login';
          }
        } catch (ex) {
          authUi.err = authErrorText(ex);
        }
        busy(false);
        refreshSyncSection();
      },
    }, email, mode !== 'reset' ? pass : null, btn));
    parts.push(h('button', { type: 'button', class: 'link-btn small forgot', onclick: () => { authUi.mode = mode === 'reset' ? 'login' : 'reset'; authUi.err = ''; authUi.msg = ''; refreshSyncSection(); } },
      mode === 'reset' ? '← Back to sign in' : 'Forgot password?'));
    if (authUi.msg) parts.push(h('p', { class: 'ok-text' }, authUi.msg));
    if (authUi.err) parts.push(h('p', { class: 'error-text' }, authUi.err));
  } else {
    if (sync.recovery) {
      const np = h('input', { type: 'password', class: 'input', autocomplete: 'new-password', placeholder: 'new password, 6+ characters', 'aria-label': 'New password', minlength: '6', required: true, value: authUi.newPass || '', oninput: (e) => { authUi.newPass = e.target.value; } });
      parts.push(h('div', { class: 'notice' },
        h('p', {}, h('b', {}, 'Set a new password')),
        h('form', { class: 'login', onsubmit: async (e) => {
          e.preventDefault();
          try { await sync.updatePassword(np.value); authUi.newPass = ''; toast('Password changed'); refreshSyncSection(); }
          catch (ex) { authUi.err = authErrorText(ex); refreshSyncSection(); }
        } }, np, h('button', { type: 'submit', class: 'btn primary' }, 'Save password'))));
    }
    const statusLine = {
      idle: sync.lastSyncAt ? `Synced: ${fmtDate(sync.lastSyncAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Ready to sync',
      syncing: 'Syncing…',
      offline: 'You’re offline. Changes are saved on this device and will sync when you’re back online.',
      error: sync.error,
    }[s] || '';
    parts.push(
      h('p', {}, 'Signed in as ', h('b', {}, (sync.user && sync.user.email) || '—'), '. Changes sync automatically within a few seconds.'),
      h('p', { class: s === 'error' ? 'error-text' : 'muted' }, statusLine),
      authUi.err ? h('p', { class: 'error-text' }, authUi.err) : null,
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn primary', disabled: s === 'syncing', onclick: () => sync.run() }, h('span', { class: 'ic', html: ICONS.sync }), 'Sync now'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { authUi.err = ''; sync.signOut(); } }, 'Sign out')),
      sync.profilesMissing ? h('p', { class: 'muted small' }, 'Your name and avatar are saved only on this device for now: the server hasn’t been updated yet.') : null);
  }
  // Перерисовка не должна сбивать набор: возвращаем фокус в то же поле
  const active = el.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
  el.replaceChildren(...parts.filter(Boolean));
  if (active) {
    const again = el.querySelector(`[aria-label="${active}"]`);
    if (again) again.focus();
  }
}

// ----- Профиль: имя и аватарка -----

const ME_KEY = 'igroteka.me';
function readMe() { try { return JSON.parse(localStorage.getItem(ME_KEY)) || {}; } catch { return {}; } }
let me = readMe();
let meUserId = null;
const saveProfileSoon = debounce(() => sync.saveProfile(me), 800);

function setMe(patch) {
  me = { ...me, ...patch, updatedAt: Date.now() };
  if (sync.user) me.uid = sync.user.id;
  localStorage.setItem(ME_KEY, JSON.stringify(me));
  renderMeButton();
  if (sync.user) saveProfileSoon();
}

// После входа: берём имя и аватарку из облака
async function syncMe() {
  const u = sync.user;
  if (!u) { meUserId = null; renderMeButton(); return; }
  if (u.id === meUserId) return;
  meUserId = u.id;
  // Профиль на устройстве от другого аккаунта — не переносим его
  if (me.uid && me.uid !== u.id) { me = {}; localStorage.removeItem(ME_KEY); }
  if (!me.uid && (me.nickname || me.avatar)) me.uid = u.id;
  const remote = await sync.loadProfile();
  if (remote && (remote.nickname || remote.avatar)) {
    const at = Date.parse(remote.updated_at) || 0;
    if (!me.updatedAt || at >= me.updatedAt) {
      me = { nickname: remote.nickname || '', avatar: remote.avatar || '', updatedAt: at, uid: u.id };
      localStorage.setItem(ME_KEY, JSON.stringify(me));
    } else await sync.saveProfile(me);
  } else if (me.nickname || me.avatar) {
    await sync.saveProfile(me);
  }
  renderMeButton();
  if (currentView() === 'settings') refreshMeSection();
}

const myName = () => me.nickname || (sync.user && sync.user.email ? sync.user.email.split('@')[0] : '');

function renderMeButton() {
  const b = $('#me-btn');
  if (!b) return;
  const show = !!(me.nickname || me.avatar || sync.user);
  b.hidden = !show;
  if (show) {
    b.replaceChildren(avatarEl(me.avatar, myName(), 30));
    b.title = myName() ? `Profile: ${myName()}` : 'Profile';
  }
}

function refreshMeSection() {
  const el = $('#me-section');
  if (!el) return;
  const name = h('input', {
    type: 'text', class: 'input', value: me.nickname || '', placeholder: 'What should we call you', maxlength: '40', 'aria-label': 'Name',
    oninput: debounce((e) => { setMe({ nickname: e.target.value.trim() }); big.replaceChildren(avatarEl(me.avatar, myName(), 72)); }, 400),
  });
  const big = h('div', { class: 'me-big' }, avatarEl(me.avatar, myName(), 72));
  const pick = (value) => { setMe({ avatar: value }); refreshMeSection(); };
  const fileInput = h('input', {
    type: 'file', accept: 'image/*', hidden: true,
    onchange: async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try { pick(await fileToAvatar(f)); } catch { toast('Couldn’t open the image'); }
    },
  });
  el.replaceChildren(
    h('h2', {}, 'Profile'),
    h('div', { class: 'me-row' }, big, h('label', { class: 'field me-name' }, h('span', { class: 'field-label' }, 'Name'), name)),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Avatar'),
      h('div', { class: 'avatar-grid' },
        PRESETS.map((p) => h('button', {
          type: 'button', class: 'avatar-pick' + (me.avatar === `preset:${p.id}` ? ' active' : ''), 'aria-label': `Avatar ${p.id}`,
          onclick: () => pick(`preset:${p.id}`), html: presetSvg(p.id, 40),
        })))),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => fileInput.click() }, h('span', { class: 'ic', html: ICONS.upload }), 'Your own image'),
      me.avatar ? h('button', { type: 'button', class: 'btn ghost small', onclick: () => pick('') }, 'Remove avatar') : null,
      fileInput),
    h('p', { class: 'muted small' }, sync.user
      ? 'Your name and avatar show in the header and in the report, and are the same on all your devices.'
      : 'Your name and avatar show in the header and in the report. Sign in to keep them the same on all your devices.'));
}

function connectionForm(primary) {
  const url = h('input', { type: 'url', class: 'input', value: local.supabaseUrl || '', placeholder: CONFIG.SUPABASE_URL || 'https://xxxx.supabase.co', 'aria-label': 'Project URL' });
  const key = h('input', { type: 'text', class: 'input mono', value: local.supabaseKey || '', placeholder: CONFIG.SUPABASE_KEY ? 'key from config.js' : 'sb_publishable_… or eyJ…', 'aria-label': 'Key', autocomplete: 'off', spellcheck: 'false' });
  return h('form', {
    class: 'conn', onsubmit: async (e) => {
      e.preventDefault();
      saveLocal({ supabaseUrl: url.value.trim(), supabaseKey: key.value.trim() });
      await sync.configure(cfg.supabaseUrl, cfg.supabaseKey);
      refreshSyncSection();
      toast(sync.state === 'off' ? 'Connection removed' : 'Connection saved');
    },
  },
  field('Project URL', url),
  field('Key (publishable key or anon key)', key),
  h('p', { class: 'muted small' }, CONFIG.SUPABASE_URL ? 'Empty fields mean the values from config.js are used.' : 'You can also put them in config.js so you don’t have to enter them on every device.'),
  h('div', { class: 'btn-row' }, h('button', { type: 'submit', class: primary ? 'btn primary' : 'btn ghost' }, 'Save connection')));
}

function rawgSection() {
  const keyInput = h('input', { type: 'text', class: 'input mono', value: local.rawgKey || '', placeholder: CONFIG.RAWG_KEY ? 'key from config.js' : 'paste your key', 'aria-label': 'RAWG key', autocomplete: 'off', spellcheck: 'false' });
  const status = h('p', { class: 'muted' }, cfg.rawgKey ? 'Key is set.' : 'No key — games can only be added manually.');
  return h('section', { class: 'panel' },
    h('h2', {}, 'Game search and covers'),
    h('p', {}, 'Games are searched in the free RAWG database. It needs a personal key — the setup guide explains how to get one (', h('a', { href: 'https://rawg.io/apidocs', target: '_blank', rel: 'noopener' }, 'rawg.io/apidocs'), ').'),
    h('form', {
      class: 'conn', onsubmit: (e) => {
        e.preventDefault();
        saveLocal({ rawgKey: keyInput.value.trim() });
        status.textContent = cfg.rawgKey ? 'Key saved.' : 'No key set.';
        toast('Saved');
      },
    },
    field('RAWG key', keyInput),
    h('div', { class: 'btn-row' },
      h('button', { type: 'submit', class: 'btn ghost' }, 'Save'),
      h('button', { type: 'button', class: 'btn ghost', onclick: async () => {
        const k = keyInput.value.trim() || cfg.rawgKey;
        if (!k) { status.textContent = 'Paste a key first.'; return; }
        status.textContent = 'Checking…';
        try { await rawg.checkKey(k); status.textContent = 'Key works ✓'; }
        catch (e) { status.textContent = e.kind === 'key' ? 'The key didn’t work — make sure you copied all of it.' : 'Couldn’t reach RAWG. Check your connection.'; }
      } }, 'Check key'))),
    status);
}

function installSection() {
  const url = apkUrl();
  if (isNativeApp) {
    const v = buildInfo && buildInfo.version ? `, version ${buildInfo.version}` : '';
    return h('section', { class: 'panel' },
      h('h2', {}, 'Android app'),
      h('p', {}, `You’re in the Android app${v}. A new version builds itself a few minutes after every update on GitHub.`),
      url ? h('a', { class: 'btn ghost', href: url, target: '_blank', rel: 'noopener' }, h('span', { class: 'ic', html: ICONS.download }), 'Download the latest version') : null,
      url ? h('p', { class: 'muted small apk-note' }, 'Open the downloaded file — Android will offer to update the app. Your games and sign-in are kept.') : null);
  }

  if (isDesktopApp) {
    return h('section', { class: 'panel' },
      h('h2', {}, 'Windows app'),
      h('p', {}, `You’re in the Windows app, version ${desktopVersion}. gameTrack updates arrive on their own — no need to reinstall.`),
      url ? apkBlockEl(url, false) : null);
  }

  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /android/i.test(navigator.userAgent);
  let content;
  if (standalone) content = h('p', {}, 'The app is already installed on this device ✓');
  else if (deferredInstall) {
    content = [h('p', {}, 'Install gameTrack as a standalone app — with its own icon and window. It works offline too.'),
      h('button', { type: 'button', class: 'btn primary', onclick: async () => {
        deferredInstall.prompt();
        await deferredInstall.userChoice;
        deferredInstall = null;
        render();
      } }, h('span', { class: 'ic', html: ICONS.download }), 'Install app')];
  } else if (ios) {
    content = h('p', {}, 'On iPhone and iPad: open this address in Safari, tap Share and choose “Add to Home Screen”.');
  } else {
    content = h('p', {}, 'On a computer: in Chrome or Edge, click the install icon in the address bar (or menu ⋮ → “Install app”). On Android: Chrome menu ⋮ → “Add to Home screen” / “Install”.');
  }

  const windows = /windows/i.test(navigator.userAgent);
  const exeBlock = url ? h('div', { class: 'apk-block' },
    h('h3', {}, 'Windows app'),
    h('p', {}, 'Installs like a regular program, with shortcuts on the desktop and in the Start menu. Updates arrive on their own.'),
    h('a', { class: windows ? 'btn primary' : 'btn ghost', href: exeUrl(), target: '_blank', rel: 'noopener' }, h('span', { class: 'ic', html: ICONS.download }), 'Download for Windows'),
    h('p', { class: 'muted small apk-note' }, 'Open the downloaded igroteka-setup.exe. If Windows shows “Windows protected your PC”, click “More info” → “Run anyway”.')) : null;

  return h('section', { class: 'panel' }, h('h2', {}, 'Install'), content, url ? apkBlockEl(url, android) : null, exeBlock);
}

function apkBlockEl(url, primary) {
  return h('div', { class: 'apk-block' },
    h('h3', {}, 'Android APK'),
    h('p', {}, 'A standalone app file: installs on an Android phone, works offline, and syncs your games through your account.'),
    h('a', { class: primary ? 'btn primary' : 'btn ghost', href: url, target: '_blank', rel: 'noopener' }, h('span', { class: 'ic', html: ICONS.download }), 'Download APK'),
    h('p', { class: 'muted small apk-note' }, 'Open the downloaded file on your phone. If Android asks, allow installs from this source. Sign in to your account once in the app.'));
}

function themeSection() {
  const opts = [['system', 'System'], ['dark', 'Dark'], ['light', 'Light']];
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Theme' },
    opts.map(([k, l]) => h('button', {
      type: 'button', role: 'radio', class: cfg.theme === k ? 'active' : '', 'aria-checked': String(cfg.theme === k),
      onclick: (e) => {
        saveLocal({ theme: k });
        applyTheme();
        $$('button', seg).forEach((b) => { b.classList.toggle('active', b === e.currentTarget); b.setAttribute('aria-checked', String(b === e.currentTarget)); });
      },
    }, l)));
  return h('section', { class: 'panel' }, h('h2', {}, 'Appearance'), seg);
}

function refreshDataSection() {
  const el = $('#data-section');
  if (!el) return;
  const n = store.visible().length;
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: (e) => { const f = e.target.files && e.target.files[0]; if (f) importJson(f); e.target.value = ''; } });
  el.replaceChildren(
    h('h2', {}, 'Data'),
    h('p', {}, `${n} ${plural(n, ['game', 'games'])} on your list. It’s worth downloading a backup now and then, just in case.`),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn ghost', onclick: exportJson }, h('span', { class: 'ic', html: ICONS.download }), 'Download backup'),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => fileInput.click() }, h('span', { class: 'ic', html: ICONS.upload }), 'Restore from backup'),
      h('button', { type: 'button', class: 'btn ghost', onclick: exportCsv }, 'Spreadsheet (CSV)'),
      fileInput),
    h('h3', { class: 'sub' }, 'Report'),
    h('p', {}, 'Your gaming profile, wishlist, charts and the whole list in one file — easy to keep or share.'),
    reportButtons('btn-row'));
}

// ----- Отчёт PDF / Word -----

let reportBusy = false;
async function makeReport(kind) {
  if (reportBusy) return;
  if (!store.visible().length) { toast('Add some games first — the report is empty for now'); return; }
  reportBusy = true;
  toast(kind === 'pdf' ? 'Building PDF…' : 'Building Word file…');
  try {
    const { buildModel, makePdf, makeDocx, reportName } = await import('./report.js');
    const model = await buildModel(store.visible(), { ...me, nickname: myName() });
    const blob = kind === 'pdf' ? await makePdf(model) : await makeDocx(model);
    await saveFile(reportName(kind === 'pdf' ? 'pdf' : 'docx'), blob);
    toast('Report ready');
  } catch (e) {
    console.error('report', e);
    toast(`Couldn’t build the report: ${e.message || e}`);
  }
  reportBusy = false;
}

function reportButtons(cls = 'report-btns') {
  return h('div', { class: cls },
    h('button', { type: 'button', class: 'btn ghost small', title: 'PDF report', onclick: () => makeReport('pdf') }, h('span', { class: 'ic', html: ICONS.download }), 'PDF'),
    h('button', { type: 'button', class: 'btn ghost small', title: 'Word report', onclick: () => makeReport('docx') }, h('span', { class: 'ic', html: ICONS.download }), 'Word'));
}

function exportJson() {
  const list = store.visible().map(store.clean);
  saveFile(`gametrack-${todayISO()}.json`, new Blob([JSON.stringify({ app: 'igroteka', version: 1, exportedAt: new Date().toISOString(), games: list }, null, 2)], { type: 'application/json' }));
}

function exportCsv() {
  const cols = [
    ['Title', (g) => g.title], ['Status', (g) => STATUSES[g.status]?.label || g.status],
    ['Rating (out of 5)', (g) => (g.rating ? ratingText(g.rating) : '')], ['Platform', (g) => g.platform || ''],
    ['Release year', (g) => g.year || ''], ['Started', (g) => g.startedAt || ''], ['Finished', (g) => g.finishedAt || ''],
    ['Favorite', (g) => (g.favorite ? 'yes' : '')],
    ['Genres', (g) => (g.genres || []).join(', ')],
    ...(store.visible().some((g) => g.review) ? [['Review', (g) => g.review || '']] : []),
    ...(store.visible().some((g) => g.notes) ? [['Notes', (g) => g.notes || '']] : []),
  ];
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = [cols.map(([n]) => q(n)).join(';'), ...store.visible().sort(byTitle).map((g) => cols.map(([, fn]) => q(fn(g))).join(';'))];
  saveFile(`gametrack-${todayISO()}.csv`, new Blob(['\ufeff' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
}

async function importJson(file) {
  let j;
  try { j = JSON.parse(await file.text()); } catch { toast('Couldn’t read the file'); return; }
  const list = Array.isArray(j) ? j : j && j.games;
  if (!Array.isArray(list)) { toast('There’s no game list in this file'); return; }
  const toSave = [];
  for (const g of list) {
    if (!g || !g.id || !g.title || !STATUSES[g.status]) continue;
    const cur = store.games.get(g.id);
    if (cur && !cur.deleted && (cur.updatedAt || 0) >= (g.updatedAt || 0)) continue;
    toSave.push({ ...newGame({}), ...g, deleted: false });
  }
  await store.saveMany(toSave);
  await migrateToEnglish().catch(() => {});
  sync.schedule();
  toast(toSave.length ? `Imported ${toSave.length} ${plural(toSave.length, ['game', 'games'])}` : 'No new games in the file — everything’s already here');
}

// ---------- Теги, студии и длительность игр из RAWG (для игрового профиля) ----------

const details = { running: false, done: 0, total: 0, autoStarted: false };
const normTitle = (s) => (s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
const missingDetails = () => store.visible().filter((g) => (g.rawgId ? !g.detailsAt : !g.rawgTried));

async function runDetails() {
  const key = cfg.rawgKey;
  if (!key || details.running) return;
  const todo = missingDetails().map((g) => g.id);
  if (!todo.length) return;
  Object.assign(details, { running: true, done: 0, total: todo.length });
  const rerender = () => { if (currentView() === 'stats') renderStatsView($('#view')); };
  rerender();
  let batch = [];
  // Поверх свежей записи: пока шла загрузка, человек мог поменять статус или оценку
  const flush = async () => {
    if (!batch.length) return;
    const b = batch; batch = [];
    const recs = b.map((g) => {
      const cur = store.games.get(g.id);
      if (!cur || cur.deleted) return null;
      const keep = ['tags', 'developers', 'rawgPlaytime', 'genres', 'year', 'released', 'detailsAt', 'rawgId', 'rawgSlug', 'platforms', 'images', 'cover', 'rawgTried'];
      const patch = Object.fromEntries(keep.filter((k) => k in g).map((k) => [k, g[k]]));
      if (cur.coverManual) { delete patch.cover; delete patch.images; }
      return { ...cur, ...patch, updatedAt: Date.now(), dirty: true };
    }).filter(Boolean);
    await store.putRaw(recs);
  };
  for (const id of todo) {
    const g = store.games.get(id);
    if (!g || g.deleted) { details.done++; continue; }
    try {
      if (g.rawgId) {
        const d = await rawg.gameDetails(key, g.rawgId);
        batch.push({
          ...store.games.get(id),
          tags: d.tags, developers: d.developers, rawgPlaytime: d.rawgPlaytime,
          genres: g.genres && g.genres.length ? g.genres : d.genres,
          year: g.year || d.year,
          released: g.released || d.released,
          detailsAt: Date.now(),
        });
      } else {
        // Игра добавлена вручную: ищем точное совпадение названия
        let found = (await rawg.searchGames(key, g.title)).find((r) => normTitle(r.title) === normTitle(g.title));
        if (found && store.visible().some((x) => x.id !== id && x.rawgId === found.rawgId)) found = null; // эта игра уже есть отдельной записью
        const cur = store.games.get(id);
        batch.push(found ? {
          ...cur, rawgId: found.rawgId, rawgSlug: found.rawgSlug, tags: found.tags, rawgPlaytime: found.rawgPlaytime,
          genres: cur.genres && cur.genres.length ? cur.genres : found.genres, year: cur.year || found.year, released: cur.released || found.released,
          platforms: found.platforms, images: [...new Set([...(cur.images || []), found.image, ...found.shots].filter(Boolean))],
          cover: cur.cover || found.image, rawgTried: true,
        } : { ...cur, rawgTried: true });
      }
    } catch (e) {
      if (e.kind === 'key' || e.kind === 'network') break;
    }
    details.done++;
    if (batch.length >= 5) { await flush(); store.emit(); }
    else rerender();
    await new Promise((r) => setTimeout(r, 300));
  }
  await flush();
  details.running = false;
  sync.schedule();
  store.emit();
}

// ---------- Верхняя панель, подсказки, запуск ----------

function updateSyncButton() {
  const b = $('#sync-btn');
  const s = sync.state;
  if (s === 'off') { b.hidden = true; return; }
  b.hidden = false;
  const map = {
    signedout: [ICONS.cloudOff, 'Sync: sign in needed', 'warn'],
    idle: [ICONS.cloudOk, 'Synced', ''],
    syncing: [ICONS.sync, 'Syncing…', 'spin'],
    offline: [ICONS.cloudOff, 'Offline — will sync later', 'muted-ic'],
    error: [ICONS.cloudOff, 'Sync error — details in Settings', 'warn'],
  };
  const [ic, title, cls] = map[s] || map.idle;
  b.innerHTML = ic;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.className = `icon-btn sync-btn ${cls}`;
}

function setupTooltip() {
  const tip = $('#tooltip');
  let current = null;
  const show = (el) => {
    current = el;
    tip.textContent = el.dataset.tip;
    tip.classList.add('show');
    const r = el.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = r.left + r.width / 2 - tw / 2;
    left = Math.max(8, Math.min(left, innerWidth - tw - 8));
    let top = r.top - th - 8;
    if (top < 8) top = r.bottom + 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  const hide = () => { current = null; tip.classList.remove('show'); };
  document.addEventListener('pointerover', (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (el) { if (el !== current) show(el); } else if (current) hide();
  });
  document.addEventListener('focusin', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (el) show(el); });
  document.addEventListener('focusout', hide);
  addEventListener('scroll', hide, { passive: true });
}

async function init() {
  if (isNativeApp) {
    try {
      const r = await fetch('./build-info.json', { cache: 'no-store' });
      if (r.ok) buildInfo = await r.json();
    } catch { /* нет — не страшно */ }
  }
  applyTheme();
  $$('[data-icon]').forEach((el) => { el.innerHTML = ICONS[el.dataset.icon] || ''; });
  $$('[data-add]').forEach((el) => el.addEventListener('click', startAdd));
  $('#sync-btn').addEventListener('click', () => {
    if (sync.state === 'error' || sync.state === 'signedout') location.hash = '#/settings';
    else sync.run();
  });
  for (const d of $$('dialog')) {
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  }
  setupTooltip();

  try {
    await store.loadAll();
  } catch (e) {
    $('#view').replaceChildren(h('div', { class: 'notice error' }, 'The browser blocked on-device storage. If you’re in Incognito mode, open the app in a regular window.'));
    return;
  }
  await migrateToEnglish().catch((e) => console.warn('migrate', e));

  store.onChange(onDataChange);
  sync.onChange(() => {
    updateSyncButton();
    syncMe();
    if (sync.notice) { toast(sync.notice); sync.notice = ''; }
    if (sync.recovery && currentView() !== 'settings') { location.hash = '#/settings'; toast('Set a new password'); }
    if (currentView() === 'settings') { refreshSyncSection(); refreshMeSection(); } else if (listCtx) updateList();
    if (sync.state === 'idle') {
      migrateToEnglish().catch(() => {}); // записи с других устройств со старой версией
      fillSteamIds();
      fillReleaseDates();
      if (!steamFill.running) refreshArt().catch((e) => console.warn('art', e));
      if (sync.user && sync.pulledFor === sync.user.id) autoSteam();
    }
    if (currentView() === 'settings') refreshSteamSection();
  });
  addEventListener('hashchange', () => {
    $$('dialog[open]').forEach((d) => d.close());
    render();
    $('#view').focus({ preventScroll: true });
    scrollTo(0, 0);
  });
  render();
  updateSyncButton();
  renderMeButton();
  setTimeout(fillSteamIds, 3000);
  setTimeout(fillReleaseDates, 5000);

  // Приложение для Android: сюда ведут ссылки из писем (подтверждение почты, сброс пароля)
  if (isNativeApp && window.Capacitor.Plugins.App) {
    window.Capacitor.Plugins.App.addListener('appUrlOpen', async ({ url }) => {
      if (!url || !url.startsWith(NATIVE_AUTH_URL)) return;
      const q = new URL(url.replace(NATIVE_AUTH_URL, 'https://x/auth'));
      const code = q.searchParams.get('code');
      if (code) {
        try {
          await sync.exchangeCode(code);
          if (q.searchParams.get('reset')) { sync.recovery = true; sync.emit(); location.hash = '#/settings'; }
          else toast('Signed in');
        }
        catch (e) { toast(`Sign-in failed: ${e.message || e}`); }
      } else if (q.searchParams.get('error_description')) {
        toast(`Sign-in failed: ${q.searchParams.get('error_description')}`);
      }
    });
  }

  syncReady = sync.configure(cfg.supabaseUrl, cfg.supabaseKey);
  addEventListener('online', () => sync.run());
  let lastWake = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastWake > 30000) { lastWake = Date.now(); sync.run(); }
  });

  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; if (currentView() === 'settings') render(); });
  addEventListener('appinstalled', () => { deferredInstall = null; toast('gameTrack installed'); });

  // Просим браузер не удалять данные при нехватке места
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  if (!isNativeApp && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('sw', e));
  }
}

init();
