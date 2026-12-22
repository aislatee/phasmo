// Дрібні помічники для роботи з DOM.

export const $ = (id) => document.getElementById(id);

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Поле вводу віддає change, щойно палець чи миша торкнулись іншого місця, — ще до click.
 * Якщо саме тоді перемалювати сторінку, кнопка під пальцем зникне, і click до неї не дійде.
 * Повертає afterPress(fn): виконує fn одразу, а під час натискання — після click.
 * maxWait — запас на випадок, коли mouseup не прийшов (кнопку миші відпустили за межами вікна).
 */
export function createAfterPress(target, { maxWait = 1500 } = {}) {
  let pressed = false;
  let waiting = null;
  let fallback = null;
  const flush = () => {
    clearTimeout(fallback);
    const fn = waiting;
    waiting = null;
    fn?.();
  };
  target.addEventListener('mousedown', () => (pressed = true), true);
  target.addEventListener(
    'mouseup',
    () => {
      pressed = false;
      if (waiting) setTimeout(flush); // click іде одразу за mouseup, до таймера
    },
    true,
  );
  return (fn) => {
    if (!pressed) return fn();
    waiting = fn;
    clearTimeout(fallback);
    fallback = setTimeout(() => {
      pressed = false;
      flush();
    }, maxWait);
  };
}

// ---------- Фокус клавіатури ----------

const controlsOf = (box) => [...(box?.querySelectorAll('[data-action]') ?? [])];
const sameControl = (a, b) => a.dataset.action === b.dataset.action && a.dataset.id === b.dataset.id;
const isShown = (el) => el.isConnected && el.getClientRects().length > 0 && !el.closest('[inert]');

/** Поставити фокус на el. false, якщо елемент схований або не приймає фокуса. */
function focusOn(doc, el, options) {
  if (!el || !isShown(el)) return false;
  el.focus(options);
  if (el.matches('input')) el.select();
  return doc.activeElement === el;
}

/**
 * Виконати redraw і не загубити фокус: innerHTML замінює кнопку новою такою самою, і фокус зникає разом зі старою.
 * Повертаємо його на ту саму кнопку. Якщо її більше немає, а натискали з клавіатури, — по черзі:
 *   1) інша дія з тим самим data-id («Стоп» → «Старт» цього таймера, панель кімнати → кімната на плані);
 *   2) наступна кнопка блоку з іншою дією: другий Enter поспіль не має повторити дію над сусідом;
 *   3) сам блок, 4) активна вкладка.
 */
export function keepFocus(redraw, doc = document) {
  const from = doc.activeElement;
  if (!from || from === doc.body) return redraw();

  const keyboard = from.matches(':focus-visible');
  const boxId = from.parentElement?.closest('[id]')?.id;
  const before = controlsOf(doc.getElementById(boxId));
  const nth = before.filter((el) => sameControl(el, from)).indexOf(from);
  const following = before.slice(before.indexOf(from) + 1).filter((el) => el.dataset.action !== from.dataset.action);

  const result = redraw();

  const now = doc.activeElement;
  const movedAlready = now && now !== from && now !== doc.body;
  if (movedAlready || isShown(from)) return result;
  // На телефоні фокус у полі знову відкрив би екранну клавіатуру, яку гравець щойно закрив.
  if (from.matches('input') && globalThis.matchMedia?.('(pointer: coarse)').matches) return result;

  const box = doc.getElementById(boxId);
  const twins = controlsOf(box).filter((el) => sameControl(el, from));
  const again = from.id ? doc.getElementById(from.id) : twins[Math.min(nth, twins.length - 1)];
  if (focusOn(doc, again, { preventScroll: true, focusVisible: keyboard }) || !keyboard) return result;

  const { id } = from.dataset;
  const opensCard = (el) => Number(el.hasAttribute('aria-expanded'));
  const sameId = id ? [...doc.querySelectorAll('[data-id]')].filter((el) => el.dataset.id === id && !sameControl(el, from)) : [];
  sameId.sort((a, b) => opensCard(b) - opensCard(a));
  const next = following.map((old) => controlsOf(box).find((el) => sameControl(el, old)));
  if ([...sameId, ...next].some((el) => focusOn(doc, el))) return result;

  if (box) box.tabIndex = -1;
  [box, doc.querySelector('#tabs [aria-pressed="true"]')].some((el) => focusOn(doc, el));
  return result;
}

/** Шкала з поділок: світлих n із total. */
export const scale = (n, total) => Array.from({ length: total }, (_, i) => (i < n ? '<i class="on"></i>' : '<i></i>')).join('');
