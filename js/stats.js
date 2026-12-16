// Экран статистики: цифры и простые графики без сторонних библиотек.

import { h, plural, ratingText, starsText, ICONS } from './util.js';
import { STATUSES } from './store.js';
import { analyze, wishInfo } from './profile.js';
import { faceSvg, DESIRE } from './desire.js';
import { favTop, TOP_SIZE } from './favorites.js';

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
const games = (n) => `${n} ${plural(n, ['игра', 'игры', 'игр'])}`;

const finYear = (g) => (g.finishedAt ? Number(g.finishedAt.slice(0, 4)) : null);

export function renderStats(root, list, { year, onYear, onOpen, cover, profile, actions, favs }) {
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
    tile(period.length, year ? plural(period.length, ['игра за год', 'игры за год', 'игр за год']) : plural(period.length, ['игра в библиотеке', 'игры в библиотеке', 'игр в библиотеке']), year ? null : '#/library'),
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


  // Любимые игры: топ-5 крупно, места расставляет сам человек
  if (!year && favs) {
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
            h('button', { type: 'button', class: 'fav-hit', onclick: () => favs.pick(rank, ids), 'aria-label': `Выбрать игру на ${rank} место` },
              h('span', { class: 'fav-cover fav-empty' }, h('span', { class: 'fav-rank' }, String(rank)), h('span', { class: 'fav-plus', html: ICONS.plus })),
              h('span', { class: 'fav-title muted' }, 'Выбрать игру')));
        }
        return h('li', { class: `fav-card rank-${rank}` },
          h('button', {
            type: 'button', class: 'fav-hit',
            onclick: () => (editing ? favs.pick(rank, ids) : onOpen(g.id)),
            'aria-label': editing ? `${rank} место: ${g.title}. Поставить другую игру` : `${rank} место: ${g.title}`,
          },
          h('span', { class: 'fav-cover' }, cover(g, 300), h('span', { class: 'fav-rank' }, String(rank))),
          h('span', { class: 'fav-title' }, g.title),
          g.rating ? h('span', { class: 'stars-mini' }, starsText(g.rating)) : h('span', { class: 'muted small' }, STATUSES[g.status].label)),
          editing ? h('div', { class: 'fav-tools' },
            h('button', { type: 'button', class: 'fav-tool', title: 'Выше', 'aria-label': `Поднять «${g.title}» на ${rank - 1} место`, disabled: rank === 1, html: ICONS.left, onclick: () => favs.move(ids, i, -1) }),
            h('button', { type: 'button', class: 'fav-tool', title: 'Ниже', 'aria-label': `Опустить «${g.title}» на ${rank + 1} место`, disabled: rank === TOP_SIZE, html: ICONS.right, onclick: () => favs.move(ids, i, 1) }),
            h('button', { type: 'button', class: 'fav-tool', title: 'Убрать из топа', 'aria-label': `Убрать «${g.title}» из топа`, html: ICONS.close, onclick: () => favs.remove(ids, i) })) : null);
      };
      const note = editing
        ? 'Нажмите на место, чтобы поставить туда игру. Стрелками игры меняются местами, крестик убирает игру из топа.'
        : !ft.manual
          ? 'Пока это пройденные игры с сердечком и лучшими оценками. Нажмите «Расставить», чтобы самому выбрать игры и места.'
          : null;
      panels.unshift(h('section', { class: 'panel wide fav-panel' + (editing ? ' editing' : '') },
        h('div', { class: 'panel-head' },
          h('h2', {}, 'Любимые игры'),
          h('button', { type: 'button', class: editing ? 'btn primary small' : 'btn ghost small', onclick: () => favs.toggle(ids, ft.manual) }, editing ? 'Готово' : 'Расставить')),
        note ? h('p', { class: 'panel-note fav-hint' }, note) : null,
        h('ol', { class: 'fav-top' }, slots.map(slot)),
        ft.rest.length && !editing ? h('div', { class: 'fav-rest' },
          h('h3', {}, 'Ещё с сердечком'),
          h('ol', { class: 'best' },
            ft.rest.map((g) => h('li', {},
              h('button', { type: 'button', class: 'best-row', onclick: () => onOpen(g.id) },
                h('span', { class: 'best-cover' }, cover(g, 120)),
                h('span', { class: 'best-title' }, g.title),
                g.rating ? h('span', { class: 'stars-mini' }, starsText(g.rating)) : null))))) : null));
    }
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
