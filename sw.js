// Service worker: позволяет установить приложение и открывать его без интернета.
// Когда выкладываете новую версию файлов, увеличьте номер ниже.
const VERSION = 'gametrack-v21';

const SHELL = [
  './',
  './index.html',
  './styles.css',
  './config.js',
  './manifest.webmanifest',
  './js/app.js',
  './js/store.js',
  './js/rawg.js',
  './js/sync.js',
  './js/stats.js',
  './js/profile.js',
  './js/avatars.js',
  './js/report.js',
  './js/desire.js',
  './js/favorites.js',
  './js/match.js',
  './js/steam.js',
  './js/art.js',
  './js/about.js',
  './js/feed.js',
  './js/util.js',
  './vendor/supabase.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' — мимо кэша браузера: GitHub Pages разрешает браузеру 10 минут держать старые файлы
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Свои файлы: сначала из сети (чтобы обновления приходили сразу), без сети — из кэша.
// Чужие адреса (RAWG, Supabase, картинки) не трогаем.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // no-cache: каждый раз спрашиваем сервер, не изменился ли файл (если нет — он отвечает коротким «не изменился»).
  // Без этого после обновления на GitHub ещё 10 минут показывалась старая версия.
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))),
  );
});
