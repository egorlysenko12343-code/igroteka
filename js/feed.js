// Лента «Для вас»: игры подбираются по вкусу, листаются как в TikTok —
// по одной на экран, с трейлером (или скриншотами) и описанием.

import { h, toast, loadScript, ICONS } from './util.js';
import * as rawg from './rawg.js';
import { analyze, fitOf, slugsFor, genreSlug, labelsOf } from './profile.js';
import { desireInput } from './desire.js';
import { awardsFor, reviewTone, countText } from './art.js';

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
  muted: true, // берётся из настроек ниже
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
// Звук включён, пока человек сам его не выключит
S.muted = prefs.sound === false;
S.autoMuted = false; // браузер не дал включить звук без нажатия
S.unmutedAt = 0;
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
  const r = it.r;
  const [about, rawgMovies, appId] = await Promise.all([
    rawg.aboutGame(key, r.rawgId).catch(() => null),
    rawg.trailers(key, r.rawgId).catch(() => []),
    rawg.steamAppId(key, r.rawgId),
  ]);
  let steam = null;
  if (appId && S.ctx.steamInfo) steam = await S.ctx.steamInfo(appId).catch(() => null);
  it.about = about;
  it.appId = appId;
  it.steamReviews = (steam && steam.found && steam.reviews) || null;
  // Главная награда — из Викиданных, параллельно с описанием
  const awardsP = appId ? awardsFor([appId]).then((m) => m[appId] || []).catch(() => []) : Promise.resolve([]);

  // Описание на русском: из Steam (как на странице магазина), иначе из Википедии
  let ru = null;
  if (steam && steam.found && isRussian(steam.short)) {
    ru = { text: sentences(steam.short, 4, 480), source: 'Steam', link: `https://store.steampowered.com/app/${appId}/` };
  }
  if (!ru) ru = await wikiRu(r.title).catch(() => null);
  it.ru = ru;
  it.awards = await awardsP;

  // Трейлеры: из Steam (со звуком, свежие), иначе из RAWG
  const steamMovies = steam && steam.found ? (steam.movies || []) : [];
  it.movies = steamMovies.length ? steamMovies : rawgMovies.map((m) => ({ name: m.name, poster: m.preview, mp4: m.src, webm: '', hls: '' }));
  it.sources = it.movies.flatMap((m) => [
    m.mp4 && { kind: 'mp4', url: m.mp4, poster: m.poster },
    m.webm && { kind: 'webm', url: m.webm, poster: m.poster },
    m.hls && { kind: 'hls', url: m.hls, poster: m.poster },
  ].filter(Boolean));
  it.srcIdx = 0;
  // Нет трейлера ни в Steam, ни в RAWG (игры Nintendo и т. п.) — берём ролик с YouTube из базы IGDB
  it.youtube = [];
  if (!it.sources.length && S.ctx.igdbInfo) {
    const ig = await S.ctx.igdbInfo({ title: r.title, year: r.year }).catch(() => null);
    it.youtube = ((ig && ig.videos) || []).map((v) => v.id).filter(Boolean);
  }
  it.detailsState = 'done';
  paintDetails(it);
  paintActions(it);
  if (S.items[S.active] === it) startMedia(it);
}

const isRussian = (t) => {
  const s = String(t || '');
  const letters = s.match(/\p{L}/gu) || [];
  const cyr = s.match(/[а-яё]/giu) || [];
  return letters.length > 20 && cyr.length / letters.length > 0.5;
};

// Первые несколько предложений, не длиннее max знаков
function sentences(text, n, max) {
  const parts = String(text || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+(?=[«"A-ZА-ЯЁ0-9])/u);
  let out = '';
  for (const p of parts.slice(0, n)) {
    if (out && (out + ' ' + p).length > max) break;
    out = out ? `${out} ${p}` : p;
  }
  return out || String(text || '').slice(0, max);
}

// Краткое описание игры из русской Википедии
async function wikiRu(title) {
  const api = 'https://ru.wikipedia.org/w/api.php';
  const q = new URLSearchParams({ action: 'query', list: 'search', srsearch: `${title} игра`, srlimit: '5', format: 'json', origin: '*' });
  const res = await fetch(`${api}?${q}`);
  if (!res.ok) return null;
  const hits = ((await res.json()).query || {}).search || [];
  const want = new Set([normTitle(title), baseTitle(title)]);
  for (const hit of hits) {
    const t = normTitle(hit.title.replace(/\s*\([^)]*\)\s*$/, ''));
    if (!want.has(t)) continue;
    const sres = await fetch(`https://ru.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`);
    if (!sres.ok) continue;
    const sum = await sres.json();
    if (!sum || sum.type === 'disambiguation' || !sum.extract) continue;
    if (!/игр/i.test(`${sum.description || ''} ${sum.extract}`)) continue;
    return { text: sentences(sum.extract, 3, 420), source: 'Википедия', link: (sum.content_urls && sum.content_urls.desktop && sum.content_urls.desktop.page) || '' };
  }
  return null;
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
  const wrap = h('section', { class: 'feed-wrap' }, feed, top, nav);
  wrap.addEventListener('click', () => { if (S.autoMuted) unmuteAfterGesture(); }, true);
  root.replaceChildren(wrap);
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
    if (e.target && e.target.closest && e.target.closest('.feed-desire-pop')) return;
    if (S.autoMuted) unmuteAfterGesture();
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
  if (r.rawgRating) {
    const val = String(r.rawgRating.toFixed(1)).replace('.', ',');
    scoreBits.push(h('span', { class: 'feed-score', title: `Средняя оценка игроков на сайте RAWG: ${val} из 5${r.ratingsCount ? ` (оценок: ${r.ratingsCount})` : ''}` },
      h('span', { class: 'feed-star', html: ICONS.star }), val, h('span', { class: 'feed-score-src' }, 'у игроков RAWG')));
  }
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
      h('div', { class: 'feed-extra' }),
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

// Главная награда и оценка в Steam — строкой под названием
function paintExtra(it) {
  const box = it.page && it.page.querySelector('.feed-extra');
  if (!box) return;
  const parts = [];
  const top = it.awards && it.awards[0];
  if (top) {
    parts.push(h('span', { class: 'feed-award', title: (it.awards || []).slice(0, 6).map((a) => a.n + (a.y ? `, ${a.y}` : '')).join('\n') },
      h('span', { class: 'feed-award-ic', html: ICONS.trophy }), top.n + (top.y ? `, ${top.y}` : ''),
      it.awards.length > 1 ? h('span', { class: 'feed-award-more' }, ` +${it.awards.length - 1}`) : null));
  }
  const rv = it.steamReviews;
  if (rv && rv.count) {
    parts.push(h('span', { class: `feed-steam ${reviewTone(rv)}`, title: `Отзывы в Steam: ${rv.label}, ${rv.percent}% положительных из ${countText(rv.count)}` },
      'Steam ', h('b', {}, `${rv.percent}%`), ` · ${rv.label}`));
  }
  box.replaceChildren(...parts);
  box.hidden = !parts.length;
}

function paintDetails(it) {
  if (!it.page) return;
  paintExtra(it);
  const desc = it.page.querySelector('.feed-desc');
  if (it.detailsState !== 'done') {
    desc.replaceChildren(...(it.detailsState === 'loading' ? [h('span', { class: 'feed-desc-cap' }, 'Загружаю описание…')] : []));
    return;
  }
  const more = (len) => {
    if (len <= 200) return null;
    const b = h('button', { type: 'button', class: 'feed-more', onclick: () => {
      const open = desc.classList.toggle('open');
      b.textContent = open ? 'Свернуть' : 'Ещё';
    } }, 'Ещё');
    return b;
  };
  if (it.ru) {
    desc.replaceChildren(...[
      h('p', { class: 'feed-desc-text' }, it.ru.text),
      more(it.ru.text.length),
      h('div', { class: 'feed-desc-src' }, 'Описание: ', it.ru.link ? h('a', { href: it.ru.link, target: '_blank', rel: 'noopener' }, it.ru.source) : it.ru.source),
    ].filter(Boolean));
    return;
  }
  const en = it.about && it.about.description;
  if (!en) { desc.replaceChildren(); return; }
  const text = sentences(en, 3, 420);
  desc.replaceChildren(...[
    h('div', { class: 'feed-desc-cap' }, 'Описания на русском не нашлось — вот английское с RAWG'),
    h('p', { class: 'feed-desc-text', lang: 'en' }, text),
    more(text.length),
  ].filter(Boolean));
}

function actionBtn(icon, label, onclick, extra = {}) {
  return h('button', { type: 'button', class: 'feed-act', onclick, 'aria-label': label, title: label, ...extra },
    h('span', { class: 'feed-act-ic', html: icon }), h('span', { class: 'feed-act-label' }, label));
}

function paintActions(it) {
  if (!it.page) return;
  const box = it.page.querySelector('.feed-actions');
  const r = it.r;
  const vid = it.page.querySelector('video');
  const hasVideo = !!vid || (it.sources && it.srcIdx < it.sources.length) || !!(it.youtube && it.youtube.length);
  const yf = ytFrame(it);
  const muted = vid ? vid.muted : yf ? ytMuted(yf) : S.muted;
  box.replaceChildren(...[
    it.inList === 'wishlist'
      ? actionBtn(ICONS.heartFill, 'В вишлисте', () => showDesire(it), { class: 'feed-act on' })
      : actionBtn(ICONS.heart, 'Хочу', () => wish(it)),
    actionBtn(ICONS.close, 'Не моё', () => skip(it)),
    actionBtn(ICONS.check, 'Играл', () => played(it)),
    hasVideo ? actionBtn(muted ? ICONS.mute : ICONS.volume, muted ? 'Звук' : 'Тише', () => toggleSound(), { class: 'feed-act sound' }) : null,
    h('a', { class: 'feed-act', href: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${r.title} trailer`)}`, target: '_blank', rel: 'noopener', title: 'Трейлеры на YouTube' },
      h('span', { class: 'feed-act-ic', html: ICONS.youtube }), h('span', { class: 'feed-act-label' }, 'YouTube')),
    // Есть в Steam — ссылка на магазин, иначе на страницу RAWG
    it.appId
      ? h('a', { class: 'feed-act steam', href: rawg.steamPage(it.appId), target: '_blank', rel: 'noopener', title: 'Страница игры в Steam' },
        h('span', { class: 'feed-act-ic', html: ICONS.external }), h('span', { class: 'feed-act-label' }, 'Steam'))
      : r.rawgSlug ? h('a', { class: 'feed-act rawg', href: rawg.rawgPage(r.rawgSlug), target: '_blank', rel: 'noopener', title: 'Страница игры на RAWG' },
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
  nudge(it.r, 0.02);
  ratePrompt(it, id);
}

// Сразу после «Играл» — оценка и как закончилось
function ratePrompt(it, id) {
  const pop = it.page.querySelector('.feed-desire-pop');
  let rating = 0;
  let status = 'played';
  const statuses = [['completed', 'Прошёл'], ['played', 'Играл'], ['dropped', 'Бросил']];
  const seg = h('div', { class: 'seg feed-rate-seg', role: 'radiogroup', 'aria-label': 'Чем закончилось' });
  const paintSeg = () => [...seg.children].forEach((b) => {
    const on = b.dataset.v === status;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', String(on));
  });
  for (const [k, l] of statuses) seg.append(h('button', { type: 'button', role: 'radio', 'data-v': k, onclick: () => { status = k; paintSeg(); } }, l));
  paintSeg();
  const finish = (saved) => {
    pop.hidden = true;
    removeItem(it);
    const label = { completed: 'Прошёл', played: 'Играл', dropped: 'Бросил' }[status];
    if (saved) toast(`«${it.r.title}» — ${label}${rating ? `, ${String(rating / 2).replace('.', ',')}/5` : ''}`, { label: 'Открыть', run: () => S.ctx.onOpen(id) });
    else toast(`«${it.r.title}» — в библиотеке как «Играл»`, { label: 'Оценить', run: () => S.ctx.onOpen(id) });
  };
  pop.replaceChildren(
    h('div', { class: 'feed-desire-title' }, `Как вам «${it.r.title}»?`),
    seg,
    h('div', { class: 'feed-rate-stars' }, S.ctx.starInput(0, (v) => { rating = v; })),
    h('div', { class: 'feed-pop-btns' },
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => finish(false) }, 'Потом'),
      h('button', { type: 'button', class: 'btn primary small', onclick: async () => {
        await S.ctx.onRate(id, { status, rating });
        finish(true);
      } }, 'Сохранить')));
  pop.hidden = false;
}

function toggleSound(on) {
  const cur = S.items[S.active];
  const v0 = cur && cur.page && cur.page.querySelector('video');
  const f0 = cur && ytFrame(cur);
  const nowMuted = v0 ? v0.muted : f0 ? ytMuted(f0) : S.muted;
  S.muted = on === undefined ? !nowMuted : !on;
  S.autoMuted = false;
  if (!S.muted) S.unmutedAt = Date.now();
  prefs.sound = !S.muted;
  savePrefs();
  for (const v of document.querySelectorAll('.feed video')) v.muted = S.muted;
  if (v0 && v0.paused) v0.play().catch(() => {});
  const f = cur && ytFrame(cur);
  if (f) { ytCmd(f, S.muted ? 'mute' : 'unMute'); if (!S.muted) ytCmd(f, 'playVideo'); }
  for (const it of S.items) { if (it.page && (it.page.querySelector('video') || ytFrame(it))) { paintActions(it); paintUnmute(it); } }
}

function unmuteAfterGesture() {
  S.autoMuted = false;
  if (S.muted) return;
  S.unmutedAt = Date.now();
  for (const v of document.querySelectorAll('.feed video')) v.muted = false;
  const it = S.items[S.active];
  const v = it && it.page && it.page.querySelector('video');
  if (v && v.paused) v.play().catch(() => {});
  const f = it && ytFrame(it);
  if (f) ytCmd(f, 'unMute');
  for (const x of S.items) if (x.page && (x.page.querySelector('video') || ytFrame(x))) { paintActions(x); paintUnmute(x); }
}

// Подсказка поверх трейлера: звук выключен — нажмите, чтобы включить
function paintUnmute(it) {
  if (!it.page) return;
  const v = it.page.querySelector('video');
  const yt = ytFrame(it);
  const muted = v ? v.muted : yt ? ytMuted(yt) : false;
  let pill = it.page.querySelector('.feed-unmute');
  if (!muted) { if (pill) pill.remove(); return; }
  if (!pill) {
    pill = h('button', { type: 'button', class: 'feed-unmute', onclick: (e) => { e.stopPropagation(); toggleSound(true); } },
      h('span', { class: 'ic', html: ICONS.mute }), 'Включить звук');
    it.page.querySelector('.feed-media').after(pill);
  }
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
  if (it.sources && it.srcIdx < it.sources.length) {
    let v = media.querySelector('video');
    if (!v) {
      v = h('video', { class: 'feed-video', playsinline: '', loop: '', preload: 'auto' });
      media.append(v);
      media.onclick = () => { if (Date.now() - S.unmutedAt > 500) toggleSound(); };
      attachSource(it, v);
      paintActions(it);
    }
    playVideo(it, v);
    return;
  }
  if (it.youtube && it.youtube.length) {
    startYoutube(it, media);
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

// Ставим видео: mp4, иначе webm, иначе поток HLS.
// HLS из Steam браузер обычно играет сам; если не смог — пробуем через hls.js (полная сборка: звук у Steam идёт отдельной дорожкой)
async function attachSource(it, v) {
  const src = it.sources[it.srcIdx];
  if (!src) return;
  if (v._hls) { v._hls.destroy(); v._hls = null; }
  if (src.poster) v.poster = src.poster;
  const next = () => {
    if (!v.isConnected) return;
    it.srcIdx++;
    if (it.srcIdx < it.sources.length) { attachSource(it, v).then(() => playVideo(it, v)); return; }
    v.remove();
    paintActions(it);
    paintUnmute(it);
    if (S.items[S.active] === it) startMedia(it);
  };
  v.onerror = next;
  if (src.kind === 'hls') {
    if (!src.viaJs && v.canPlayType('application/vnd.apple.mpegurl')) {
      // Свой плеер браузера не справился — тот же ролик через hls.js
      v.onerror = () => {
        if (!v.isConnected) return;
        src.viaJs = true;
        v.removeAttribute('src');
        attachSource(it, v).then(() => playVideo(it, v));
      };
      v.src = src.url;
      return;
    }
    try {
      await loadScript('./vendor/hls.min.js');
      if (!window.Hls || !window.Hls.isSupported()) { next(); return; }
      const hls = new window.Hls({ capLevelToPlayerSize: true, maxBufferLength: 20 });
      hls.on(window.Hls.Events.ERROR, (_e, d) => { if (d && d.fatal) next(); });
      hls.loadSource(src.url);
      hls.attachMedia(v);
      v._hls = hls;
    } catch { next(); }
    return;
  }
  if (src.kind === 'webm' && !v.canPlayType('video/webm')) { next(); return; }
  v.src = src.url;
}

function playVideo(it, v) {
  v.muted = S.muted;
  const p = v.play();
  if (p && p.catch) {
    p.catch((err) => {
      // Браузер не даёт включить звук, пока человек ни разу не нажал на страницу:
      // играем без звука, а первое же нажатие включит его
      if (err && err.name === 'NotAllowedError' && !v.muted) {
        v.muted = true;
        S.autoMuted = true;
        paintUnmute(it);
        paintActions(it);
        v.play().catch(() => {});
      }
    });
  }
  paintUnmute(it);
}

// ---------- Трейлер с YouTube (когда в Steam его нет) ----------

const ytFrame = (it) => it.page && it.page.querySelector('iframe.feed-yt');
// Звук в чужом плеере браузер разрешает, только если человек уже нажимал на страницу
const canUnmute = () => !S.autoMuted && (!navigator.userActivation || navigator.userActivation.hasBeenActive);
function ytCmd(f, func) {
  if (!f) return;
  if (func === 'mute') f.dataset.muted = '1';
  if (func === 'unMute') f.dataset.muted = '0';
  if (f.contentWindow) f.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
}
// Плеер YouTube стартует без звука; что сейчас со звуком — помним сами
const ytMuted = (f) => !f || f.dataset.muted !== '0';

// Плеер YouTube сообщает о себе через postMessage: заиграл — показываем, ошибка (ролик нельзя встроить) — следующий
let ytListening = false;
function listenYoutube() {
  if (ytListening) return;
  ytListening = true;
  addEventListener('message', (e) => {
    let host = '';
    try { host = new URL(e.origin).hostname; } catch { return; }
    if (!/youtube(-nocookie)?\.com$/.test(host)) return;
    let d;
    try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
    const it = S.items.find((x) => { const f = ytFrame(x); return f && f.contentWindow === e.source; });
    if (!it || !d) return;
    const f = ytFrame(it);
    const state = d.event === 'onStateChange' ? d.info : d.event === 'infoDelivery' && d.info ? d.info.playerState : undefined;
    if (state === 1) f.classList.add('on');
    if (d.event === 'onError') {
      // Этот ролик встраивать нельзя — пробуем следующий, а если их нет — остаются скриншоты
      it.youtube.shift();
      stopYoutube(it, true);
      if (S.items[S.active] === it) startMedia(it);
      else paintActions(it);
    }
  });
}

function startYoutube(it, media) {
  listenYoutube();
  let f = ytFrame(it);
  if (f) {
    ytCmd(f, 'playVideo');
    ytCmd(f, S.muted || !canUnmute() ? 'mute' : 'unMute');
    paintUnmute(it);
    return;
  }
  const id = it.youtube[0];
  // Без звука запуск разрешён всегда; звук включаем командой, если человек уже нажимал на страницу
  const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&mute=1&controls=0&playsinline=1&loop=1&playlist=${encodeURIComponent(id)}&rel=0&modestbranding=1&iv_load_policy=3&disablekb=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
  f = h('iframe', { class: 'feed-yt', 'data-muted': '1', src, title: `Трейлер: ${it.r.title}`, allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin', loading: 'eager' });
  f.addEventListener('load', () => {
    // Просим плеер присылать события; ему нужна секунда, чтобы начать слушать команды
    f.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: `yt${it.r.rawgId}`, channel: 'widget' }), '*');
    for (const ms of [300, 1200]) setTimeout(() => {
      ytCmd(f, 'playVideo');
      if (!S.muted && canUnmute()) ytCmd(f, 'unMute');
      paintActions(it);
      paintUnmute(it);
    }, ms);
    // Если плеер молчит, но загрузился — всё равно показываем через пару секунд
    setTimeout(() => { if (f.isConnected) f.classList.add('on'); }, 3500);
  });
  // Прозрачный слой поверх плеера: нажатие включает и выключает звук, а свайп листает ленту
  const shield = h('div', { class: 'feed-yt-shield', onclick: () => { if (Date.now() - S.unmutedAt > 500) toggleSound(); } });
  media.append(f, shield);
  media.classList.add('has-yt');
  paintActions(it);
  paintUnmute(it);
}

function stopYoutube(it, unload) {
  const f = ytFrame(it);
  if (!f) return;
  if (unload) {
    f.remove();
    const sh = it.page.querySelector('.feed-yt-shield');
    if (sh) sh.remove();
    it.page.querySelector('.feed-media').classList.remove('has-yt');
  } else {
    ytCmd(f, 'pauseVideo');
  }
}

function stopMedia(it, unload = false) {
  if (!it.page) return;
  stopYoutube(it, unload);
  delete it.page.dataset.playing;
  const v = it.page.querySelector('video');
  if (v) {
    v.pause();
    if (unload) {
      if (v._hls) { v._hls.destroy(); v._hls = null; }
      v.removeAttribute('src'); v.load(); v.remove();
      it.srcIdx = 0;
    }
  }
}

function stopAllMedia() {
  clearInterval(S.slideTimer);
  for (const it of S.items) stopMedia(it, true);
}
