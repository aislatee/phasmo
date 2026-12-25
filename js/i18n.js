// Мова сторінки: переклад текстів, назви з даних, причини й поради словами.

import { EN } from './en.js';

let current = 'uk';
let dataTexts = {}; // переклади текстів із data/*.json, див. data/en.json

/** Мова всіх наступних t(). Сторінка задає її перед малюванням. */
export function setLang(lang) {
  current = lang === 'en' ? 'en' : 'uk';
}

export function setDataTexts(texts) {
  dataTexts = texts;
}

/**
 * Український рядок мовою сторінки: t('з {total}', { total: 30 }) → «з 30» або «of 30».
 * Ключ перекладу — сам рядок. Немає перекладу — лишається українською. Мітки, яких немає в params
 * (назви привидів і доказів), не чіпає: їх вставляє withNames.
 */
export function t(text, params = {}) {
  const found = current === 'en' ? (EN[text] ?? dataTexts[text] ?? text) : text;
  return found.replace(/\{(\w+)\}/g, (mark, key) => (Object.hasOwn(params, key) ? params[key] : mark));
}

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
  if (mod10 === 1 && mod100 !== 11) return t('доказ');
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return t('докази');
  return t('доказів');
}

/** 1 привид, 2 привиди, 5 привидів */
export function pluralGhosts(n) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return t('привид');
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return t('привиди');
  return t('привидів');
}

/**
 * Порада, як шукати кімнату термометром. Точного порогу немає: кімнати стартують з 20 °C,
 * якщо щиток увімкнено, або з температури погоди (5–16 °C), якщо вимкнено (вікі: Temperature).
 */
export function temperatureHint(difficulty) {
  const on = difficulty?.fuseOnAtStart;
  const main =
    on === true
      ? t('Щиток на початку ввімкнено, тож у приміщеннях 20 °C. Шукай кімнату, де помітно менше, ніж в інших.')
      : on === false
        ? t('Щиток на початку вимкнено, тож прохолодно всюди (5–16 °C, залежно від погоди). Увімкни його: звичайні кімнати почнуть грітися, а кімната привида — ні.')
        : t('Шукай кімнату, холоднішу за інші. Зі ввімкненим щитком звичайні кімнати прогріваються до 20 °C.');
  return `${main} ${t('Термометр I рівня повільний: постій у кімнаті 15–20 с.')}`;
}

/** Людський текст причини, чому привида виключено. */
export function formatReason(reason, evidenceById, lang) {
  const ev = (id) => t('«{name}»', { name: shortOf(evidenceById.get(id), lang) });
  switch (reason.code) {
    case 'struck':
      return t('викреслено вручну');
    case 'notInEvidence':
      return t('не має доказу {ev}', { ev: ev(reason.evidence) });
    case 'fakeAlwaysShown':
      return t('завжди показує {ev}, а його відмічено як «немає»', { ev: ev(reason.evidence) });
    case 'forcedAlwaysShown':
      return t('на цій складності завжди показує {ev}, а його відмічено як «немає»', { ev: ev(reason.evidence) });
    case 'tooManyEvidence':
      return t('не може показати таку комбінацію, коли дає {n} {word}', { n: reason.evidenceCount, word: pluralEvidence(reason.evidenceCount) });
    case 'tooFewEvidence':
      return t('відмічено «немає» для його доказу: {list}', { list: reason.evidence.map(ev).join(', ') });
    case 'behavior':
      return t('не поводиться так: {what}', { what: t(BEHAVIOR_LABELS[reason.filter]).toLowerCase() });
    case 'sign':
      return t('так не може: «{what}»', { what: t(reason.text) });
    case 'huntSanity':
      return reason.limit >= 100
        ? t('не може полювати при глузді {value}%', reason)
        : t('полює лише при глузді до {limit}%, а полювання почалось при {value}%', reason);
    case 'incense':
      return t('після пахощів не полює раніше ніж через {limit}, а полювання почалось через {value}', { limit: seconds(reason.limit), value: seconds(reason.value) });
    case 'cooldown':
      return t('між полюваннями чекає щонайменше {limit}, а нове почалось через {value}', { limit: seconds(reason.limit), value: seconds(reason.value) });
    default:
      return reason.code;
  }
}

/** 75 → «1:15», 20 → «20 с» або «20 s» */
export function seconds(s) {
  if (s < 60) return t('{s} с', { s });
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
  const list = (g) => (g === largest && g.ghosts.length > 3 ? t('решта ({n})', { n: g.ghosts.length }) : names(g.ghosts));

  if (test.id === 'incense' || test.id === 'cooldown') {
    const lead = test.id === 'incense' ? t('полюють не раніше ніж через') : t('нове полювання не раніше ніж через');
    return {
      title: t(TEST_TITLES[test.id]),
      detail: `${lead}: ${test.groups.map((g) => `${seconds(g.value)} — ${list(g)}`).join('; ')}`,
    };
  }
  // двійкові перевірки: група 1 — «так можуть», група 0 — «не можуть»; показуємо меншу
  const yes = test.groups.find((g) => g.value === 1)?.ghosts ?? [];
  const no = test.groups.find((g) => g.value === 0)?.ghosts ?? [];
  const title = t(TEST_TITLES[test.id] ?? BEHAVIOR_LABELS[test.id]);
  if (test.id === 'huntSanity') {
    const { limit = 50 } = test;
    return {
      title,
      detail: yes.length <= no.length ? t('вище {limit}% полюють лише {names}', { limit, names: names(yes) }) : t('вище {limit}% не полюють {names}', { limit, names: names(no) }),
    };
  }
  return {
    title,
    detail: yes.length <= no.length ? t('так може лише {names}', { names: names(yes) }) : t('так можуть усі, крім {names}', { names: names(no) }),
  };
}
