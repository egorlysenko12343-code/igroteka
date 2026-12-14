// Импорт библиотеки Steam: что есть, сколько часов, какие игры, похоже, пройдены.
// Steam опрашивает функция steam в Supabase (браузеру Steam напрямую не отвечает).

import * as store from './store.js';
import { STATUSES } from './store.js';
import { sync } from './sync.js';
import { $, h, plural, fmtDate, ICONS, toast } from './util.js';

let deps = null; // помощники из app.js: newGame, rawgKey, enqueueEnrich, enrichState, openEditor
export function setupSteam(d) { deps = d; }

// ---------- Запросы к функции ----------

export class SteamError extends Error {
  constructor(code, detail) { super(code); this.code = code; this.detail = detail || ''; }
}

async function call(body) {
  let res;
  try { res = await sync.invoke('steam', body); } catch (e) { throw new SteamError('NETWORK', e && e.message); }
  const { data, error } = res || {};
  if (error) {
    const status = error.context && error.context.status;
    if (status === 0 && /not configured/.test(error.message || '')) throw new SteamError('NO_SYNC');
    if (status === 404) throw new SteamError('NO_FUNCTION');
    if (status === 401) throw new SteamError('AUTH');
    throw new SteamError('NETWORK', error.message);
  }
  if (data && data.error) throw new SteamError(data.error, data.detail || '');
  return data;
}

const ERRORS = {
  NO_SYNC: 'Сначала подключите синхронизацию и войдите в Настройках — функция Steam живёт в вашем Supabase.',
  NO_FUNCTION: 'В Supabase нет функции steam. Создайте её по шагу 6 инструкции.',
  AUTH: 'Функция steam не пустила. Проверьте, что в её настройках выключена проверка JWT (Verify JWT), а в Игротеке вы вошли в синхронизацию.',
  NO_KEY: 'В Supabase не задан ключ Steam. Добавьте секрет STEAM_API_KEY (шаг 6 инструкции).',
  BAD_KEY: 'Steam не принял ключ. Проверьте секрет STEAM_API_KEY в Supabase.',
  NOT_FOUND: 'Такой профиль Steam не нашёлся. Вставьте ссылку на профиль целиком.',
  PRIVATE: 'Steam не отдаёт список игр. В настройках приватности профиля Steam сделайте «Сведения об играх» открытыми.',
  NETWORK: 'Не получилось связаться с Supabase. Проверьте интернет.',
  STEAM: 'Steam ответил ошибкой. Попробуйте ещё раз через минуту.',
};
const errorText = (e) => (e instanceof SteamError ? ERRORS[e.code] || ERRORS.STEAM : ERRORS.STEAM);

// ---------- Мелочи ----------

export const steamImages = (appid) => [
  `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/library_600x900.jpg`,
  `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_600x900.jpg`,
  `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`,
];
export const storeUrl = (appid) => `https://store.steampowered.com/app/${appid}/`;
export const toHours = (min) => Math.round((min || 0) / 6) / 10;
export const normKey = (s) => (s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
const day = (t) => (t ? new Date(t * 1000).toISOString().slice(0, 10) : '');

export function hoursText(min) {
  if (!min) return 'не запускал';
  if (min < 60) return `${min} мин`;
  return `${String(toHours(min)).replace('.', ',')} ч`;
}

export function steamLine(s) {
  if (!s) return '';
  const parts = [hoursText(s.minutes)];
  if (s.achTotal) parts.push(`достижения ${s.achDone}/${s.achTotal}`);
  if (s.last) parts.push(`последний запуск ${fmtDate(s.last)}`);
  return parts.join(' · ');
}

const CACHE_KEY = 'igroteka.steamCache';
const PROFILE_KEY = 'igroteka.steamProfile';
function readCache() { try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch { return {}; } }
function writeCache(c) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch { /* места нет — не страшно */ } }

// ---------- Разбор библиотеки ----------

const GROUPS = [
  ['finished', 'Похоже, пройдены', 'Есть достижение за финал или открыты все достижения. Проверьте и поправьте, если что-то не так.'],
  ['recent', 'Недавно играл', 'Запускали за последние две недели.'],
  ['played', 'Запускал', 'Запускали, но признаков прохождения нет. Решите сами — или оставьте на потом, тогда игра снова появится здесь при следующей загрузке.'],
  ['unplayed', 'Не запускал', 'Ни разу не запускали. Подходящее — в бэклог, остальное можно скрыть.'],
  ['hidden', 'Скрытые', 'Эти игры вы скрыли — при загрузке они больше не предлагаются. Чтобы вернуть, выберите статус или «решу потом».'],
];
const DEFAULT_DECISION = { finished: 'completed', recent: 'playing', played: '', unplayed: '', hidden: 'hide' };
const DECISIONS = [
  ['', '— решу потом'],
  ['completed', 'Прошёл'],
  ['played', 'Играл'],
  ['playing', 'Играю'],
  ['shelved', 'Отложил'],
  ['dropped', 'Бросил'],
  ['backlog', 'Бэклог'],
  ['wishlist', 'Вишлист'],
  ['hide', 'Скрыть'],
];

function classify(g, a) {
  if (a && a.total && a.done === a.total) return { group: 'finished', reason: `открыты все достижения (${a.total})`, fin: day(a.last) };
  if (a && a.hint) return { group: 'finished', reason: `достижение «${a.hint}»`, fin: day(a.hintAt) };
  if (g.recent > 0) return { group: 'recent' };
  if (g.minutes > 0) return { group: 'played' };
  return { group: 'unplayed' };
}

function steamInfo(g, a) {
  return {
    appId: g.appid,
    minutes: g.minutes || 0,
    recent: g.recent || 0,
    last: day(g.last),
    achDone: a ? a.done : null,
    achTotal: a ? a.total : null,
    hint: a ? a.hint || null : null,
  };
}

function findRecord(appid, name) {
  for (const g of store.games.values()) if (g.steam && g.steam.appId === appid) return g;
  const k = normKey(name);
  for (const g of store.games.values()) if (!g.deleted && !g.steam && normKey(g.title) === k) return g;
  return null;
}

// Обновляет часы и достижения у игры, которая уже есть в Игротеке
function refreshLinked(rec, g, a) {
  const info = steamInfo(g, a);
  const prev = rec.steam || null;
  const next = { ...rec, steam: info };
  let changed = JSON.stringify(prev) !== JSON.stringify(info);
  const prevHours = prev ? toHours(prev.minutes) : null;
  if (g.minutes && (rec.hours == null || rec.hours === prevHours) && rec.hours !== toHours(g.minutes)) {
    next.hours = toHours(g.minutes);
    changed = true;
  }
  if (!rec.cover) {
    const imgs = steamImages(g.appid);
    next.cover = imgs[0]; next.coverAlt = imgs[1];
    next.images = [...imgs, ...(rec.images || [])];
    changed = true;
  }
  if (!rec.platform) { next.platform = 'PC'; changed = true; }
  return changed ? next : null;
}

// ---------- Состояние экрана ----------

const st = {
  profile: localStorage.getItem(PROFILE_KEY) || '',
  busy: false,
  progress: '',
  error: '',
  lib: null,
  ach: {},
  rows: [],
  linked: 0,
  tab: 'finished',
  q: '',
  bulk: '',
  decisions: new Map(),
  root: null,
};

function buildRows() {
  const rows = [];
  const updates = [];
  let linked = 0;
  for (const g of st.lib.games) {
    const a = st.ach[g.appid] ?? null;
    const rec = findRecord(g.appid, g.name);
    if (rec && !rec.deleted) {
      linked++;
      const upd = refreshLinked(rec, g, a);
      if (upd) updates.push(upd);
      continue;
    }
    const c = classify(g, a);
    const hidden = !!(rec && rec.deleted && rec.steamIgnored);
    rows.push({ ...g, ach: a, group: hidden ? 'hidden' : c.group, reason: c.reason || '', fin: c.fin || '', recordId: rec ? rec.id : null });
  }
  st.rows = rows;
  st.linked = linked;
  for (const r of rows) if (!st.decisions.has(r.appid)) st.decisions.set(r.appid, DEFAULT_DECISION[r.group]);
  return updates;
}

async function load() {
  const profile = st.profile.trim();
  if (!profile) { st.error = 'Вставьте ссылку на свой профиль Steam.'; render(); return; }
  localStorage.setItem(PROFILE_KEY, profile);
  st.busy = true;
  st.error = '';
  st.progress = 'Загружаю список игр…';
  render();
  try {
    const lib = await call({ action: 'library', profile });
    const cache = readCache();
    const cached = cache.steamid === lib.steamid ? cache.ach || {} : {};
    const ach = {};
    const need = [];
    for (const g of lib.games) {
      if (!g.minutes) continue;
      if (cached[g.appid] && cached[g.appid].m === g.minutes) ach[g.appid] = cached[g.appid].a;
      else need.push(g);
    }
    for (let i = 0; i < need.length; i += 30) {
      st.progress = `Проверяю достижения: ${i} из ${need.length}…`;
      renderStatus();
      const part = need.slice(i, i + 30);
      const res = await call({ action: 'achievements', steamid: lib.steamid, appids: part.map((g) => g.appid) });
      for (const g of part) {
        const a = (res.achievements && res.achievements[g.appid]) || null;
        ach[g.appid] = a;
        cached[g.appid] = { m: g.minutes, a };
      }
      writeCache({ steamid: lib.steamid, ach: cached });
    }
    st.lib = lib;
    st.ach = ach;
    st.decisions = new Map();
    const updates = buildRows();
    if (updates.length) { await store.saveMany(updates); sync.schedule(); }
    const firstTab = GROUPS.find(([k]) => st.rows.some((r) => r.group === k));
    st.tab = firstTab ? firstTab[0] : 'finished';
    st.progress = '';
  } catch (e) {
    console.warn('steam', e);
    st.error = errorText(e);
    st.progress = '';
  } finally {
    st.busy = false;
    render();
  }
}

async function save() {
  const toSave = [];
  const forEnrich = [];
  let added = 0, hidden = 0, unhidden = 0;
  for (const row of st.rows) {
    const d = st.decisions.get(row.appid);
    const rec = row.recordId ? store.games.get(row.recordId) : null;
    if (row.group === 'hidden') {
      if (d === 'hide') continue;
      if (!d) { toSave.push({ ...rec, steamIgnored: false }); unhidden++; st.decisions.delete(row.appid); continue; }
    } else if (!d) continue;

    const imgs = steamImages(row.appid);
    const base = rec ? { ...rec } : deps.newGame({ title: row.name, platform: 'PC' });
    base.steam = steamInfo(row, row.ach);
    if (!base.cover) { base.cover = imgs[0]; base.coverAlt = imgs[1]; base.images = [...imgs, ...(base.images || [])]; }
    if (d === 'hide') {
      base.deleted = true;
      base.steamIgnored = true;
      hidden++;
    } else {
      base.deleted = false;
      base.steamIgnored = false;
      base.status = d;
      if (!base.platform) base.platform = 'PC';
      if (base.hours == null && row.minutes) base.hours = toHours(row.minutes);
      if (d === 'completed' && !base.finishedAt && row.fin) base.finishedAt = row.fin;
      if (!base.rawgId) forEnrich.push(base.id);
      added++;
    }
    toSave.push(base);
    st.decisions.delete(row.appid);
  }
  if (!toSave.length) return;
  await store.saveMany(toSave);
  sync.schedule();
  buildRows();
  render();
  const parts = [];
  if (added) parts.push(`добавлено ${added} ${plural(added, ['игра', 'игры', 'игр'])}`);
  if (hidden) parts.push(`скрыто ${hidden}`);
  if (unhidden) parts.push(`возвращено ${unhidden}`);
  toast(parts.join(', ').replace(/^./, (c) => c.toUpperCase()));
  if (forEnrich.length && deps.rawgKey()) deps.enqueueEnrich(forEnrich);
}

// ---------- Отрисовка ----------

export function renderSteamView(root) {
  st.root = root;
  render();
}

const isSignedIn = () => sync.state !== 'off' && sync.state !== 'signedout' && !(sync.state === 'error' && !sync.configured);

// Вход в синхронизацию мог завершиться уже после отрисовки — тогда перерисовываем
export function onSyncChange() {
  if (st.root && st.root.isConnected && !st.busy && st.lastSigned !== isSignedIn()) render();
}

function render() {
  const root = st.root;
  if (!root || !root.isConnected) return;
  const signedIn = isSignedIn();
  st.lastSigned = signedIn;

  const input = h('input', {
    type: 'text', class: 'input', value: st.profile, placeholder: 'https://steamcommunity.com/id/…', 'aria-label': 'Ссылка на профиль Steam',
    autocomplete: 'off', spellcheck: 'false', oninput: (e) => { st.profile = e.target.value; },
  });
  const form = h('form', { class: 'steam-form', onsubmit: (e) => { e.preventDefault(); if (!st.busy) load(); } },
    input,
    h('button', { type: 'submit', class: 'btn primary', disabled: st.busy || !signedIn }, st.lib ? 'Обновить' : 'Загрузить'));

  const parts = [
    h('div', { class: 'view-head' },
      h('h1', {}, 'Библиотека Steam'),
      st.lib && st.lib.name ? h('div', { class: 'steam-user' }, st.lib.avatar ? h('img', { src: st.lib.avatar, alt: '' }) : null, st.lib.name) : null),
  ];

  if (!st.lib) {
    parts.push(h('p', { class: 'steam-intro' }, 'Приложение загрузит ваши игры из Steam с часами и достижениями и подскажет, какие из них, похоже, пройдены. Что добавить в Игротеку, решаете вы.'));
  }
  if (!signedIn) {
    parts.push(h('div', { class: 'notice' }, 'Сначала подключите синхронизацию и войдите в ', h('a', { href: '#/settings' }, 'Настройках'), ' — функция Steam работает через ваш Supabase.'));
  }
  parts.push(h('label', { class: 'field steam-profile' }, h('span', { class: 'field-label' }, 'Ссылка на профиль Steam или SteamID'), form));
  parts.push(h('div', { id: 'steam-status' }));

  if (st.lib) {
    const total = st.lib.games.length;
    parts.push(h('p', { class: 'muted steam-summary' },
      `В Steam ${total} ${plural(total, ['игра', 'игры', 'игр'])}. `,
      st.linked === 1 ? '1 игра уже в Игротеке — у неё обновлены часы и достижения.'
        : st.linked ? `${st.linked} ${plural(st.linked, ['игра', 'игры', 'игр'])} уже в Игротеке — у них обновлены часы и достижения.` : ''));
    parts.push(h('div', { id: 'steam-enrich' }));

    const counts = Object.fromEntries(GROUPS.map(([k]) => [k, st.rows.filter((r) => r.group === k).length]));
    if (!st.rows.length) {
      parts.push(h('div', { class: 'empty' }, h('div', { class: 'empty-title' }, 'Всё разобрано'), h('p', {}, 'Все игры из Steam уже в Игротеке или скрыты.')));
    } else {
      if (!counts[st.tab]) st.tab = (GROUPS.find(([k]) => counts[k]) || ['finished'])[0];
      parts.push(h('div', { class: 'chips', role: 'group', 'aria-label': 'Группы' },
        GROUPS.filter(([k]) => counts[k]).map(([k, label]) => h('button', {
          type: 'button', class: 'chip' + (st.tab === k ? ' active' : ''), 'aria-pressed': String(st.tab === k),
          onclick: () => { st.tab = k; st.bulk = ''; render(); },
        }, label, h('span', { class: 'chip-n' }, counts[k])))));
      const groupInfo = GROUPS.find(([k]) => k === st.tab);
      parts.push(h('p', { class: 'muted small group-note' }, groupInfo[2]));

      const bulkSel = h('select', { class: 'select', 'aria-label': 'Статус для всей вкладки', onchange: (e) => { st.bulk = e.target.value; } },
        DECISIONS.map(([v, l]) => h('option', { value: v, selected: v === st.bulk }, l)));
      parts.push(h('div', { class: 'toolbar' },
        h('label', { class: 'search' }, h('span', { class: 'search-icon', html: ICONS.search }),
          h('input', { type: 'search', class: 'search-input', placeholder: 'Поиск по названию', value: st.q, 'aria-label': 'Поиск', oninput: (e) => { st.q = e.target.value; renderList(); } })),
        h('div', { class: 'bulk' }, h('span', { class: 'muted small' }, 'Всем на вкладке:'), bulkSel,
          h('button', { type: 'button', class: 'btn ghost', onclick: () => { for (const r of visibleRows()) st.decisions.set(r.appid, st.bulk); renderList(); renderFoot(); } }, 'Применить'))));
      parts.push(h('div', { class: 'srows', id: 'steam-rows' }));
      parts.push(h('div', { class: 'steam-foot', id: 'steam-foot' }));
    }
  }

  root.replaceChildren(...parts);
  renderStatus();
  refreshEnrichLine();
  if (st.lib && st.rows.length) { renderList(); renderFoot(); }
}

function renderStatus() {
  const el = $('#steam-status');
  if (!el) return;
  if (st.progress) el.replaceChildren(h('div', { class: 'results-msg' }, h('span', { class: 'spinner' }), st.progress));
  else if (st.error) el.replaceChildren(h('div', { class: 'notice error' }, st.error));
  else el.replaceChildren();
}

export function refreshEnrichLine() {
  const el = $('#steam-enrich');
  if (!el || !deps) return;
  const es = deps.enrichState();
  if (es.running) {
    el.replaceChildren(h('div', { class: 'results-msg' }, h('span', { class: 'spinner' }), `Подтягиваю год и жанры из RAWG: ${es.done} из ${es.total}…`));
    return;
  }
  const missing = store.visible().filter((g) => g.steam && !g.rawgId && !g.rawgTried);
  if (!missing.length || !deps.rawgKey()) { el.replaceChildren(); return; }
  el.replaceChildren(h('button', { type: 'button', class: 'link-btn', onclick: () => deps.enqueueEnrich(missing.map((g) => g.id)) },
    h('span', { class: 'ic', html: ICONS.search }), `Подтянуть год и жанры из RAWG для ${missing.length} ${plural(missing.length, ['игры', 'игр', 'игр'])} из Steam`));
}

function visibleRows() {
  const q = normKey(st.q);
  let rows = st.rows.filter((r) => r.group === st.tab);
  if (q) rows = rows.filter((r) => normKey(r.name).includes(q));
  if (st.tab === 'unplayed' || st.tab === 'hidden') rows.sort((a, b) => a.name.localeCompare(b.name));
  else rows.sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name));
  return rows;
}

function thumb(appid) {
  const srcs = [
    `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/capsule_184x69.jpg`,
    `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/capsule_184x69.jpg`,
  ];
  let i = 0;
  const img = h('img', { src: srcs[0], alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => { i++; if (srcs[i]) img.src = srcs[i]; else img.style.visibility = 'hidden'; });
  return h('span', { class: 'srow-img' }, img);
}

function renderList() {
  const el = $('#steam-rows');
  if (!el) return;
  const rows = visibleRows();
  if (!rows.length) { el.replaceChildren(h('p', { class: 'muted' }, 'Ничего не нашлось.')); return; }
  el.replaceChildren(...rows.map((r) => {
    const meta = [hoursText(r.minutes)];
    if (r.ach && r.ach.total) meta.push(`достижения ${r.ach.done}/${r.ach.total}`);
    if (r.last) meta.push(`последний запуск ${fmtDate(day(r.last), { month: 'short', year: 'numeric' })}`);
    const sel = h('select', {
      class: 'select srow-select', 'aria-label': `Что сделать с «${r.name}»`,
      onchange: (e) => { st.decisions.set(r.appid, e.target.value); paintSel(e.target); renderFoot(); },
    }, DECISIONS.map(([v, l]) => h('option', { value: v, selected: v === (st.decisions.get(r.appid) || '') }, l)));
    paintSel(sel);
    return h('div', { class: 'srow' },
      thumb(r.appid),
      h('div', { class: 'srow-main' },
        h('a', { class: 'srow-title', href: storeUrl(r.appid), target: '_blank', rel: 'noopener' }, r.name),
        h('div', { class: 'srow-meta' }, meta.join(' · ')),
        r.reason ? h('div', { class: 'srow-hint' }, h('span', { class: 'ic', html: ICONS.check }), r.reason + (r.fin ? `, ${fmtDate(r.fin)}` : '')) : null),
      sel);
  }));
}

function paintSel(sel) {
  const v = sel.value;
  sel.classList.toggle('chosen', !!v && v !== 'hide');
  sel.classList.toggle('hide', v === 'hide');
  const st0 = STATUSES[v];
  sel.style.setProperty('--dot', st0 ? st0.color : 'transparent');
}

function counters() {
  let add = 0, hide = 0, unhide = 0;
  for (const r of st.rows) {
    const d = st.decisions.get(r.appid) || '';
    if (r.group === 'hidden') { if (!d) unhide++; else if (d !== 'hide') add++; }
    else if (d === 'hide') hide++;
    else if (d) add++;
  }
  return { add, hide, unhide };
}

function renderFoot() {
  const el = $('#steam-foot');
  if (!el) return;
  const { add, hide, unhide } = counters();
  const text = [
    add ? `добавить ${add}` : null,
    hide ? `скрыть ${hide}` : null,
    unhide ? `вернуть ${unhide}` : null,
  ].filter(Boolean).join(' · ');
  el.replaceChildren(
    h('span', { class: 'steam-foot-text' }, text ? text.replace(/^./, (c) => c.toUpperCase()) : 'Пока ничего не выбрано'),
    h('button', { type: 'button', class: 'btn primary', disabled: !text, onclick: save }, 'Сохранить'));
}
