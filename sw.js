// Service worker: щоб сторінка працювала без мережі.
// Стратегія «спершу мережа»: свіжі файли, коли мережа є (оновлення даних видно одразу),
// і кеш, коли мережі немає, вона не відповідає за NETWORK_TIMEOUT_MS або сервер відповів помилкою. Файли завантажуються кроками
// (сторінка → app.js → його модулі → дані), тож на мовчазну мережу сторінка чекає один раз, а не щокроку.
//
// Файли різних версій не змішуються. У кеші лише одна версія. Файл іншої версії (її видно з ?v=
// в адресі; для даних ?v= додає js/app.js) береться тільки з мережі. Сторінка, яка відкрилась
// із кешу, бере звідти й усе інше. Дані (data/) можна змінити й без нової версії, тому сторінка
// отримує їх одним набором: або всі з мережі, або всі з кешу.
//
// Запит, відповідь на який уже не потрібна, треба скасувати: доки він висить, браузер не починає
// наступного запиту того самого файлу, і нова сторінка теж чекає.
//
// Додав новий файл у застосунок — додай його в PRECACHE і зміни CACHE_VERSION
// (і ?v= в index.html). Тести в tests/app-files.test.js перевіряють і те, й інше.

const CACHE_VERSION = 'phasmo-v54';
const NETWORK_TIMEOUT_MS = 3000;
const VERSION = CACHE_VERSION.match(/\d+$/)[0];

const PRECACHE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/app.js',
  'js/dom.js',
  'js/en.js',
  'js/filter.js',
  'js/i18n.js',
  'js/icons.js',
  'js/plan.js',
  'js/room-view.js',
  'js/rooms.js',
  'js/scenario-view.js',
  'js/sign-view.js',
  'js/state.js',
  'js/timers.js',
  'js/toast.js',
  'js/wakelock.js',
  'js/wall.js',
  'data/cursed.json',
  'data/difficulty.json',
  'data/en.json',
  'data/evidence.json',
  'data/ghosts.json',
  'data/maps.json',
  'data/plans.json',
  'data/room-weights.json',
  'data/timers.json',
  'data/tips.json',
  'fonts/OFL.txt',
  'fonts/phasmo-sans-400.woff',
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

// Сторінки, які відкрились із кешу. Решту файлів вони теж беруть звідти, навіть якщо мережа ожила:
// на сайті вже може бути нова версія.
const pagesFromCache = new Set();

// Сторінки, яким мережа вже раз не відповіла вчасно: решту файлів своєї версії вони беруть одразу з кешу.
const pagesWithoutNetwork = new Set();

const DATA_FILES = PRECACHE.filter((path) => path.startsWith('data/')).map((path) => new URL(path, self.location).href);
const dataSets = new Map(); // сторінка → її набір даних

const updateRequests = new Map(); // запит файлу нової версії (його AbortController) → сторінка, яка на нього чекає

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(request.mode === 'navigate' ? openPage(event) : loadFile(event));
});

async function openPage(event) {
  const cache = await caches.open(CACHE_VERSION);
  const key = cacheKey(event.request);
  let response;
  try {
    // Запит навігації не можна скопіювати з новими параметрами — беремо лише адресу.
    response = await withTimeout(
      (signal) => fetch(event.request.url, { cache: 'no-cache', credentials: 'same-origin', signal }),
      NETWORK_TIMEOUT_MS,
    );
    if (response.ok) {
      event.waitUntil(keepPage(cache, key, response.clone()));
      return response;
    }
  } catch {
    /* мережа не відповіла */
  }
  // Сервер відповів помилкою: віддати її, лише якщо самої цієї сторінки в кеші немає.
  const page = (await cache.match(key)) ?? (response ? undefined : await cache.match('index.html'));
  if (!page) return response ?? notCached();
  if (event.resultingClientId) pagesFromCache.add(event.resultingClientId);
  return page;
}

/** Сторінку нової версії в старий кеш не класти: її файлів там немає. Новий кеш збере новий service worker. */
async function keepPage(cache, key, response) {
  const html = await response.clone().text();
  if (html.match(/js\/app\.js\?v=(\d+)/)?.[1] === VERSION) await cache.put(key, response);
}

async function loadFile({ request, clientId }) {
  cancelForClosedPages(clientId);
  const cache = await caches.open(CACHE_VERSION);
  const key = cacheKey(request);
  if (pagesFromCache.has(clientId)) {
    const cached = await cache.match(key);
    if (cached) return cached;
  }
  // Файл іншої версії, ніж кеш: лише з мережі, скільки б це не тривало.
  const version = new URL(request.url).searchParams.get('v');
  if (version !== null && version !== VERSION) return loadUpdate(request, clientId);
  if (clientId && DATA_FILES.includes(key)) {
    if (!dataSets.has(clientId)) dataSets.set(clientId, loadDataSet(cache, clientId));
    return (await dataSets.get(clientId)).get(key)?.clone() ?? notCached();
  }
  if (pagesWithoutNetwork.has(clientId)) {
    const cached = await cache.match(key);
    if (cached) return cached;
  }
  try {
    const response = await withTimeout((signal) => revalidate(request, signal), NETWORK_TIMEOUT_MS);
    if (!response.ok) return (await cache.match(key)) ?? response; // помилка сервера, а в кеші файл цієї ж версії
    cache.put(key, response.clone());
    return response;
  } catch {
    pagesWithoutNetwork.add(clientId);
    return (await cache.match(key)) ?? notCached();
  }
}

/** Файл нової версії: чекати скільки завгодно, але лише доки сторінку не закрито. */
async function loadUpdate(request, clientId) {
  const controller = new AbortController();
  updateRequests.set(controller, clientId);
  try {
    return await revalidate(request, controller.signal);
  } finally {
    updateRequests.delete(controller);
  }
}

/** Сам браузер про закриту сторінку не каже, тому перевіряємо, коли файли просить інша. */
async function cancelForClosedPages(currentId) {
  for (const [controller, clientId] of updateRequests) {
    if (clientId !== currentId && !(await self.clients.get(clientId))) controller.abort();
  }
}

/** Усі файли даних: свіжі, якщо кожен прийшов вчасно, цілим і без помилки, інакше всі з кешу. Повертає Map «адреса → відповідь». */
async function loadDataSet(cache, clientId) {
  const collect = async (load, signal) => new Map(await Promise.all(DATA_FILES.map(async (url) => [url, await load(url, signal)])));
  const fromCache = () => collect((url) => cache.match(url));
  if (pagesWithoutNetwork.has(clientId)) return fromCache();
  try {
    const fresh = await withTimeout((signal) => collect(downloadWhole, signal), NETWORK_TIMEOUT_MS);
    await Promise.all([...fresh].map(([url, response]) => cache.put(url, response.clone())));
    return fresh;
  } catch {
    pagesWithoutNetwork.add(clientId);
    return fromCache();
  }
}

/** fetch віддає відповідь ще до того, як прийшов увесь файл, тому дочитуємо його до кінця. */
async function downloadWhole(url, signal) {
  const response = await revalidate(`${url}?v=${VERSION}`, signal);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return new Response(await response.blob()); // blob зберігає Content-Type
}

// cache: 'no-cache' — питати сервер, чи файл змінився (дешеве 304, якщо ні).
// Без цього браузер може віддати застарілий JS зі свого HTTP-кешу, а свіжі JSON — з мережі.
function revalidate(request, signal) {
  return fetch(request, { cache: 'no-cache', signal });
}

/** У кеші файл лежить один раз, під адресою без ?v=. */
function cacheKey(request) {
  const url = new URL(request.url);
  url.search = '';
  return url.href;
}

function notCached() {
  return new Response('Немає мережі, а цього файлу немає в кеші.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/** load(signal) має встигнути за ms. Якщо не встиг або не вдалося, скасовуємо все, що він ще просить. */
function withTimeout(load, ms) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      reject(new Error('timeout'));
      controller.abort();
    }, ms);
    load(controller.signal).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
        controller.abort();
      },
    );
  });
}
