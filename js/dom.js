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
