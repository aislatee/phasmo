// Чиста логіка визначення привида. Без DOM, щоб її можна було тестувати в Node.

export const EVIDENCE_STATES = ['unknown', 'found', 'excluded'];

/** Наступний стан доказу при натисканні: ? → є → немає → ? */
export function nextEvidenceState(current) {
  const i = EVIDENCE_STATES.indexOf(current);
  return EVIDENCE_STATES[(i + 1) % EVIDENCE_STATES.length];
}

/** Скільки доказів дає привид на обраній складності. */
export function resolveEvidenceCount(difficulties, difficultyId, customCount) {
  const difficulty = difficulties.find((d) => d.id === difficultyId);
  if (!difficulty) throw new Error(`Невідома складність: ${difficultyId}`);
  if (difficulty.evidenceCount !== null && difficulty.evidenceCount !== undefined) {
    return difficulty.evidenceCount;
  }
  const n = Number(customCount);
  return Number.isInteger(n) && n >= 0 && n <= 3 ? n : 3;
}

function splitEvidence(evidenceState) {
  const found = [];
  const excluded = [];
  for (const [id, value] of Object.entries(evidenceState ?? {})) {
    if (value === 'found') found.push(id);
    else if (value === 'excluded') excluded.push(id);
  }
  return { found, excluded };
}

/**
 * Чи може привид показати таку картину доказів.
 * Привид показує рівно N своїх доказів (S ⊆ E, |S| = N). Гарантований доказ
 * завжди входить у S, якщо N ≥ 1. Фальшиві докази (орби Міміка) є завжди.
 * Повертає null, якщо привид можливий, або причину виключення.
 */
export function checkEvidence(ghost, evidenceState, evidenceCount) {
  const { found, excluded } = splitEvidence(evidenceState);
  const own = ghost.evidence;
  const fake = ghost.fakeEvidence ?? [];
  const forced = evidenceCount >= 1 ? ghost.forcedEvidence ?? [] : [];

  for (const id of found) {
    if (!own.includes(id) && !fake.includes(id)) {
      return { code: 'notInEvidence', evidence: id };
    }
  }
  for (const id of excluded) {
    if (fake.includes(id)) return { code: 'fakeAlwaysShown', evidence: id };
    if (forced.includes(id)) return { code: 'forcedAlwaysShown', evidence: id };
  }

  const required = new Set([...forced, ...found.filter((id) => own.includes(id))]);
  if (required.size > evidenceCount) {
    return { code: 'tooManyEvidence', evidenceCount };
  }

  const ownExcluded = own.filter((id) => excluded.includes(id));
  if (own.length - ownExcluded.length < evidenceCount) {
    return { code: 'tooFewEvidence', evidence: ownExcluded };
  }
  return null;
}

/**
 * Фільтри за поведінкою. Кожен залишає лише тих привидів, які МОЖУТЬ так поводитися,
 * тож позначати варто тільки те, що точно бачив.
 */
export const BEHAVIOR_FILTERS = [
  { id: 'fast', matches: (g) => g.speed.fast },
  { id: 'slow', matches: (g) => g.speed.slow },
  { id: 'noLos', matches: (g) => g.speed.noLosAcceleration },
  { id: 'voice', matches: (g) => g.hunt.ignoresVoice },
];

/**
 * Спостереження з числами (state.obs):
 *  huntSanity     — середній глузд команди, коли почалось полювання (%);
 *  incenseHuntAt  — через скільки секунд після пахощів почалось полювання;
 *  cooldownHuntAt — через скільки секунд після кінця попереднього полювання почалось нове.
 * Привид можливий, якщо він МІГ так зробити: поріг глузду ≥ спостереженого, а його
 * мінімальний час після пахощів / пауза ≤ спостереженого.
 */
export const OBSERVATIONS = ['huntSanity', 'incenseHuntAt', 'cooldownHuntAt'];

/**
 * Відкидає спостереження, яких жоден привид не міг дати звичайним полюванням
 * (напр., полювання через 40 с після пахощів — це прокляте полювання або пахощі не влучили).
 * Повертає { obs, ignored: [id спостереження] }.
 */
export function usableObservations(ghosts, obs) {
  const result = { huntSanity: null, incenseHuntAt: null, cooldownHuntAt: null };
  const ignored = [];
  if (!obs) return { obs: result, ignored };
  const minOf = (pick) => Math.min(...ghosts.map(pick));
  const maxOf = (pick) => Math.max(...ghosts.map(pick));
  const take = (id, value, possible) => {
    if (value === null || value === undefined) return;
    if (possible) result[id] = value;
    else ignored.push(id);
  };
  take('huntSanity', obs.huntSanity, obs.huntSanity <= maxOf((g) => g.hunt.maxSanity));
  take('incenseHuntAt', obs.incenseHuntAt, obs.incenseHuntAt >= minOf((g) => g.hunt.incenseSeconds));
  take('cooldownHuntAt', obs.cooldownHuntAt, obs.cooldownHuntAt >= minOf((g) => g.hunt.cooldownSeconds));
  return { obs: result, ignored };
}

/**
 * Полювань за розслідування буває кілька, а спостереження зберігаємо одне. Привид можливий,
 * якщо вкладається в кожне з них, тож досить найсуворішого: найшвидшого полювання або найвищого
 * глузду. Значення, неможливе для звичайного полювання, не перекриває придатного.
 * previous може бути null.
 */
function mergeObservation(ghosts, id, previous, next, strictest) {
  const usable = [previous, next].filter((v) => usableObservations(ghosts, { [id]: v }).obs[id] !== null);
  return usable.length ? strictest(...usable) : next;
}

/** id — incenseHuntAt або cooldownHuntAt. */
export const mergeHuntTime = (ghosts, id, previous, next) => mergeObservation(ghosts, id, previous, next, Math.min);
export const mergeHuntSanity = (ghosts, previous, next) => mergeObservation(ghosts, 'huntSanity', previous, next, Math.max);

/** Дописати кожному привиду ознаки, які його виключають (data.signs з ghosts.json). */
export function applySigns(ghosts, signs = []) {
  for (const g of ghosts) {
    g.ruledOutBy = signs.filter((s) => (s.only && !s.only.includes(g.id)) || s.not?.includes(g.id)).map(({ id, text }) => ({ id, text }));
  }
  return ghosts;
}

/** Чи ознака ще щось скаже про привидів, що лишились. */
export function isSignUseful(sign, remaining) {
  const named = remaining.filter((g) => (sign.only ?? sign.not ?? sign.like).includes(g.id)).length;
  return named > 0 && named < remaining.length;
}

// Скільки варта відповідь «Так». Заборонене одному бачать часто, вирішальне — рідко, а схоже нікого не виключає.
const ANSWER_WORTH = { not: 1, only: 0.5, like: 0.25 };

/**
 * Про що спитати далі: { kind: 'sign' | 'behavior', id } або null, коли відповідь уже нічого не змінить.
 * Першим іде те, що ділить привидів найрівніше. Про полювання питаємо, коли воно вже було (або нема про що інше),
 * відкладене (later) — в останню чергу. Запитання keep лишається, доки воно корисне й без відповіді.
 */
export function nextQuestion(remaining, signs, state, later = [], keep = null) {
  const marked = (id) => state.signs.includes(id) || state.behavior[id];
  const huntSeen =
    Boolean(state.timers?.hunt) ||
    Object.values(state.obs ?? {}).some((v) => v != null) ||
    BEHAVIOR_FILTERS.some((f) => state.behavior[f.id]) ||
    signs.some((s) => s.group === 'hunt' && state.signs.includes(s.id));
  const questions = [
    ...BEHAVIOR_FILTERS.map((f) => ({ kind: 'behavior', id: f.id, hunt: true, worth: 1, named: remaining.filter(f.matches).length })),
    ...signs.map((s) => {
      const rule = Object.keys(ANSWER_WORTH).find((r) => s[r]);
      return { kind: 'sign', id: s.id, hunt: s.group === 'hunt', worth: ANSWER_WORTH[rule], named: remaining.filter((g) => s[rule].includes(g.id)).length };
    }),
  ].filter((q) => q.named > 0 && q.named < remaining.length && !marked(q.id) && !state.unseen.includes(q.id));

  const value = (q) => q.worth * q.named * (remaining.length - q.named);
  const turn = (q) => (later.includes(q.id) ? 2 + later.indexOf(q.id) : Number(q.hunt && !huntSeen));
  const best = questions.find((q) => q.id === keep) ?? questions.sort((a, b) => turn(a) - turn(b) || value(b) - value(a))[0];
  return best ? { kind: best.kind, id: best.id } : null;
}

/** На кого з можливих схоже побачене (ознаки like): [{ ghost, count }], спершу ті, на кого вказує більше. */
export function likelyBySigns(remaining, signs, marked) {
  const seen = signs.filter((s) => s.like && marked.includes(s.id));
  return remaining
    .map((ghost) => ({ ghost, count: seen.filter((s) => s.like.includes(ghost.id)).length }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count);
}

function checkObservations(ghost, obs) {
  if (!obs) return null;
  if (obs.huntSanity !== null && obs.huntSanity !== undefined && ghost.hunt.maxSanity < obs.huntSanity) {
    return { code: 'huntSanity', value: obs.huntSanity, limit: ghost.hunt.maxSanity };
  }
  if (obs.incenseHuntAt !== null && obs.incenseHuntAt !== undefined && ghost.hunt.incenseSeconds > obs.incenseHuntAt) {
    return { code: 'incense', value: obs.incenseHuntAt, limit: ghost.hunt.incenseSeconds };
  }
  if (obs.cooldownHuntAt !== null && obs.cooldownHuntAt !== undefined && ghost.hunt.cooldownSeconds > obs.cooldownHuntAt) {
    return { code: 'cooldown', value: obs.cooldownHuntAt, limit: ghost.hunt.cooldownSeconds };
  }
  return null;
}

/**
 * Повна перевірка одного привида: ручне викреслення, докази, поведінка, ознаки, спостереження.
 * state.obs тут уже має бути очищений через usableObservations (це роблять filterGhosts і suggestNextEvidence).
 */
export function checkGhost(ghost, state, evidenceCount) {
  if (state.struck?.includes(ghost.id)) return { code: 'struck' };
  const evidenceReason = checkEvidence(ghost, state.evidence, evidenceCount);
  if (evidenceReason) return evidenceReason;
  for (const filter of BEHAVIOR_FILTERS) {
    if (state.behavior?.[filter.id] && !filter.matches(ghost)) {
      return { code: 'behavior', filter: filter.id };
    }
  }
  const sign = ghost.ruledOutBy?.find((s) => state.signs?.includes(s.id));
  if (sign) return { code: 'sign', text: sign.text };
  return checkObservations(ghost, state.obs);
}

export function filterGhosts(ghosts, state, evidenceCount) {
  const { obs, ignored } = usableObservations(ghosts, state.obs);
  const clean = { ...state, obs };
  const remaining = [];
  const excluded = [];
  for (const ghost of ghosts) {
    const reason = checkGhost(ghost, clean, evidenceCount);
    if (reason) excluded.push({ ghost, reason });
    else remaining.push(ghost);
  }
  return { remaining, excluded, ignoredObservations: ignored };
}

/**
 * Глузд, вище якого полює лише частина привидів. Звичні 50%, якщо вони розрізняють; інакше поріг,
 * який ділить список найрівніше. null — пороги в усіх однакові.
 */
function sanityLimit(ghosts) {
  const limits = [...new Set(ghosts.map((g) => g.hunt.maxSanity))].sort((a, b) => a - b);
  const highest = limits.pop();
  if (!limits.length) return null;
  if (limits[0] <= 50 && highest > 50) return 50;
  const largerPart = (limit) => {
    const above = ghosts.filter((g) => g.hunt.maxSanity > limit).length;
    return Math.max(above, ghosts.length - above);
  };
  return limits.reduce((best, limit) => (largerPart(limit) < largerPart(best) ? limit : best));
}

/**
 * Які перевірки поведінки ще можуть розділити привидів, що лишились.
 * Повертає [{ id, groups: [{ value, ghosts }] }] — групи за значенням, від меншого;
 * для глузду ще й limit: група 1 полює і вище нього, група 0 — ні.
 * Перевірку, яку вже зроблено (є спостереження чи позначка), не пропонує.
 */
export function suggestBehaviorTests(remaining, state) {
  if (remaining.length < 2) return [];
  const obs = state.obs ?? {};
  const limit = sanityLimit(remaining);
  const tests = [];
  const groupBy = (pick) => {
    const map = new Map();
    for (const g of remaining) {
      const v = pick(g);
      if (!map.has(v)) map.set(v, []);
      map.get(v).push(g);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([value, ghosts]) => ({ value, ghosts }));
  };
  const add = (id, done, pick) => {
    if (done) return;
    const groups = groupBy(pick);
    if (groups.length > 1) tests.push(id === 'huntSanity' ? { id, limit, groups } : { id, groups });
  };
  add('incense', obs.incenseHuntAt != null, (g) => g.hunt.incenseSeconds);
  add('cooldown', obs.cooldownHuntAt != null, (g) => g.hunt.cooldownSeconds);
  add('huntSanity', obs.huntSanity != null, (g) => (g.hunt.maxSanity > limit ? 1 : 0));
  for (const f of BEHAVIOR_FILTERS) add(f.id, state.behavior?.[f.id], (g) => (f.matches(g) ? 1 : 0));
  return tests;
}

/**
 * Який доказ перевірити далі. Для кожного невідомого доказу рахуємо, скільки
 * привидів лишиться, якщо його знайти і якщо його виключити. Найкращий той,
 * у якого гірший з двох результатів найменший (найрівніше ділить список).
 */
export function suggestNextEvidence(ghosts, evidenceIds, state, evidenceCount) {
  const { remaining } = filterGhosts(ghosts, state, evidenceCount);
  const total = remaining.length;
  if (total <= 1) return [];
  const clean = { ...state, obs: usableObservations(ghosts, state.obs).obs };

  const options = [];
  for (const id of evidenceIds) {
    const current = state.evidence?.[id] ?? 'unknown';
    if (current !== 'unknown') continue;
    const count = (value) => {
      const trial = { ...clean, evidence: { ...clean.evidence, [id]: value } };
      return remaining.filter((g) => checkGhost(g, trial, evidenceCount) === null).length;
    };
    const ifFound = count('found');
    const ifNotFound = count('excluded');
    // Немає сенсу шукати: знайти неможливо, або результат нічого не змінить.
    if (ifFound === 0 || ifNotFound === 0) continue;
    if (ifFound === total && ifNotFound === total) continue;
    options.push({ evidence: id, ifFound, ifNotFound });
  }

  const order = new Map(evidenceIds.map((id, i) => [id, i]));
  options.sort(
    (a, b) =>
      Math.max(a.ifFound, a.ifNotFound) - Math.max(b.ifFound, b.ifNotFound) ||
      a.ifFound + a.ifNotFound - (b.ifFound + b.ifNotFound) ||
      order.get(a.evidence) - order.get(b.evidence),
  );
  return options;
}
