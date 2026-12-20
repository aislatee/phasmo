// Стіна імен: усі ще можливі привиди одним блоком. Що менше їх лишилось, то більші літери.

import { $, esc } from './dom.js';
import { nameOf } from './i18n.js';

const MIN_SIZE = 20; // дрібніше вже важко влучити пальцем
const MAX_SIZE = 260;
const LEAVE_MS = 380; // скільки видно тих, хто щойно відпав
const GROW_MS = 320;

let shown = null; // { key, ids, lang } — що зараз на стіні
let leaveTimer = null;

/** Розмір літер залежить від розміру блока, тому рахуємо його знову після повороту екрана чи відкриття вкладки. */
export function bindWall() {
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => fit()).observe($('wall-box'));
  document.fonts?.ready.then(() => fit());
}

/** ghosts — усі привиди в порядку даних, remaining — ті, хто ще можливий. */
export function renderWall(ghosts, remaining, lang, reduceMotion) {
  const ids = remaining.map((g) => g.id);
  const key = `${lang} ${ids}`;
  if (shown?.key === key) return;
  const before = shown;
  shown = { key, ids, lang };
  clearTimeout(leaveTimer);

  const leaving = before?.lang === lang && !reduceMotion ? before.ids.filter((id) => !ids.includes(id)) : [];
  if (!leaving.length) return paint(remaining, [], lang);
  // Спершу ті, хто відпав, гаснуть на своїх місцях, а вже потім решта займає їхнє місце.
  paint(ghosts.filter((g) => ids.includes(g.id) || leaving.includes(g.id)), leaving, lang);
  leaveTimer = setTimeout(() => {
    const from = parseFloat($('wall').style.fontSize);
    paint(remaining, [], lang);
    const to = parseFloat($('wall').style.fontSize);
    if (from && to > from) {
      $('wall').animate?.([{ transform: `scale(${from / to})` }, { transform: 'none' }], { duration: GROW_MS, easing: 'cubic-bezier(.2,.9,.3,1)' });
    }
  }, LEAVE_MS);
}

function paint(list, leaving, lang) {
  const left = list.length - leaving.length;
  $('wall-box').dataset.left = left > 1 || leaving.length ? 'many' : left === 1 ? 'one' : 'none';
  $('wall').innerHTML = list.length
    ? list
        .map(
          (g) =>
            `<li${leaving.includes(g.id) ? ' class="gone"' : ''}><button type="button" tabindex="-1" data-action="table-open" data-id="${g.id}">${esc(nameOf(g, lang))}</button></li>`,
        )
        .join('')
    : '<li>Жоден</li><li>не підходить</li>';
  fit();
}

/** Найбільші літери, з якими всі імена вміщаються в блок. */
function fit() {
  const wall = $('wall');
  const box = $('wall-box');
  box.classList.remove('wall-tall');
  if (!wall.clientHeight) return; // вкладку сховано
  const fits = (px) => {
    wall.style.fontSize = `${px}px`;
    return wall.scrollHeight <= wall.clientHeight && wall.scrollWidth <= wall.clientWidth;
  };
  let low = MIN_SIZE;
  let high = MAX_SIZE;
  while (high - low > 1) {
    const middle = Math.round((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle;
  }
  if (!fits(low)) box.classList.add('wall-tall'); // навіть найменші не влізли: хай блок буде вищим
}
