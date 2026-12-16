// Экран статистики: цифры и простые графики без сторонних библиотек.

import { h, plural, ratingText, starsText, ICONS } from './util.js';
import { STATUSES } from './store.js';
import { analyze, wishInfo } from './profile.js';
import { faceSvg, DESIRE } from './desire.js';
import { favTop, TOP_SIZE } from './favorites.js';

const games = (n) => `${n} ${plural(n, ['game', 'games'])}`;


export function renderStats(root, list, { onOpen, cover, profile, actions, favs }) {
  const lib = list.filter((g) => STATUSES[g.status] && STATUSES[g.status].group === 'library');
  const head = h('div', { class: 'view-head' }, h('h1', {}, 'Stats'));

  if (!list.length) {
    root.replaceChildren(head, h('div', { class: 'empty' },
      h('div', { class: 'empty-title' }, 'Your numbers will show up here'),
      h('p', {}, 'Add a few games and you’ll see how many you’ve finished, on which platforms, and how you rate them.')));
    return;
  }

  const period = lib;
  const completed = period.filter((g) => g.status === 'completed');
  const rated = period.filter((g) => g.rating);
  const avg = rated.length ? rated.reduce((s, g) => s + g.rating, 0) / rated.length : 0;
  const count = (st) => list.filter((g) => g.status === st).length;

  const dropped = period.filter((g) => g.status === 'dropped').length;
  const tiles = h('div', { class: 'tiles' },
    h('div', { class: 'tile hero' },
      h('div', { class: 'tile-num' }, completed.length),
      h('div', { class: 'tile-label' }, `${plural(completed.length, ['game completed', 'games completed'])} in total`)),
    tile(count('playing'), 'playing now'),
    tile(dropped, 'dropped'),
    tile(period.length, plural(period.length, ['game in library', 'games in library']), '#/library'),
    tile(avg ? (avg / 2).toFixed(1) : '—', avg ? 'average rating out of 5' : 'no ratings yet'),
    tile(count('backlog'), 'in backlog', '#/backlog'),
    tile(count('wishlist'), 'in wishlist', '#/wishlist'));

  const panels = [];

  // Платформы
  const plat = tally(completed, (g) => [g.platform || 'Not set']);
  if (plat.length) panels.push(panel('Completed by platform', bars(top(plat, 8), (l, v) => `${l}: ${games(v)}`)));

  // Жанры
  const genre = tally(completed, (g) => (g.genres && g.genres.length ? g.genres : []));
  if (genre.length) panels.push(panel('Favorite genres', bars(top(genre, 8), (l, v) => `${l}: ${games(v)}`),
    h('p', { class: 'panel-note' }, 'Among completed games. A game can have several genres.')));

  // Оценки
  if (rated.length) {
    const dist = Array(10).fill(0);
    for (const g of rated) dist[g.rating - 1]++;
    panels.push(panel('How you rate games', columns(dist.map((v, i) => ({
      label: ratingText(i + 1), value: v, tip: `${starsText(i + 1)} (${ratingText(i + 1)}): ${games(v)}`,
    })), { compact: true })));
  }


  // Любимые игры: топ-5 крупно, места расставляет сам человек
  if (favs) {
    const ft = favTop(list);
    const editing = favs.editing;
    if (!ft.empty || editing) {
      // В режиме «Расставить» показываем только то, что расставлено руками
      const slots = editing && !ft.manual ? Array(TOP_SIZE).fill(null) : ft.slots;
      const ids = slots.map((g) => (g ? g.id : null));
      const slot = (g, i) => {
        const rank = i + 1;
        if (!g) {
          return h('li', { class: `fav-card vacant rank-${rank}` },
            h('button', { type: 'button', class: 'fav-hit', onclick: () => favs.pick(rank, ids), 'aria-label': `Choose a game for #${rank}` },
              h('span', { class: 'fav-cover fav-empty' }, h('span', { class: 'fav-rank' }, String(rank)), h('span', { class: 'fav-plus', html: ICONS.plus })),
              h('span', { class: 'fav-title muted' }, 'Choose a game')));
        }
        return h('li', { class: `fav-card rank-${rank}` },
          h('button', {
            type: 'button', class: 'fav-hit',
            onclick: () => (editing ? favs.pick(rank, ids) : onOpen(g.id)),
            'aria-label': editing ? `#${rank}: ${g.title}. Put another game here` : `#${rank}: ${g.title}`,
          },
          h('span', { class: 'fav-cover' }, cover(g, 300), h('span', { class: 'fav-rank' }, String(rank))),
          h('span', { class: 'fav-title' }, g.title),
          g.rating ? h('span', { class: 'stars-mini' }, starsText(g.rating)) : h('span', { class: 'muted small' }, STATUSES[g.status].label)),
          editing ? h('div', { class: 'fav-tools' },
            h('button', { type: 'button', class: 'fav-tool', title: 'Up', 'aria-label': `Move “${g.title}” up to #${rank - 1}`, disabled: rank === 1, html: ICONS.left, onclick: () => favs.move(ids, i, -1) }),
            h('button', { type: 'button', class: 'fav-tool', title: 'Down', 'aria-label': `Move “${g.title}” down to #${rank + 1}`, disabled: rank === TOP_SIZE, html: ICONS.right, onclick: () => favs.move(ids, i, 1) }),
            h('button', { type: 'button', class: 'fav-tool', title: 'Remove from top', 'aria-label': `Remove “${g.title}” from top`, html: ICONS.close, onclick: () => favs.remove(ids, i) })) : null);
      };
      const note = editing
        ? 'Tap a spot to put a game there. Arrows swap places, the cross removes a game from the top.'
        : !ft.manual
          ? 'For now these are your completed games with a heart and the best ratings. Press “Arrange” to pick the games and their order yourself.'
          : null;
      panels.unshift(h('section', { class: 'panel wide fav-panel' + (editing ? ' editing' : '') },
        h('div', { class: 'panel-head' },
          h('h2', {}, 'Favorite games'),
          h('button', { type: 'button', class: editing ? 'btn primary small' : 'btn ghost small', onclick: () => favs.toggle(ids, ft.manual) }, editing ? 'Done' : 'Arrange')),
        note ? h('p', { class: 'panel-note fav-hint' }, note) : null,
        h('ol', { class: 'fav-top' }, slots.map(slot)),
        ft.rest.length && !editing ? h('div', { class: 'fav-rest' },
          h('h3', {}, 'Also hearted'),
          h('ol', { class: 'best' },
            ft.rest.map((g) => h('li', {},
              h('button', { type: 'button', class: 'best-row', onclick: () => onOpen(g.id) },
                h('span', { class: 'best-cover' }, cover(g, 120)),
                h('span', { class: 'best-title' }, g.title),
                g.rating ? h('span', { class: 'stars-mini' }, starsText(g.rating)) : null))))) : null));
    }
  }

  // Вишлист
  if (count('wishlist')) {
    const r = analyze(list);
    const w = r.wish || wishInfo(list);
    const wishGames = list.filter((g) => g.status === 'wishlist');
    const fitScore = new Map(w.fits.map((x) => [x.g.id, x]));
    const warn = new Map(w.warns.map((x) => [x.g.id, x]));
    const order = [...wishGames].sort((a, b) => (b.desire || 0) - (a.desire || 0) || (fitScore.has(b.id) ? 1 : 0) - (fitScore.has(a.id) ? 1 : 0) || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 6);
    const facts = [`${games(w.count)} waiting to be bought`];
    if (w.upcoming) facts.push(`${w.upcoming} not out yet`);
    if (w.backlog) facts.push(`plus ${games(w.backlog)} in the backlog`);
    panels.push(panel('Wishlist',
      h('p', { class: 'panel-note wish-facts' }, `${facts.join(', ')}.`),
      w.genres.length && w.genres[0][1] >= 2 ? bars(top(w.genres, 5), (l, v) => `${l}: ${games(v)} in wishlist`) : null,
      h('ol', { class: 'best wish-list' },
        order.map((g) => h('li', {},
          h('button', { type: 'button', class: 'best-row', onclick: () => onOpen(g.id) },
            h('span', { class: 'best-cover' }, cover(g, 120)),
            h('span', { class: 'best-title' }, g.title),
            g.desire ? h('span', { class: 'wish-face', title: DESIRE[g.desire].label, html: faceSvg(g.desire, 22) }) : null,
            fitScore.has(g.id) ? h('span', { class: 'wish-mark good', title: `Fits your taste: ${fitScore.get(g.id).pros.slice(0, 3).join(', ')}` }, 'your taste')
              : warn.has(g.id) ? h('span', { class: 'wish-mark bad', title: `Doubts: ${warn.get(g.id).cons.slice(0, 2).join(', ')}` }, 'not sure')
              : (g.year ? h('span', { class: 'muted small' }, String(g.year)) : null))))),
      wishGames.length > order.length ? h('a', { class: 'link-btn small', href: '#/wishlist' }, `Whole wishlist (${wishGames.length}) →`) : null));
  }

  if (!panels.length) {
    panels.push(h('div', { class: 'empty' }, h('p', {}, 'Mark games as completed and rate them — charts will show up here.')));
  }

  if (actions) {
    const sel = head.querySelector('select');
    head.append(h('div', { class: 'head-right' }, sel, actions));
  }
  root.replaceChildren(...[head, profile || null, tiles, h('div', { class: 'panels' }, panels)].filter(Boolean));
}

function tile(num, label, href) {
  return h(href ? 'a' : 'div', { class: 'tile' + (href ? ' tile-link' : ''), href }, h('div', { class: 'tile-num' }, num), h('div', { class: 'tile-label' }, label));
}

function panel(title, ...body) {
  return h('section', { class: 'panel' }, h('h2', {}, title), body);
}

function tally(list, keys) {
  const m = new Map();
  for (const g of list) for (const k of keys(g)) m.set(k, (m.get(k) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'));
}

function top(entries, n) {
  if (entries.length <= n) return entries;
  const rest = entries.slice(n - 1).reduce((s, e) => s + e[1], 0);
  return [...entries.slice(0, n - 1), ['Other', rest]];
}

// Вертикальные столбики: значение над столбиком, подпись снизу
function columns(data, { compact = false } = {}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return h('div', { class: 'cols' + (compact ? ' compact' : ''), role: 'list' },
    data.map((d) => h('div', { class: 'col', role: 'listitem', tabindex: '0', 'data-tip': d.tip, 'aria-label': d.tip },
      h('div', { class: 'col-plot' },
        d.value ? h('span', { class: 'col-val' }, d.value) : null,
        d.value ? h('div', { class: 'col-bar', style: { height: `${(d.value / max) * 100}%` } }) : null),
      h('div', { class: 'col-label' }, d.label))));
}

// Горизонтальные полоски: подпись слева, число у конца полоски
function bars(entries, tipText) {
  const max = Math.max(1, ...entries.map((e) => e[1]));
  return h('div', { class: 'bars', role: 'list' },
    entries.map(([label, v]) => h('div', { class: 'bar-row', role: 'listitem', tabindex: '0', 'data-tip': tipText(label, v), 'aria-label': tipText(label, v) },
      h('span', { class: 'bar-label' }, label),
      h('span', { class: 'bar-track' },
        h('span', { class: 'bar', style: { '--w': String(v / max) } }),
        h('span', { class: 'bar-val' }, v)))));
}
