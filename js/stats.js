// Экран статистики: цифры и простые графики без сторонних библиотек.

import { h, plural, ratingText, starsText } from './util.js';
import { STATUSES } from './store.js';
import { analyze, wishInfo } from './profile.js';
import { faceSvg, DESIRE } from './desire.js';

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
const games = (n) => `${n} ${plural(n, ['игра', 'игры', 'игр'])}`;

const finYear = (g) => (g.finishedAt ? Number(g.finishedAt.slice(0, 4)) : null);

export function renderStats(root, list, { year, onYear, onOpen, cover, profile, actions }) {
  const lib = list.filter((g) => STATUSES[g.status] && STATUSES[g.status].group === 'library');
  const years = [...new Set(lib.map(finYear).filter(Boolean))].sort((a, b) => b - a);
  if (year && !years.includes(Number(year))) year = '';

  const head = h('div', { class: 'view-head' },
    h('h1', {}, 'Статистика'),
    years.length
      ? h('select', { class: 'select', 'aria-label': 'Период', onchange: (e) => onYear(e.target.value) },
          h('option', { value: '' }, 'За всё время'),
          years.map((y) => h('option', { value: String(y), selected: String(y) === String(year) }, `${y} год`)))
      : null);

  if (!list.length) {
    root.replaceChildren(head, h('div', { class: 'empty' },
      h('div', { class: 'empty-title' }, 'Здесь появятся цифры'),
      h('p', {}, 'Добавьте несколько игр — и тут будет видно, сколько вы прошли по годам, на каких платформах и как оцениваете игры.')));
    return;
  }

  const period = year ? lib.filter((g) => finYear(g) === Number(year)) : lib;
  const completed = period.filter((g) => g.status === 'completed');
  const rated = period.filter((g) => g.rating);
  const hours = period.reduce((s, g) => s + (Number(g.hours) || 0), 0);
  const avg = rated.length ? rated.reduce((s, g) => s + g.rating, 0) / rated.length : 0;
  const count = (st) => list.filter((g) => g.status === st).length;

  const started = year ? list.filter((g) => (g.startedAt || '').startsWith(String(year))).length : 0;
  const dropped = period.filter((g) => g.status === 'dropped').length;
  const tiles = h('div', { class: 'tiles' },
    h('div', { class: 'tile hero' },
      h('div', { class: 'tile-num' }, completed.length),
      h('div', { class: 'tile-label' }, year ? `${plural(completed.length, ['игра пройдена', 'игры пройдено', 'игр пройдено'])} в ${year} году` : `${plural(completed.length, ['игра пройдена', 'игры пройдено', 'игр пройдено'])} всего`)),
    year ? tile(started, plural(started, ['игру начал', 'игры начал', 'игр начал'])) : tile(count('playing'), 'играю сейчас'),
    tile(dropped, plural(dropped, ['брошена', 'брошено', 'брошено'])),
    tile(hours ? Math.round(hours).toLocaleString('ru-RU') : '—', hours ? plural(Math.round(hours), ['час в играх', 'часа в играх', 'часов в играх']) : 'часов не указано'),
    tile(avg ? (avg / 2).toFixed(1).replace('.', ',') : '—', avg ? 'средняя оценка из 5' : 'оценок пока нет'),
    tile(count('backlog'), 'в бэклоге', '#/backlog'),
    tile(count('wishlist'), 'в вишлисте', '#/wishlist'));

  const panels = [];

  // Пройдено по годам (или по месяцам выбранного года)
  if (!year) {
    const byYear = new Map();
    for (const g of lib) if (g.status === 'completed' && finYear(g)) byYear.set(finYear(g), (byYear.get(finYear(g)) || 0) + 1);
    const noDate = lib.filter((g) => g.status === 'completed' && !g.finishedAt).length;
    if (byYear.size) {
      const ys = [...byYear.keys()];
      const from = Math.max(Math.min(...ys), Math.max(...ys) - 14);
      const to = Math.max(...ys);
      const short = to - from + 1 > 8;
      const data = [];
      for (let y = from; y <= to; y++) {
        const v = byYear.get(y) || 0;
        data.push({ label: short ? `’${String(y).slice(2)}` : String(y), value: v, tip: `${y} год: ${games(v)}` });
      }
      panels.push(panel('Пройдено по годам', columns(data),
        noDate ? h('p', { class: 'panel-note' }, `Ещё ${games(noDate)} без даты прохождения. Дата ставится сама, когда отмечаете игру из «Играю» пройденной.`) : null));
    } else if (noDate) {
      panels.push(panel('Пройдено по годам', h('p', { class: 'panel-note' }, 'График появится, когда вы отметите пройденной игру, в которую играете: дата прохождения ставится сама.')));
    }
  } else {
    const byMonth = Array(12).fill(0);
    for (const g of completed) byMonth[Number(g.finishedAt.slice(5, 7)) - 1]++;
    panels.push(panel(`Пройдено в ${year} году по месяцам`,
      columns(byMonth.map((v, i) => ({ label: MONTHS[i], value: v, tip: `В ${MONTHS_FULL[i]}: ${games(v)}` })))));
  }

  // Платформы
  const plat = tally(completed, (g) => [g.platform || 'Не указана']);
  if (plat.length) panels.push(panel('Пройдено по платформам', bars(top(plat, 8), (l, v) => `${l}: ${games(v)}`)));

  // Жанры
  const genre = tally(completed, (g) => (g.genres && g.genres.length ? g.genres : []));
  if (genre.length) panels.push(panel('Любимые жанры', bars(top(genre, 8), (l, v) => `${l}: ${games(v)}`),
    h('p', { class: 'panel-note' }, 'Среди пройденных. У игры может быть несколько жанров.')));

  // Оценки
  if (rated.length) {
    const dist = Array(10).fill(0);
    for (const g of rated) dist[g.rating - 1]++;
    panels.push(panel('Как вы оцениваете игры', columns(dist.map((v, i) => ({
      label: ratingText(i + 1), value: v, tip: `${starsText(i + 1)} (${ratingText(i + 1)}): ${games(v)}`,
    })), { compact: true })));
  }


  // Лучшие — только пройденные до конца
  const best = rated.filter((g) => g.status === 'completed').sort((a, b) => b.rating - a.rating || (b.finishedAt || '').localeCompare(a.finishedAt || '')).slice(0, 5);
  if (best.length) {
    panels.push(panel(year ? `Лучшие игры ${year} года` : 'Лучшие игры', h('ol', { class: 'best' },
      best.map((g) => h('li', {},
        h('button', { type: 'button', class: 'best-row', onclick: () => onOpen(g.id) },
          h('span', { class: 'best-cover' }, cover(g, 120)),
          h('span', { class: 'best-title' }, g.title),
          h('span', { class: 'stars-mini' }, starsText(g.rating))))))));
  }

  // Вишлист
  if (!year && count('wishlist')) {
    const r = analyze(list);
    const w = r.wish || wishInfo(list);
    const wishGames = list.filter((g) => g.status === 'wishlist');
    const fitScore = new Map(w.fits.map((x) => [x.g.id, x]));
    const warn = new Map(w.warns.map((x) => [x.g.id, x]));
    const order = [...wishGames].sort((a, b) => (b.desire || 0) - (a.desire || 0) || (fitScore.has(b.id) ? 1 : 0) - (fitScore.has(a.id) ? 1 : 0) || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 6);
    const facts = [`${games(w.count)} ждут покупки`];
    if (w.upcoming) facts.push(`${w.upcoming} ещё не ${plural(w.upcoming, ['вышла', 'вышли', 'вышли'])}`);
    if (w.backlog) facts.push(`и ещё ${games(w.backlog)} в бэклоге`);
    panels.push(panel('Вишлист',
      h('p', { class: 'panel-note wish-facts' }, `${facts.join(', ')}.`),
      w.genres.length && w.genres[0][1] >= 2 ? bars(top(w.genres, 5), (l, v) => `${l}: ${games(v)} в вишлисте`) : null,
      h('ol', { class: 'best wish-list' },
        order.map((g) => h('li', {},
          h('button', { type: 'button', class: 'best-row', onclick: () => onOpen(g.id) },
            h('span', { class: 'best-cover' }, cover(g, 120)),
            h('span', { class: 'best-title' }, g.title),
            g.desire ? h('span', { class: 'wish-face', title: DESIRE[g.desire].label, html: faceSvg(g.desire, 22) }) : null,
            fitScore.has(g.id) ? h('span', { class: 'wish-mark good', title: `Под ваш вкус: ${fitScore.get(g.id).pros.slice(0, 3).join(', ')}` }, 'по вкусу')
              : warn.has(g.id) ? h('span', { class: 'wish-mark bad', title: `Настораживает: ${warn.get(g.id).cons.slice(0, 2).join(', ')}` }, 'под вопросом')
              : (g.year ? h('span', { class: 'muted small' }, String(g.year)) : null))))),
      wishGames.length > order.length ? h('a', { class: 'link-btn small', href: '#/wishlist' }, `Весь вишлист (${wishGames.length}) →`) : null));
  }

  if (!panels.length) {
    panels.push(h('div', { class: 'empty' }, h('p', {}, 'Отметьте игры как пройденные, поставьте оценки и даты — графики появятся здесь.')));
  }

  if (actions) {
    const sel = head.querySelector('select');
    head.append(h('div', { class: 'head-right' }, sel, actions));
  }
  root.replaceChildren(...[head, !year && profile ? profile : null, tiles, h('div', { class: 'panels' }, panels)].filter(Boolean));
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
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru'));
}

function top(entries, n) {
  if (entries.length <= n) return entries;
  const rest = entries.slice(n - 1).reduce((s, e) => s + e[1], 0);
  return [...entries.slice(0, n - 1), ['Другие', rest]];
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
