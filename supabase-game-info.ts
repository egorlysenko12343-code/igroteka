// deno-lint-ignore-file no-explicit-any
// Игротека: функция game-info для Supabase (Edge Functions → Via Editor → имя game-info).
// 1) По номеру игры в Steam отдаёт короткое описание на русском и трейлеры со звуком — без ключей.
//    Ещё — обложки из библиотеки Steam (вертикальные, с названием) и оценку игроков в Steam: тоже без ключей.
// 2) Синхронизация со Steam: по ссылке на профиль отдаёт список игр с часами и достижениями.
//    Для этого нужен ключ Steam в секрете STEAM_API_KEY (Edge Functions → Secrets).
//    Ключ хранится только здесь, в браузер и в приложение он не попадает.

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

  let body: any = {};
  if (req.method === 'POST') {
    try { body = (await req.json()) || {}; } catch { /* пусто */ }
  }
  if (body.action === 'steam-items') return json(await steamItems(body.appids), 200);
  if (typeof body.action === 'string' && body.action.startsWith('steam-')) return steamAction(req, body);

  const appid = new URL(req.url).searchParams.get('appid') || String(body.appid || '');
  if (!/^\d{1,10}$/.test(appid)) return json({ error: 'bad appid' }, 400);

  const itemsP = steamItems([appid]).catch(() => ({ items: {} as Record<string, any> }));
  let r: Response;
  try {
    r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&l=russian&cc=ru`, {
      headers: { 'Accept-Language': 'ru-RU,ru;q=0.9', 'User-Agent': 'Mozilla/5.0 (Igroteka game-info)' },
    });
  } catch (e) {
    return json({ error: `steam unreachable: ${e}` }, 502);
  }
  if (!r.ok) return json({ error: `steam ${r.status}` }, 502);

  const store = await r.json().catch(() => null);
  const entry = store && store[appid];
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

  const extra = (await itemsP).items[appid] || {};
  return json({
    found: true,
    cover: extra.cover || '',
    reviews: extra.reviews || null,
    name: clean(d.name),
    short: clean(d.short_description),
    developers: d.developers || [],
    released: d.release_date ? clean(d.release_date.date) : '',
    movies: movies.slice(0, 3),
  });
});

// ---------- Обложки и оценки игроков из Steam (до 30 игр за раз) ----------
// Steam отдаёт их всем: вертикальная обложка из библиотеки (600×900, с названием игры) и сводка отзывов.

const ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/';

async function steamItems(list: unknown): Promise<{ items: Record<string, any> }> {
  const ids = (Array.isArray(list) ? list : []).map((x) => Number(x)).filter((x) => x > 0 && x < 1e10).slice(0, 30);
  const items: Record<string, any> = {};
  if (!ids.length) return { items };
  const input = {
    ids: ids.map((appid) => ({ appid })),
    context: { language: 'russian', country_code: 'US' },
    data_request: { include_assets: true, include_reviews: true },
  };
  const url = `${Deno.env.get('STEAM_API_BASE') ?? 'https://api.steampowered.com'}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`;
  let body: any = null;
  for (let attempt = 0; attempt < 2 && !body; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Igroteka', Accept: 'application/json' } });
      if (r.ok) body = await r.json();
    } catch { /* ещё раз */ }
  }
  for (const it of body?.response?.store_items ?? []) {
    if (!it || !it.appid) continue;
    const a = it.assets || {};
    const fmt: string = a.asset_url_format || '';
    const asset = (f: string | undefined) => (f && fmt ? ASSETS + fmt.replace('${FILENAME}', f) : '');
    const rv = it.reviews?.summary_filtered;
    items[String(it.appid)] = {
      cover: asset(a.library_capsule),
      cover2x: asset(a.library_capsule_2x),
      header: asset(a.header),
      reviews: rv && rv.review_count ? { label: rv.review_score_label || '', percent: rv.percent_positive ?? null, count: rv.review_count, score: rv.review_score ?? null } : null,
    };
  }
  return { items };
}

// ---------- Синхронизация со Steam ----------

const STEAM_API = Deno.env.get('STEAM_API_BASE') ?? 'https://api.steampowered.com';

const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

class Fail extends Error {}

// Пускаем только того, кто вошёл в Игротеку: так ключ Steam не смогут тратить чужие
async function signedIn(req: Request): Promise<boolean> {
  const auth = req.headers.get('authorization') ?? '';
  const apikey = req.headers.get('apikey') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ') || !apikey) return false;
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, { headers: { Authorization: auth, apikey } });
  return r.ok;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Запрос к Steam API. null — Steam ответил «нет данных» (например, у игры нет достижений).
async function steam(path: string, params: Record<string, string>): Promise<any> {
  const key = (Deno.env.get('STEAM_API_KEY') ?? '').replace(/["'\s]/g, '');
  if (!key) throw new Fail('NO_KEY');
  const url = `${STEAM_API}${path}?${new URLSearchParams({ key, format: 'json', ...params })}`;
  let last = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(600 * attempt);
    let r: Response;
    try {
      r = await fetch(url, { headers: { 'User-Agent': 'Igroteka', Accept: 'application/json' } });
    } catch (e) {
      last = `network: ${e}`;
      continue;
    }
    const text = await r.text();
    // Неверный ключ Steam отвечает страницей «verify your key= parameter».
    // А 403 с JSON — это закрытый профиль, к ключу отношения не имеет.
    if ((r.status === 401 || r.status === 403) && /key=|Access is denied/i.test(text) && !text.trim().startsWith('{')) throw new Fail('BAD_KEY');
    if (r.status === 429 || r.status >= 500) { last = `HTTP ${r.status}`; continue; }
    if (!r.ok) return null;
    try { return JSON.parse(text); } catch { last = 'not json'; }
  }
  throw new Fail(`STEAM ${path} ${last}`);
}

// Ссылка на профиль, SteamID или короткое имя → SteamID
async function resolveProfile(input: string): Promise<string> {
  const s = input.trim();
  if (/^\d{17}$/.test(s)) return s;
  let m = s.match(/steamcommunity\.com\/profiles\/(\d{17})/i);
  if (m) return m[1];
  m = s.match(/steamcommunity\.com\/id\/([^/?#\s]+)/i);
  const vanity = m ? m[1] : (/^[\w-]{2,64}$/.test(s) ? s : '');
  if (!vanity) throw new Fail('NOT_FOUND');
  const body = await steam('/ISteamUser/ResolveVanityURL/v1/', { vanityurl: vanity });
  if (body?.response?.success === 1) return String(body.response.steamid);
  throw new Fail('NOT_FOUND');
}

// Достижения, которые обычно дают за финал
const FINISH = /\b(beat|beaten|finish(ed)?|complete[ds]?|clear(ed)?)\b.{0,12}\b(the game|game|story|campaign|adventure|journey|main quest)\b|\b(credits|the end|ending|epilogue|finale)\b/i;

async function achievements(steamid: string, appid: number) {
  const body = await steam('/ISteamUserStats/GetPlayerAchievements/v1/', { steamid, appid: String(appid), l: 'english' });
  const list: any[] = body?.playerstats?.achievements;
  if (!Array.isArray(list) || !list.length) return null;
  let done = 0, last = 0, hint: string | null = null, hintAt = 0;
  for (const a of list) {
    if (!a.achieved) continue;
    done++;
    if (a.unlocktime > last) last = a.unlocktime;
    if (FINISH.test(`${a.name ?? ''} ${a.description ?? ''}`) && (!hint || a.unlocktime < hintAt)) {
      hint = a.name || a.apiname;
      hintAt = a.unlocktime;
    }
  }
  return { total: list.length, done, last, hint, hintAt };
}

async function steamAction(req: Request, body: any): Promise<Response> {
  try {
    if (!(await signedIn(req))) return reply({ error: 'AUTH' }, 401);

    if (body.action === 'steam-library') {
      const steamid = await resolveProfile(String(body.profile ?? ''));
      const [owned, summary] = await Promise.all([
        steam('/IPlayerService/GetOwnedGames/v1/', { steamid, include_appinfo: '1', include_played_free_games: '1' }),
        steam('/ISteamUser/GetPlayerSummaries/v2/', { steamids: steamid }),
      ]);
      const player = summary?.response?.players?.[0];
      const resp = owned?.response ?? {};
      if (!Array.isArray(resp.games)) {
        if (resp.game_count === 0) return reply({ steamid, name: player?.personaname ?? '', avatar: player?.avatarmedium ?? '', games: [] });
        return reply({ error: 'PRIVATE', name: player?.personaname ?? '' });
      }
      const games = resp.games.map((g: any) => ({
        appid: g.appid,
        name: g.name ?? `App ${g.appid}`,
        minutes: g.playtime_forever ?? 0,
        recent: g.playtime_2weeks ?? 0,
        last: g.rtime_last_played ?? 0,
      }));
      return reply({ steamid, name: player?.personaname ?? '', avatar: player?.avatarmedium ?? '', games });
    }

    if (body.action === 'steam-achievements') {
      const steamid = String(body.steamid ?? '');
      if (!/^\d{17}$/.test(steamid)) return reply({ error: 'NOT_FOUND' });
      const appids: number[] = (Array.isArray(body.appids) ? body.appids : []).slice(0, 40).map(Number).filter(Boolean);
      const out: Record<string, unknown> = {};
      let i = 0;
      const worker = async () => {
        while (i < appids.length) {
          const id = appids[i++];
          try { out[id] = await achievements(steamid, id); } catch (e) {
            if (e instanceof Fail && (e.message === 'NO_KEY' || e.message === 'BAD_KEY')) throw e;
            out[id] = null;
          }
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      return reply({ achievements: out });
    }

    return reply({ error: 'BAD_ACTION' }, 400);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (['NO_KEY', 'BAD_KEY', 'NOT_FOUND'].includes(msg)) return reply({ error: msg });
    console.error('steam:', msg);
    return reply({ error: 'STEAM', detail: msg });
  }
}
