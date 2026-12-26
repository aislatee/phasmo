// Стан розслідування і збереження в localStorage.

import { EVIDENCE_STATES, BEHAVIOR_FILTERS } from './filter.js';
import { normalizeMarks } from './rooms.js';

export const STORAGE_KEY = 'phasmo-helper:v1';
export const TABS = ['ghost', 'room', 'scenario']; // scenario — вкладка «Таймери»
const MAX_NOTES = 20000;

/** localStorage або null, якщо браузер його не дає: із забороною на дані сайтів падає вже саме звернення. */
export function browserStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Мова зі збереженого стану. Потрібна ще до завантаження даних: для «Завантаження…» і помилок. */
export function savedLang(storage) {
  try {
    return JSON.parse(storage.getItem(STORAGE_KEY)).lang === 'en' ? 'en' : 'uk';
  } catch {
    return 'uk';
  }
}

/**
 * previous — стан, з якого переносяться налаштування, що не залежать від конкретного
 * розслідування: складність, мова, вкладка, «не вимикати екран», обрана карта, ваги кімнат.
 */
export function createInitialState(evidenceIds, previous) {
  return {
    version: 1,
    tab: previous?.tab ?? 'ghost',
    difficulty: previous?.difficulty ?? 'professional',
    customEvidenceCount: previous?.customEvidenceCount ?? 3,
    lang: previous?.lang ?? 'uk',
    keepAwake: previous?.keepAwake ?? false,
    ghostView: previous?.ghostView ?? 'list', // 'list' | 'table'
    roomView: previous?.roomView ?? 'plan', // 'plan' | 'tiles'
    evidence: Object.fromEntries(evidenceIds.map((id) => [id, 'unknown'])),
    behavior: Object.fromEntries(BEHAVIOR_FILTERS.map((f) => [f.id, false])),
    obs: { huntSanity: null, incenseHuntAt: null, cooldownHuntAt: null }, // числові спостереження
    signs: [], // id побачених ознак
    unseen: [], // id ознак і поведінки, про які гравець відповів «Не помітив»
    struck: [],
    mapId: previous?.mapId ?? null,
    rooms: {},
    roomWeights: { ...(previous?.roomWeights ?? {}) },
    timers: {}, // id таймера → мітка часу старту (мс)
    notes: '',
  };
}

/** Нове розслідування: скидає відмітки, лишає складність, мову, карту й ваги. */
export function resetInvestigation(state, evidenceIds) {
  return createInitialState(evidenceIds, state);
}

/**
 * Читає стан і відкидає все невідоме або пошкоджене,
 * щоб старі чи зіпсовані дані не ламали сторінку.
 * options: { mapIds, weightKeys, timerIds, signIds } — допустимі id для перевірки.
 */
export function loadState(storage, evidenceIds, difficultyIds, ghostIds, options = {}) {
  const { mapIds = [], weightKeys = [], timerIds = [], signIds = [] } = options;
  const base = createInitialState(evidenceIds);
  let saved;
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    return base;
  }
  if (!saved || typeof saved !== 'object') return base;

  if (TABS.includes(saved.tab)) base.tab = saved.tab;
  if (difficultyIds.includes(saved.difficulty)) base.difficulty = saved.difficulty;
  if ([0, 1, 2, 3].includes(saved.customEvidenceCount)) base.customEvidenceCount = saved.customEvidenceCount;
  if (saved.lang === 'uk' || saved.lang === 'en') base.lang = saved.lang;
  if (typeof saved.keepAwake === 'boolean') base.keepAwake = saved.keepAwake;
  if (saved.ghostView === 'list' || saved.ghostView === 'table') base.ghostView = saved.ghostView;
  if (saved.roomView === 'plan' || saved.roomView === 'tiles') base.roomView = saved.roomView;
  for (const id of evidenceIds) {
    if (EVIDENCE_STATES.includes(saved.evidence?.[id])) base.evidence[id] = saved.evidence[id];
  }
  for (const id of Object.keys(base.behavior)) {
    if (typeof saved.behavior?.[id] === 'boolean') base.behavior[id] = saved.behavior[id];
  }
  const validObs = { huntSanity: [0, 100], incenseHuntAt: [0, 3600], cooldownHuntAt: [0, 3600] };
  for (const [id, [min, max]] of Object.entries(validObs)) {
    const v = saved.obs?.[id];
    if (Number.isInteger(v) && v >= min && v <= max) base.obs[id] = v;
  }
  // Старий фільтр «полював при глузді вище 50%» → спостереження «полював при 51%».
  if (saved.behavior?.earlyHunt === true && base.obs.huntSanity === null) base.obs.huntSanity = 51;
  if (Array.isArray(saved.signs)) base.signs = signIds.filter((id) => saved.signs.includes(id));
  if (Array.isArray(saved.unseen)) base.unseen = [...signIds, ...BEHAVIOR_FILTERS.map((f) => f.id)].filter((id) => saved.unseen.includes(id));
  if (Array.isArray(saved.struck)) {
    base.struck = saved.struck.filter((id) => ghostIds.includes(id));
  }

  if (mapIds.includes(saved.mapId)) {
    base.mapId = saved.mapId;
    if (saved.rooms && typeof saved.rooms === 'object') {
      for (const [roomId, raw] of Object.entries(saved.rooms)) {
        const marks = normalizeMarks(raw);
        if (marks) base.rooms[roomId] = marks;
      }
    }
  }
  for (const key of weightKeys) {
    const v = saved.roomWeights?.[key];
    if (typeof v === 'number' && Number.isFinite(v)) base.roomWeights[key] = v;
  }
  for (const id of timerIds) {
    const v = saved.timers?.[id];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) base.timers[id] = v;
  }
  if (typeof saved.notes === 'string') base.notes = saved.notes.slice(0, MAX_NOTES);
  return base;
}

export function saveState(storage, state) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false; // приватний режим або переповнене сховище
  }
}
