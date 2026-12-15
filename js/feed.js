// Лента «Для вас»: игры подбираются по вкусу, листаются как в TikTok —
// по одной на экран, с трейлером (или скриншотами) и описанием.

import { h, toast, ICONS } from './util.js';
import * as rawg from './rawg.js';
import { analyze, fitOf, slugsFor, genreSlug, labelsOf } from './profile.js';
import { desireInput } from './desire.js';

const PREFS_KEY = 'igroteka.feed';
const normTitle = (s) => (s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
// «The Witcher 3: Wild Hunt» и «The Witcher 3» — одна и та же игра
const baseTitle = (s) => normTitle(String(s || '').split(/:| [-–—] /)[0]);

const S = {
  items: [], // показанные: { r, fit, reasons, about, movies, detailsState, page, inList }
  pool: [], // найденные, но ещё не показанные — лучшие сверху
  seen: new Set(),
  queries: [],
  loading: false,
  exhausted: false,
  error: '',
  active: 0,
  muted: true,
  profile: null,
  ctx: null,
  els: null,
  io: null,
  slideTimer: null,
  keyHandler: null,
};

function readPrefs() {
  try { return { hidden: [], bias: {}, ...JSON.parse(localStorage.getItem(PREFS_KEY)) }; } catch { return { hidden: [], bias: {} }; }
}
let prefs = readPrefs();
function savePrefs() {
  prefs.hidden = prefs.hidden.slice(-600);
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}
function nudge(r, delta) {
  for (const label of labelsOf(r)) {
    prefs.bias[label] = Math.max(-0.4, Math.min(0.4, (prefs.bias[label] || 0) + delta));
  }
  savePrefs();
}

// ---------- Подбор ----------

function buildQueries(list) {
  const r = analyze(list);
  S.profile = r;
  const qs = [];
  const add = (params, why) => {
    const sig = JSON.stringify(params);
    if (!qs.some((q) => q.sig === sig)) qs.push({ params, sig, why, page: 1, done: false, fails: 0 });
  };
  if (r.enough && r.likes && r.likes.length) {
    for (const f of r.likes.slice(0, 5)) {
      const sl = slugsFor(f.label)[0];
      if (sl) add({ [sl.kind]: sl.slug, ordering: '-added' }, f.label);
    }
    const g = r.likes.map((f) => slugsFor(f.label).find((x) => x.kind === 'genres')).find(Boolean);
    if (g) add({ genres: g.slug, ordering: '-metacritic' });
  } else {
    const counts = new Map();
    for (const gm of list) for (const gn of gm.genres || []) counts.set(gn, (counts.get(gn) || 0) + 1);
    for (const [gn] of [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)) {
      const slug = genreSlug(gn);
      if (slug) add({ genres: slug, ordering: '-added' });
    }
  }
  add({ ordering: '-added', metacritic: '80,100' });
  return qs;
}

function reasonsOf(fit, r) {
  if (fit.pros.length) return `Вам нравятся ${joinRu(fit.pros.slice(0, 3))}`;
  if (S.profile && S.profile.enough) return 'Высоко оценена игроками';
  return r.metacritic >= 85 ? 'Одна из самых высоко оценённых' : 'Популярна у игроков';
}

function joinRu(a) {
  return a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} и ${a[a.length - 1]}`;
}

// Запрос к RAWG: новые подходящие игры в общий запас
async function fetchRound(key, list) {
  const own = new Set(list.map((g) => g.rawgId).filter(Boolean));
  const ownTitles = new Set(list.flatMap((g) => [normTitle(g.title), baseTitle(g.title)]));
  const hidden = new Set(prefs.hidden);
  const open = S.queries.filter((q) => !q.done);
  if (!open.length) return false;
  const res = await Promise.allSettled(open.map((q) => rawg.discover(key, { ...q.params, page: String(q.page) })));
  let ok = 0;
  res.forEach((x, k) => {
    const q = open[k];
    if (x.status === 'fulfilled') {
      ok++;
      q.page++;
      if (!x.value.more || q.page > 12) q.done = true;
      for (const r of x.value.items) {
        if (!r.rawgId || S.seen.has(r.rawgId) || own.has(r.rawgId) || hidden.has(r.rawgId)) continue;
        if (ownTitles.has(normTitle(r.title)) || ownTitles.has(baseTitle(r.title))) continue;
        if (!r.image) continue;
        if (!((r.metacritic || 0) >= 60 || (r.ratingsCount >= 25 && r.rawgRating >= 3))) continue;
        S.seen.add(r.rawgId);
        const fit = fitOf(r, S.profile && S.profile.scores, prefs.bias);
        if (S.profile && S.profile.enough && fit.cons.length && fit.score < -0.12) continue;
        const quality = (r.rawgRating / 5) * 0.25 + (r.metacritic ? (r.metacritic - 75) / 100 : 0);
        S.pool.push({ r, fit, total: fit.score + quality + Math.random() * 0.05 });
      }
    } else {
      if (x.reason && x.reason.kind === 'key') throw x.reason;
      if (x.reason && x.reason.status === 404) q.done = true;
      if (++q.fails > 2) q.done = true;
    }
  });
  if (!ok) throw new Error('network');
  S.pool.sort((a, b) => b.total - a.total);
  return true;
}

// Показать ещё несколько игр: из запаса, а если он кончается — сначала докачать
async function loadMore() {
  if (S.loading || S.exhausted || !S.ctx) return;
  const key = S.ctx.key();
  if (!key) return;
  S.loading = true;
  S.error = '';
  paintEnd();
  try {
    const list = S.ctx.list();
    if (!S.queries.length) S.queries = buildQueries(list);
    for (let round = 0; round < 3 && S.pool.length < 12; round++) {
      if (!(await fetchRound(key, list))) break;
    }
    const batch = S.pool.splice(0, 8);
    // Если человек уже долистал до «Подбираю ещё…», после загрузки показываем первую новую игру
    const feed = S.els && S.els.feed;
    const atEnd = feed && (!S.items.length || feed.scrollTop + feed.clientHeight / 2 >= S.els.end.offsetTop);
    const firstNew = S.items.length;
    for (const x of batch) {
      const it = { r: x.r, fit: x.fit, reasons: reasonsOf(x.fit, x.r), about: null, movies: null, detailsState: '', page: null, inList: '' };
      S.items.push(it);
      appendPage(it);
    }
    if (!batch.length && S.queries.every((q) => q.done)) S.exhausted = true;
    if (batch.length && atEnd && S.els) {
      const page = S.items[firstNew].page;
      S.els.feed.scrollTop = page.offsetTop;
      requestAnimationFrame(() => { if (S.els) { S.els.feed.scrollTop = page.offsetTop; setActive(firstNew, true); } });
    }
  } catch (e) {
    S.error = e && e.kind === 'key' ? 'RAWG не принял ключ — подборка не загрузилась.' : 'Не получилось загрузить подборку. Проверьте интернет.';
  } finally {
    S.loading = false;
    paintEnd();
  }
}

// ---------- Подробности: описание и трейлеры ----------

async function ensureDetails(it) {
  if (!it || it.detailsState || !S.ctx) return;
  it.detailsState = 'loading';
  const key = S.ctx.key();
  const [about, movies] = await Promise.all([
    rawg.aboutGame(key, it.r.rawgId).catch(() => null),
    rawg.trailers(key, it.r.rawgId).catch(() => []),
  ]);
  it.about = about;
  it.movies = movies;
  it.detailsState = 'done';
  paintDetails(it);
  if (S.items[S.active] === it) startMedia(it);
}

// ---------- Отрисовка ----------

export function renderFeed(root, ctx) {
  S.ctx = ctx;
  const feed = h('div', { class: 'feed', tabindex: '0', 'aria-label': 'Подборка игр. Листайте вверх и вниз' });
  const end = h('div', { class: 'feed-page feed-end' });
  const top = h('div', { class: 'feed-top' },
    h('span', { class: 'feed-top-title' }, 'Для вас'),
    h('button', { type: 'button', class: 'feed-top-btn', title: 'Собрать подборку заново', 'aria-label': 'Собрать подборку заново', html: ICONS.refresh, onclick: () => resetFeed() }));
  const nav = h('div', { class: 'feed-nav' },
    h('button', { type: 'button', class: 'feed-nav-btn', 'aria-label': 'Предыдущая игра', html: ICONS.up, onclick: () => go(-1) }),
    h('button', { type: 'button', class: 'feed-nav-btn', 'aria-label': 'Следующая игра', html: ICONS.down, onclick: () => go(1) }));
  root.replaceChildren(h('section', { class: 'feed-wrap' }, feed, top, nav));
  feed.append(end);
  S.els = { feed, end };

  if (S.io) S.io.disconnect();
  S.io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting && e.intersectionRatio >= 0.6) {
        const i = S.items.findIndex((it) => it.page === e.target);
        if (i >= 0) setActive(i);
        else if (e.target === end && !S.loading) loadMore();
      }
    }
  }, { root: feed, threshold: [0.6] });
  S.io.observe(end);

  // Уже загруженное (возвращаемся в ленту) — на месте
  for (const it of S.items) { it.page = null; appendPage(it); }
  if (S.items.length) {
    const i = Math.min(S.active, S.items.length - 1);
    requestAnimationFrame(() => { feed.scrollTop = S.items[i].page.offsetTop; setActive(i, true); });
  }

  if (!ctx.key()) {
    S.error = '';
    paintEnd();
    return;
  }
  if (!S.items.length) loadMore();
  else paintEnd();

  if (S.keyHandler) removeEventListener('keydown', S.keyHandler);
  S.keyHandler = (e) => {
    if (!document.body.contains(feed) || document.querySelector('dialog[open]')) return;
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (['ArrowDown', 'PageDown', 'j'].includes(e.key)) { e.preventDefault(); go(1); }
    else if (['ArrowUp', 'PageUp', 'k'].includes(e.key)) { e.preventDefault(); go(-1); }
    else if (e.key === 'm') toggleSound();
  };
  addEventListener('keydown', S.keyHandler);
}

export function leaveFeed() {
  stopAllMedia();
  if (S.io) { S.io.disconnect(); S.io = null; }
  if (S.keyHandler) { removeEventListener('keydown', S.keyHandler); S.keyHandler = null; }
  S.els = null;
}

// Список игр изменился (например, игру добавили из ленты на другом устройстве) — обновляем кнопки
export function feedDataChanged() {
  if (!S.els || !S.ctx) return;
  const byId = new Map(S.ctx.list().filter((g) => g.rawgId).map((g) => [g.rawgId, g]));
  for (const it of S.items) {
    const g = byId.get(it.r.rawgId);
    const st = g ? (g.status === 'wishlist' ? 'wishlist' : 'other') : '';
    if (st !== it.inList) { it.inList = st; paintActions(it); }
  }
}

function resetFeed() {
  stopAllMedia();
  S.items = [];
  S.pool = [];
  S.seen = new Set();
  S.queries = [];
  S.exhausted = false;
  S.error = '';
  S.active = 0;
  if (S.els) {
    S.els.feed.querySelectorAll('.feed-page:not(.feed-end)').forEach((p) => p.remove());
    S.els.feed.scrollTop = 0;
  }
  loadMore();
}

function go(dir) {
  if (!S.els) return;
  const i = Math.max(0, Math.min(S.items.length, S.active + dir));
  const target = i < S.items.length ? S.items[i].page : S.els.end;
  S.els.feed.scrollTo({ top: target.offsetTop, behavior: 'smooth' });
}

function paintEnd() {
  if (!S.els) return;
  const end = S.els.end;
  let body;
  if (!S.ctx.key()) {
    body = [h('div', { class: 'feed-end-title' }, 'Подборке нужен ключ RAWG'),
      h('p', {}, 'Игры для ленты берутся из базы RAWG. Впишите ключ в config.js или в Настройках.')];
  } else if (S.error) {
    body = [h('div', { class: 'feed-end-title' }, S.error),
      h('button', { type: 'button', class: 'btn primary', onclick: () => loadMore() }, 'Попробовать ещё раз')];
  } else if (S.loading) {
    body = [h('span', { class: 'spinner big' }), h('p', {}, S.items.length ? 'Подбираю ещё…' : 'Подбираю игры под ваш вкус…')];
  } else if (S.exhausted) {
    body = [h('div', { class: 'feed-end-title' }, 'На сегодня всё'),
      h('p', {}, 'Подходящие игры закончились. Отмечайте игры пройденными и ставьте оценки — подборка станет больше и точнее.'),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => resetFeed() }, h('span', { class: 'ic', html: ICONS.refresh }), 'Собрать заново')];
  } else {
    body = [h('span', { class: 'spinner big' })];
  }
  const weak = S.profile && !S.profile.enough && !S.items.length
    ? h('p', { class: 'muted small' }, 'Пока это просто популярные игры. Когда в списке будет хотя бы 5 сыгранных игр с оценками, подборка подстроится под ваш вкус.')
    : null;
  end.replaceChildren(h('div', { class: 'feed-end-box' }, ...[...body, weak].filter(Boolean)));
}

function appendPage(it) {
  if (!S.els) return;
  const r = it.r;
  const media = h('div', { class: 'feed-media' });
  const shots = [r.image, ...(r.shots || [])].filter(Boolean).slice(0, 6);
  for (const [k, src] of shots.entries()) {
    media.append(h('img', { class: 'feed-shot' + (k === 0 ? ' on' : ''), src: k === 0 ? rawg.sized(src, 1280) : null, 'data-src': rawg.sized(src, 1280), alt: '', loading: 'lazy', decoding: 'async' }));
  }
  const meta = [];
  if (r.year) meta.push(String(r.year));
  if (r.genres && r.genres.length) meta.push(r.genres.slice(0, 3).join(', '));
  const scoreBits = [];
  if (r.rawgRating) scoreBits.push(h('span', { class: 'feed-score' }, h('span', { class: 'feed-star', html: ICONS.star }), String(r.rawgRating.toFixed(1)).replace('.', ',')));
  if (r.metacritic) scoreBits.push(h('span', { class: 'feed-mc', title: 'Metacritic' }, `Metacritic ${r.metacritic}`));
  const features = labelsOf(r).filter((l) => !(r.genres || []).some((gn) => gn.toLowerCase() === l.toLowerCase())).slice(0, 4);

  const desc = h('div', { class: 'feed-desc' });
  const page = h('section', { class: 'feed-page', 'data-id': String(r.rawgId) },
    h('div', { class: 'feed-bg', style: { backgroundImage: `url("${rawg.sized(r.image, 640)}")` } }),
    media,
    h('div', { class: 'feed-shade' }),
    h('div', { class: 'feed-info' },
      h('div', { class: 'feed-why' }, it.reasons),
      h('h2', { class: 'feed-title' }, r.title),
      h('div', { class: 'feed-meta' }, meta.join(' · '), scoreBits),
      features.length ? h('div', { class: 'feed-tags' }, features.map((f) => h('span', { class: 'feed-tag' }, f))) : null,
      desc),
    h('div', { class: 'feed-actions' }),
    h('div', { class: 'feed-desire-pop', hidden: true }));
  it.page = page;
  it.inList = it.inList || '';
  S.els.feed.insertBefore(page, S.els.end);
  if (S.io) S.io.observe(page);
  paintActions(it);
  paintDetails(it);
}

function paintDetails(it) {
  if (!it.page) return;
  const desc = it.page.querySelector('.feed-desc');
  if (!it.about) {
    desc.replaceChildren(...(it.detailsState === 'loading' ? [h('span', { class: 'feed-desc-cap' }, 'Загружаю описание…')] : []));
    return;
  }
  const text = it.about.description;
  if (!text) { desc.replaceChildren(); return; }
  const p = h('p', { class: 'feed-desc-text', lang: 'en' }, text);
  const more = h('button', { type: 'button', class: 'feed-more', onclick: () => {
    const open = desc.classList.toggle('open');
    more.textContent = open ? 'Свернуть' : 'Ещё';
  } }, 'Ещё');
  desc.replaceChildren(...[h('div', { class: 'feed-desc-cap' }, 'Описание с RAWG (на английском)'), p, text.length > 180 ? more : null].filter(Boolean));
}

function actionBtn(icon, label, onclick, extra = {}) {
  return h('button', { type: 'button', class: 'feed-act', onclick, 'aria-label': label, title: label, ...extra },
    h('span', { class: 'feed-act-ic', html: icon }), h('span', { class: 'feed-act-label' }, label));
}

function paintActions(it) {
  if (!it.page) return;
  const box = it.page.querySelector('.feed-actions');
  const r = it.r;
  const hasVideo = it.movies && it.movies.length;
  box.replaceChildren(...[
    it.inList === 'wishlist'
      ? actionBtn(ICONS.heartFill, 'В вишлисте', () => showDesire(it), { class: 'feed-act on' })
      : actionBtn(ICONS.heart, 'Хочу', () => wish(it)),
    actionBtn(ICONS.close, 'Не моё', () => skip(it)),
    actionBtn(ICONS.check, 'Играл', () => played(it)),
    hasVideo ? actionBtn(S.muted ? ICONS.mute : ICONS.volume, S.muted ? 'Звук' : 'Тише', () => toggleSound(), { class: 'feed-act sound' }) : null,
    h('a', { class: 'feed-act', href: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${r.title} trailer`)}`, target: '_blank', rel: 'noopener', title: 'Трейлеры на YouTube' },
      h('span', { class: 'feed-act-ic', html: ICONS.youtube }), h('span', { class: 'feed-act-label' }, 'YouTube')),
    r.rawgSlug ? h('a', { class: 'feed-act rawg', href: rawg.rawgPage(r.rawgSlug), target: '_blank', rel: 'noopener', title: 'Страница игры на RAWG' },
      h('span', { class: 'feed-act-ic', html: ICONS.external }), h('span', { class: 'feed-act-label' }, 'RAWG')) : null].filter(Boolean));
}

// ---------- Действия ----------

async function wish(it) {
  const id = await S.ctx.onWish(it.r);
  it.gameId = id;
  it.inList = 'wishlist';
  nudge(it.r, 0.04);
  paintActions(it);
  showDesire(it);
}

function showDesire(it) {
  const pop = it.page.querySelector('.feed-desire-pop');
  const g = it.gameId ? S.ctx.list().find((x) => x.id === it.gameId) : S.ctx.list().find((x) => x.rawgId === it.r.rawgId);
  if (!g) return;
  it.gameId = g.id;
  pop.replaceChildren(
    h('div', { class: 'feed-desire-title' }, `«${it.r.title}» в вишлисте. Насколько хочется?`),
    desireInput(g.desire || 0, async (v) => {
      await S.ctx.onDesire(g.id, v);
      setTimeout(() => { pop.hidden = true; }, 700);
    }),
    h('button', { type: 'button', class: 'feed-more', onclick: () => { pop.hidden = true; } }, 'Потом'));
  pop.hidden = false;
}

function removeItem(it) {
  const i = S.items.indexOf(it);
  if (i < 0) return -1;
  stopMedia(it);
  S.items.splice(i, 1);
  if (it.page) { S.io && S.io.unobserve(it.page); it.page.remove(); }
  if (S.active >= S.items.length) S.active = Math.max(0, S.items.length - 1);
  if (S.items[i]) setActive(i, true);
  else loadMore();
  return i;
}

function restoreItem(it, i) {
  if (!S.els) return;
  S.items.splice(i, 0, it);
  const next = S.items[i + 1];
  it.page.remove();
  const page = it.page;
  S.els.feed.insertBefore(page, next ? next.page : S.els.end);
  if (S.io) S.io.observe(page);
  S.els.feed.scrollTo({ top: page.offsetTop });
}

function skip(it) {
  prefs.hidden.push(it.r.rawgId);
  nudge(it.r, -0.04);
  const i = removeItem(it);
  toast(`Больше не покажу «${it.r.title}»`, { label: 'Вернуть', run: () => {
    prefs.hidden = prefs.hidden.filter((x) => x !== it.r.rawgId);
    nudge(it.r, 0.04);
    restoreItem(it, i);
  } });
}

async function played(it) {
  const id = await S.ctx.onPlayed(it.r);
  removeItem(it);
  toast(`«${it.r.title}» — в библиотеке как «Играл»`, { label: 'Оценить', run: () => S.ctx.onOpen(id) });
}

function toggleSound() {
  S.muted = !S.muted;
  for (const v of document.querySelectorAll('.feed video')) v.muted = S.muted;
  const it = S.items[S.active];
  if (it) paintActions(it);
}

// ---------- Видео и скриншоты ----------

function setActive(i, force = false) {
  if (!force && i === S.active && S.items[i] && S.items[i].page && S.items[i].page.dataset.playing) return;
  S.active = i;
  S.items.forEach((it, k) => { if (k !== i) stopMedia(it, Math.abs(k - i) > 1); });
  for (let k = i; k <= i + 2 && k < S.items.length; k++) ensureDetails(S.items[k]);
  const it = S.items[i];
  if (it) startMedia(it);
  if (i >= S.items.length - 3) loadMore();
}

function startMedia(it) {
  const page = it.page;
  if (!page) return;
  page.dataset.playing = '1';
  const media = page.querySelector('.feed-media');
  clearInterval(S.slideTimer);
  if (it.movies && it.movies.length && !it.videoFailed) {
    let v = media.querySelector('video');
    if (!v) {
      v = h('video', { class: 'feed-video', playsinline: '', loop: '', preload: 'auto', poster: it.movies[0].preview || '' });
      v.muted = S.muted;
      v.src = it.movies[0].src;
      v.addEventListener('error', () => { it.videoFailed = true; v.remove(); paintActions(it); startMedia(it); });
      media.append(v);
      paintActions(it);
    }
    v.muted = S.muted;
    const p = v.play();
    if (p && p.catch) p.catch(() => { /* браузер не дал запустить — покажется первый кадр */ });
    return;
  }
  const shots = [...media.querySelectorAll('.feed-shot')];
  shots.forEach((img) => { if (!img.getAttribute('src')) img.src = img.dataset.src; });
  if (shots.length > 1) {
    let k = shots.findIndex((x) => x.classList.contains('on'));
    S.slideTimer = setInterval(() => {
      if (!page.isConnected) { clearInterval(S.slideTimer); return; }
      shots[k].classList.remove('on');
      k = (k + 1) % shots.length;
      shots[k].classList.add('on');
    }, 3500);
  }
}

function stopMedia(it, unload = false) {
  if (!it.page) return;
  delete it.page.dataset.playing;
  const v = it.page.querySelector('video');
  if (v) {
    v.pause();
    if (unload) { v.removeAttribute('src'); v.load(); v.remove(); }
  }
}

function stopAllMedia() {
  clearInterval(S.slideTimer);
  for (const it of S.items) stopMedia(it, true);
}
