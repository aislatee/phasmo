// Service worker: щоб сторінка працювала без мережі.
// Стратегія «спершу мережа»: свіжі файли, коли мережа є (оновлення даних видно одразу),
// і кеш, коли мережі немає або вона не відповідає за NETWORK_TIMEOUT_MS.
//
// Додав новий файл у застосунок — додай його в PRECACHE і зміни CACHE_VERSION
// (і ?v= в index.html). Тести в tests/app-files.test.js перевіряють і те, й інше.

const CACHE_VERSION = 'phasmo-v11';
const NETWORK_TIMEOUT_MS = 3000;

const PRECACHE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/app.js',
  'js/dom.js',
  'js/filter.js',
  'js/i18n.js',
  'js/icons.js',
  'js/plan.js',
  'js/room-view.js',
  'js/rooms.js',
  'js/scenario-view.js',
  'js/state.js',
  'js/timers.js',
  'js/toast.js',
  'js/wakelock.js',
  'data/difficulty.json',
  'data/evidence.json',
  'data/ghosts.json',
  'data/maps.json',
  'data/plans.json',
  'data/room-weights.json',
  'data/scenario.json',
  'data/timers.json',
  'fonts/OFL.txt',
  'fonts/phasmo-sans-400.woff',
  'fonts/phasmo-serif-600.woff',
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(request));
});

// cache: 'no-cache' — питати сервер, чи файл змінився (дешеве 304, якщо ні).
// Без цього браузер може віддати застарілий JS зі свого HTTP-кешу, а свіжі JSON — з мережі.
function revalidate(request) {
  if (request.mode === 'navigate') {
    // Запит навігації не можна скопіювати з новими параметрами — беремо лише адресу.
    return fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' });
  }
  return fetch(request, { cache: 'no-cache' });
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await withTimeout(revalidate(request), NETWORK_TIMEOUT_MS);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const page = await cache.match('index.html');
      if (page) return page;
    }
    return new Response('Немає мережі, а цього файлу немає в кеші.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
