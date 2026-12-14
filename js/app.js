// Игротека — трекер пройденных игр. Главный файл: экраны и окна.

import * as store from './store.js';
import { STATUSES } from './store.js';
import * as rawg from './rawg.js';
import { sync } from './sync.js';
import { renderStats } from './stats.js';
import { setupSteam, renderSteamView, refreshEnrichLine, onSyncChange as steamOnSync, normKey, steamLine, storeUrl } from './steam.js';
import {
  $, $$, h, uid, plural, debounce, fmtDate, todayISO, norm, hashHue,
  ratingText, starsText, download, fileToCover, probeImage, toast, ICONS,
} from './util.js';

const VERSION = '1.1.0';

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
  get supabaseUrl() { return String(local.supabaseUrl || CONFIG.SUPABASE_URL || '').trim(); },
  get supabaseKey() { return String(local.supabaseKey || CONFIG.SUPABASE_KEY || '').trim(); },
  get theme() { return local.theme || 'system'; },
};

// ---------- Тема ----------

const mqLight = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const t = cfg.theme === 'system' ? (mqLight.matches ? 'light' : 'dark') : cfg.theme;
  document.documentElement.dataset.theme = t;
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'light' ? '#f4f5f8' : '#101218');
}
mqLight.addEventListener('change', applyTheme);

// ---------- Состояние экранов ----------

const VIEWS = { library: 'Библиотека', backlog: 'Бэклог', wishlist: 'Вишлист', stats: 'Статистика', settings: 'Настройки', steam: 'Steam' };
const ui = {
  library: { q: '', status: 'all', sort: 'updated', platform: '', year: '' },
  backlog: { q: '', sort: 'added', platform: '' },
  wishlist: { q: '', sort: 'added', platform: '' },
  statsYear: '',
};
let listCtx = null;
let editorCtx = null;

const currentView = () => {
  const r = location.hash.replace(/^#\/?/, '');
  return VIEWS[r] ? r : 'library';
};

const byTitle = (a, b) => a.title.localeCompare(b.title, 'ru');
const SORTS = [
  ['updated', 'Недавно изменённые'],
  ['added', 'Недавно добавленные'],
  ['finished', 'По дате прохождения'],
  ['rating', 'По оценке'],
  ['title', 'По названию'],
  ['year', 'По году выхода'],
];
const SORTERS = {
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
  const root = $('#view');
  if (v === 'stats') { listCtx = null; renderStatsView(root); }
  else if (v === 'settings') { listCtx = null; renderSettings(root); }
  else if (v === 'steam') { listCtx = null; renderSteamView(root); }
  else renderList(root, v);
}

function onDataChange() {
  const v = currentView();
  if (v === 'steam') refreshEnrichLine();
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
  const sorts = view === 'library' ? SORTS : SORTS.filter(([k]) => k !== 'finished');
  const sortSel = h('select', { class: 'select', 'aria-label': 'Сортировка', onchange: (e) => { f.sort = e.target.value; updateList(); } },
    sorts.map(([k, l]) => h('option', { value: k, selected: k === f.sort }, l)));
  const platformSel = h('select', { class: 'select', 'aria-label': 'Платформа', onchange: (e) => { f.platform = e.target.value; updateList(); } });
  const yearSel = view === 'library'
    ? h('select', { class: 'select', 'aria-label': 'Год прохождения', onchange: (e) => { f.year = e.target.value; updateList(); } })
    : null;
  const chipsEl = view === 'library' ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Статус' }) : null;
  const countEl = h('div', { class: 'count' });
  const gridEl = h('div', { class: 'grid' });
  root.replaceChildren(...[
    h('div', { class: 'view-head' }, h('h1', {}, VIEWS[view]), countEl),
    h('div', { class: 'toolbar' },
      h('label', { class: 'search' }, h('span', { class: 'search-icon', html: ICONS.search }), search),
      h('div', { class: 'toolbar-selects' }, sortSel, platformSel, yearSel)),
    chipsEl,
    gridEl].filter(Boolean));
  listCtx = { view, chipsEl, gridEl, countEl, platformSel, yearSel };
  updateList();
}

function fillSelect(sel, options, value) {
  if (!sel) return;
  const has = options.some(([v]) => v === value);
  sel.replaceChildren(...options.map(([v, l]) => h('option', { value: v, selected: v === (has ? value : '') }, l)));
  return has ? value : '';
}

function updateList() {
  if (!listCtx) return;
  const { view, chipsEl, gridEl, countEl, platformSel, yearSel } = listCtx;
  const f = ui[view];
  const all = store.visible().filter((g) => STATUSES[g.status] && STATUSES[g.status].group === view);

  if (chipsEl) {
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
  if (yearSel) {
    const years = [...new Set(all.map((g) => (g.finishedAt || '').slice(0, 4)).filter(Boolean))].sort().reverse();
    f.year = fillSelect(yearSel, [['', 'Пройдены когда угодно'], ...years.map((y) => [y, `Пройдены в ${y}`])], f.year);
    yearSel.hidden = years.length === 0;
  }

  let list = all;
  if (view === 'library' && f.status !== 'all') {
    list = f.status === 'fav' ? list.filter((g) => g.favorite) : list.filter((g) => g.status === f.status);
  }
  if (f.q) { const q = norm(f.q); list = list.filter((g) => norm(g.title).includes(q)); }
  if (f.platform) list = list.filter((g) => g.platform === f.platform);
  if (f.year) list = list.filter((g) => (g.finishedAt || '').startsWith(f.year));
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
    h('div', { class: 'btn-row center' },
      h('button', { type: 'button', class: 'btn primary', onclick: startAdd }, h('span', { class: 'ic', html: ICONS.plus }), 'Добавить игру'),
      view === 'library' ? h('a', { class: 'btn ghost', href: '#/steam' }, 'Загрузить из Steam') : null),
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
  const meta = [];
  if (view === 'library') {
    if ((g.status === 'completed' || g.status === 'dropped') && g.finishedAt) meta.push(g.finishedAt.slice(0, 4));
    if (g.platform) meta.push(g.platform);
  } else {
    if (g.platform) meta.push(g.platform);
    else if (g.year) meta.push(String(g.year));
  }
  const quick = view === 'backlog'
    ? { label: 'Начать', icon: ICONS.play, run: () => quickStatus(g, 'playing') }
    : view === 'wishlist'
      ? { label: 'Купил → в бэклог', icon: ICONS.check, run: () => quickStatus(g, 'backlog') }
      : null;
  return h('article', { class: 'card' },
    h('button', { type: 'button', class: 'card-hit', onclick: () => openEditor(g), 'aria-label': `${g.title}: ${st.label}${g.rating ? `, оценка ${ratingText(g.rating)}` : ''}` },
      h('div', { class: 'cover' },
        coverEl(g),
        view === 'library' ? h('span', { class: 'badge' }, h('i', { class: 'dot', style: { background: st.color } }), st.label) : null,
        g.favorite ? h('span', { class: 'fav', html: ICONS.heartFill }) : null),
      h('div', { class: 'card-title' }, g.title),
      h('div', { class: 'card-meta' },
        g.rating ? h('span', { class: 'stars-mini' }, starsText(g.rating)) : null,
        meta.length ? h('span', { class: 'card-meta-text' }, meta.join(' · ')) : null)),
    quick ? h('button', { type: 'button', class: 'card-quick', onclick: quick.run }, h('span', { class: 'ic', html: quick.icon }), quick.label) : null);
}

async function quickStatus(g, status) {
  const before = { ...g };
  const next = { ...g, status };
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
    steam: null,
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
  });
}

function startAdd() {
  const v = currentView();
  const status = v === 'backlog' ? 'backlog' : v === 'wishlist' ? 'wishlist' : 'completed';
  openSearch({
    dialog: $('#modal'),
    title: 'Добавить игру',
    onPick: (r) => {
      const existing = store.visible().find((g) => g.rawgId && g.rawgId === r.rawgId);
      if (existing) { openEditor(existing); return; }
      const g = fromRawg(r, status);
      openEditor(g, { isNew: true });
      enrichSteam(g);
    },
    onManual: (q) => openEditor(newGame({ title: q, status }), { isNew: true }),
  });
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
    const existing = !linking && store.visible().find((g) => g.rawgId && g.rawgId === r.rawgId);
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

// Вертикальная обложка из Steam, если игра там есть
async function enrichSteam(draft) {
  const key = cfg.rawgKey;
  if (!key || !draft.rawgId) return;
  const appId = await rawg.steamAppId(key, draft.rawgId);
  if (!appId) return;
  for (const url of rawg.steamPosters(appId)) {
    if (!(await probeImage(url))) continue;
    const apply = (g) => {
      const bg = (g.images || []).find((u) => u.includes('rawg.io')) || g.cover;
      g.images = [url, ...(g.images || []).filter((u) => u !== url)];
      if (!g.cover || g.cover === bg) { g.cover = url; g.coverAlt = bg; return true; }
      return false;
    };
    if (editorCtx && editorCtx.draft.id === draft.id) {
      apply(editorCtx.draft);
      editorCtx.refreshCover();
    }
    const saved = store.games.get(draft.id);
    if (saved && !saved.deleted && !(saved.images || []).includes(url)) {
      const copy = { ...saved };
      apply(copy);
      await persist(copy);
    }
    return;
  }
}

// ----- Карточка игры (редактор) -----

function openEditor(game, { isNew = false } = {}) {
  const dialog = $('#modal');
  const draft = JSON.parse(JSON.stringify(game));
  const startStatus = game.status;
  editorCtx = { draft, refreshCover: () => {} };
  let confirmDelete = false;

  const rerender = () => {
    const scroll = $('.sheet-body', dialog)?.scrollTop || 0;
    dialog.replaceChildren(view());
    const body = $('.sheet-body', dialog);
    if (body) body.scrollTop = scroll;
  };

  function view() {
    const coverBox = h('div', { class: 'cover big' }, coverEl(draft, 640));
    editorCtx.refreshCover = () => coverBox.replaceChildren(coverEl(draft, 640));

    const title = h('input', {
      type: 'text', class: 'input', value: draft.title, required: true, 'aria-label': 'Название',
      oninput: (e) => { draft.title = e.target.value; e.target.classList.remove('invalid'); },
    });

    const started = h('input', { type: 'date', class: 'input', value: draft.startedAt || '', oninput: (e) => { draft.startedAt = e.target.value; } });
    const finished = h('input', { type: 'date', class: 'input', value: draft.finishedAt || '', oninput: (e) => { draft.finishedAt = e.target.value; } });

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
          // Удобные даты: начал играть — сегодня; закончил после «Играю» — сегодня
          if (k === 'playing' && !draft.startedAt && (prev === 'backlog' || prev === 'wishlist')) {
            draft.startedAt = todayISO(); started.value = draft.startedAt;
          }
          if ((k === 'completed' || k === 'dropped') && !draft.finishedAt && (startStatus === 'playing' || startStatus === 'shelved') && !isNew) {
            draft.finishedAt = todayISO(); finished.value = draft.finishedAt;
          }
          paintSeg();
        },
      }, h('i', { class: 'dot', style: { background: st.color } }), st.label));
    }
    paintSeg();

    const platformList = [...new Set([...(draft.platforms || []), ...store.visible().map((g) => g.platform).filter(Boolean), ...COMMON_PLATFORMS])];
    const datalistId = 'platforms-dl';

    const body = h('div', { class: 'sheet-body editor' },
      h('div', { class: 'editor-cover' },
        coverBox,
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => openCoverPicker(draft, () => editorCtx.refreshCover()) },
          h('span', { class: 'ic', html: ICONS.image }), 'Сменить обложку'),
        draft.rawgSlug ? h('a', { class: 'muted small ext', href: rawg.rawgPage(draft.rawgSlug), target: '_blank', rel: 'noopener' }, 'Страница на RAWG', h('span', { class: 'ic', html: ICONS.external })) : null,
        draft.steam ? h('div', { class: 'steam-info' },
          h('a', { class: 'muted small ext', href: storeUrl(draft.steam.appId), target: '_blank', rel: 'noopener' }, 'Страница в Steam', h('span', { class: 'ic', html: ICONS.external })),
          h('span', { class: 'muted small' }, steamLine(draft.steam)),
          draft.steam.hint ? h('span', { class: 'muted small' }, `Достижение за финал: «${draft.steam.hint}»`) : null) : null),
      h('div', { class: 'editor-fields' },
        field('Название', title),
        !draft.rawgId && cfg.rawgKey
          ? h('button', { type: 'button', class: 'link-btn', onclick: () => linkRawg(draft, rerender) }, h('span', { class: 'ic', html: ICONS.search }), 'Найти в базе RAWG и подтянуть обложку, год и жанры')
          : null,
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Статус'), seg),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Оценка'), starInput(draft.rating || 0, (v) => { draft.rating = v; })),
        h('div', { class: 'row2' },
          field('Платформа', h('input', { type: 'text', class: 'input', list: datalistId, value: draft.platform || '', placeholder: 'Например, PC', oninput: (e) => { draft.platform = e.target.value.trim(); } }),
            h('datalist', { id: datalistId }, platformList.map((p) => h('option', { value: p })))),
          field('Часов в игре', h('input', { type: 'number', class: 'input', min: '0', step: '0.5', inputmode: 'decimal', value: draft.hours ?? '', placeholder: '—', oninput: (e) => { draft.hours = e.target.value === '' ? null : Number(e.target.value); } }))),
        h('div', { class: 'row2' }, field('Начал', started), field('Закончил', finished)),
        h('div', { class: 'row2' },
          field('Год выхода', h('input', { type: 'number', class: 'input', min: '1950', max: '2100', inputmode: 'numeric', value: draft.year ?? '', placeholder: '—', oninput: (e) => { draft.year = e.target.value === '' ? null : Number(e.target.value); } })),
          field('Жанры', h('input', { type: 'text', class: 'input', value: (draft.genres || []).join(', '), placeholder: 'Через запятую', oninput: (e) => { draft.genres = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); } }))),
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: !!draft.favorite, onchange: (e) => { draft.favorite = e.target.checked; } }),
          h('span', { class: 'check-heart', html: ICONS.heartFill }), 'В избранном'),
        field('Отзыв', h('textarea', { class: 'input', rows: '4', placeholder: 'Что понравилось, что нет', oninput: (e) => { draft.review = e.target.value; } }, draft.review || '')),
        field('Заметки', h('textarea', { class: 'input', rows: '3', placeholder: 'Где остановился, советы, что не забыть', oninput: (e) => { draft.notes = e.target.value; } }, draft.notes || ''))));

    const save = async () => {
      draft.title = draft.title.trim();
      if (!draft.title) { title.classList.add('invalid'); title.focus(); return; }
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
      if (!draft.year) draft.year = r.year;
      if (!(draft.genres || []).length) draft.genres = r.genres;
      draft.platforms = r.platforms;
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
  renderStats(root, store.visible(), {
    year: ui.statsYear,
    onYear: (y) => { ui.statsYear = y; renderStatsView(root); },
    onOpen: (id) => openEditor(store.games.get(id)),
    cover: coverEl,
  });
}

// ----- Настройки -----

let deferredInstall = null;

function renderSettings(root) {
  root.replaceChildren(...[
    h('div', { class: 'view-head' }, h('h1', {}, 'Настройки')),
    configBroken ? h('div', { class: 'notice error' }, 'Файл config.js испорчен, поэтому ключи из него не прочитались. Скорее всего, где-то пропала кавычка или запятая — сравните его с примером в инструкции.') : null,
    h('div', { class: 'settings' },
      h('section', { class: 'panel', id: 'sync-section' }),
      rawgSection(),
      steamSection(),
      installSection(),
      themeSection(),
      h('section', { class: 'panel', id: 'data-section' }),
      h('p', { class: 'muted small about' }, `Игротека ${VERSION}. Данные об играх и картинки — `, h('a', { href: 'https://rawg.io', target: '_blank', rel: 'noopener' }, 'RAWG.io'), '. Вертикальные обложки — из Steam, если игра там есть.'))].filter(Boolean));
  refreshSyncSection();
  refreshDataSection();
}

function refreshSyncSection() {
  const el = $('#sync-section');
  if (!el) return;
  const s = sync.state;
  const parts = [h('h2', {}, 'Синхронизация между устройствами')];

  if (s === 'off') {
    parts.push(
      h('p', {}, 'Сейчас список хранится только на этом устройстве. Чтобы он был одинаковым на телефоне и компьютере, подключите бесплатную базу Supabase — по шагам в инструкции.'),
      connectionForm(true));
  } else if (s === 'error' && !sync.configured) {
    parts.push(h('p', { class: 'error-text' }, sync.error), connectionForm(true));
  } else if (s === 'signedout') {
    const email = h('input', { type: 'email', class: 'input', autocomplete: 'username', placeholder: 'почта', 'aria-label': 'Почта' });
    const pass = h('input', { type: 'password', class: 'input', autocomplete: 'current-password', placeholder: 'пароль', 'aria-label': 'Пароль' });
    const err = h('p', { class: 'error-text', hidden: true });
    const btn = h('button', { type: 'submit', class: 'btn primary' }, 'Войти');
    parts.push(
      h('p', {}, 'Войдите с почтой и паролем пользователя, которого вы создали в Supabase. Вход нужен один раз на каждом устройстве.'),
      h('form', {
        class: 'login', onsubmit: async (e) => {
          e.preventDefault();
          err.hidden = true;
          btn.disabled = true; btn.textContent = 'Вхожу…';
          try {
            await sync.signIn(email.value, pass.value);
          } catch (ex) {
            err.textContent = /invalid/i.test(ex.message || '') ? 'Неверная почта или пароль.' : `Не получилось войти: ${ex.message || ex}`;
            err.hidden = false;
            btn.disabled = false; btn.textContent = 'Войти';
          }
        },
      }, email, pass, btn),
      err,
      h('details', { class: 'more' }, h('summary', {}, 'Изменить подключение к Supabase'), connectionForm(false)));
  } else {
    const statusLine = {
      idle: sync.lastSyncAt ? `Синхронизировано: ${fmtDate(sync.lastSyncAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Готово к синхронизации',
      syncing: 'Синхронизирую…',
      offline: 'Нет интернета. Изменения сохранены на устройстве и отправятся, когда связь появится.',
      error: sync.error,
    }[s] || '';
    parts.push(
      h('p', {}, 'Вы вошли как ', h('b', {}, (sync.user && sync.user.email) || '—'), '. Изменения отправляются сами через пару секунд.'),
      h('p', { class: s === 'error' ? 'error-text' : 'muted' }, statusLine),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn primary', disabled: s === 'syncing', onclick: () => sync.run() }, h('span', { class: 'ic', html: ICONS.sync }), 'Синхронизировать сейчас'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => sync.signOut() }, 'Выйти')),
      h('details', { class: 'more' }, h('summary', {}, 'Изменить подключение к Supabase'), connectionForm(false)));
  }
  el.replaceChildren(...parts);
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

function steamSection() {
  return h('section', { class: 'panel' },
    h('h2', {}, 'Библиотека Steam'),
    h('p', {}, 'Загрузите игры из Steam с часами и достижениями — приложение подскажет, какие из них, похоже, пройдены. Нужны синхронизация и функция steam в Supabase (шаг 6 инструкции).'),
    h('a', { class: 'btn ghost', href: '#/steam' }, 'Открыть импорт из Steam'));
}

function installSection() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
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
  return h('section', { class: 'panel' }, h('h2', {}, 'Установка'), content);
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
      fileInput));
}

function exportJson() {
  const list = store.visible().map(store.clean);
  download(`igroteka-${todayISO()}.json`, JSON.stringify({ app: 'igroteka', version: 1, exportedAt: new Date().toISOString(), games: list }, null, 2), 'application/json');
}

function exportCsv() {
  const cols = [
    ['Название', (g) => g.title], ['Статус', (g) => STATUSES[g.status]?.label || g.status],
    ['Оценка из 5', (g) => (g.rating ? ratingText(g.rating) : '')], ['Платформа', (g) => g.platform || ''],
    ['Год выхода', (g) => g.year || ''], ['Начал', (g) => g.startedAt || ''], ['Закончил', (g) => g.finishedAt || ''],
    ['Часов', (g) => (g.hours ?? '')], ['Избранное', (g) => (g.favorite ? 'да' : '')],
    ['Steam AppID', (g) => (g.steam ? g.steam.appId : '')],
    ['Жанры', (g) => (g.genres || []).join(', ')], ['Отзыв', (g) => g.review || ''], ['Заметки', (g) => g.notes || ''],
  ];
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = [cols.map(([n]) => q(n)).join(';'), ...store.visible().sort(byTitle).map((g) => cols.map(([, fn]) => q(fn(g))).join(';'))];
  download(`igroteka-${todayISO()}.csv`, '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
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

// ---------- Год и жанры из RAWG для игр без них (после импорта из Steam) ----------

const enrich = { queue: [], running: false, done: 0, total: 0, found: 0 };

function enqueueEnrich(ids) {
  const fresh = ids.filter((id) => !enrich.queue.includes(id));
  enrich.queue.push(...fresh);
  enrich.total += fresh.length;
  refreshEnrichLine();
  if (!enrich.running) runEnrich();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runEnrich() {
  const key = cfg.rawgKey;
  if (!key) { enrich.queue = []; enrich.total = 0; return; }
  enrich.running = true;
  while (enrich.queue.length) {
    const id = enrich.queue.shift();
    const g = store.games.get(id);
    if (g && !g.deleted && !g.rawgId) {
      try {
        const list = await rawg.searchGames(key, g.title);
        const m = list.find((r) => normKey(r.title) === normKey(g.title));
        const cur = store.games.get(id);
        if (m) {
          enrich.found++;
          await store.saveGame({
            ...cur,
            rawgId: m.rawgId,
            rawgSlug: m.rawgSlug,
            year: cur.year || m.year,
            genres: cur.genres && cur.genres.length ? cur.genres : m.genres,
            platforms: m.platforms,
            images: [...new Set([...(cur.images || []), m.image, ...m.shots].filter(Boolean))],
            cover: cur.cover || m.image,
          });
        } else {
          await store.saveGame({ ...cur, rawgTried: true });
        }
      } catch (e) {
        if (e.kind === 'key') break;
      }
      await sleep(350);
    }
    enrich.done++;
    refreshEnrichLine();
  }
  const { found, total } = enrich;
  Object.assign(enrich, { queue: [], running: false, done: 0, total: 0, found: 0 });
  sync.schedule();
  refreshEnrichLine();
  if (total) toast(`Год и жанры из RAWG: нашлись для ${found} из ${total}`);
}

setupSteam({
  newGame,
  rawgKey: () => cfg.rawgKey,
  enqueueEnrich,
  enrichState: () => ({ running: enrich.running, done: enrich.done, total: enrich.total }),
});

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
  sync.onChange(() => { updateSyncButton(); if (currentView() === 'settings') refreshSyncSection(); if (currentView() === 'steam') steamOnSync(); });
  addEventListener('hashchange', () => { render(); $('#view').focus({ preventScroll: true }); scrollTo(0, 0); });
  render();
  updateSyncButton();

  sync.configure(cfg.supabaseUrl, cfg.supabaseKey);
  addEventListener('online', () => sync.run());
  let lastWake = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastWake > 30000) { lastWake = Date.now(); sync.run(); }
  });

  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; if (currentView() === 'settings') render(); });
  addEventListener('appinstalled', () => { deferredInstall = null; toast('Игротека установлена'); });

  // Просим браузер не удалять данные при нехватке места
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('sw', e));
  }
}

init();
