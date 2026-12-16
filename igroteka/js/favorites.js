// Любимые игры: топ-5, где места расставляет сам человек (поле top: 1–5 у игры).
// Пока ничего не расставлено, топ собирается сам из пройденных: сначала с сердечком, потом с лучшей оценкой.

import { STATUSES } from './store.js';

export const TOP_SIZE = 5;

const inLibrary = (g) => STATUSES[g.status] && STATUSES[g.status].group === 'library';
const byLove = (a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0)
  || (b.rating || 0) - (a.rating || 0)
  || (a.status === 'completed' ? 0 : 1) - (b.status === 'completed' ? 0 : 1)
  || (b.updatedAt || 0) - (a.updatedAt || 0);

// { slots: [игра или null] × 5, manual: расставлено вручную, rest: остальные с сердечком, empty }
export function favTop(list) {
  const lib = list.filter(inLibrary);
  const manual = lib.some((g) => g.top);
  let slots;
  if (manual) {
    slots = Array.from({ length: TOP_SIZE }, (_, i) => lib.find((g) => g.top === i + 1) || null);
  } else {
    const pool = lib.filter((g) => g.status === 'completed' && (g.favorite || g.rating)).sort(byLove);
    slots = Array.from({ length: TOP_SIZE }, (_, i) => pool[i] || null);
  }
  const inTop = new Set(slots.filter(Boolean).map((g) => g.id));
  const rest = lib.filter((g) => g.favorite && !inTop.has(g.id)).sort(byLove);
  return { slots, manual, rest, empty: !slots.some(Boolean) };
}

// Кандидаты на место в топе: вся библиотека, сначала пройденные с сердечком и высокой оценкой
export function topCandidates(list) {
  return list.filter(inLibrary).sort(byLove);
}

// Новый порядок после выбора игры на место: если она уже в топе — меняется местами с той, что там стояла
export function placeInTop(ids, rank, id) {
  const next = ids.slice();
  const from = next.indexOf(id);
  if (from >= 0) next[from] = next[rank - 1];
  next[rank - 1] = id;
  return next;
}
