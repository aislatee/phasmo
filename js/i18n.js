// Тексти інтерфейсу (українською) і назви з даних з перемикачем укр/англ.

export const BEHAVIOR_LABELS = {
  fast: 'Одразу швидкий, без поступового розгону',
  slow: 'Помітно повільніший за звичайного',
  noLos: 'Не розганяється, коли бачить гравця',
  voice: 'Не чує голосу за 3–9 м на тому ж поверсі',
};

export const EVIDENCE_STATE_LABELS = {
  unknown: 'невідомо',
  found: 'є',
  excluded: 'немає',
};

export const EVIDENCE_STATE_MARKS = {
  unknown: '?',
  found: '✓',
  excluded: '✕',
};

export function nameOf(entity, lang) {
  return entity.name[lang] ?? entity.name.en;
}

/** Назви привидів і доказів у тексті з даних: «{demon} уже може полювати» → «Демон…» або «Demon…». byId — Map усіх привидів і доказів. */
export function withNames(text, byId, lang) {
  return text.replace(/\{(\w+)\}/g, (mark, id) => (byId.has(id) ? nameOf(byId.get(id), lang) : mark));
}

export function shortOf(evidence, lang) {
  return evidence.short?.[lang] ?? nameOf(evidence, lang);
}

/** 1 доказ, 2 докази, 5 доказів, 0 доказів */
export function pluralEvidence(n) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'доказ';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'докази';
  return 'доказів';
}

/** 1 привид, 2 привиди, 5 привидів */
export function pluralGhosts(n) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'привид';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'привиди';
  return 'привидів';
}

/**
 * Порада, як шукати кімнату термометром. Точного порогу немає: кімнати стартують з 20 °C,
 * якщо щиток увімкнено, або з температури погоди (5–16 °C), якщо вимкнено (вікі: Temperature).
 */
export function temperatureHint(difficulty) {
  const on = difficulty?.fuseOnAtStart;
  const main =
    on === true
      ? 'Щиток на початку ввімкнено, тож у приміщеннях 20 °C. Шукай кімнату, де помітно менше, ніж в інших.'
      : on === false
        ? 'Щиток на початку вимкнено, тож прохолодно всюди (5–16 °C, залежно від погоди). Увімкни його: звичайні кімнати почнуть грітися, а кімната привида — ні.'
        : 'Шукай кімнату, холоднішу за інші. Зі ввімкненим щитком звичайні кімнати прогріваються до 20 °C.';
  return `${main} Термометр I рівня повільний: постій у кімнаті 15–20 с.`;
}

/** Людський текст причини, чому привида виключено. */
export function formatReason(reason, evidenceById, lang) {
  const ev = (id) => `«${shortOf(evidenceById.get(id), lang)}»`;
  switch (reason.code) {
    case 'struck':
      return 'викреслено вручну';
    case 'notInEvidence':
      return `не має доказу ${ev(reason.evidence)}`;
    case 'fakeAlwaysShown':
      return `завжди показує ${ev(reason.evidence)}, а його відмічено як «немає»`;
    case 'forcedAlwaysShown':
      return `на цій складності завжди показує ${ev(reason.evidence)}, а його відмічено як «немає»`;
    case 'tooManyEvidence':
      return `не може показати таку комбінацію, коли дає ${reason.evidenceCount} ${pluralEvidence(reason.evidenceCount)}`;
    case 'tooFewEvidence':
      return `відмічено «немає» для його доказу: ${reason.evidence.map(ev).join(', ')}`;
    case 'behavior':
      return `не поводиться так: ${BEHAVIOR_LABELS[reason.filter].toLowerCase()}`;
    case 'huntSanity':
      return reason.limit >= 100
        ? `не може полювати при глузді ${reason.value}%`
        : `полює лише при глузді до ${reason.limit}%, а полювання почалось при ${reason.value}%`;
    case 'incense':
      return `після пахощів не полює раніше ніж через ${seconds(reason.limit)}, а полювання почалось через ${seconds(reason.value)}`;
    case 'cooldown':
      return `між полюваннями чекає щонайменше ${seconds(reason.limit)}, а нове почалось через ${seconds(reason.value)}`;
    default:
      return reason.code;
  }
}

/** 75 → «1:15», 20 → «20 с» */
export function seconds(s) {
  if (s < 60) return `${s} с`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const TEST_TITLES = {
  incense: 'Тест пахощів',
  cooldown: 'Пауза між полюваннями',
  huntSanity: 'Глузд на початку полювання',
};

/**
 * Текст перевірки поведінки з suggestBehaviorTests: { title, detail }.
 * У detail групи «значення: привиди»; найбільшу групу названо «решта», щоб не перелічувати 20 імен.
 */
export function formatBehaviorTest(test, lang) {
  const names = (ghosts) => ghosts.map((g) => nameOf(g, lang)).join(', ');
  const largest = test.groups.reduce((a, b) => (b.ghosts.length > a.ghosts.length ? b : a));
  const list = (g) => (g === largest && g.ghosts.length > 3 ? `решта (${g.ghosts.length})` : names(g.ghosts));

  if (test.id === 'incense' || test.id === 'cooldown') {
    const lead = test.id === 'incense' ? 'полюють не раніше ніж через' : 'нове полювання не раніше ніж через';
    return {
      title: TEST_TITLES[test.id],
      detail: `${lead}: ${test.groups.map((g) => `${seconds(g.value)} — ${list(g)}`).join('; ')}`,
    };
  }
  // двійкові перевірки: група 1 — «так можуть», група 0 — «не можуть»; показуємо меншу
  const yes = test.groups.find((g) => g.value === 1)?.ghosts ?? [];
  const no = test.groups.find((g) => g.value === 0)?.ghosts ?? [];
  const title = TEST_TITLES[test.id] ?? BEHAVIOR_LABELS[test.id];
  if (test.id === 'huntSanity') {
    return {
      title,
      detail: yes.length <= no.length ? `вище 50% полюють лише ${names(yes)}` : `вище 50% не полюють ${names(no)}`,
    };
  }
  return {
    title,
    detail: yes.length <= no.length ? `так може лише ${names(yes)}` : `так можуть усі, крім ${names(no)}`,
  };
}
