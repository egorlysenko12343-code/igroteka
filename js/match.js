// Одна и та же игра в списке: по номеру в Steam, по номеру в RAWG или по названию.
// Нужна, чтобы одну игру нельзя было добавить дважды (вручную, из поиска, из ленты или из Steam).

export const normTitle = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[™®©]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
const noThe = (k) => k.replace(/^the(?=.)/, '');
// Название до подзаголовка: «Disco Elysium - The Final Cut» → «Disco Elysium»
const splitTitle = (s) => String(s || '').split(/\s*(?::|\s[-–—]\s)\s*/);

// Номера, которые прямо говорят «это разные игры»
function differs(a, b) {
  if (a.steamAppId && b.steamAppId && String(a.steamAppId) !== String(b.steamAppId)) return true;
  if (a.rawgId && b.rawgId && a.rawgId !== b.rawgId) return true;
  return false;
}

// list — где искать; game — { title, rawgId, steamAppId }.
// loose: ещё и «Игра» = «Игра: Подзаголовок» (если подзаголовок есть только у одной из двух)
export function findSame(list, game, { loose = false } = {}) {
  if (game.steamAppId) {
    const g = list.find((x) => x.steamAppId && String(x.steamAppId) === String(game.steamAppId));
    if (g) return g;
  }
  if (game.rawgId) {
    const g = list.find((x) => x.rawgId && x.rawgId === game.rawgId);
    if (g) return g;
  }
  const k = normTitle(game.title);
  if (!k) return null;
  const candidates = list.filter((x) => !differs(x, game));
  let g = candidates.find((x) => normTitle(x.title) === k) || candidates.find((x) => noThe(normTitle(x.title)) === noThe(k));
  if (g || !loose) return g || null;
  const parts = splitTitle(game.title);
  const base = noThe(normTitle(parts[0]));
  if (!base || base.length < 3) return null;
  g = candidates.find((x) => {
    const xp = splitTitle(x.title);
    if ((xp.length > 1) === (parts.length > 1)) return false; // подзаголовок только у одной
    return noThe(normTitle(xp[0])) === base;
  });
  return g || null;
}
