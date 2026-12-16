// deno-lint-ignore-file no-explicit-any
// Игротека: функция game-info для Supabase (Edge Functions → Via Editor → имя game-info).
// 1) По номеру игры в Steam отдаёт короткое описание на русском и трейлеры со звуком — без ключей.
//    Ещё — обложки из библиотеки Steam (вертикальные, с названием) и оценку игроков в Steam: тоже без ключей.
// 3) Трейлеры и обложки для игр, которых нет в Steam (Nintendo и др.) — из базы IGDB, как на Backloggd.
//    Для этого нужны секреты TWITCH_CLIENT_ID и TWITCH_CLIENT_SECRET (IGDB пускает по ключу Twitch).
// 4) Оценки с Backloggd и OpenCritic, описание и студии с Backloggd — без ключей.
//    Номера игр на этих сайтах ищем в Викиданных, а на Backloggd — ещё и через его поиск.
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
  if (body.action === 'igdb') return reply(await igdbLookup(body.items));
  if (body.action === 'scores') return reply(await scores(body));
  // Проверка в браузере: …/game-info?scores=Super Mario Odyssey
  const scoresQ = new URL(req.url).searchParams.get('scores');
  if (scoresQ) return reply(await scores({ title: scoresQ, year: new URL(req.url).searchParams.get('year') }));
  // Проверка в браузере: …/game-info?igdb=Super Mario Odyssey
  const igdbQ = new URL(req.url).searchParams.get('igdb');
  if (igdbQ) return reply(await igdbLookup([{ key: 'game', title: igdbQ }]));
  if (typeof body.action === 'string' && body.action.startsWith('steam-')) return steamAction(req, body);

  const appid = new URL(req.url).searchParams.get('appid') || String(body.appid || '');
  if (!/^\d{1,10}$/.test(appid)) return json({ error: 'bad appid' }, 400);

  const itemsP = steamItems([appid]).catch(() => ({ items: {} as Record<string, any> }));
  // Текст — на русском, а магазин — американский: в российском Steam многих игр нет
  // (например, «Ведьмака 3» и Cyberpunk 2077), и тогда Steam вообще ничего о них не отдаёт.
  let entry: any = null;
  let failure = '';
  for (const cc of ['us', 'de', 'ru']) {
    let r: Response;
    try {
      r = await fetch(`${Deno.env.get('STEAM_STORE_BASE') ?? 'https://store.steampowered.com'}/api/appdetails?appids=${appid}&l=russian&cc=${cc}`, {
        headers: { 'Accept-Language': 'ru-RU,ru;q=0.9', 'User-Agent': 'Mozilla/5.0 (Igroteka game-info)' },
      });
    } catch (e) {
      failure = `steam unreachable: ${e}`;
      continue;
    }
    if (!r.ok) { failure = `steam ${r.status}`; continue; }
    const store = await r.json().catch(() => null);
    const e = store && store[appid];
    if (e && e.success && e.data) { entry = e; break; }
    failure = '';
  }
  if (!entry) return failure ? json({ error: failure }, 502) : json({ found: false });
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
    shots: ((d.screenshots || []) as any[]).map((x) => https(x.path_full)).filter(Boolean).slice(0, 12),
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

// ---------- IGDB: трейлеры (ролики YouTube) и обложки по названию игры ----------

const TWITCH_TOKEN_URL = Deno.env.get('TWITCH_TOKEN_URL') ?? 'https://id.twitch.tv/oauth2/token';
const IGDB_BASE = Deno.env.get('IGDB_BASE') ?? 'https://api.igdb.com/v4';
let igdbToken = { value: '', until: 0 };

async function twitchToken(force = false): Promise<string> {
  const id = (Deno.env.get('TWITCH_CLIENT_ID') ?? '').trim();
  const secret = (Deno.env.get('TWITCH_CLIENT_SECRET') ?? '').trim();
  if (!id || !secret) throw new Fail('NO_IGDB');
  if (!force && igdbToken.value && Date.now() < igdbToken.until) return igdbToken.value;
  const r = await fetch(`${TWITCH_TOKEN_URL}?${new URLSearchParams({ client_id: id, client_secret: secret, grant_type: 'client_credentials' })}`, { method: 'POST' });
  if (r.status === 400 || r.status === 401 || r.status === 403) throw new Fail('BAD_IGDB');
  if (!r.ok) throw new Fail(`IGDB token ${r.status}`);
  const j = await r.json();
  igdbToken = { value: j.access_token, until: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 300) * 1000 };
  return igdbToken.value;
}

const norm = (s: string) => String(s || '').toLowerCase().replace(/[™®©]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
const IMG = (id: string, size: string) => `https://images.igdb.com/igdb/image/upload/${size}/${id}.jpg`;
// Сначала ролики с «трейлером» в названии, геймплей — потом
const videoRank = (name: string) => (/launch|release|announce|reveal|trailer|тизер|трейлер/i.test(name) ? 0 : /gameplay|overview/i.test(name) ? 1 : 2);

// items: [{ key, title, year }] — до 10 за раз. Вернёт { key: { name, cover, videos: [id YouTube] } }
async function igdbLookup(list: unknown): Promise<any> {
  const items = (Array.isArray(list) ? list : []).slice(0, 10)
    .map((x: any) => ({ key: String(x.key ?? x.title ?? ''), title: String(x.title ?? '').trim(), year: Number(x.year) || 0 }))
    .filter((x) => x.title);
  if (!items.length) return { items: {} };
  try {
    const q = items.map((x, i) =>
      `query games "q${i}" { search "${x.title.replace(/["\\]/g, ' ')}"; fields name,first_release_date,cover.image_id,videos.video_id,videos.name,version_parent; limit 8; };`).join('\n');
    const ask = (token: string) => fetch(`${IGDB_BASE}/multiquery`, {
      method: 'POST',
      headers: { 'Client-ID': (Deno.env.get('TWITCH_CLIENT_ID') ?? '').trim(), Authorization: `Bearer ${token}`, Accept: 'application/json' },
      body: q,
    });
    let r = await ask(await twitchToken());
    if (r.status === 401) r = await ask(await twitchToken(true)); // токен истёк — берём новый
    // IGDB пускает не больше 4 запросов в секунду — при «подождите» пробуем ещё пару раз
    for (let i = 0; r.status === 429 && i < 2; i++) {
      await new Promise((ok) => setTimeout(ok, 600 + 500 * i));
      r = await ask(await twitchToken());
    }
    if (r.status === 401 || r.status === 403) throw new Fail('BAD_IGDB');
    if (!r.ok) throw new Fail(`IGDB ${r.status}`);
    const res: any[] = await r.json();
    const out: Record<string, any> = {};
    items.forEach((x, i) => {
      const found: any[] = (res.find((b) => b.name === `q${i}`)?.result) ?? [];
      const want = norm(x.title);
      const yearOf = (g: any) => (g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : 0);
      // Точное совпадение названия (а при годе — ещё и год рядом), иначе первое, что начинается так же
      const score = (g: any) => {
        const n = norm(g.name);
        let s = n === want ? 100 : (n.startsWith(want) || want.startsWith(n)) ? 40 : 0;
        if (s && x.year && yearOf(g)) s += Math.abs(yearOf(g) - x.year) <= 1 ? 30 : -30;
        if (g.version_parent) s -= 10; // переиздания и издания — после оригинала
        if (g.videos?.length) s += 5;
        return s;
      };
      const best = found.map((g) => ({ g, s: score(g) })).filter((e) => e.s > 30).sort((a, b) => b.s - a.s)[0]?.g;
      if (!best) return;
      const videos = (best.videos ?? [])
        .filter((v: any) => v.video_id)
        .sort((a: any, b: any) => videoRank(a.name ?? '') - videoRank(b.name ?? ''))
        .slice(0, 3)
        .map((v: any) => ({ id: v.video_id, name: v.name ?? '' }));
      out[x.key] = {
        name: best.name,
        year: yearOf(best) || null,
        cover: best.cover?.image_id ? IMG(best.cover.image_id, 't_cover_big_2x') : '',
        videos,
      };
    });
    return { items: out };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === 'NO_IGDB' || msg === 'BAD_IGDB') return { error: msg };
    console.error('igdb:', msg);
    return { error: 'IGDB', detail: msg };
  }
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

// ---------- Оценки: Backloggd и OpenCritic, описание и студии с Backloggd ----------
// body: { title, year, steam } → { bl: { slug, name, year, rating, count, desc, by }, oc: { id, url, score, pct, tier, count } }

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WIKI_UA = 'Igroteka/1.15 (https://egorlysenko12343-code.github.io/igroteka/)';
const WIKIDATA = () => Deno.env.get('WIKIDATA_SPARQL') ?? 'https://query.wikidata.org/sparql';
const BACKLOGGD = () => Deno.env.get('BACKLOGGD_BASE') ?? 'https://backloggd.com';
const OPENCRITIC = () => Deno.env.get('OPENCRITIC_BASE') ?? 'https://opencritic.com';

const decode = (s: unknown) =>
  String(s ?? '')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&[a-z]+;/gi, (m) => ENTITIES[m] ?? m)
    .trim();

async function page(url: string, ua = BROWSER_UA): Promise<{ status: number; text: string; url: string }> {
  const r = await fetch(url, {
    headers: { 'User-Agent': ua, Accept: 'text/html,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(9000),
  });
  return { status: r.status, text: r.ok ? await r.text() : '', url: r.url };
}

async function scores(body: any) {
  const title = String(body.title ?? '').replace(/[™®©]/g, '').trim().slice(0, 150);
  const year = Number(body.year) || 0;
  const steam = /^\d{1,10}$/.test(String(body.steam ?? '')) ? String(body.steam) : '';
  if (!title && !steam) return { error: 'NO_TITLE' };
  const ids = await wikiIds(title, year, steam).catch((e) => { console.error('wikidata:', String(e)); return { oc: '', igdb: '' }; });
  const [bl, oc] = await Promise.all([
    backloggd(title, year, ids.igdb).catch((e) => { console.error('backloggd:', String(e)); return null; }),
    ids.oc ? opencritic(ids.oc).catch((e) => { console.error('opencritic:', String(e)); return null; }) : null,
  ]);
  return { bl, oc };
}

// Номер игры на OpenCritic (P2864) и в IGDB (P5794 — это же адрес игры на Backloggd)
async function wikiIds(title: string, year: number, steam: string): Promise<{ oc: string; igdb: string }> {
  const ask = async (where: string) => {
    const q = `SELECT ?g ?oc ?ig ?pub WHERE { ${where} OPTIONAL { ?g wdt:P2864 ?oc } OPTIONAL { ?g wdt:P5794 ?ig } OPTIONAL { ?g wdt:P577 ?d . BIND(YEAR(?d) AS ?pub) } }`;
    const r = await fetch(`${WIKIDATA()}?format=json&query=${encodeURIComponent(q)}`, {
      headers: { Accept: 'application/sparql-results+json', 'User-Agent': WIKI_UA },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`wikidata ${r.status}`);
    const rows: any[] = (await r.json())?.results?.bindings ?? [];
    const games = new Map<string, { oc: string; igdb: string; pubs: Set<number> }>();
    for (const b of rows) {
      const id = b.g.value;
      if (!games.has(id)) games.set(id, { oc: '', igdb: '', pubs: new Set() });
      const e = games.get(id)!;
      if (b.oc && !e.oc) e.oc = b.oc.value;
      if (b.ig && !e.igdb) e.igdb = b.ig.value;
      if (b.pub) e.pubs.add(Number(b.pub.value));
    }
    return [...games.values()];
  };
  const pick = (list: { oc: string; igdb: string; pubs: Set<number> }[]) => {
    let c = list.filter((x) => x.oc || x.igdb);
    if (year && c.length > 1) c = c.filter((x) => !x.pubs.size || [...x.pubs].some((y) => Math.abs(y - year) <= 1));
    return c.length === 1 ? c[0] : null; // несколько разных игр с таким названием — лучше ничего, чем чужое
  };
  // Сначала по номеру в Steam, чего не хватило — по названию
  const byApp = steam ? pick(await ask(`?g wdt:P1733 "${steam}" .`)) : null;
  if (byApp && byApp.oc && byApp.igdb) return byApp;
  if (title && !/[а-яё]/i.test(title)) {
    const lit = (t: string, lang: string) => `"${t.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"@${lang}`;
    const byName = pick(await ask(`VALUES ?t { ${lit(title, 'en')} ${lit(title, 'mul')} } ?g rdfs:label ?t ; wdt:P31 wd:Q7889 .`));
    if (byName) return { oc: byApp?.oc || byName.oc, igdb: byApp?.igdb || byName.igdb };
  }
  return byApp ?? { oc: '', igdb: '' };
}

async function backloggd(title: string, year: number, igdbSlug: string) {
  const base = BACKLOGGD();
  const tryPage = async (slug: string) => {
    if (!/^[a-z0-9][a-z0-9-]{0,150}$/.test(slug)) return null;
    const p = await page(`${base}/games/${slug}/`);
    if (p.status !== 200 || !p.text) return null;
    return parseBackloggd(p.text, slug);
  };
  let got = igdbSlug ? await tryPage(igdbSlug) : null;
  if (!got && title) {
    const r = await page(`${base}/autocomplete.json?query=${encodeURIComponent(title)}`);
    let list: any[] = [];
    try { list = JSON.parse(r.text)?.suggestions ?? []; } catch { /* пусто */ }
    const want = norm(title);
    const score = (d: any) => {
      const n = norm(d.title);
      let s = n === want ? 100 : (n.startsWith(want) || want.startsWith(n)) ? 40 : 0;
      const y = Number(d.year) || 0;
      if (s && year && y) s += Math.abs(y - year) <= 1 ? 30 : -30;
      if (/\s[-–]\s|:\s*(?:dlc|expansion|season pass|soundtrack)/i.test(d.title) && n !== want) s -= 20; // дополнения и сборники
      return s;
    };
    const best = list.map((x) => x?.data).filter((d) => d && d.slug && d.title)
      .map((d) => ({ d, s: score(d) })).filter((e) => e.s > 30).sort((a, b) => b.s - a.s)[0]?.d;
    if (best) got = await tryPage(String(best.slug));
  }
  return got;
}

function parseBackloggd(html: string, slug: string) {
  let rating: number | null = null;
  let count = 0;
  let desc = '';
  let name = '';
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      const j = JSON.parse(m[1]);
      const it = j.itemReviewed ?? {};
      if (j['@type'] === 'AggregateRating' || it['@type'] === 'Game') {
        rating = Number(j.ratingValue) || null;
        count = Number(j.ratingCount) || 0;
        desc = String(it.description ?? '');
        name = String(it.name ?? '');
      }
    } catch { /* не JSON */ }
  }
  if (!name) name = decode(/<h1[^>]*>([^<]+)<\/h1>/.exec(html)?.[1]);
  if (!desc) desc = decode(/<meta name="description" content="([^"]*)"/.exec(html)?.[1]);
  const year = Number(/<meta property="og:title" content="[^"]*\((\d{4})\)"/.exec(html)?.[1]) || null;
  // «by CD Projekt RED, WB Games» под названием игры
  let by: string[] = [];
  const at = html.indexOf('filler-text">by<');
  if (at >= 0) {
    const end = html.indexOf('Released', at);
    const seg = html.slice(at, end > at ? end : at + 4000);
    by = [...seg.matchAll(/href="\/company\/[^"]*">([^<]+)<\/a>/g)].map((m) => decode(m[1]));
  }
  if (!by.length) {
    const sub = /class="[^"]*game-subtitle[^"]*">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
    by = [...sub.matchAll(/href="\/company\/[^"]*">([^<]+)<\/a>/g)].map((m) => decode(m[1]));
  }
  if (!name && rating == null && !desc) return null;
  desc = desc.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500);
  return { slug, name, year, rating: rating == null ? null : Math.round(rating * 10) / 10, count, desc, by: [...new Set(by)].slice(0, 4) };
}

async function opencritic(id: string) {
  if (!/^\d{1,7}$/.test(id)) return null;
  const p = await page(`${OPENCRITIC()}/game/${id}/x`);
  if (p.status !== 200 || !p.text) return null;
  const html = p.text;
  const meta = decode(/<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? /<meta property="og:description" content="([^"]*)"/.exec(html)?.[1]);
  const num = (...found: (string | undefined)[]) => {
    for (const f of found) if (f != null && f !== '') return Number(f);
    return null;
  };
  const score = num(
    /average(?: score)? of (\d{1,3})/i.exec(meta)?.[1],
    /(\d{1,3})\s*<\/div>\s*(?:<[^>]+>\s*)*Top Critic Average/i.exec(html)?.[1],
    /"topCriticScore"\s*:\s*(\d{1,3})/.exec(html)?.[1],
  );
  const pct = num(
    /(\d{1,3})%\s+of critics recommend/i.exec(meta)?.[1],
    /(\d{1,3})%\s*<\/div>\s*(?:<[^>]+>\s*)*Critics Recommend/i.exec(html)?.[1],
    /"percentRecommended"\s*:\s*(\d{1,3})/.exec(html)?.[1],
  );
  const count = num(/from (\d+) critics/i.exec(meta)?.[1], /View All (\d+) Critic Reviews/i.exec(html)?.[1], /"numReviews"\s*:\s*(\d+)/.exec(html)?.[1]);
  const tier = (/rated\s*["“]?(Mighty|Strong|Fair|Weak)/i.exec(meta)?.[1] ?? /alt="(Mighty|Strong|Fair|Weak)/i.exec(html)?.[1] ?? /"tier"\s*:\s*"(Mighty|Strong|Fair|Weak)"/.exec(html)?.[1] ?? '')
    .replace(/^./, (c) => c.toUpperCase());
  const canon = /<link rel="canonical" href="(https:\/\/opencritic\.com\/game\/[^"]+)"/.exec(html)?.[1];
  if (score == null && pct == null) return { id, url: canon ?? `https://opencritic.com/game/${id}/x`, score: null, pct: null, tier: '', count: count ?? 0 };
  return { id, url: canon ?? `https://opencritic.com/game/${id}/x`, score, pct, tier, count: count ?? 0 };
}
