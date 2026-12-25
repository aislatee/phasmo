// Інтерфейс: завантажує дані, малює сторінку, обробляє натискання.

import {
  nextEvidenceState,
  resolveEvidenceCount,
  filterGhosts,
  mergeHuntSanity,
  suggestNextEvidence,
  suggestBehaviorTests,
  BEHAVIOR_FILTERS,
  applySigns,
  isSignUseful,
  likelyBySigns,
} from './filter.js';
import { browserStorage, loadState, saveState, savedLang, resetInvestigation, TABS } from './state.js';
import { bindRoomView, collapseRoom, handleRoomAction, rememberPlanScroll, renderRooms } from './room-view.js';
import { bindScenarioView, handleScenarioAction, renderScenario, SCENARIO_ACTIONS } from './scenario-view.js';
import { $, esc, createAfterPress, keepFocus } from './dom.js';
import { createWakeLock } from './wakelock.js';
import { evidenceIcon, glyph } from './icons.js';
import { renderWall } from './wall.js';
import { showToast, bindToast } from './toast.js';
import {
  BEHAVIOR_LABELS,
  EVIDENCE_STATE_LABELS,
  nameOf,
  shortOf,
  pluralEvidence,
  pluralGhosts,
  formatReason,
  formatBehaviorTest,
  seconds,
  withNames,
  setDataTexts,
  setLang,
  t,
} from './i18n.js';

let data;
let state;
let storage; // null — браузер забороняє зберігати, відмітки живуть до закриття сторінки
const expanded = new Set(); // розгорнуті картки привидів (не зберігаються)

const afterPress = createAfterPress(document);
let renderWaiting = false; // зміна з поля вводу вже в стані, але ще не на екрані

// Останнє введення в поле глузду, якщо діє не воно (не зберігається):
//   rejected — непридатне, лишаємо в полі й пояснюємо;
//   lower    — менше за глузд іншого полювання, тож діє той, а це пропонуємо як виправлення;
//   typing   — гравець ще вводить, з поля не вийшов;
//   before   — глузд, який діяв до непридатного або недописаного числа.
const CLEAN_SANITY = { rejected: null, lower: null, typing: false, before: null };
let sanityInput = CLEAN_SANITY;

// Контекст для модулів вкладок: state читається через геттер, бо «Нове» замінює об'єкт.
const ctx = {
  get state() {
    return state;
  },
  get data() {
    return data;
  },
  update: (mutator) => update(mutator),
  updateFromInput: (mutator) => updateFromInput(mutator),
  render: () => render(),
  save: () => saveState(storage, state),
  goTab: (tab) => goTab(tab),
};

function goTab(tab) {
  if (!TABS.includes(tab)) return;
  update(() => (state.tab = tab));
  window.scrollTo(0, 0);
}

// «?v=…» з адреси цього модуля: service worker за нею бачить, якій версії сторінки потрібен файл.
const VERSION_QUERY = new URL(import.meta.url).search;

async function loadJson(path) {
  // no-cache: браузер перевіряє, чи не оновився JSON, інакше правки даних не видно.
  const res = await fetch(path + VERSION_QUERY, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

// ---------- Мова ----------

const PAGE_ATTRIBUTES = ['title', 'aria-label', 'placeholder'];
const pageTexts = new Map(); // елемент index.html з data-i18n → його українські тексти
let pageLang = 'uk'; // мова сталого тексту index.html

/** Мова всієї сторінки. Сталий текст index.html міняємо на місці, решту перемалює draw(). */
function applyLang(lang) {
  setLang(lang);
  if (lang === pageLang) return;
  pageLang = lang;
  document.querySelector('html')?.setAttribute('lang', lang);
  for (const el of document.querySelectorAll('[data-i18n]')) {
    if (!pageTexts.has(el)) {
      const attributes = PAGE_ATTRIBUTES.filter((name) => el.hasAttribute(name)).map((name) => [name, el.getAttribute(name)]);
      pageTexts.set(el, { attributes, text: el.childElementCount ? null : el.textContent.trim() });
    }
    const { attributes, text } = pageTexts.get(el);
    for (const [name, value] of attributes) el.setAttribute(name, t(value));
    if (text) el.textContent = t(text);
  }
}

async function init() {
  storage = browserStorage();
  applyLang(savedLang(storage));
  try {
    const [ghostsFile, evidenceFile, difficultyFile, mapsFile, weightsFile, timersFile, tipsFile, plansFile, cursedFile, enFile] = await Promise.all([
      loadJson('data/ghosts.json'),
      loadJson('data/evidence.json'),
      loadJson('data/difficulty.json'),
      loadJson('data/maps.json'),
      loadJson('data/room-weights.json'),
      loadJson('data/timers.json'),
      loadJson('data/tips.json'),
      loadJson('data/plans.json'),
      loadJson('data/cursed.json'),
      loadJson('data/en.json'),
    ]);
    setDataTexts(enFile.texts);
    data = {
      ghosts: applySigns(ghostsFile.ghosts, ghostsFile.signs),
      signs: ghostsFile.signs ?? [],
      ghostsMeta: ghostsFile.meta,
      evidence: evidenceFile.evidence,
      evidenceById: new Map(evidenceFile.evidence.map((e) => [e.id, e])),
      namedById: new Map([...ghostsFile.ghosts, ...evidenceFile.evidence].map((x) => [x.id, x])), // для withNames
      difficulties: difficultyFile.difficulties,
      maps: mapsFile.maps,
      weightDefs: weightsFile.weights,
      timers: timersFile.timers,
      tips: tipsFile.tips,
      plans: plansFile.plans,
      cursed: cursedFile,
    };
  } catch (err) {
    $('loading').hidden = true;
    const box = $('load-error');
    box.hidden = false;
    box.textContent =
      location.protocol === 'file:'
        ? t('Не вдалося завантажити дані: сторінку відкрито як файл. Запусти простий сервер (python -m http.server 8000) і відкрий http://localhost:8000.')
        : t('Не вдалося завантажити дані ({error}).', { error: err.message });
    return;
  }

  state = loadState(
    storage,
    data.evidence.map((e) => e.id),
    data.difficulties.map((d) => d.id),
    data.ghosts.map((g) => g.id),
    {
      mapIds: data.maps.map((m) => m.id),
      weightKeys: Object.keys(data.weightDefs),
      timerIds: data.timers.map((t) => t.id),
      signIds: data.signs.map((s) => s.id),
    },
  );
  document.addEventListener('click', onClick);
  bindToast();
  for (const type of ['input', 'change']) $('observations').addEventListener(type, onObservationInput);
  bindDifficulty();
  bindRoomView(ctx);
  bindScenarioView(ctx);
  $('loading').hidden = true;
  $('app').hidden = false;
  $('tabs').hidden = false;
  $('difficulty-wrap').hidden = false;
  setupWakeLock();
  setupOffline();
  render();
  if (!storage) showToast(t('Браузер не дає зберігати дані: після оновлення сторінки відмітки зникнуть.'), { timeout: 12000 });
}

// ---------- Складність у шапці ----------

function closeDifficulty({ focus = false } = {}) {
  const wrap = $('difficulty-wrap');
  if (!wrap.open) return;
  wrap.open = false;
  if (focus) wrap.querySelector('summary')?.focus();
}

/** Список складностей закривається, як меню: від вибору, натискання повз нього або Escape. */
function bindDifficulty() {
  document.addEventListener('click', (e) => {
    // Шлях події, а не closest: натиснуту кнопку вже могли замінити новою такою самою.
    if (!e.composedPath().includes($('difficulty-wrap'))) closeDifficulty();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDifficulty({ focus: true });
  });
}

// ---------- Екран і офлайн ----------

let wakeLock;

function setupWakeLock() {
  wakeLock = createWakeLock(renderWake);
  if (!wakeLock.supported) return; // напр., сторінка відкрита не через https/localhost
  $('wake-toggle').hidden = false;
  $('wake-toggle').addEventListener('click', () => {
    update(() => (state.keepAwake = !state.keepAwake));
    wakeLock.set(state.keepAwake);
  });
  if (state.keepAwake) wakeLock.set(true);
}

function renderWake() {
  const btn = $('wake-toggle');
  if (!wakeLock?.supported) return;
  btn.setAttribute('aria-pressed', String(state.keepAwake));
  btn.title = state.keepAwake
    ? wakeLock.active
      ? t('Екран не вимикається. Натисни, щоб вимкнути.')
      : t('Увімкнено, але браузер поки не дав заборонити вимкнення екрана.')
    : t('Не вимикати екран');
}

function renderNetwork() {
  const box = $('net-status');
  box.hidden = navigator.onLine;
  box.textContent = t('Немає мережі: сторінка працює з кешу.');
}

function setupOffline() {
  window.addEventListener('online', renderNetwork);
  window.addEventListener('offline', renderNetwork);

  // Service worker працює лише на https або localhost.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch(() => {
      /* без офлайн-режиму сторінка все одно працює */
    });
  }
}

function evidenceCount() {
  return resolveEvidenceCount(data.difficulties, state.difficulty, state.customEvidenceCount);
}

function update(mutator) {
  mutator();
  saveState(storage, state);
  render();
}

/** Зміна з поля вводу: зберегти одразу, а перемалювати, коли кнопка під пальцем отримає свій click. */
function updateFromInput(mutator) {
  mutator();
  saveState(storage, state);
  renderWaiting = true;
  // Не в самій події: Tab спершу має перевести фокус на наступний елемент, інакше той зникне раніше.
  setTimeout(() => afterPress(() => renderWaiting && render()));
}

function onClick(event) {
  const target = event.target.closest('[data-action]');
  if (target) handleAction(target.dataset.action, target.dataset.id);
  else if (event.target.closest('#lang-toggle')) update(() => (state.lang = state.lang === 'uk' ? 'en' : 'uk'));
  else if (event.target.closest('#reset')) startNewInvestigation();
}

/** «Нове»: скинути одразу, а на кілька секунд дати «Повернути» (без системного діалогу). */
function startNewInvestigation() {
  const snapshot = structuredClone(state);
  const wasExpanded = new Set(expanded);
  expanded.clear();
  collapseRoom();
  sanityInput = CLEAN_SANITY;
  update(() => (state = resetInvestigation(state, data.evidence.map((e) => e.id))));
  showToast(t('Нове розслідування: відмітки, таймери й нотатки скинуто.'), {
    actionLabel: t('Повернути'),
    onAction: () => {
      wasExpanded.forEach((id) => expanded.add(id));
      sanityInput = CLEAN_SANITY;
      update(() => (state = snapshot));
    },
  });
}

function handleAction(action, id) {
  if (action.startsWith('room-')) return handleRoomAction(ctx, action, id);
  if (SCENARIO_ACTIONS.includes(action)) return handleScenarioAction(ctx, action, id);
  switch (action) {
    case 'tab':
      return goTab(id);
    case 'difficulty':
      update(() => (state.difficulty = id));
      // «Індивідуальна» ще питає, скільки доказів, тому її список лишається відкритим.
      if (data.difficulties.find((d) => d.id === id).evidenceCount !== null) closeDifficulty({ focus: true });
      return undefined;
    case 'custom-count':
      return update(() => (state.customEvidenceCount = Number(id)));
    case 'evidence':
      return update(() => (state.evidence[id] = nextEvidenceState(state.evidence[id])));
    case 'behavior':
      return update(() => (state.behavior[id] = !state.behavior[id]));
    case 'sign':
      return update(() => (state.signs = state.signs.includes(id) ? state.signs.filter((x) => x !== id) : [...state.signs, id]));
    case 'show-signs':
      return $('h-signs').scrollIntoView({ block: 'start' });
    case 'obs-clear':
      if (id === 'huntSanity') sanityInput = CLEAN_SANITY;
      return update(() => (state.obs[id] = null));
    case 'obs-use':
      sanityInput = CLEAN_SANITY;
      return update(() => (state.obs.huntSanity = Number(id)));
    case 'ghost-view':
      return update(() => (state.ghostView = id === 'table' ? 'table' : 'list'));
    case 'table-open':
      // зі стіни імен або з таблиці — до картки привида в списку
      expanded.add(id);
      update(() => (state.ghostView = 'list'));
      return document.querySelector(`[data-action="toggle"][data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' });
    case 'strike': {
      update(() => state.struck.push(id));
      const ghost = data.ghosts.find((g) => g.id === id);
      return showToast(t('{name}: викреслено.', { name: nameOf(ghost, state.lang) }), {
        actionLabel: t('Повернути'),
        onAction: () => update(() => (state.struck = state.struck.filter((x) => x !== id))),
      });
    }
    case 'unstrike':
      return update(() => (state.struck = state.struck.filter((x) => x !== id)));
    case 'toggle':
      if (expanded.has(id)) expanded.delete(id);
      else expanded.add(id);
      return render();
  }
}

// ---------- Малювання ----------

function render() {
  keepFocus(draw);
}

function draw() {
  renderWaiting = false;
  const n = evidenceCount();
  const lang = state.lang;
  applyLang(lang);
  $('lang-toggle').textContent = lang === 'uk' ? 'УКР' : 'ENG';
  renderWake();
  renderNetwork();
  for (const tab of document.querySelectorAll('#tabs .tab')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.id === state.tab));
  }
  rememberPlanScroll();
  $('tab-ghost').hidden = state.tab !== 'ghost';
  $('tab-room').hidden = state.tab !== 'room';
  $('tab-scenario').hidden = state.tab !== 'scenario';
  renderRooms(ctx);
  renderScenario(ctx);
  renderDifficulty(n);
  renderEvidence(n, lang);
  renderBehavior();

  const { remaining, excluded, ignoredObservations } = filterGhosts(data.ghosts, state, n);
  renderObservations(ignoredObservations);
  renderSigns(remaining, lang);
  $('count').textContent = String(remaining.length);
  $('count-of').textContent = t('з {total}', { total: data.ghosts.length });
  renderWall(data.ghosts, remaining, lang);
  renderSuggestion(remaining, n, lang);
  const asTable = state.ghostView === 'table';
  for (const b of document.querySelectorAll('[data-action="ghost-view"]')) {
    b.setAttribute('aria-pressed', String(b.dataset.id === state.ghostView));
  }
  $('ghosts').hidden = asTable;
  $('ghost-table').hidden = !asTable;
  $('ghosts').dataset.found = Object.values(state.evidence).includes('found') ? 'some' : 'none'; // є знайдене — рядок коротший
  $('ghosts').innerHTML = asTable ? '' : remaining.map((g) => ghostItem(g, null, n, lang)).join('');
  $('ghost-table').innerHTML = asTable ? ghostTable(remaining, n, lang) : '';
  $('excluded-wrap').hidden = excluded.length === 0;
  $('excluded-summary').textContent = t('Виключені ({n})', { n: excluded.length });
  $('excluded').innerHTML = excluded.map(({ ghost, reason }) => ghostItem(ghost, reason, n, lang)).join('');
  renderFooter();
}

function renderDifficulty(n) {
  const nameOfLevel = (d) => (state.lang === 'en' ? d.nameEn : d.name);
  $('difficulty').innerHTML = data.difficulties
    .map(
      (d) =>
        `<button type="button" class="option" data-action="difficulty" data-id="${d.id}" aria-pressed="${d.id === state.difficulty}">${esc(nameOfLevel(d))}</button>`,
    )
    .join('');

  const current = data.difficulties.find((d) => d.id === state.difficulty);
  $('difficulty-name').textContent = nameOfLevel(current);
  $('difficulty-count').textContent = `${n} ${pluralEvidence(n)}`;
  const custom = $('custom-count');
  custom.hidden = current.evidenceCount !== null;
  custom.innerHTML =
    `<span class="options-label">${t('Скільки доказів')}</span>` +
    (current.evidenceOptions ?? [])
      .map(
        (k) =>
          `<button type="button" class="option" data-action="custom-count" data-id="${k}" aria-pressed="${k === n}">${k}</button>`,
      )
      .join('');

  const parts = [t('Привид дає {n} {word}.', { n, word: pluralEvidence(n) })];
  if (current.setupSeconds) parts.push(t('Підготовка: {n} хв.', { n: current.setupSeconds / 60 }));
  if (current.graceSeconds) parts.push(t('Пільговий період полювання: {n} с.', { n: current.graceSeconds }));
  if (n === 0) parts.push(withNames(t('Визначай за поведінкою. {mimic} усе одно показує «{orbs}».'), data.namedById, state.lang));
  $('difficulty-hint').textContent = parts.join(' ');
}

function renderEvidence(n, lang) {
  $('evidence').innerHTML = data.evidence
    .map((e) => {
      const st = state.evidence[e.id];
      const inside = st === 'found' ? glyph('check', 22) : st === 'excluded' ? glyph('cross', 20) : evidenceIcon(e.id, 25);
      return `<button type="button" class="key key-${st} ev-${st}" data-action="evidence" data-id="${e.id}" style="--ev:${esc(e.color)}"
        title="${esc(t(e.tool))}" aria-label="${esc(nameOf(e, lang))}: ${t(EVIDENCE_STATE_LABELS[st])}">
        <span class="key-icon">${inside}</span><span class="key-name">${esc(shortOf(e, lang))}</span>
      </button>`;
    })
    .join('');
  const untouched = data.evidence.every((e) => state.evidence[e.id] === 'unknown');
  const notes = [];
  if (untouched) notes.push(t('Натисни на доказ раз, якщо він є, і двічі, якщо його немає.'));
  if (n > 0 && n < 3) notes.push(t('На цій складності частина доказів схована: став «немає», лише коли впевнений.'));
  $('evidence-note').hidden = notes.length === 0;
  $('evidence-note').textContent = notes.join(' ');
}

function renderBehavior() {
  $('behavior').innerHTML = BEHAVIOR_FILTERS.map(
    (f) =>
      `<button type="button" class="toggle" data-action="behavior" data-id="${f.id}" aria-pressed="${!!state.behavior[f.id]}">${esc(t(BEHAVIOR_LABELS[f.id]))}</button>`,
  ).join('');
}

const SIGN_GROUPS = { traces: 'Сліди й спорядження', things: 'Світло, двері й речі', events: 'Події привида', hunt: 'Під час полювання' };

/**
 * «Що ти помітив?»: ознаки за місцем, де їх видно. Кожна завжди на своєму місці, а та, що вже нічого не змінить, тьмяніє.
 */
function renderSigns(remaining, lang) {
  const box = $('signs');
  const open = new Set([...box.querySelectorAll('details[open]')].map((el) => el.dataset.group));
  const names = (ids) => ids.map((id) => esc(nameOf(data.namedById.get(id), lang))).join(', ');
  const meaning = (s) =>
    s.only ? t('Лише {names}', { names: names(s.only) }) : s.not ? t('Точно не {names}', { names: names(s.not) }) : t('Схоже на: {names}', { names: names(s.like) });
  box.innerHTML = Object.entries(SIGN_GROUPS)
    .map(([group, title]) => {
      const list = data.signs.filter((s) => s.group === group);
      const marked = list.filter((s) => state.signs.includes(s.id)).length;
      const rows = list
        .map((s) => {
          const on = state.signs.includes(s.id);
          const off = !on && !isSignUseful(s, remaining);
          return `<button type="button" class="toggle sign${off ? ' sign-off' : ''}" data-action="sign" data-id="${s.id}" aria-pressed="${on}">
            <span>${esc(t(s.text))}<span class="sign-means">${meaning(s)}</span></span></button>`;
        })
        .join('');
      return `<details class="fold fold-key" data-group="${group}"${open.has(group) ? ' open' : ''}>
        <summary><span>${t(title)}${marked ? ` <span class="sign-count">${marked}</span>` : ''}</span></summary><div class="toggles">${rows}</div></details>`;
    })
    .join('');
}

const OBS_IGNORED_TEXT = {
  huntSanity: 'Жоден привид не полює при такому глузді — мабуть, це було прокляте полювання. Не враховано.',
  incenseHuntAt: 'Так рано після пахощів звичайне полювання не починається: прокляте полювання або пахощі не влучили. Не враховано.',
  cooldownHuntAt: 'Так швидко після попереднього звичайне полювання не починається: мабуть, прокляте. Не враховано.',
};

/** Блок «Під час полювань»: глузд вводиться числом, час після пахощів і паузи — таймерами. */
function renderObservations(ignored) {
  const box = $('observations');
  const obs = state.obs;
  const clear = (id) =>
    `<button type="button" class="obs-clear" data-action="obs-clear" data-id="${id}" aria-label="${t('Стерти')}">${glyph('cross', 18)}</button>`;
  const warn = (id) => (ignored.includes(id) ? `<p class="obs-warn">${t(OBS_IGNORED_TEXT[id])}</p>` : '');
  const timed = (id, label, timerTitle) =>
    `<div class="obs-row">
      <span class="obs-label">${t(label)}</span>
      ${
        obs[id] !== null
          ? `<strong class="obs-value">${seconds(obs[id])}</strong>${clear(id)}`
          : `<button type="button" class="link" data-action="go" data-id="timers">${t('Таймер «{timer}»', { timer: t(timerTitle) })}</button>`
      }
    </div>${warn(id)}`;

  const { rejected, lower } = sanityInput;
  const isRejected = rejected !== null;
  const fix = `<button type="button" class="link" data-action="obs-use" data-id="${lower}">${t('виправити на {value}%', { value: lower })}</button>`;
  const lowerNote = `<p class="obs-note">${t('Полювань було кілька — враховано найвищий глузд, {value}%. Якщо {value}% — помилка: {fix}', { value: obs.huntSanity, fix })}</p>`;
  const note = isRejected
    ? `<p class="obs-warn" id="obs-sanity-error">${t('Глузд буває від 0 до 100%. Введене не враховано.')}</p>`
    : lower !== null
      ? lowerNote
      : warn('huntSanity');
  box.innerHTML = `
    <div class="obs-row">
      <label class="obs-label" for="obs-sanity">${t('Середній глузд, коли почалось полювання')}</label>
      <span class="obs-input"><input id="obs-sanity" type="number" inputmode="numeric" min="0" max="100" step="1"
        placeholder="—" value="${esc(rejected ?? obs.huntSanity ?? '')}"${isRejected ? ' aria-invalid="true" aria-describedby="obs-sanity-error"' : ''}> %</span>
      ${isRejected || obs.huntSanity !== null ? clear('huntSanity') : ''}
    </div>${note}
    ${timed('incenseHuntAt', 'Полювання почалось після пахощів через', 'Пахощі')}
    ${timed('cooldownHuntAt', 'Нове полювання почалось після попереднього через', 'Пауза')}
    <p class="hint">${t('Глузд — з монітора у фургоні. Прокляті полювання (від проклятих предметів) не рахуй.')}</p>`;
}

/**
 * input — кожна зміна в полі: лише зберегти, щоб число не зникло, якщо сторінку оновлять просто зараз.
 * change — гравець закінчив: показати, що з цього вийшло.
 */
function onObservationInput(event) {
  const input = event.target;
  if (input.id !== 'obs-sanity') return;
  const raw = input.value.trim();
  const v = raw === '' ? null : Math.round(Number(raw));
  const fits = v !== null && v >= 0 && v <= 100; // NaN не проходить
  const wrong = !fits && (raw !== '' || input.validity?.badInput);
  const before = sanityInput.typing ? sanityInput.before : state.obs.huntSanity ?? sanityInput.before;
  const huntSanity = fits ? mergeHuntSanity(data.ghosts, before, v) : null;
  if (event.type === 'input') {
    state.obs.huntSanity = huntSanity;
    sanityInput = { ...CLEAN_SANITY, typing: true, before };
    ctx.save();
    return;
  }
  updateFromInput(() => {
    state.obs.huntSanity = huntSanity;
    sanityInput = {
      ...CLEAN_SANITY,
      rejected: wrong ? raw : null,
      before: wrong ? before : null,
      lower: fits && v < huntSanity ? v : null,
    };
  });
}

function renderSuggestion(remaining, n, lang) {
  const box = $('suggestion');
  if (remaining.length === 0) {
    box.className = 'suggestion suggestion-bad';
    box.innerHTML = t('Жоден привид не підходить. Перевір відмітки: можливо, якийсь доказ чи ознаку відмічено помилково.');
    return;
  }
  if (remaining.length === 1) {
    box.className = 'suggestion suggestion-done';
    const ghost = `<strong>${esc(nameOf(remaining[0], lang))}</strong>`;
    box.innerHTML = `${t('Це {ghost}.', { ghost })} <button type="button" class="link" data-action="table-open" data-id="${remaining[0].id}">${t('Відкрити картку')}</button>`;
    return;
  }
  const tips = suggestNextEvidence(
    data.ghosts,
    data.evidence.map((e) => e.id),
    state,
    n,
  );
  box.className = 'suggestion';

  const likely = likelyBySigns(remaining, data.signs, state.signs);
  const top = likely.filter((x) => x.count === likely[0].count).slice(0, 3);
  const likelyHtml = top.length
    ? `<p class="sugg-likely">${t('Схоже на: {names}', {
        names: top.map(({ ghost }) => `<button type="button" class="link" data-action="table-open" data-id="${ghost.id}">${esc(nameOf(ghost, lang))}</button>`).join(', '),
      })}</p>`
    : '';
  // Перевірки поведінки показуємо, коли докази вже не допомагають або привидів лишилось небагато,
  // інакше список на 20 імен тільки заважає.
  const tests = tips.length === 0 || remaining.length <= 8 ? suggestBehaviorTests(remaining, state) : [];
  const testsHtml = tests.length
    ? `<div class="sugg-tests"><div class="sugg-tests-title">${t('Розрізнити поведінкою:')}</div><ul>${tests
        .slice(0, 3)
        .map((check) => {
          const { title, detail } = formatBehaviorTest(check, lang);
          return `<li><strong>${esc(title)}:</strong> ${esc(detail)}</li>`;
        })
        .join('')}</ul></div>`
    : '';
  const signsHtml =
    tips.length === 0 || remaining.length <= 8 ? `<button type="button" class="link sugg-signs" data-action="show-signs">${t('Відмітити, що ти помітив')}</button>` : '';

  if (tips.length === 0) {
    box.innerHTML = `${likelyHtml}<div class="sugg-title">${t('Докази більше не розрізняють цих привидів')}</div>${
      testsHtml || `<div class="sugg-how">${t('Дивись на ознаки в картках привидів.')}</div>`
    }${signsHtml}`;
    return;
  }
  const [best, ...rest] = tips;
  const e = data.evidenceById.get(best.evidence);
  const alt = rest
    .slice(0, 2)
    .map((tip) => t('{name} ({a} або {b})', { name: esc(shortOf(data.evidenceById.get(tip.evidence), lang)), a: tip.ifFound, b: tip.ifNotFound }))
    .join(', ');
  box.innerHTML = `${likelyHtml}
    <div class="sugg-next" style="--ev:${esc(e.color)}">
      <span class="sugg-icon">${evidenceIcon(e.id, 40)}</span>
      <div>
        <div class="sugg-title">${t('Перевір далі: {name}', { name: esc(nameOf(e, lang)) })}</div>
        <div class="sugg-split">${t('Якщо є, лишиться {a}. Якщо немає, лишиться {b}.', { a: `<b>${best.ifFound}</b>`, b: `<b>${best.ifNotFound}</b>` })}</div>
      </div>
    </div>
    <div class="sugg-how">${esc(t(e.howTo))}</div>
    ${alt ? `<div class="sugg-alt">${t('Або перевір {list}', { list: alt })}</div>` : ''}
    ${testsHtml}${signsHtml}`;
}

/**
 * Таблиця «привиди × докази»: рядок на привида, стовпчик на доказ.
 * Кружок — доказ є в привида (колір доказу; місячно-білий — знайдено), зірка — гарантований, пунктир — фальшивий (Мімік).
 */
function ghostTable(remaining, n, lang) {
  if (!remaining.length) return '';
  const head = data.evidence
    .map(
      (e) =>
        `<th scope="col" class="th-${state.evidence[e.id]}" style="--ev:${esc(e.color)}" title="${esc(nameOf(e, lang))}: ${
          t(EVIDENCE_STATE_LABELS[state.evidence[e.id]])
        }">${evidenceIcon(e.id, 18)}<span class="sr-only">${esc(nameOf(e, lang))}</span></th>`,
    )
    .join('');
  const rows = remaining
    .map((g) => {
      const forced = n >= 1 ? g.forcedEvidence : [];
      const cells = data.evidence
        .map((e) => {
          const st = state.evidence[e.id];
          const label = nameOf(e, lang);
          if (g.evidence.includes(e.id)) {
            const isForced = forced.includes(e.id);
            return `<td><span class="dot dot-${st}${isForced ? ' dot-forced' : ''}" style="--ev:${esc(e.color)}"
              title="${esc(isForced ? t('{name} (гарантований)', { name: label }) : label)}">${isForced ? glyph('star', 14) : st === 'found' ? glyph('check', 14) : ''}</span></td>`;
          }
          if ((g.fakeEvidence ?? []).includes(e.id)) {
            return `<td><span class="dot dot-fake" style="--ev:${esc(e.color)}" title="${esc(t('{name} (фальшивий, є завжди)', { name: label }))}"></span></td>`;
          }
          return '<td><span class="dot-none" aria-hidden="true"></span></td>';
        })
        .join('');
      return `<tr>
        <th scope="row"><button type="button" class="et-name" data-action="table-open" data-id="${g.id}">${esc(nameOf(g, lang))}${
          g.needsVerification ? ` <span class="warn">${glyph('warn')}</span>` : ''
        }</button></th>${cells}</tr>`;
    })
    .join('');
  return `<table class="ghost-table">
      <thead><tr><th scope="col"><span class="sr-only">${t('Привид')}</span></th>${head}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="legend"><span><span class="dot dot-legend"></span> ${t('має такий доказ')}</span> <span><span class="dot dot-found">${glyph('check', 14)}</span> ${t('уже знайдено')}</span>
      <span><span class="dot dot-legend">${glyph('star', 14)}</span> ${t('гарантований')}</span> <span><span class="dot dot-fake dot-legend"></span> ${t('фальшивий')}</span></p>
    <p class="hint">${t('Натисни на ім\'я, щоб відкрити картку.')}</p>`;
}

function ghostItem(ghost, reason, n, lang) {
  const open = expanded.has(ghost.id);
  const forced = n >= 1 ? ghost.forcedEvidence : [];
  const badge = (id, extraClass, title, text) => {
    const e = data.evidenceById.get(id);
    return `<span class="badge badge-${state.evidence[id]}${extraClass}" style="--ev:${esc(e.color)}"${
      title ? ` title="${title}"` : ''
    }>${evidenceIcon(id, 18)}<span class="badge-name">${text}</span></span>`;
  };
  // Знайдене спершу: у списку воно в усіх однакове, тож стискається до значка (css), а решта стоїть колонками.
  const isFound = (id) => state.evidence[id] === 'found';
  const badges = ghost.evidence
    .map((id) => {
      const isForced = forced.includes(id);
      const text = `${esc(shortOf(data.evidenceById.get(id), lang))}${isForced ? glyph('star', 13) : ''}`;
      return [id, badge(id, isForced ? ' badge-forced' : '', isForced ? t('Гарантований доказ') : '', text)];
    })
    .concat(
      (ghost.fakeEvidence ?? []).map((id) => [id, badge(id, ' badge-fake', t('Фальшивий доказ, є завжди'), `+${esc(shortOf(data.evidenceById.get(id), lang))}`)]),
    )
    .sort(([a], [b]) => isFound(b) - isFound(a))
    .map(([, html]) => html)
    .join('');

  const struck = reason?.code === 'struck';
  const sideButton = !reason
    ? `<button type="button" class="ghost-side" data-action="strike" data-id="${ghost.id}" aria-label="${t('Викреслити {name}', { name: esc(nameOf(ghost, lang)) })}" title="${t('Викреслити')}">${glyph('cross', 20)}</button>`
    : struck
      ? `<button type="button" class="ghost-side" data-action="unstrike" data-id="${ghost.id}" aria-label="${t('Повернути {name}', { name: esc(nameOf(ghost, lang)) })}" title="${t('Повернути')}">${glyph('undo', 20)}</button>`
      : '';

  const otherLang = lang === 'uk' ? 'en' : 'uk';
  const details = open
    ? `<div class="ghost-details">
        <p class="alt-name">${otherLang === 'en' ? t('англ.') : t('укр.')}: ${esc(nameOf(ghost, otherLang))}</p>
        <dl>
          <div><dt>${t('Полювання')}</dt><dd>${esc(t(ghost.hunt.note))}</dd></div>
          <div><dt>${t('Швидкість')}</dt><dd>${esc(t(ghost.speed.note))}</dd></div>
          <div><dt>${t('Сила')}</dt><dd>${esc(t(ghost.strength))}</dd></div>
          <div><dt>${t('Слабкість')}</dt><dd>${esc(t(ghost.weakness))}</dd></div>
          <div><dt>${t('Ознаки')}</dt><dd><ul>${ghost.tells.map((tell) => `<li>${esc(t(tell))}</li>`).join('')}</ul></dd></div>
          ${guideTips(ghost, lang)}
        </dl>
        ${ghost.needsVerification ? `<p class="verify">${glyph('warn')} ${t('Треба звірити: {text}', { text: esc(t(ghost.verificationNotes ?? '')) })}</p>` : ''}
      </div>`
    : '';

  return `<li class="ghost${open ? ' ghost-open' : ''}" data-ghost="${ghost.id}">
    <div class="ghost-row">
      <button type="button" class="ghost-main" data-action="toggle" data-id="${ghost.id}" aria-expanded="${open}">
        <span class="ghost-name">${esc(nameOf(ghost, lang))}${
          ghost.needsVerification ? ` <span class="warn" title="${t('Дані треба звірити')}">${glyph('warn', 18)}</span>` : ''
        }</span>
        <span class="badges">${badges}</span>
        ${reason ? `<span class="reason">${esc(formatReason(reason, data.evidenceById, lang))}</span>` : ''}
      </button>
      ${sideButton}
    </div>
    ${details}
  </li>`;
}

/** Ознаки з посібника Steam. Непідтверджені другим джерелом — з ⚠. */
function guideTips(ghost, lang) {
  if (!ghost.guide?.length) return '';
  const items = ghost.guide.map(({ text, needsVerification }) => {
    const unsure = needsVerification ? ` <span class="tip-unsure" title="${t('Треба звірити')}">${glyph('warn', 15)}<span class="sr-only">${t('треба звірити')}</span></span>` : '';
    return `<li>${esc(withNames(t(text), data.namedById, lang))}${unsure}</li>`;
  });
  return `<div><dt>${t('З посібника')}</dt><dd><ul>${items.join('')}</ul></dd></div>`;
}

function renderFooter() {
  const footer = $('footer');
  if (footer.dataset.lang === state.lang) return;
  footer.dataset.lang = state.lang;
  const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
  const sources = [
    t('Дані: {wiki} ({license}), перекладено й скорочено, зібрано {date}.', {
      wiki: link('https://phasmophobia.fandom.com/wiki/Ghost', 'Phasmophobia Wiki'),
      license: link('https://www.fandom.com/licensing', 'CC BY-SA'),
      date: esc(data.ghostsMeta.collected),
    }),
    t('Ознаки «З посібника» — переказ {guide} (автор Void) і {abilities} (автор vro) зі Steam, звірено з {wiki}.', {
      guide: link('https://steamcommunity.com/sharedfiles/filedetails/?id=2856766219', 'The Ghost Handbook'),
      abilities: link('https://steamcommunity.com/sharedfiles/filedetails/?id=2931253997', 'Ghost Hidden Abilities'),
      wiki: link('https://phasmophobia.wiki.fextralife.com/Ghosts', 'Fextralife'),
    }),
    t('Місця проклятих предметів — за {wiki} і посібником {guide} (Steam).', {
      wiki: link('https://phasmophobia.wiki.fextralife.com/Cursed+Possessions', 'Fextralife'),
      guide: link('https://steamcommunity.com/sharedfiles/filedetails/?id=3467597966', 'NEFERTITI'),
    }),
    t('Назви кімнат — зі схем вікі, автор схем @fantismal; плани в помічнику спрощені й намальовані окремо.'),
    t('{mark} позначає дані, які треба звірити.', { mark: glyph('warn', 14) }),
  ];
  footer.innerHTML = `
    <p>${sources.join(' ')}</p>
    <p>${t('Неофіційний помічник від гравця, не пов\'язаний з розробниками гри. З грою не взаємодіє: усі відмітки ставиш ти.')}</p>`;
}

init();
