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
import { refreshArt, reviewTone, countText, igdbItems } from './art.js';
import * as about from './about.js';
import {
  $, $$, h, uid, plural, debounce, fmtDate, todayISO, norm, hashHue,
  ratingText, starsText, saveFile, fileToCover, probeImage, toast, ICONS,
} from './util.js';

const VERSION = '1.15.0';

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
  console.warn('config.js не прочитался', e);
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
const VIEWS = { library: 'Библиотека', backlog: 'Бэклог', wishlist: 'Вишлист', ...(FEED_ON ? { feed: 'Для вас' } : {}), stats: 'Статистика', settings: 'Настройки' };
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

const byTitle = (a, b) => a.title.localeCompare(b.title, 'ru');
const SORTS = [
  ['desire', 'Сначала самые желанные'],
  ['updated', 'Недавно изменённые'],
  ['added', 'Недавно добавленные'],
  ['finished', 'По дате прохождения'],
  ['rating', 'По оценке'],
  ['title', 'По названию'],
  ['year', 'По году выхода'],
];
const SORTERS = {
  desire: (a, b) => (b.desire || 0) - (a.desire || 0) || (b.createdAt || 0) - (a.createdAt || 0),
  updated: (a, b) => b.updatedAt - a.updatedAt,
  added: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
  finished: (a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || '') || byTitle(a, b),
  rating: (a, b) => (b.rating || 0) - (a.rating || 0) || byTitle(a, b),
  title: byTitle,
  year: (a, b) => (b.year || 0) - (a.year || 0) || byTitle(a, b),
};

const COMMON_PLATFORMS = ['PC', 'PlayStation 5', 'PlayStation 4', 'Xbox Series S/X', 'Xbox One', 'Nintendo Switch', 'Nintendo Switch 2', 'Steam Deck', 'iOS', 'Android', 'macOS'];

// Сохранение изменений + синхронизация
async function persist(g) {
  const rec = await store.saveGame(g);
  sync.schedule();
  return rec;
}

// ---------- Отрисовка ----------

function render() {
  const v = currentView();
  $$('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === v;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = `${VIEWS[v]} · Игротека`;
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
    type: 'search', class: 'search-input', placeholder: 'Поиск по названию', value: f.q,
    'aria-label': 'Поиск по названию', autocomplete: 'off',
    oninput: (e) => { f.q = e.target.value; updateList(); },
  });
  const sorts = SORTS.filter(([k]) => (view === 'library' || k !== 'finished') && (view === 'wishlist' ? k !== 'rating' : k !== 'desire'));
  const sortSel = h('select', { class: 'select', 'aria-label': 'Сортировка', onchange: (e) => { f.sort = e.target.value; updateList(); } },
    sorts.map(([k, l]) => h('option', { value: k, selected: k === f.sort }, l)));
  const platformSel = h('select', { class: 'select', 'aria-label': 'Платформа', onchange: (e) => { f.platform = e.target.value; updateList(); } });
  const genreSel = h('select', { class: 'select', 'aria-label': 'Жанр', onchange: (e) => { f.genre = e.target.value; updateList(); } });
  const releaseSel = h('select', { class: 'select', 'aria-label': 'Год выхода', onchange: (e) => { f.release = e.target.value; updateList(); } });
  const chipsEl = view === 'library' || view === 'backlog' ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Статус' }) : null;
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
    h('option', { value: '', selected: v === '' }, 'Любой год выхода'),
    ...decades.map((d) => h('optgroup', { label: `${d}-е` },
      h('option', { value: `d${d}`, selected: v === `d${d}` }, `Все ${d}-е`),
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
      ['all', 'Все', all.length, null],
      ['backlog', 'Бэклог', n('backlog'), STATUSES.backlog.color],
      ['unlaunched', 'Не запускалась', n('unlaunched'), STATUSES.unlaunched.color],
    ].map(([k, label, cnt, color]) => h('button', {
      type: 'button', class: 'chip' + (f.status === k ? ' active' : ''), 'aria-pressed': String(f.status === k),
      onclick: () => { f.status = k; updateList(); },
    }, color ? h('i', { class: 'dot', style: { background: color } }) : null, label, h('span', { class: 'chip-n' }, cnt))));
  } else if (chipsEl) {
    const n = (fn) => all.filter(fn).length;
    const defs = [
      ['all', 'Все', all.length, null],
      ['playing', 'Играю', n((g) => g.status === 'playing'), STATUSES.playing.color],
      ['completed', 'Прошёл', n((g) => g.status === 'completed'), STATUSES.completed.color],
      ['played', 'Играл', n((g) => g.status === 'played'), STATUSES.played.color],
      ['shelved', 'Отложил', n((g) => g.status === 'shelved'), STATUSES.shelved.color],
      ['dropped', 'Бросил', n((g) => g.status === 'dropped'), STATUSES.dropped.color],
      ['fav', 'Избранное', n((g) => g.favorite), null],
    ];
    chipsEl.replaceChildren(...defs.map(([k, label, cnt, color]) => h('button', {
      type: 'button', class: 'chip' + (f.status === k ? ' active' : ''), 'aria-pressed': String(f.status === k),
      onclick: () => { f.status = k; updateList(); },
    },
    color ? h('i', { class: 'dot', style: { background: color } }) : k === 'fav' ? h('span', { class: 'chip-ic', html: ICONS.heartFill }) : null,
    label, h('span', { class: 'chip-n' }, cnt))));
  }

  const platforms = [...new Set(all.map((g) => g.platform).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
  f.platform = fillSelect(platformSel, [['', 'Все платформы'], ...platforms.map((p) => [p, p])], f.platform);
  platformSel.hidden = platforms.length === 0;

  // Жанр: только те, что есть в этом списке, с количеством игр
  const genreCount = new Map();
  for (const g of all) for (const gn of g.genres || []) genreCount.set(gn, (genreCount.get(gn) || 0) + 1);
  const genres = [...genreCount.keys()].sort((a, b) => a.localeCompare(b, 'ru'));
  f.genre = fillSelect(genreSel, [['', 'Все жанры'], ...genres.map((gn) => [gn, `${gn} (${genreCount.get(gn)})`])], f.genre);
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

  countEl.textContent = all.length ? `${list.length} ${plural(list.length, ['игра', 'игры', 'игр'])}` : '';
  gridEl.replaceChildren(...(list.length ? list.map((g) => card(g, view)) : [emptyState(view, all.length)]));
}

function emptyState(view, total) {
  if (total) {
    return h('div', { class: 'empty' }, h('p', {}, 'Ничего не нашлось. Попробуйте изменить поиск или фильтры.'));
  }
  const texts = {
    library: ['Пока пусто', 'Добавьте игры, которые вы прошли, проходите сейчас или бросили. Можно поставить оценку, написать отзыв и указать платформу.'],
    backlog: ['Бэклог пуст', 'Сюда — игры, которые уже есть и которые хочется пройти. Когда начнёте играть, нажмите «Начать».'],
    wishlist: ['Вишлист пуст', 'Сюда — игры, которые хочется купить. Купили — переносите в бэклог одной кнопкой.'],
  }[view];
  return h('div', { class: 'empty' },
    h('div', { class: 'empty-ic', html: ICONS.gamepad }),
    h('div', { class: 'empty-title' }, texts[0]),
    h('p', {}, texts[1]),
    h('button', { type: 'button', class: 'btn primary', onclick: startAdd }, h('span', { class: 'ic', html: ICONS.plus }), 'Добавить игру'),
    sync.state === 'signedout' && view === 'library'
      ? h('p', { class: 'muted small' }, 'Уже ведёте список на другом устройстве? Войдите в аккаунт в ', h('a', { href: '#/settings' }, 'Настройках'), ' — игры подтянутся сами.')
      : null,
    !cfg.rawgKey && view === 'library'
      ? h('p', { class: 'muted small' }, 'Чтобы игры находились по названию вместе с обложками, вставьте ключ RAWG в ', h('a', { href: '#/settings' }, 'Настройках'), '.')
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
    ? { label: 'Начать', icon: ICONS.play, run: () => quickStatus(g, 'playing') }
    : view === 'wishlist'
      ? { label: 'Купил → в бэклог', icon: ICONS.check, run: () => quickStatus(g, 'backlog') }
      : null;
  return h('article', { class: 'card' },
    h('button', { type: 'button', class: 'card-hit', onclick: () => openEditor(g), 'aria-label': `${g.title}: ${st.label}${view === 'wishlist' ? (g.desire ? `, ${DESIRE[g.desire].label}` : '') : g.rating ? `, оценка ${ratingText(g.rating)}` : ''}` },
      h('div', { class: 'cover' },
        coverEl(g),
        view === 'library' || g.status === 'unlaunched' ? h('span', { class: 'badge' }, h('i', { class: 'dot', style: { background: st.color } }), st.label) : null,
        g.favorite ? h('span', { class: 'fav', html: ICONS.heartFill }) : null),
      h('div', { class: 'card-title' }, g.title),
      h('div', { class: 'card-meta' },
        view === 'wishlist' ? desireMini(g.desire) : g.rating ? h('span', { class: 'stars-mini' }, starsText(g.rating)) : null,
        meta.length ? h('span', { class: 'card-meta-text' }, meta.join(' · ')) : null)),
    g.steamAppId ? h('a', { class: 'card-steam', href: rawg.steamPage(g.steamAppId), target: '_blank', rel: 'noopener', title: 'Открыть в Steam', 'aria-label': `«${g.title}» в Steam` }, 'Steam', h('span', { class: 'ic', html: ICONS.external })) : null,
    quick ? h('button', { type: 'button', class: 'card-quick', onclick: quick.run }, h('span', { class: 'ic', html: quick.icon }), quick.label) : null);
}

async function quickStatus(g, status) {
  const before = { ...g };
  const next = { ...g, status, steamAuto: false };
  if (status === 'playing' && !next.startedAt) next.startedAt = todayISO();
  await persist(next);
  toast(`«${g.title}»: ${STATUSES[status].label}`, { label: 'Отменить', run: () => persist({ ...store.games.get(g.id), status: before.status, startedAt: before.startedAt }) });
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
    title: r.title, status, platform, platforms: r.platforms, genres: r.genres, year: r.year,
    cover: r.image, images: [r.image, ...r.shots].filter(Boolean), rawgId: r.rawgId, rawgSlug: r.rawgSlug,
    tags: r.tags, rawgPlaytime: r.rawgPlaytime,
  });
}

function startAdd() {
  const v = currentView();
  const status = v === 'backlog' ? 'backlog' : v === 'wishlist' ? 'wishlist' : 'completed';
  openSearch({
    dialog: $('#modal'),
    title: 'Добавить игру',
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
  toast(`«${g.title}» уже есть в списке: ${STATUSES[g.status] ? STATUSES[g.status].label : ''}`);
}

function openSearch({ dialog, title, initial = '', onPick, onManual, linking = false }) {
  const key = cfg.rawgKey;
  let ctrl = null;
  let lastQ = '';
  const input = h('input', { type: 'search', class: 'search-input', placeholder: 'Название игры', value: initial, autocomplete: 'off', 'aria-label': 'Название игры' });
  const results = h('div', { class: 'results', 'aria-live': 'polite' });
  const manualBtn = onManual
    ? h('button', { type: 'button', class: 'btn ghost wide', onclick: () => onManual(input.value.trim()) }, 'Добавить вручную')
    : null;

  const setManualLabel = () => {
    if (!manualBtn) return;
    const q = input.value.trim();
    manualBtn.textContent = q ? `Добавить вручную: «${q}»` : 'Добавить вручную';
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
    results.replaceChildren(h('div', { class: 'results-msg' }, h('span', { class: 'spinner' }), 'Ищу…'));
    try {
      const list = await rawg.searchGames(key, q, ctrl.signal);
      if (q !== input.value.trim()) return;
      if (!list.length) { message('Ничего не нашлось. Попробуйте написать название иначе (например, по-английски) или добавьте игру вручную.'); return; }
      results.replaceChildren(...list.map((r) => resultRow(r)));
    } catch (e) {
      if (e.name === 'AbortError') return;
      lastQ = '';
      if (e.kind === 'key') message('Ключ RAWG не подошёл. Проверьте его в Настройках.', h('a', { href: '#/settings', onclick: () => dialog.close() }, 'Открыть Настройки'));
      else message('Не получилось связаться с RAWG. Проверьте интернет — или добавьте игру вручную.');
    }
  };

  function resultRow(r) {
    const existing = !linking && findSame(store.visible(), { title: r.title, rawgId: r.rawgId });
    return h('button', { type: 'button', class: 'result', onclick: () => onPick(r) },
      h('span', { class: 'result-thumb' }, r.image ? h('img', { src: rawg.sized(r.image, 200), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null),
      h('span', { class: 'result-text' },
        h('span', { class: 'result-title' }, r.title),
        h('span', { class: 'result-sub' }, [r.year, r.platforms.slice(0, 4).join(', ') + (r.platforms.length > 4 ? '…' : '')].filter(Boolean).join(' · '))),
      existing ? h('span', { class: 'tag' }, `уже есть: ${STATUSES[existing.status].label}`) : null);
  }

  const debounced = debounce(run, 380);
  input.addEventListener('input', () => { setManualLabel(); debounced(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); debounced.cancel(); run(); } });

  if (!key) {
    message(
      'Поиск с обложками не настроен: нужен бесплатный ключ RAWG. Вставьте его в Настройках — как получить ключ, написано в инструкции. А пока игру можно добавить вручную.',
      h('a', { href: '#/settings', onclick: () => dialog.close() }, 'Открыть Настройки'));
  }

  dialog.replaceChildren(h('div', { class: 'sheet search-sheet' },
    sheetHead(title, dialog),
    h('div', { class: 'sheet-body' },
      h('label', { class: 'search big' }, h('span', { class: 'search-icon', html: ICONS.search }), input),
      results,
      manualBtn,
      key ? h('p', { class: 'muted small attribution' }, 'Данные и картинки: ', h('a', { href: 'https://rawg.io', target: '_blank', rel: 'noopener' }, 'RAWG.io')) : null)));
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
  if (g.steamAppId) return { href: rawg.steamPage(g.steamAppId), label: 'Страница в Steam' };
  if (g.steamAppId === '' ) return null; // по данным RAWG, в Steam игры нет
  return g.title ? { href: rawg.steamSearch(g.title), label: 'Найти в Steam' } : null;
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
        draft.rawgSlug ? ext(rawg.rawgPage(draft.rawgSlug), 'Страница на RAWG') : null,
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
      type: 'text', class: 'input', value: draft.title, required: true, 'aria-label': 'Название',
      oninput: (e) => { draft.title = e.target.value; e.target.classList.remove('invalid'); },
    });


    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Статус' });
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
        h('span', { class: 'field-label' }, wish ? 'Насколько хочется' : 'Оценка'),
        wish ? desireInput(draft.desire || 0, (v) => { draft.desire = v; }) : starInput(draft.rating || 0, (v) => { draft.rating = v; }));
    }
    paintRate();

    const platformList = [...new Set([...(draft.platforms || []), ...store.visible().map((g) => g.platform).filter(Boolean), ...COMMON_PLATFORMS])];
    const datalistId = 'platforms-dl';

    const body = h('div', { class: 'sheet-body editor' },
      h('div', { class: 'editor-cover' },
        coverBox,
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => openCoverPicker(draft, () => editorCtx.refreshCover()) },
          h('span', { class: 'ic', html: ICONS.image }), 'Сменить обложку'),
        linksBox),
      h('div', { class: 'editor-fields' },
        field('Название', title),
        // Год выхода и жанры берутся из базы RAWG, руками их не меняют
        draft.year || (draft.genres || []).length
          ? h('div', { class: 'editor-facts' }, [draft.year, (draft.genres || []).join(', ')].filter(Boolean).join(' · '))
          : null,
        aboutBox,
        !draft.rawgId && cfg.rawgKey
          ? h('button', { type: 'button', class: 'link-btn', onclick: () => linkRawg(draft, rerender) }, h('span', { class: 'ic', html: ICONS.search }), 'Найти в базе RAWG и подтянуть обложку, год и жанры')
          : null,
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Статус'), seg),
        rateBox,
        field('Платформа', h('input', { type: 'text', class: 'input', list: datalistId, value: draft.platform || '', placeholder: 'Например, PC', oninput: (e) => { draft.platform = e.target.value.trim(); } }),
          h('datalist', { id: datalistId }, platformList.map((p) => h('option', { value: p })))),
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: !!draft.favorite, onchange: (e) => { draft.favorite = e.target.checked; } }),
          h('span', { class: 'check-heart', html: ICONS.heartFill }), 'В избранном'),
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
      toast(isNew ? `Добавлено: «${draft.title}» — ${STATUSES[draft.status].label}` : 'Сохранено');
    };

    const foot = h('div', { class: 'sheet-foot' });
    if (confirmDelete) {
      foot.append(
        h('span', { class: 'confirm-text' }, 'Удалить игру из списка?'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { confirmDelete = false; rerender(); } }, 'Нет'),
        h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          await store.deleteGame(draft.id);
          sync.schedule();
          dialog.close();
          toast(`«${draft.title}» удалена`, { label: 'Вернуть', run: () => persist({ ...store.games.get(draft.id), deleted: false }) });
        } }, 'Удалить'));
    } else {
      if (!isNew) foot.append(h('button', { type: 'button', class: 'icon-btn danger-text', 'aria-label': 'Удалить игру', title: 'Удалить', onclick: () => { confirmDelete = true; rerender(); }, html: ICONS.trash }));
      foot.append(h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => dialog.close() }, 'Отмена'),
        h('button', { type: 'button', class: 'btn primary', onclick: save }, isNew ? 'Добавить' : 'Сохранить'));
    }

    return h('form', { class: 'sheet', onsubmit: (e) => { e.preventDefault(); save(); } },
      sheetHead(isNew ? 'Новая игра' : draft.title || 'Игра', dialog),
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
  const aw = g.awards || [];
  const yearOf = (a) => (a.y ? `, ${a.y}` : '');
  if (aw.length) {
    const top = aw[0];
    parts.push(h('div', { class: 'award' },
      h('span', { class: 'award-ic', html: ICONS.trophy }),
      h('div', { class: 'award-text' },
        h('div', { class: 'extra-cap' }, 'Главная награда'),
        h('div', { class: 'award-name' }, top.n + yearOf(top)))));
    if (aw.length > 1) {
      parts.push(h('details', { class: 'award-more' },
        h('summary', {}, `Ещё ${aw.length - 1} ${plural(aw.length - 1, ['награда', 'награды', 'наград'])}`),
        h('ul', {}, aw.slice(1).map((a) => h('li', {}, a.n + yearOf(a))))));
    }
  }
  const r = g.steamReviews;
  if (r && r.count) {
    parts.push(h('a', {
      class: `steam-score ${reviewTone(r)}`, href: `${rawg.steamPage(g.steamAppId)}#app_reviews_hash`, target: '_blank', rel: 'noopener',
      title: 'Отзывы игроков в Steam',
    },
    h('div', { class: 'extra-cap' }, 'Отзывы в Steam'),
    h('div', { class: 'steam-score-main' }, r.percent != null ? h('b', {}, `${r.percent}%`) : null, r.label ? ` ${r.label}` : ''),
    h('div', { class: 'steam-score-count' }, countWords(r.count, ['отзыв', 'отзыва', 'отзывов']))));
  } else if (g.steamAppId && (!g.artAt || !g.awardsAt)) {
    parts.push(h('div', { class: 'muted small extra-wait' }, 'Загружаю награды и оценку в Steam…'));
  }
  // Оценки критиков (OpenCritic) и игроков Backloggd
  const sc = g.scores || {};
  const card = (cls, href, title, cap, main, sub) => h('a', { class: `steam-score score-card ${cls}`, href, target: '_blank', rel: 'noopener', title },
    h('div', { class: 'extra-cap' }, cap), h('div', { class: 'steam-score-main' }, main), sub ? h('div', { class: 'steam-score-count' }, sub) : null);
  if (sc.oc && sc.oc.score != null) {
    const oc = sc.oc;
    parts.push(card(`tone-${about.ocTone(oc)}`, oc.url, 'Оценки критиков на OpenCritic', 'Критики · OpenCritic',
      [h('b', {}, String(oc.score)), oc.tier ? ` ${about.tierRu(oc.tier)}` : ''],
      [oc.pct != null ? `${oc.pct}% советуют` : '', oc.count ? `${oc.count} ${plural(oc.count, ['рецензия', 'рецензии', 'рецензий'])}` : ''].filter(Boolean).join(' · ')));
  }
  if (sc.bl && sc.bl.rating != null) {
    const bl = sc.bl;
    parts.push(card(`tone-${about.blTone(bl)}`, about.blPage(bl), 'Оценки игроков на Backloggd', 'Игроки · Backloggd',
      [h('span', { class: 'bl-star', html: ICONS.star }), h('b', {}, String(bl.rating.toFixed(1)).replace('.', ',')), ' из 5'],
      bl.count ? countWords(bl.count, ['оценка', 'оценки', 'оценок']) : ''));
  }
  if (load.scores && !sc.oc && !sc.bl) parts.push(h('div', { class: 'muted small extra-wait' }, 'Загружаю оценки Backloggd и OpenCritic…'));
  else if (about.scoresProblem() === 'old' && !g.scoresAt) {
    parts.push(h('div', { class: 'muted small extra-wait' }, 'Оценки Backloggd и OpenCritic появятся, когда обновите функцию game-info в Supabase.'));
  }
  box.replaceChildren(...parts);
  box.hidden = !parts.length;
}

// «12 тыс. отзывов», но «1 отзыв» и «23 отзыва»
const countWords = (n, forms) => `${countText(n)} ${n >= 1000 ? forms[2] : plural(n, forms)}`;

// Разработчик и короткое описание с Backloggd (описание там на английском)
function paintAbout(box, g, load = {}) {
  const dev = about.developerOf(g);
  const bl = g.scores && g.scores.bl;
  const desc = bl && bl.desc ? bl.desc : '';
  const parts = [];
  if (dev) parts.push(h('div', { class: 'about-dev' }, h('span', { class: 'muted' }, 'Разработчик: '), dev));
  if (desc) {
    const text = h('div', { class: 'about-desc clamp', lang: 'en' }, desc.split(/\n{2,}/).map((p) => h('p', {}, p)));
    parts.push(text);
    if (desc.length > 260) {
      const more = h('button', { type: 'button', class: 'link-btn about-more', onclick: () => {
        const open = text.classList.toggle('clamp');
        more.textContent = open ? 'Показать полностью' : 'Свернуть';
      } }, 'Показать полностью');
      parts.push(more);
    }
  } else if (load.scores) {
    parts.push(h('div', { class: 'muted small' }, 'Загружаю описание…'));
  }
  box.replaceChildren(...parts);
  box.hidden = !parts.length;
}

// Полоса скриншотов; нажатие открывает картинку на весь экран
const thumbOf = (u) => (u.includes('media.rawg.io') ? rawg.sized(u, 640) : u.replace(/\.1920x1080\.jpg/, '.600x338.jpg'));
function paintShots(box, g, load, dialog) {
  const list = about.knownShots(g);
  if (!list.length) {
    box.replaceChildren(...(load.shots ? [h('span', { class: 'field-label' }, 'Скриншоты'), h('div', { class: 'shots-strip' }, [0, 1, 2].map(() => h('div', { class: 'shot skeleton' })))] : []));
    box.hidden = !load.shots;
    return;
  }
  box.hidden = false;
  box.replaceChildren(
    h('span', { class: 'field-label' }, `Скриншоты · ${list.length}`),
    h('div', { class: 'shots-strip' }, list.map((u, i) => h('button', {
      type: 'button', class: 'shot', 'aria-label': `Скриншот ${i + 1} из ${list.length}`,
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
    class: 'shot-viewer', 'aria-label': 'Скриншоты', tabindex: '-1',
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
  list.length > 1 ? h('button', { type: 'button', class: 'icon-btn shot-nav prev', 'aria-label': 'Предыдущий', onclick: (e) => { e.stopPropagation(); go(-1); }, html: ICONS.left }) : null,
  list.length > 1 ? h('button', { type: 'button', class: 'icon-btn shot-nav next', 'aria-label': 'Следующий', onclick: (e) => { e.stopPropagation(); go(1); }, html: ICONS.right }) : null,
  h('button', { type: 'button', class: 'icon-btn shot-close', 'aria-label': 'Закрыть', onclick: (e) => { e.stopPropagation(); box.close(); }, html: ICONS.close }));
  show();
  document.body.append(box);
  box.showModal();
  box.focus(); // без рамки фокуса на первой кнопке; стрелки и Esc работают сразу
}

function sheetHead(title, dialog) {
  return h('div', { class: 'sheet-head' },
    h('h2', {}, title),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Закрыть', onclick: () => dialog.close(), html: ICONS.close }));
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
  const clear = h('button', { type: 'button', class: 'link-btn small', onclick: () => { val = 0; paint(0); onChange(0); } }, 'сбросить');
  const wrap = h('div', {
    class: 'stars-input', role: 'slider', tabindex: '0', 'aria-label': 'Оценка от 0 до 5',
    'aria-valuemin': '0', 'aria-valuemax': '5',
  }, row, label, clear);

  function paint(v) {
    stars.forEach((f, i) => { f.style.width = `${Math.max(0, Math.min(2, v - i * 2)) * 50}%`; });
    label.textContent = v ? `${ratingText(v)} из 5` : 'без оценки';
    wrap.setAttribute('aria-valuenow', String(v / 2));
    wrap.setAttribute('aria-valuetext', v ? `${ratingText(v)} из 5` : 'без оценки');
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
    title: 'Найти в базе RAWG',
    initial: draft.title,
    linking: true,
    onPick: (r) => {
      draft.rawgId = r.rawgId;
      draft.rawgSlug = r.rawgSlug;
      delete draft.steamAppId;
      if (!draft.year) draft.year = r.year;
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
      try { choose(await fileToCover(f)); } catch { toast('Не получилось открыть картинку'); }
    },
  });
  const urlInput = h('input', { type: 'url', class: 'input', placeholder: 'https://…/cover.jpg', 'aria-label': 'Ссылка на картинку' });
  const urlRow = h('div', { class: 'url-row', hidden: true },
    urlInput,
    h('button', { type: 'button', class: 'btn primary', onclick: () => {
      const u = urlInput.value.trim();
      if (!/^https?:\/\//i.test(u)) { urlInput.classList.add('invalid'); return; }
      choose(u);
    } }, 'Применить'));

  d.replaceChildren(h('div', { class: 'sheet picker-sheet' },
    sheetHead('Обложка', d),
    h('div', { class: 'sheet-body' },
      remote.length || own
        ? h('div', { class: 'picks' }, own ? tile(own, 'Своя картинка') : null, remote.map((u, i) => tile(u, `Вариант ${i + 1}`)))
        : h('p', { class: 'muted' }, draft.rawgId || !cfg.rawgKey ? 'Готовых вариантов нет — загрузите картинку или вставьте ссылку.' : 'Готовых вариантов нет. Найдите игру в базе RAWG (кнопка в карточке игры) — или загрузите свою картинку.'),
      h('div', { class: 'picker-actions' },
        h('button', { type: 'button', class: 'btn ghost', onclick: () => fileInput.click() }, h('span', { class: 'ic', html: ICONS.upload }), 'Загрузить с устройства'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { urlRow.hidden = false; urlInput.focus(); } }, h('span', { class: 'ic', html: ICONS.link }), 'По ссылке'),
        draft.cover ? h('button', { type: 'button', class: 'btn ghost', onclick: () => choose('') }, 'Без обложки') : null,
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
  const input = h('input', { type: 'search', class: 'search-input', placeholder: 'Название игры', autocomplete: 'off', 'aria-label': 'Найти игру в библиотеке' });
  const results = h('div', { class: 'results' });

  const choose = async (g) => {
    d.close();
    await saveTop(placeInTop(ids, rank, g.id));
  };

  const row = (g) => {
    const place = placeOf.get(g.id);
    const sub = [STATUSES[g.status].label, g.year, g.rating ? `${ratingText(g.rating)} из 5` : ''].filter(Boolean).join(' · ');
    return h('button', { type: 'button', class: 'result', onclick: () => choose(g), 'aria-label': `${g.title}${place ? `, сейчас на ${place} месте` : ''}` },
      h('span', { class: 'best-cover' }, coverEl(g, 120)),
      h('span', { class: 'result-text' },
        h('span', { class: 'result-title' }, g.title),
        h('span', { class: 'result-sub' }, sub)),
      place ? h('span', { class: 'tag fav-pick-place' }, place === rank ? 'на этом месте' : `сейчас ${place} место`) : null);
  };

  const paint = () => {
    const q = input.value.trim().toLowerCase();
    const found = q ? all.filter((g) => g.title.toLowerCase().includes(q)) : all;
    if (!all.length) {
      results.replaceChildren(h('div', { class: 'results-msg' }, h('p', {}, 'В библиотеке пока нет игр. Отметьте игру пройденной или начатой — и её можно будет поставить в топ.')));
    } else if (!found.length) {
      results.replaceChildren(h('div', { class: 'results-msg' }, h('p', {}, 'В библиотеке нет такой игры.')));
    } else {
      results.replaceChildren(...found.map(row));
    }
  };
  input.addEventListener('input', paint);
  paint();

  d.replaceChildren(h('div', { class: 'sheet search-sheet' },
    sheetHead(`${rank} место в топе`, d),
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
    h('div', { class: 'view-head' }, h('h1', {}, 'Настройки')),
    configBroken ? h('div', { class: 'notice error' }, 'Файл config.js испорчен, поэтому ключи из него не прочитались. Скорее всего, где-то пропала кавычка или запятая — сравните его с примером в инструкции.') : null,
    h('div', { class: 'settings' },
      h('section', { class: 'panel', id: 'me-section' }),
      h('section', { class: 'panel', id: 'sync-section' }),
      h('section', { class: 'panel', id: 'steam-section' }),
      CONFIG.RAWG_KEY ? null : rawgSection(),
      installSection(),
      themeSection(),
      h('section', { class: 'panel', id: 'data-section' }),
      h('p', { class: 'muted small about' }, `Игротека ${VERSION}. Данные об играх и картинки — `, h('a', { href: 'https://rawg.io', target: '_blank', rel: 'noopener' }, 'RAWG.io'), '. Вертикальные обложки — из Steam и ', h('a', { href: 'https://www.igdb.com', target: '_blank', rel: 'noopener' }, 'IGDB'), ', трейлеры — из Steam и YouTube.'))].filter(Boolean));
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

const gamesWord = (n) => `${n} ${plural(n, ['игра', 'игры', 'игр'])}`;

function steamSummary(r) {
  const parts = [];
  if (r.added) parts.push(`добавлено ${gamesWord(r.added)}`);
  if (r.updated) parts.push(`обновлён статус у ${r.updated}`);
  if (r.linked) parts.push(`связано с уже добавленными: ${r.linked}`);
  return parts.length ? parts.join(', ') : 'новых игр нет, всё на месте';
}

async function runSteamSync(profile) {
  if (steamUi.busy || steamSync.isRunning()) return;
  steamUi.busy = true;
  steamUi.error = '';
  steamUi.progress = 'Начинаю…';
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
    placeholder: 'https://steamcommunity.com/id/…', 'aria-label': 'Ссылка на профиль Steam',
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
  const when = last && last.at ? new Date(last.at).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '';

  el.replaceChildren(...[
    h('h2', {}, 'Steam'),
    h('p', {}, 'Вставьте ссылку на свой профиль Steam — игры, статусы и обложки подтянутся сами. Дальше список обновляется сам, когда открываете приложение.'),
    !signedIn ? h('p', { class: 'muted' }, 'Сначала войдите в аккаунт выше: синхронизация со Steam работает через него.') : null,
    h('form', { class: 'url-row steam-row', onsubmit: go },
      input,
      h('button', { type: 'submit', class: 'btn primary', disabled: !signedIn || busy }, busy ? 'Синхронизирую…' : saved ? 'Обновить' : 'Синхронизировать')),
    busy ? h('div', { class: 'results-msg steam-progress' }, h('span', { class: 'spinner' }), steamUi.progress || 'Синхронизирую со Steam…') : null,
    steamUi.error ? h('div', { class: 'notice error steam-error' }, steamUi.error,
      /приватности/.test(steamUi.error) ? h('div', {}, h('a', { href: 'https://steamcommunity.com/my/edit/settings', target: '_blank', rel: 'noopener' }, 'Открыть настройки приватности Steam')) : null) : null,
    !busy && !steamUi.error && last && when ? h('p', { class: 'muted small steam-last' }, `Последний раз ${when}${last.name ? ` · ${last.name}` : ''}: в Steam ${gamesWord(last.total)}, ${steamSummary(last)}.`) : null,
    h('details', { class: 'steam-how' },
      h('summary', {}, 'Как ставятся статусы'),
      h('ul', {},
        h('li', {}, 'Есть достижение за финал или открыты все достижения — «Прошёл».'),
        h('li', {}, 'Играли последние две недели — «Играю».'),
        h('li', {}, 'Запускали — «Играл».'),
        h('li', {}, 'Ни разу не запускали — «Не запускалась», в Бэклоге.'),
        h('li', {}, 'Игры, которые уже были в Игротеке, не дублируются и сохраняют ваш статус. Статус, который вы поменяли сами, синхронизация больше не трогает.'),
        h('li', {}, 'Профиль и «Сведения об играх» в Steam должны быть открытыми.'))),
    saved && !busy ? h('button', {
      type: 'button', class: 'link-btn small',
      onclick: async () => { await steamSync.forgetProfile(); steamUi.last = null; steamUi.error = ''; steamUi.typed = undefined; refreshSteamSection(); toast('Steam отвязан. Игры остались в списке'); },
    }, 'Отвязать Steam') : null,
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
  if (/invalid login|invalid credentials/i.test(m)) return 'Неверная почта или пароль.';
  if (/email not confirmed/i.test(m)) return 'Почта ещё не подтверждена — откройте ссылку из письма.';
  if (/already registered|already been registered|user already exists/i.test(m)) return 'Такой аккаунт уже есть — войдите или восстановите пароль.';
  if (/signups not allowed|signup.*disabled/i.test(m)) return 'Регистрация сейчас закрыта.';
  if (/password.*(at least|short|weak)/i.test(m)) return 'Пароль слишком короткий: нужно хотя бы 6 символов.';
  if (/rate limit|too many/i.test(m)) return 'Слишком много попыток или писем. Подождите немного и попробуйте снова.';
  return `Не получилось: ${m}`;
}

function refreshSyncSection() {
  const el = $('#sync-section');
  if (!el) return;
  const s = sync.state;
  const parts = [h('h2', {}, 'Аккаунт')];

  if (s === 'off') {
    parts.push(
      h('p', {}, 'Сейчас список хранится только на этом устройстве. Чтобы появились аккаунты и список был одинаковым на телефоне и компьютере, подключите бесплатную базу Supabase — по шагам в инструкции.'),
      connectionForm(true));
  } else if (s === 'error' && !sync.configured) {
    parts.push(h('p', { class: 'error-text' }, sync.error), connectionForm(true));
  } else if (s === 'signedout') {
    parts.push(h('p', {}, 'Войдите или создайте аккаунт — тогда список будет одинаковым на всех ваших устройствах.'));

    const mode = authUi.mode;
    if (mode !== 'reset') {
      parts.push(h('div', { class: 'seg auth-tabs', role: 'tablist' },
        [['login', 'Вход'], ['register', 'Регистрация']].map(([k, l]) => h('button', {
          type: 'button', role: 'tab', class: mode === k ? 'active' : '', 'aria-selected': String(mode === k),
          onclick: () => { authUi.mode = k; authUi.err = ''; authUi.msg = ''; refreshSyncSection(); },
        }, l))));
    }
    const email = h('input', { type: 'email', class: 'input', autocomplete: 'username', placeholder: 'почта', 'aria-label': 'Почта', required: true, value: authUi.email || '', oninput: (e) => { authUi.email = e.target.value.trim(); } });
    const pass = h('input', { type: 'password', class: 'input', autocomplete: mode === 'register' ? 'new-password' : 'current-password', placeholder: mode === 'register' ? 'пароль, от 6 символов' : 'пароль', 'aria-label': 'Пароль', required: true, minlength: mode === 'register' ? '6' : null });
    const btn = h('button', { type: 'submit', class: 'btn primary' }, { login: 'Войти', register: 'Создать аккаунт', reset: 'Отправить ссылку' }[mode]);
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
            if (needConfirm) { authUi.msg = `Почти готово! На ${email.value.trim()} пришло письмо — откройте ссылку из него, чтобы подтвердить почту. Если после этого вход не случился сам, войдите здесь с этим паролем.`; authUi.mode = 'login'; }
          } else {
            await sync.resetPassword(email.value, `${authReturnUrl()}?reset=1`);
            authUi.msg = 'Письмо со ссылкой для нового пароля отправлено. Откройте ссылку на этом же устройстве.';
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
      mode === 'reset' ? '← Назад ко входу' : 'Забыли пароль?'));
    if (authUi.msg) parts.push(h('p', { class: 'ok-text' }, authUi.msg));
    if (authUi.err) parts.push(h('p', { class: 'error-text' }, authUi.err));
  } else {
    if (sync.recovery) {
      const np = h('input', { type: 'password', class: 'input', autocomplete: 'new-password', placeholder: 'новый пароль, от 6 символов', 'aria-label': 'Новый пароль', minlength: '6', required: true, value: authUi.newPass || '', oninput: (e) => { authUi.newPass = e.target.value; } });
      parts.push(h('div', { class: 'notice' },
        h('p', {}, h('b', {}, 'Задайте новый пароль')),
        h('form', { class: 'login', onsubmit: async (e) => {
          e.preventDefault();
          try { await sync.updatePassword(np.value); authUi.newPass = ''; toast('Пароль изменён'); refreshSyncSection(); }
          catch (ex) { authUi.err = authErrorText(ex); refreshSyncSection(); }
        } }, np, h('button', { type: 'submit', class: 'btn primary' }, 'Сохранить пароль'))));
    }
    const statusLine = {
      idle: sync.lastSyncAt ? `Синхронизировано: ${fmtDate(sync.lastSyncAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Готово к синхронизации',
      syncing: 'Синхронизирую…',
      offline: 'Нет интернета. Изменения сохранены на устройстве и отправятся, когда связь появится.',
      error: sync.error,
    }[s] || '';
    parts.push(
      h('p', {}, 'Вы вошли как ', h('b', {}, (sync.user && sync.user.email) || '—'), '. Изменения отправляются сами через пару секунд.'),
      h('p', { class: s === 'error' ? 'error-text' : 'muted' }, statusLine),
      authUi.err ? h('p', { class: 'error-text' }, authUi.err) : null,
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn primary', disabled: s === 'syncing', onclick: () => sync.run() }, h('span', { class: 'ic', html: ICONS.sync }), 'Синхронизировать сейчас'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { authUi.err = ''; sync.signOut(); } }, 'Выйти')),
      sync.profilesMissing ? h('p', { class: 'muted small' }, 'Имя и аватарка пока сохраняются только на этом устройстве: сервер ещё не обновлён.') : null);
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
    b.title = myName() ? `Профиль: ${myName()}` : 'Профиль';
  }
}

function refreshMeSection() {
  const el = $('#me-section');
  if (!el) return;
  const name = h('input', {
    type: 'text', class: 'input', value: me.nickname || '', placeholder: 'Как вас называть', maxlength: '40', 'aria-label': 'Имя',
    oninput: debounce((e) => { setMe({ nickname: e.target.value.trim() }); big.replaceChildren(avatarEl(me.avatar, myName(), 72)); }, 400),
  });
  const big = h('div', { class: 'me-big' }, avatarEl(me.avatar, myName(), 72));
  const pick = (value) => { setMe({ avatar: value }); refreshMeSection(); };
  const fileInput = h('input', {
    type: 'file', accept: 'image/*', hidden: true,
    onchange: async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try { pick(await fileToAvatar(f)); } catch { toast('Не получилось открыть картинку'); }
    },
  });
  el.replaceChildren(
    h('h2', {}, 'Профиль'),
    h('div', { class: 'me-row' }, big, h('label', { class: 'field me-name' }, h('span', { class: 'field-label' }, 'Имя'), name)),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Аватарка'),
      h('div', { class: 'avatar-grid' },
        PRESETS.map((p) => h('button', {
          type: 'button', class: 'avatar-pick' + (me.avatar === `preset:${p.id}` ? ' active' : ''), 'aria-label': `Аватарка ${p.id}`,
          onclick: () => pick(`preset:${p.id}`), html: presetSvg(p.id, 40),
        })))),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => fileInput.click() }, h('span', { class: 'ic', html: ICONS.upload }), 'Своя картинка'),
      me.avatar ? h('button', { type: 'button', class: 'btn ghost small', onclick: () => pick('') }, 'Убрать аватарку') : null,
      fileInput),
    h('p', { class: 'muted small' }, sync.user
      ? 'Имя и аватарка видны в шапке и в отчёте и одинаковы на всех ваших устройствах.'
      : 'Имя и аватарка видны в шапке и в отчёте. Войдите в аккаунт, чтобы они были одинаковыми на всех устройствах.'));
}

function connectionForm(primary) {
  const url = h('input', { type: 'url', class: 'input', value: local.supabaseUrl || '', placeholder: CONFIG.SUPABASE_URL || 'https://xxxx.supabase.co', 'aria-label': 'Project URL' });
  const key = h('input', { type: 'text', class: 'input mono', value: local.supabaseKey || '', placeholder: CONFIG.SUPABASE_KEY ? 'ключ из config.js' : 'sb_publishable_… или eyJ…', 'aria-label': 'Ключ', autocomplete: 'off', spellcheck: 'false' });
  return h('form', {
    class: 'conn', onsubmit: async (e) => {
      e.preventDefault();
      saveLocal({ supabaseUrl: url.value.trim(), supabaseKey: key.value.trim() });
      await sync.configure(cfg.supabaseUrl, cfg.supabaseKey);
      refreshSyncSection();
      toast(sync.state === 'off' ? 'Подключение убрано' : 'Подключение сохранено');
    },
  },
  field('Адрес проекта (Project URL)', url),
  field('Ключ (Publishable key или anon key)', key),
  h('p', { class: 'muted small' }, CONFIG.SUPABASE_URL ? 'Пустые поля — значит, берутся значения из config.js.' : 'Можно вписать их и в файл config.js — тогда не придётся вводить на каждом устройстве.'),
  h('div', { class: 'btn-row' }, h('button', { type: 'submit', class: primary ? 'btn primary' : 'btn ghost' }, 'Сохранить подключение')));
}

function rawgSection() {
  const keyInput = h('input', { type: 'text', class: 'input mono', value: local.rawgKey || '', placeholder: CONFIG.RAWG_KEY ? 'ключ из config.js' : 'вставьте ключ', 'aria-label': 'Ключ RAWG', autocomplete: 'off', spellcheck: 'false' });
  const status = h('p', { class: 'muted' }, cfg.rawgKey ? 'Ключ указан.' : 'Ключ не указан — игры можно добавлять только вручную.');
  return h('section', { class: 'panel' },
    h('h2', {}, 'Поиск игр и обложки'),
    h('p', {}, 'Игры ищутся в бесплатной базе RAWG. Для этого нужен личный ключ — как его получить, написано в инструкции (', h('a', { href: 'https://rawg.io/apidocs', target: '_blank', rel: 'noopener' }, 'rawg.io/apidocs'), ').'),
    h('form', {
      class: 'conn', onsubmit: (e) => {
        e.preventDefault();
        saveLocal({ rawgKey: keyInput.value.trim() });
        status.textContent = cfg.rawgKey ? 'Ключ сохранён.' : 'Ключ не указан.';
        toast('Сохранено');
      },
    },
    field('Ключ RAWG', keyInput),
    h('div', { class: 'btn-row' },
      h('button', { type: 'submit', class: 'btn ghost' }, 'Сохранить'),
      h('button', { type: 'button', class: 'btn ghost', onclick: async () => {
        const k = keyInput.value.trim() || cfg.rawgKey;
        if (!k) { status.textContent = 'Сначала вставьте ключ.'; return; }
        status.textContent = 'Проверяю…';
        try { await rawg.checkKey(k); status.textContent = 'Ключ работает ✓'; }
        catch (e) { status.textContent = e.kind === 'key' ? 'Ключ не подошёл — проверьте, что скопировали его целиком.' : 'Не получилось связаться с RAWG. Проверьте интернет.'; }
      } }, 'Проверить ключ'))),
    status);
}

function installSection() {
  const url = apkUrl();
  if (isNativeApp) {
    const v = buildInfo && buildInfo.version ? `, версия ${buildInfo.version}` : '';
    return h('section', { class: 'panel' },
      h('h2', {}, 'Приложение для Android'),
      h('p', {}, `Вы в приложении для Android${v}. Новая версия собирается сама через несколько минут после каждого обновления на GitHub.`),
      url ? h('a', { class: 'btn ghost', href: url, target: '_blank', rel: 'noopener' }, h('span', { class: 'ic', html: ICONS.download }), 'Скачать последнюю версию') : null,
      url ? h('p', { class: 'muted small apk-note' }, 'Откройте скачанный файл — Android предложит обновить приложение. Игры и вход сохранятся.') : null);
  }

  if (isDesktopApp) {
    return h('section', { class: 'panel' },
      h('h2', {}, 'Приложение для Windows'),
      h('p', {}, `Вы в приложении для Windows, версия ${desktopVersion}. Обновления Игротеки приходят сами — переустанавливать ничего не нужно.`),
      url ? apkBlockEl(url, false) : null);
  }

  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /android/i.test(navigator.userAgent);
  let content;
  if (standalone) content = h('p', {}, 'Приложение уже установлено на этом устройстве ✓');
  else if (deferredInstall) {
    content = [h('p', {}, 'Установите Игротеку как отдельное приложение — со своей иконкой и окном, работает и без интернета.'),
      h('button', { type: 'button', class: 'btn primary', onclick: async () => {
        deferredInstall.prompt();
        await deferredInstall.userChoice;
        deferredInstall = null;
        render();
      } }, h('span', { class: 'ic', html: ICONS.download }), 'Установить приложение')];
  } else if (ios) {
    content = h('p', {}, 'На iPhone и iPad: откройте этот адрес в Safari, нажмите «Поделиться» и выберите «На экран „Домой“».');
  } else {
    content = h('p', {}, 'На компьютере: в Chrome или Edge нажмите значок установки в адресной строке (или меню ⋮ → «Установить приложение»). На Android: меню ⋮ в Chrome → «Добавить на гл. экран» / «Установить».');
  }

  const windows = /windows/i.test(navigator.userAgent);
  const exeBlock = url ? h('div', { class: 'apk-block' },
    h('h3', {}, 'Приложение для Windows'),
    h('p', {}, 'Ставится как обычная программа: ярлык на рабочем столе и в меню «Пуск». Обновления приходят сами.'),
    h('a', { class: windows ? 'btn primary' : 'btn ghost', href: exeUrl(), target: '_blank', rel: 'noopener' }, h('span', { class: 'ic', html: ICONS.download }), 'Скачать для Windows'),
    h('p', { class: 'muted small apk-note' }, 'Откройте скачанный igroteka-setup.exe. Если Windows покажет «Система Windows защитила ваш компьютер», нажмите «Подробнее» → «Выполнить в любом случае».')) : null;

  return h('section', { class: 'panel' }, h('h2', {}, 'Установка'), content, url ? apkBlockEl(url, android) : null, exeBlock);
}

function apkBlockEl(url, primary) {
  return h('div', { class: 'apk-block' },
    h('h3', {}, 'APK для Android'),
    h('p', {}, 'Отдельное приложение-файл: ставится на телефон с Android, работает без интернета, игры подтягиваются через аккаунт.'),
    h('a', { class: primary ? 'btn primary' : 'btn ghost', href: url, target: '_blank', rel: 'noopener' }, h('span', { class: 'ic', html: ICONS.download }), 'Скачать APK'),
    h('p', { class: 'muted small apk-note' }, 'Откройте скачанный файл на телефоне. Если Android спросит, разрешите установку из этого источника. В приложении один раз войдите в аккаунт.'));
}

function themeSection() {
  const opts = [['system', 'Как в системе'], ['dark', 'Тёмная'], ['light', 'Светлая']];
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Тема' },
    opts.map(([k, l]) => h('button', {
      type: 'button', role: 'radio', class: cfg.theme === k ? 'active' : '', 'aria-checked': String(cfg.theme === k),
      onclick: (e) => {
        saveLocal({ theme: k });
        applyTheme();
        $$('button', seg).forEach((b) => { b.classList.toggle('active', b === e.currentTarget); b.setAttribute('aria-checked', String(b === e.currentTarget)); });
      },
    }, l)));
  return h('section', { class: 'panel' }, h('h2', {}, 'Оформление'), seg);
}

function refreshDataSection() {
  const el = $('#data-section');
  if (!el) return;
  const n = store.visible().length;
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: (e) => { const f = e.target.files && e.target.files[0]; if (f) importJson(f); e.target.value = ''; } });
  el.replaceChildren(
    h('h2', {}, 'Данные'),
    h('p', {}, `В списке ${n} ${plural(n, ['игра', 'игры', 'игр'])}. Иногда стоит скачивать копию — на всякий случай.`),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn ghost', onclick: exportJson }, h('span', { class: 'ic', html: ICONS.download }), 'Скачать копию'),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => fileInput.click() }, h('span', { class: 'ic', html: ICONS.upload }), 'Загрузить из копии'),
      h('button', { type: 'button', class: 'btn ghost', onclick: exportCsv }, 'Таблица для Excel'),
      fileInput),
    h('h3', { class: 'sub' }, 'Отчёт'),
    h('p', {}, 'Игровой профиль, вишлист, графики и весь список одним файлом — удобно сохранить или отправить.'),
    reportButtons('btn-row'));
}

// ----- Отчёт PDF / Word -----

let reportBusy = false;
async function makeReport(kind) {
  if (reportBusy) return;
  if (!store.visible().length) { toast('Сначала добавьте игры — отчёт пока пустой'); return; }
  reportBusy = true;
  toast(kind === 'pdf' ? 'Собираю PDF…' : 'Собираю файл Word…');
  try {
    const { buildModel, makePdf, makeDocx, reportName } = await import('./report.js');
    const model = await buildModel(store.visible(), { ...me, nickname: myName() });
    const blob = kind === 'pdf' ? await makePdf(model) : await makeDocx(model);
    await saveFile(reportName(kind === 'pdf' ? 'pdf' : 'docx'), blob);
    toast('Отчёт готов');
  } catch (e) {
    console.error('report', e);
    toast(`Не получилось собрать отчёт: ${e.message || e}`);
  }
  reportBusy = false;
}

function reportButtons(cls = 'report-btns') {
  return h('div', { class: cls },
    h('button', { type: 'button', class: 'btn ghost small', title: 'Отчёт в PDF', onclick: () => makeReport('pdf') }, h('span', { class: 'ic', html: ICONS.download }), 'PDF'),
    h('button', { type: 'button', class: 'btn ghost small', title: 'Отчёт для Word', onclick: () => makeReport('docx') }, h('span', { class: 'ic', html: ICONS.download }), 'Word'));
}

function exportJson() {
  const list = store.visible().map(store.clean);
  saveFile(`igroteka-${todayISO()}.json`, new Blob([JSON.stringify({ app: 'igroteka', version: 1, exportedAt: new Date().toISOString(), games: list }, null, 2)], { type: 'application/json' }));
}

function exportCsv() {
  const cols = [
    ['Название', (g) => g.title], ['Статус', (g) => STATUSES[g.status]?.label || g.status],
    ['Оценка из 5', (g) => (g.rating ? ratingText(g.rating) : '')], ['Платформа', (g) => g.platform || ''],
    ['Год выхода', (g) => g.year || ''], ['Начал', (g) => g.startedAt || ''], ['Закончил', (g) => g.finishedAt || ''],
    ['Избранное', (g) => (g.favorite ? 'да' : '')],
    ['Жанры', (g) => (g.genres || []).join(', ')],
    ...(store.visible().some((g) => g.review) ? [['Отзыв', (g) => g.review || '']] : []),
    ...(store.visible().some((g) => g.notes) ? [['Заметки', (g) => g.notes || '']] : []),
  ];
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = [cols.map(([n]) => q(n)).join(';'), ...store.visible().sort(byTitle).map((g) => cols.map(([, fn]) => q(fn(g))).join(';'))];
  saveFile(`igroteka-${todayISO()}.csv`, new Blob(['\ufeff' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
}

async function importJson(file) {
  let j;
  try { j = JSON.parse(await file.text()); } catch { toast('Не получилось прочитать файл'); return; }
  const list = Array.isArray(j) ? j : j && j.games;
  if (!Array.isArray(list)) { toast('В файле нет списка игр'); return; }
  const toSave = [];
  for (const g of list) {
    if (!g || !g.id || !g.title || !STATUSES[g.status]) continue;
    const cur = store.games.get(g.id);
    if (cur && !cur.deleted && (cur.updatedAt || 0) >= (g.updatedAt || 0)) continue;
    toSave.push({ ...newGame({}), ...g, deleted: false });
  }
  await store.saveMany(toSave);
  sync.schedule();
  toast(toSave.length ? `Загружено: ${toSave.length} ${plural(toSave.length, ['игра', 'игры', 'игр'])}` : 'Новых игр в файле нет — всё уже на месте');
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
      const keep = ['tags', 'developers', 'rawgPlaytime', 'genres', 'year', 'detailsAt', 'rawgId', 'rawgSlug', 'platforms', 'images', 'cover', 'rawgTried'];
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
          detailsAt: Date.now(),
        });
      } else {
        // Игра добавлена вручную: ищем точное совпадение названия
        let found = (await rawg.searchGames(key, g.title)).find((r) => normTitle(r.title) === normTitle(g.title));
        if (found && store.visible().some((x) => x.id !== id && x.rawgId === found.rawgId)) found = null; // эта игра уже есть отдельной записью
        const cur = store.games.get(id);
        batch.push(found ? {
          ...cur, rawgId: found.rawgId, rawgSlug: found.rawgSlug, tags: found.tags, rawgPlaytime: found.rawgPlaytime,
          genres: cur.genres && cur.genres.length ? cur.genres : found.genres, year: cur.year || found.year,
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
    signedout: [ICONS.cloudOff, 'Синхронизация: нужно войти', 'warn'],
    idle: [ICONS.cloudOk, 'Синхронизировано', ''],
    syncing: [ICONS.sync, 'Синхронизирую…', 'spin'],
    offline: [ICONS.cloudOff, 'Нет интернета — синхронизирую позже', 'muted-ic'],
    error: [ICONS.cloudOff, 'Ошибка синхронизации — подробности в Настройках', 'warn'],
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
    $('#view').replaceChildren(h('div', { class: 'notice error' }, 'Браузер не дал открыть хранилище на устройстве. Если включён режим «Инкогнито», откройте приложение в обычном окне.'));
    return;
  }

  store.onChange(onDataChange);
  sync.onChange(() => {
    updateSyncButton();
    syncMe();
    if (sync.notice) { toast(sync.notice); sync.notice = ''; }
    if (sync.recovery && currentView() !== 'settings') { location.hash = '#/settings'; toast('Задайте новый пароль'); }
    if (currentView() === 'settings') { refreshSyncSection(); refreshMeSection(); } else if (listCtx) updateList();
    if (sync.state === 'idle') {
      fillSteamIds();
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
          else toast('Вы вошли');
        }
        catch (e) { toast(`Вход не удался: ${e.message || e}`); }
      } else if (q.searchParams.get('error_description')) {
        toast(`Вход не удался: ${q.searchParams.get('error_description')}`);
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
  addEventListener('appinstalled', () => { deferredInstall = null; toast('Игротека установлена'); });

  // Просим браузер не удалять данные при нехватке места
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  if (!isNativeApp && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('sw', e));
  }
}

init();
