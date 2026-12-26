// «Що ти помітив?»: на телефоні — запитання внизу екрана й плитки, на комп'ютері — список у «Поведінці».

import { $, esc } from './dom.js';
import { BEHAVIOR_FILTERS, isSignUseful, nextQuestion } from './filter.js';
import { showToast } from './toast.js';
import { BEHAVIOR_LABELS, nameOf, t } from './i18n.js';

const SIGN_GROUPS = { traces: 'Сліди й спорядження', things: 'Світло, двері й речі', events: 'Події привида', hunt: 'Під час полювання' };
const TAB_LABELS = { traces: 'Сліди', things: 'Речі', events: 'Події', hunt: 'Полювання' };
const DOUBLE_TAP_MS = 400;

let current = null; // запитання на екрані: { kind, id }
let later = []; // id відкладених запитань
let answeredAt = 0;
let sheet = null; // відкриті плитки: { group, ids } — ids зібрано під час відкриття, щоб плитки не пересувались
let lastGroup = 'traces';

export const SIGN_ACTIONS = ['sign', 'ask-yes', 'ask-no', 'ask-later', 'signs-open', 'signs-close', 'signs-group', 'show-signs'];

/** ctx: { state, data, update(mutator), render() } */
export function bindSignView(ctx) {
  resetSignView();
  // На широкому екрані (телефон боком) плиток немає: закриваємо, щоб сторінка під ними не лишилась недоступною.
  window.matchMedia?.('(min-width: 700px)').addEventListener?.('change', () => closeSheet(ctx));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('hunt-overlay').hidden) closeSheet(ctx);
  });
}

/** Нове розслідування: забути відкладене й закрити плитки. */
export function resetSignView() {
  current = null;
  later = [];
  sheet = null;
  answeredAt = 0;
}

function closeSheet(ctx) {
  if (!sheet) return;
  sheet = null;
  ctx.render();
  document.querySelector('#sign-dock [data-action="signs-open"]')?.focus({ preventScroll: true });
}

const toggled = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export function handleSignAction(ctx, action, id) {
  const { state } = ctx;
  switch (action) {
    case 'sign':
      return ctx.update(() => (state.signs = toggled(state.signs, id)));
    case 'show-signs':
      return $('h-signs').scrollIntoView({ block: 'start' });
    case 'signs-open':
      sheet = { group: lastGroup, ids: null };
      ctx.render();
      return $('sign-sheet').focus({ preventScroll: true });
    case 'signs-close':
      return closeSheet(ctx);
    case 'signs-group':
      lastGroup = id;
      sheet = { ...sheet, group: id };
      return ctx.render();
    default:
      return answer(ctx, action);
  }
}

/** Відповідь на запитання. Наступне з'являється на тому ж місці, тому другий дотик одразу після першого не рахуємо. */
function answer(ctx, action) {
  const now = Date.now();
  const sinceLast = now - answeredAt; // від'ємне, якщо годинник перевели назад
  if (!current || (sinceLast >= 0 && sinceLast < DOUBLE_TAP_MS)) return;
  answeredAt = now;
  const { state } = ctx;
  const asked = current;
  current = null;
  later = later.filter((id) => id !== asked.id);
  if (action === 'ask-later') {
    later.push(asked.id);
    return ctx.render();
  }
  if (action === 'ask-no') return ctx.update(() => state.unseen.push(asked.id));

  const mark = (on) => {
    if (asked.kind === 'behavior') state.behavior[asked.id] = on;
    else state.signs = on ? [...state.signs, asked.id] : state.signs.filter((x) => x !== asked.id);
  };
  ctx.update(() => mark(true));
  const sign = ctx.data.signs.find((s) => s.id === asked.id);
  showToast(sign ? meaning(ctx, sign) : t(BEHAVIOR_LABELS[asked.id]), {
    actionLabel: t('Повернути'),
    onAction: () => {
      current = asked;
      ctx.update(() => mark(false));
    },
  });
}

/** Що означає ознака: «Лише Мімік, Обаке», «Точно не Горьо» чи «Схоже на: Фантом». */
function meaning({ data, state }, s) {
  const names = (ids) => ids.map((id) => nameOf(data.namedById.get(id), state.lang)).join(', ');
  if (s.only) return t('Лише {names}', { names: names(s.only) });
  return s.not ? t('Точно не {names}', { names: names(s.not) }) : t('Схоже на: {names}', { names: names(s.like) });
}

export function renderSigns(ctx, remaining) {
  renderList(ctx, remaining);
  renderDock(ctx, remaining);
  renderSheet(ctx, remaining);
}

/** Список на широкому екрані: кожна ознака завжди на своєму місці, а та, що вже нічого не змінить, тьмяніє. */
function renderList(ctx, remaining) {
  const { data, state } = ctx;
  const box = $('signs');
  const open = new Set([...box.querySelectorAll('details[open]')].map((el) => el.dataset.group));
  box.innerHTML = Object.entries(SIGN_GROUPS)
    .map(([group, title]) => {
      const list = data.signs.filter((s) => s.group === group);
      const marked = list.filter((s) => state.signs.includes(s.id)).length;
      const rows = list
        .map((s) => {
          const on = state.signs.includes(s.id);
          const off = !on && !isSignUseful(s, remaining);
          return `<button type="button" class="toggle sign${off ? ' sign-off' : ''}" data-action="sign" data-id="${s.id}" aria-pressed="${on}">
            <span>${esc(t(s.text))}<span class="sign-means">${esc(meaning(ctx, s))}</span></span></button>`;
        })
        .join('');
      return `<details class="fold fold-key" data-group="${group}"${open.has(group) ? ' open' : ''}>
        <summary><span>${t(title)}${count(marked)}</span></summary><div class="toggles">${rows}</div></details>`;
    })
    .join('');
}

const count = (n) => (n ? ` <span class="sign-count">${n}</span>` : '');
const markedCount = ({ state }) => state.signs.length + BEHAVIOR_FILTERS.filter((f) => state.behavior[f.id]).length;

/** Запитання внизу телефона. Не змінюється, доки на нього не відповіли або воно ще щось розрізняє. */
function renderDock(ctx, remaining) {
  const { data, state } = ctx;
  current = nextQuestion(remaining, data.signs, state, later, current?.id);
  const marked = count(markedCount(ctx));
  if (!current) {
    $('sign-dock').innerHTML = `<button type="button" class="btn dock-open" data-action="signs-open">${t('Що ти помітив?')}${marked}</button>`;
    return;
  }
  const text = current.kind === 'behavior' ? BEHAVIOR_LABELS[current.id] : data.signs.find((s) => s.id === current.id).text;
  $('sign-dock').innerHTML = `
    <div class="dock-head">
      <p class="dock-q">${esc(t(text))}?</p>
      <button type="button" class="link dock-all" data-action="signs-open">${t('Усі ознаки')}${marked}</button>
    </div>
    <div class="dock-answers">
      <button type="button" class="btn dock-yes" data-action="ask-yes">${t('Так')}</button>
      <button type="button" class="btn" data-action="ask-no">${t('Не помітив')}</button>
      <button type="button" class="btn" data-action="ask-later">${t('Інше')}</button>
    </div>`;
}

/** Плитки: відмічене й те, що ще щось скаже про можливих привидів. */
function renderSheet(ctx, remaining) {
  const { data, state } = ctx;
  if (state.tab !== 'ghost') sheet = null;
  $('sign-sheet').hidden = !sheet;
  $('sign-shade').hidden = !sheet;
  for (const id of ['ghost-lead', 'ghost-rest', 'sign-dock']) $(id).inert = Boolean(sheet);
  if (!sheet) return;

  const useful = (matches) => remaining.some(matches) && !remaining.every(matches);
  const items = [
    ...BEHAVIOR_FILTERS.map((f) => ({ id: f.id, group: 'hunt', action: 'behavior', label: BEHAVIOR_LABELS[f.id], on: state.behavior[f.id], useful: useful(f.matches) })),
    ...data.signs.map((s) => ({ id: s.id, group: s.group, action: 'sign', label: s.short ?? s.text, on: state.signs.includes(s.id), useful: isSignUseful(s, remaining) })),
  ];
  sheet.ids ??= items.filter((x) => x.on || x.useful).map((x) => x.id);
  const shown = items.filter((x) => sheet.ids.includes(x.id));
  const inGroup = shown.filter((x) => x.group === sheet.group);

  $('sign-tiles').innerHTML =
    inGroup
      .map(
        (x) =>
          `<button type="button" class="sign-tile${x.on || x.useful ? '' : ' sign-off'}" data-action="${x.action}" data-id="${x.id}" aria-pressed="${Boolean(x.on)}">${esc(t(x.label))}</button>`,
      )
      .join('') || `<p class="hint">${t('Тут уже ніщо не розрізнить привидів, що лишились.')}</p>`;
  $('sign-groups').innerHTML = Object.entries(TAB_LABELS)
    .map(([group, label]) => {
      const marked = shown.filter((x) => x.group === group && x.on).length;
      return `<button type="button" data-action="signs-group" data-id="${group}" aria-pressed="${group === sheet.group}">${t(label)}${count(marked)}</button>`;
    })
    .join('');
}
