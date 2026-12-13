// Смужка-повідомлення внизу екрана з кнопкою «Повернути» замість системних діалогів confirm().

import { $, esc } from './dom.js';

let hideTimer = null;
let currentAction = null;

/**
 * Показати повідомлення на timeout мс. Якщо задано actionLabel, поруч кнопка;
 * натискання виконує onAction і ховає смужку. Нове повідомлення замінює попереднє.
 */
export function showToast(message, { actionLabel = null, onAction = null, timeout = 6000 } = {}) {
  const box = $('toast');
  currentAction = onAction;
  box.innerHTML = `<span class="toast-msg">${esc(message)}</span>${
    actionLabel ? `<button type="button" class="toast-action">${esc(actionLabel)}</button>` : ''
  }`;
  box.hidden = false;
  // примусовий перерахунок стилів, щоб спрацювала анімація появи
  // (не requestAnimationFrame: у фоновій вкладці він не викликається, і смужка лишалась би прозорою)
  box.classList.remove('toast-show');
  void box.offsetWidth;
  box.classList.add('toast-show');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideToast, timeout);
}

export function hideToast() {
  const box = $('toast');
  clearTimeout(hideTimer);
  currentAction = null;
  box.classList.remove('toast-show');
  box.hidden = true;
}

/** Один обробник на смужку (викликати раз при старті). */
export function bindToast() {
  $('toast').addEventListener('click', (e) => {
    if (!e.target.closest('.toast-action')) return;
    const action = currentAction;
    hideToast();
    action?.();
  });
}
