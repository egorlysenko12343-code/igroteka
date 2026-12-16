// Отчёт: игровой профиль и статистика одним файлом — PDF или Word.
// Библиотеки (pdfmake и docx) загружаются только при первом отчёте.

import { plural, ratingText, loadScript, todayISO, fmtDate } from './util.js';
import { STATUSES } from './store.js';
import { analyze, wishInfo, evidence, habits, mostWanted, TYPE_NAMES } from './profile.js';
import { faceSvg, DESIRE } from './desire.js';
import { presetSvg } from './avatars.js';
import { favTop } from './favorites.js';

const games = (n) => `${n} ${plural(n, ['игра', 'игры', 'игр'])}`;
const r5 = (r10) => `${ratingText(r10)}/5`;
// В шрифте PDF нет звёздочки: «4,4★» → «4,4/5»
const plainStars = (s) => String(s).replace(/(\d+(?:,\d+)?)★/g, '$1/5').replace(/★/g, '');
const finYear = (g) => (g.finishedAt ? Number(g.finishedAt.slice(0, 4)) : null);

const INK = '#1d2330';
const INK2 = '#5b6475';
const GRID = '#e3e6ec';
const ACCENT = '#d63d7f';
const SOFT = '#f3f4f7';

const GROUPS = [['completed', 'Пройдено'], ['played', 'Играл'], ['playing', 'Играю сейчас'], ['shelved', 'Отложено'], ['dropped', 'Брошено'], ['backlog', 'Бэклог — хочу пройти'], ['wishlist', 'Вишлист — хочу купить']];

// ---------- Данные отчёта (общие для PDF и Word) ----------

export async function buildModel(list, me) {
  const r = analyze(list);
  const w = r.wish || wishInfo(list);
  const lib = list.filter((g) => STATUSES[g.status] && STATUSES[g.status].group === 'library');
  const count = (st) => list.filter((g) => g.status === st).length;
  const completed = lib.filter((g) => g.status === 'completed');
  const rated = lib.filter((g) => g.rating);
  const avg = rated.length ? rated.reduce((s, g) => s + g.rating, 0) / rated.length : 0;

  const model = {
    name: me.nickname || '',
    date: fmtDate(todayISO(), { day: 'numeric', month: 'long', year: 'numeric' }),
    avatar: await avatarPng(me.avatar),
    total: list.length,
    tiles: [
      ['Пройдено', String(completed.length)],
      ['Играю сейчас', String(count('playing'))],
      ['Брошено', String(count('dropped'))],
      ['В библиотеке', String(lib.length)],
      ['Средняя оценка', avg ? `${(avg / 2).toFixed(1).replace('.', ',')}/5` : '—'],
      ['В бэклоге', String(count('backlog'))],
      ['В вишлисте', String(count('wishlist'))],
    ],
    profile: null,
    wish: null,
    charts: [],
    favs: null,
    groups: [],
  };

  if (r.enough) {
    model.profile = {
      type: null, // тип уже назван в первом абзаце
      summary: r.summaryParts.map(plainStars),
      likes: r.likes.map((f) => [f.label, plainStars(evidence(f))]),
      dislikes: r.dislikes.map((f) => [f.label, plainStars(evidence(f))]),
      habits: habits(r).map(([k, v]) => [k, plainStars(v)]),
    };
  } else {
    model.profileNote = 'Портрет игрока появится, когда в списке будет хотя бы 5 сыгранных игр с жанрами — со статусами «Прошёл», «Играл», «Отложил» или «Бросил».';
  }

  if (w.count || w.backlog) {
    const facts = [];
    const topG = w.genres.filter(([, n]) => n >= 2).slice(0, 3).map(([gn]) => gn.toLowerCase());
    if (w.count) facts.push(`В вишлисте ${games(w.count)}${topG.length ? ` — больше всего там ${topG.join(', ')}` : ''}.`);
    if (w.upcoming) facts.push(`${w.upcoming} из них ещё не ${plural(w.upcoming, ['вышла', 'вышли', 'вышли'])}.`);
    if (w.backlog) facts.push(`В бэклоге ${games(w.backlog)}.`);
    model.wish = {
      text: facts.join(' '),
      fits: w.fits.map((x) => [x.g.title, `${x.g.status === 'wishlist' ? 'вишлист' : 'бэклог'} · есть ${x.pros.slice(0, 3).join(', ')}`]),
      warns: w.warns.map((x) => [x.g.title, `${x.g.status === 'wishlist' ? 'вишлист' : 'бэклог'} · есть ${x.cons.slice(0, 2).join(', ')}`]),
    };
  }

  // Самые желанные игры из вишлиста (первые пять)
  const wanted = mostWanted(list, r, 5);
  if (wanted.length) {
    const faces = {};
    for (const x of wanted) if (!faces[x.g.desire]) faces[x.g.desire] = await svgPng(faceSvg(x.g.desire, 96), 96);
    model.wanted = wanted.map((x) => ({
      title: x.g.title,
      face: faces[x.g.desire],
      label: DESIRE[x.g.desire].label,
      why: x.pros.length ? `под ваш вкус: ${x.pros.slice(0, 3).join(', ')}` : '',
    }));
  }

  // Графики
  const byYear = new Map();
  for (const g of completed) if (finYear(g)) byYear.set(finYear(g), (byYear.get(finYear(g)) || 0) + 1);
  if (byYear.size) {
    const ys = [...byYear.keys()];
    const to = Math.max(...ys);
    const from = Math.max(Math.min(...ys), to - 14);
    const data = [];
    for (let y = from; y <= to; y++) data.push([to - from + 1 > 8 ? `’${String(y).slice(2)}` : String(y), byYear.get(y) || 0]);
    model.charts.push({ title: 'Пройдено по годам', ...columnChart(data) });
  }
  const genre = tally(completed, (g) => g.genres || []);
  if (genre.length) model.charts.push({ title: 'Жанры пройденных игр', ...barChart(top(genre, 8)) });
  const plat = tally(completed, (g) => [g.platform || 'Не указана']);
  if (plat.length) model.charts.push({ title: 'Платформы', ...barChart(top(plat, 6)) });
  if (rated.length) {
    const dist = Array(10).fill(0);
    for (const g of rated) dist[g.rating - 1]++;
    model.charts.push({ title: 'Как вы оцениваете игры', ...columnChart(dist.map((v, i) => [ratingText(i + 1), v])) });
  }
  if (w.genres.length && w.genres[0][1] >= 2) model.charts.push({ title: 'Что лежит в вишлисте', ...barChart(top(w.genres, 6)) });

  // Любимые игры: топ-5 в том порядке, который выбрал человек, и остальные с сердечком
  const ft = favTop(lib);
  const row = (g) => [g.title, g.rating ? r5(g.rating) : '', g.year ? String(g.year) : ''];
  model.favs = ft.empty ? null : {
    auto: !ft.manual,
    top: ft.slots.map((g, i) => (g ? [i + 1, ...row(g)] : null)).filter(Boolean),
    rest: ft.rest.map(row),
  };

  const byTitle = (a, b) => a.title.localeCompare(b.title, 'ru');
  for (const [st, title] of GROUPS) {
    const gs = list.filter((g) => g.status === st).sort(byTitle);
    if (!gs.length) continue;
    model.groups.push({
      title: `${title} (${gs.length})`,
      rows: gs.map((g) => [
        g.title,
        g.year ? String(g.year) : '',
        g.platform || '',
        g.rating ? r5(g.rating) : '',
        g.finishedAt ? fmtDate(g.finishedAt, { day: 'numeric', month: 'short', year: 'numeric' }) : '',
      ]),
    });
  }
  return model;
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

// ---------- Картинки графиков (рисуем на холсте) ----------

const S = 2; // чёткость
function canvas(w, hgt) {
  const c = document.createElement('canvas');
  c.width = w * S; c.height = hgt * S;
  const ctx = c.getContext('2d');
  ctx.scale(S, S);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, hgt);
  ctx.textBaseline = 'middle';
  return { c, ctx };
}
const FONT = (px, weight = 400) => `${weight} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;

function roundedBar(ctx, x, y, w, hgt, r, side) {
  r = Math.min(r, w / 2, hgt / 2);
  ctx.beginPath();
  if (side === 'top') {
    ctx.moveTo(x, y + hgt); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + hgt);
  } else {
    ctx.moveTo(x, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + hgt - r); ctx.quadraticCurveTo(x + w, y + hgt, x + w - r, y + hgt); ctx.lineTo(x, y + hgt);
  }
  ctx.closePath();
  ctx.fill();
}

// Столбики: подписи снизу, число над столбиком
export function columnChart(data) {
  const W = 760; const H = 260;
  const { c, ctx } = canvas(W, H);
  const padT = 26; const padB = 34; const padX = 8;
  const max = Math.max(1, ...data.map((d) => d[1]));
  const slot = (W - padX * 2) / data.length;
  const bw = Math.min(46, slot * 0.62);
  const base = H - padB;
  ctx.strokeStyle = GRID; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padX, base + 0.5); ctx.lineTo(W - padX, base + 0.5); ctx.stroke();
  data.forEach(([label, v], i) => {
    const cx = padX + slot * i + slot / 2;
    const hgt = v ? Math.max(3, ((base - padT) * v) / max) : 0;
    if (v) {
      ctx.fillStyle = ACCENT;
      roundedBar(ctx, cx - bw / 2, base - hgt, bw, hgt, 4, 'top');
      ctx.fillStyle = INK; ctx.font = FONT(13, 600); ctx.textAlign = 'center';
      ctx.fillText(String(v), cx, base - hgt - 11);
    }
    ctx.fillStyle = INK2; ctx.font = FONT(12.5); ctx.textAlign = 'center';
    ctx.fillText(label, cx, base + 17);
  });
  return { png: c.toDataURL('image/png'), w: W, h: H };
}

// Полоски: подпись слева, число у конца полоски
export function barChart(entries) {
  const W = 760; const row = 30;
  const H = entries.length * row + 8;
  const { c, ctx } = canvas(W, H);
  ctx.font = FONT(13);
  const labelW = Math.min(240, Math.max(...entries.map(([l]) => ctx.measureText(l).width)) + 14);
  const trackW = W - labelW - 50;
  const max = Math.max(1, ...entries.map((e) => e[1]));
  entries.forEach(([label, v], i) => {
    const y = 4 + i * row + row / 2;
    ctx.fillStyle = INK; ctx.font = FONT(13); ctx.textAlign = 'left';
    let text = label;
    while (ctx.measureText(text).width > labelW - 14 && text.length > 3) text = `${text.slice(0, -2)}…`;
    ctx.fillText(text, 0, y);
    const bw = Math.max(4, (trackW * v) / max);
    ctx.fillStyle = ACCENT;
    roundedBar(ctx, labelW, y - 8, bw, 16, 4, 'right');
    ctx.fillStyle = INK; ctx.font = FONT(13, 600);
    ctx.fillText(String(v), labelW + bw + 8, y);
  });
  return { png: c.toDataURL('image/png'), w: W, h: H };
}

// Картинка SVG → PNG
async function svgPng(svg, size) {
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(img, 0, 0, size, size);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

// Аватарка → круглая картинка PNG (или null, если картинку не взять)
async function avatarPng(avatar) {
  if (!avatar) return null;
  let src = avatar;
  if (avatar.startsWith('preset:')) src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(presetSvg(avatar.slice(7), 192).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '))}`;
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      if (src.startsWith('https://')) i.crossOrigin = 'anonymous';
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = src;
    });
    const c = document.createElement('canvas');
    c.width = c.height = 192;
    const ctx = c.getContext('2d');
    ctx.beginPath(); ctx.arc(96, 96, 96, 0, Math.PI * 2); ctx.clip();
    const s = Math.min(img.naturalWidth || 192, img.naturalHeight || 192);
    ctx.drawImage(img, ((img.naturalWidth || 192) - s) / 2, ((img.naturalHeight || 192) - s) / 2, s, s, 0, 0, 192, 192);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

// ---------- PDF ----------

export async function makePdf(model) {
  await loadScript('./vendor/pdfmake.min.js');
  await loadScript('./vendor/vfs_fonts.js');
  const content = [];
  const head = [];
  if (model.avatar) head.push({ image: model.avatar, width: 52, height: 52 });
  head.push({ stack: [
    { text: model.name ? `Игровой профиль: ${model.name}` : 'Игровой профиль', style: 'h1' },
    { text: `Игротека · ${model.date} · ${games(model.total)} в списке`, style: 'muted' },
  ], width: '*' });
  content.push({ columns: head, columnGap: 14, margin: [0, 0, 0, 16] });

  // Плитки с цифрами
  const cells = model.tiles.map(([label, value], i) => ({
    stack: [{ text: value, style: i === 0 ? 'heroNum' : 'tileNum' }, { text: label, style: 'tileLabel' }],
    fillColor: SOFT, margin: [8, 8, 8, 8],
  }));
  content.push({
    table: { widths: Array(4).fill('*'), body: [cells.slice(0, 4), [...cells.slice(4), { text: '', fillColor: '#fff' }]] },
    layout: { hLineWidth: () => 3, vLineWidth: () => 3, hLineColor: () => '#fff', vLineColor: () => '#fff', paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 },
    margin: [-3, 0, -3, 14],
  });

  content.push({ text: 'Портрет игрока', style: 'h2' });
  if (model.profile) {
    const p = model.profile;
    if (p.type) content.push({ text: p.type, style: 'type' });
    content.push(...p.summary.map((t) => ({ text: t, style: 'lead', margin: [0, 0, 0, 6] })));
    const list = (title, items, color) => ({ stack: [
      { text: title, style: 'h3', color },
      items.length
        ? { table: { widths: ['*', 'auto'], body: items.map(([a, b]) => [{ text: a, bold: true }, { text: b, style: 'small', alignment: 'right' }]) }, layout: 'lightHorizontalLines' }
        : { text: 'Пока не видно.', style: 'muted' },
    ] });
    content.push({ columns: [list('Что вы цените', p.likes, '#0a8a20'), list('Что отталкивает', p.dislikes, '#c2410c')], columnGap: 20, margin: [0, 6, 0, 10] });
    if (p.habits.length) {
      content.push({ text: 'Привычки', style: 'h3' });
      content.push({ table: { widths: [110, '*'], body: p.habits.map(([k, v]) => [{ text: k, style: 'muted' }, { text: v }]) }, layout: 'noBorders', margin: [0, 0, 0, 8] });
    }
  } else {
    content.push({ text: model.profileNote, style: 'muted', margin: [0, 0, 0, 8] });
  }

  if (model.favs) {
    const f = model.favs;
    content.push({ text: 'Любимые игры', style: 'h2' });
    if (f.auto) content.push({ text: 'Места расставлены автоматически: пройденные игры с сердечком и лучшими оценками.', style: 'muted', margin: [0, 0, 0, 6] });
    content.push({
      table: {
        widths: [30, '*', 46, 34],
        body: f.top.map(([n, t, r, y]) => [
          { text: String(n), fontSize: 18, bold: true, color: n === 1 ? '#d18a00' : ACCENT, alignment: 'center' },
          { text: t, fontSize: 13, bold: true, margin: [0, 3, 0, 0] },
          { text: r, bold: true, margin: [0, 4, 0, 0] },
          { text: y, style: 'muted', margin: [0, 4, 0, 0] },
        ]),
      },
      layout: { hLineWidth: () => 0, vLineWidth: () => 0, fillColor: (i) => (f.top[i] && f.top[i][0] === 1 ? '#fff6dd' : SOFT), paddingTop: () => 6, paddingBottom: () => 6 },
      margin: [0, 0, 0, 8],
    });
    if (f.rest.length) {
      content.push({ text: 'Ещё с сердечком', style: 'h3' });
      content.push({ table: { widths: ['*', 46, 34], body: f.rest.map(([t, r, y]) => [t, { text: r, bold: true }, { text: y, style: 'muted' }]) }, layout: 'lightHorizontalLines', margin: [0, 0, 0, 10] });
    }
  }

  if (model.wanted) {
    content.push({ text: 'Самые желанные игры', style: 'h2' });
    content.push({
      table: {
        widths: [26, '*'],
        body: model.wanted.map((x, i) => [
          x.face ? { image: x.face, width: 22, height: 22, margin: [0, 2, 0, 0] } : { text: `${i + 1}.` },
          { stack: [{ text: x.title, bold: true }, { text: [x.label, x.why ? `  ·  ${x.why}` : ''].join(''), style: 'small' }] },
        ]),
      },
      layout: 'lightHorizontalLines',
      margin: [0, 0, 0, 10],
    });
  }

  if (model.wish) {
    content.push({ text: 'Вишлист и бэклог', style: 'h2' });
    content.push({ text: model.wish.text, margin: [0, 0, 0, 6] });
    const wl = (title, items) => (items.length ? [{ text: title, style: 'h3' }, { ul: items.map(([a, b]) => ({ text: [{ text: a, bold: true }, { text: `  —  ${b}`, color: INK2 }] })), margin: [0, 0, 0, 6] }] : []);
    content.push(...wl('Скорее всего зайдут', model.wish.fits), ...wl('Могут не зайти', model.wish.warns));
  }

  if (model.charts.length) {
    content.push({ text: 'Статистика', style: 'h2' });
    for (const ch of model.charts) {
      const width = 500;
      content.push({ stack: [{ text: ch.title, style: 'h3' }, { image: ch.png, width, height: (width * ch.h) / ch.w }], unbreakable: true, margin: [0, 0, 0, 14] });
    }
  }

  if (model.groups.length) {
    content.push({ text: 'Все игры', style: 'h2', pageBreak: 'before' });
    for (const gr of model.groups) {
      content.push({ text: gr.title, style: 'h3' });
      content.push({
        table: {
          headerRows: 1,
          widths: ['*', 34, 100, 40, 76],
          body: [['Игра', 'Год', 'Платформа', 'Оценка', 'Дата'].map((t) => ({ text: t, style: 'th' })), ...gr.rows.map((row) => row.map((t, i) => ({ text: t, style: i ? 'td2' : 'td' })))],
        },
        layout: 'lightHorizontalLines',
        margin: [0, 0, 0, 12],
      });
    }
  }

  const dd = {
    info: { title: 'Игротека — игровой профиль', creator: 'Игротека' },
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 44],
    defaultStyle: { font: 'Roboto', fontSize: 10, color: INK, lineHeight: 1.25 },
    footer: (page, pages) => ({ text: `${page} / ${pages}`, alignment: 'center', fontSize: 8, color: INK2, margin: [0, 14, 0, 0] }),
    content,
    styles: {
      h1: { fontSize: 20, bold: true, margin: [0, 4, 0, 2] },
      h2: { fontSize: 15, bold: true, margin: [0, 10, 0, 8] },
      h3: { fontSize: 11, bold: true, margin: [0, 6, 0, 6], color: INK2 },
      type: { fontSize: 12, bold: true, color: ACCENT, margin: [0, 0, 0, 4] },
      lead: { fontSize: 11.5, lineHeight: 1.4 },
      muted: { color: INK2 },
      small: { fontSize: 9, color: INK2 },
      heroNum: { fontSize: 26, bold: true, color: ACCENT },
      tileNum: { fontSize: 18, bold: true },
      tileLabel: { fontSize: 9, color: INK2 },
      th: { bold: true, fontSize: 9, color: INK2 },
      td: { fontSize: 9.5 },
      td2: { fontSize: 9, color: INK2 },
    },
  };
  return window.pdfMake.createPdf(dd).getBlob();
}

// ---------- Word ----------

const b64ToBytes = (dataUrl) => {
  const bin = atob(dataUrl.split(',')[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export async function makeDocx(model) {
  await loadScript('./vendor/docx.js');
  const D = window.docx;
  const hx = (c) => c.replace('#', '');
  const P = (text, opts = {}) => new D.Paragraph({ spacing: { after: opts.after ?? 120 }, alignment: opts.align, children: [new D.TextRun({ text, bold: opts.bold, color: opts.color && hx(opts.color), size: opts.size })] });
  const H = (text, level) => new D.Paragraph({ heading: level, spacing: { before: 240, after: 120 }, children: [new D.TextRun({ text })] });
  const img = (dataUrl, w, hgt) => new D.ImageRun({ type: 'png', data: b64ToBytes(dataUrl), transformation: { width: w, height: hgt } });
  const noBorders = { top: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }, left: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }, insideHorizontal: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }, insideVertical: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' } };
  const lines = { top: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: D.BorderStyle.SINGLE, size: 4, color: hx(GRID) }, left: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' }, insideHorizontal: { style: D.BorderStyle.SINGLE, size: 4, color: hx(GRID) }, insideVertical: { style: D.BorderStyle.NONE, size: 0, color: 'FFFFFF' } };
  const cell = (text, o = {}) => new D.TableCell({
    shading: o.fill ? { fill: hx(o.fill), type: D.ShadingType.CLEAR, color: 'auto' } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    width: o.width ? { size: o.width, type: D.WidthType.DXA } : undefined,
    children: Array.isArray(text) ? text : [new D.Paragraph({ alignment: o.align, children: [new D.TextRun({ text: String(text), bold: o.bold, color: o.color && hx(o.color), size: o.size })] })],
  });
  const table = (rows, { borders = lines, widths } = {}) => new D.Table({
    width: { size: 100, type: D.WidthType.PERCENTAGE },
    columnWidths: widths,
    borders,
    rows: rows.map((r, i) => new D.TableRow({ tableHeader: i === 0 && r.header, children: r.cells || r })),
  });

  const ch = [];
  const title = model.name ? `Игровой профиль: ${model.name}` : 'Игровой профиль';
  ch.push(new D.Paragraph({ heading: D.HeadingLevel.TITLE, spacing: { after: 80 }, children: [
    ...(model.avatar ? [img(model.avatar, 56, 56), new D.TextRun({ text: '  ' })] : []),
    new D.TextRun({ text: title }),
  ] }));
  ch.push(P(`Игротека · ${model.date} · ${games(model.total)} в списке`, { color: INK2, after: 240 }));

  const tileCell = ([label, value], i) => cell([
    new D.Paragraph({ children: [new D.TextRun({ text: value, bold: true, size: i === 0 ? 44 : 32, color: i === 0 ? hx(ACCENT) : hx(INK) })] }),
    new D.Paragraph({ children: [new D.TextRun({ text: label, size: 18, color: hx(INK2) })] }),
  ], { fill: SOFT });
  const t = model.tiles.map(tileCell);
  ch.push(table([t.slice(0, 4), [...t.slice(4), cell('')]], { borders: { ...noBorders, insideHorizontal: { style: D.BorderStyle.SINGLE, size: 24, color: 'FFFFFF' }, insideVertical: { style: D.BorderStyle.SINGLE, size: 24, color: 'FFFFFF' } } }));

  ch.push(H('Портрет игрока', D.HeadingLevel.HEADING_1));
  if (model.profile) {
    const p = model.profile;
    if (p.type) ch.push(P(p.type, { bold: true, color: ACCENT }));
    for (const t of p.summary) ch.push(P(t, { size: 24, after: 140 }));
    const pairList = (head, items) => {
      ch.push(H(head, D.HeadingLevel.HEADING_2));
      if (!items.length) { ch.push(P('Пока не видно.', { color: INK2 })); return; }
      ch.push(table(items.map(([a, b]) => [cell(a, { bold: true }), cell(b, { color: INK2, align: D.AlignmentType.RIGHT, size: 18 })])));
    };
    pairList('Что вы цените', p.likes);
    pairList('Что отталкивает', p.dislikes);
    if (p.habits.length) {
      ch.push(H('Привычки', D.HeadingLevel.HEADING_2));
      ch.push(table(p.habits.map(([k, v]) => [cell(k, { color: INK2, width: 2200 }), cell(v)]), { borders: noBorders, widths: [2200, 7000] }));
    }
  } else {
    ch.push(P(model.profileNote, { color: INK2 }));
  }

  if (model.favs) {
    const f = model.favs;
    ch.push(H('Любимые игры', D.HeadingLevel.HEADING_1));
    if (f.auto) ch.push(P('Места расставлены автоматически: пройденные игры с сердечком и лучшими оценками.', { color: INK2 }));
    ch.push(table(f.top.map(([n, tt, r, y]) => [
      cell(String(n), { bold: true, size: 36, color: n === 1 ? '#d18a00' : ACCENT, width: 700, align: D.AlignmentType.CENTER, fill: n === 1 ? '#fff6dd' : SOFT }),
      cell(tt, { bold: true, size: 26, fill: n === 1 ? '#fff6dd' : SOFT }),
      cell(r, { bold: true, width: 1000, fill: n === 1 ? '#fff6dd' : SOFT }),
      cell(y, { color: INK2, width: 900, fill: n === 1 ? '#fff6dd' : SOFT }),
    ]), { widths: [700, 6600, 1000, 900], borders: { ...noBorders, insideHorizontal: { style: D.BorderStyle.SINGLE, size: 12, color: 'FFFFFF' } } }));
    if (f.rest.length) {
      ch.push(H('Ещё с сердечком', D.HeadingLevel.HEADING_2));
      ch.push(table(f.rest.map(([tt, r, y]) => [cell(tt), cell(r, { bold: true, width: 1000 }), cell(y, { color: INK2, width: 900 })]), { widths: [7300, 1000, 900] }));
    }
  }

  if (model.wanted) {
    ch.push(H('Самые желанные игры', D.HeadingLevel.HEADING_1));
    ch.push(table(model.wanted.map((x, i) => [
      cell(x.face ? [new D.Paragraph({ children: [img(x.face, 26, 26)] })] : `${i + 1}.`, { width: 700 }),
      cell([
        new D.Paragraph({ children: [new D.TextRun({ text: x.title, bold: true })] }),
        new D.Paragraph({ children: [new D.TextRun({ text: [x.label, x.why ? ` · ${x.why}` : ''].join(''), size: 18, color: hx(INK2) })] }),
      ]),
    ]), { widths: [700, 8500] }));
  }

  if (model.wish) {
    ch.push(H('Вишлист и бэклог', D.HeadingLevel.HEADING_1));
    ch.push(P(model.wish.text));
    const bullets = (head, items) => {
      if (!items.length) return;
      ch.push(H(head, D.HeadingLevel.HEADING_2));
      for (const [a, b] of items) ch.push(new D.Paragraph({ bullet: { level: 0 }, children: [new D.TextRun({ text: a, bold: true }), new D.TextRun({ text: ` — ${b}`, color: hx(INK2) })] }));
    };
    bullets('Скорее всего зайдут', model.wish.fits);
    bullets('Могут не зайти', model.wish.warns);
  }

  if (model.charts.length) {
    ch.push(H('Статистика', D.HeadingLevel.HEADING_1));
    for (const c of model.charts) {
      ch.push(H(c.title, D.HeadingLevel.HEADING_2));
      const width = 600;
      ch.push(new D.Paragraph({ spacing: { after: 200 }, children: [img(c.png, width, Math.round((width * c.h) / c.w))] }));
    }
  }

  if (model.groups.length) {
    ch.push(new D.Paragraph({ pageBreakBefore: true, heading: D.HeadingLevel.HEADING_1, spacing: { after: 120 }, children: [new D.TextRun({ text: 'Все игры' })] }));
    const widths = [4300, 700, 2100, 900, 1400];
    for (const gr of model.groups) {
      ch.push(H(gr.title, D.HeadingLevel.HEADING_2));
      const headerRow = { header: true, cells: ['Игра', 'Год', 'Платформа', 'Оценка', 'Дата'].map((x, i) => cell(x, { bold: true, color: INK2, size: 18, width: widths[i] })) };
      ch.push(table([headerRow, ...gr.rows.map((row) => row.map((x, i) => cell(x, { size: i ? 18 : 20, color: i ? INK2 : INK, width: widths[i] })))], { widths }));
    }
  }

  const doc = new D.Document({
    creator: 'Игротека',
    title: 'Игротека — игровой профиль',
    styles: {
      default: { document: { run: { font: 'Calibri', size: 21, color: hx(INK) } } },
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', run: { size: 40, bold: true, color: hx(INK) } },
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', run: { size: 30, bold: true, color: hx(INK) }, paragraph: { spacing: { before: 280, after: 120 } } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', run: { size: 22, bold: true, color: hx(INK2) }, paragraph: { spacing: { before: 200, after: 100 } } },
      ],
    },
    sections: [{ properties: { page: { margin: { top: 1000, bottom: 1000, left: 1100, right: 1100 } } }, children: ch }],
  });
  return D.Packer.toBlob(doc);
}

export function reportName(ext) {
  return `igroteka-report-${todayISO()}.${ext}`;
}
