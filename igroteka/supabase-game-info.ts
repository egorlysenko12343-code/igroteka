// Игротека: функция game-info для Supabase (Edge Functions → Via Editor → имя game-info).
// По номеру игры в Steam отдаёт короткое описание на русском (как на странице магазина)
// и трейлеры со звуком. Ключи и пароли не нужны: Steam отдаёт эти данные всем.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=43200' },
  });

const ENTITIES: Record<string, string> = { '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&#39;': "'", '&nbsp;': ' ', '&laquo;': '«', '&raquo;': '»', '&mdash;': '—', '&ndash;': '–' };
const clean = (s: unknown) =>
  String(s || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z#0-9]+;/gi, (m) => ENTITIES[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();

type SteamMovie = { name?: string; thumbnail?: string; highlight?: boolean; mp4?: Record<string, string>; webm?: Record<string, string>; hls_h264?: string };
type Movie = { name: string; poster: string; highlight: boolean; mp4: string; webm: string; hls: string };

const https = (u: unknown) => (u ? String(u).replace(/^http:\/\//, 'https://') : '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  let appid = new URL(req.url).searchParams.get('appid') || '';
  if (!appid && req.method === 'POST') {
    try { appid = String((await req.json()).appid || ''); } catch { /* пусто */ }
  }
  if (!/^\d{1,10}$/.test(appid)) return json({ error: 'bad appid' }, 400);

  let r: Response;
  try {
    r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&l=russian&cc=ru`, {
      headers: { 'Accept-Language': 'ru-RU,ru;q=0.9', 'User-Agent': 'Mozilla/5.0 (Igroteka game-info)' },
    });
  } catch (e) {
    return json({ error: `steam unreachable: ${e}` }, 502);
  }
  if (!r.ok) return json({ error: `steam ${r.status}` }, 502);

  const body = await r.json().catch(() => null);
  const entry = body && body[appid];
  if (!entry || !entry.success || !entry.data) return json({ found: false });
  const d = entry.data;

  const movies: Movie[] = ((d.movies || []) as SteamMovie[])
    .map((m) => ({
      name: clean(m.name),
      poster: https(m.thumbnail),
      highlight: !!m.highlight,
      mp4: https(m.mp4 && (m.mp4.max || m.mp4['480'])),
      webm: https(m.webm && (m.webm.max || m.webm['480'])),
      hls: https(m.hls_h264),
    }))
    .filter((m) => m.mp4 || m.webm || m.hls);
  movies.sort((a, b) => Number(b.highlight) - Number(a.highlight));

  return json({
    found: true,
    name: clean(d.name),
    short: clean(d.short_description),
    developers: d.developers || [],
    released: d.release_date ? clean(d.release_date.date) : '',
    movies: movies.slice(0, 3),
  });
});
