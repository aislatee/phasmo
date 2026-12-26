// Вкладка «Кімната»: вибір карти, відмітки кімнат, порада, ваги.

import { resolveMap, cursedPlaces, rankRooms, suggestRoom, effectiveWeights, emptyMarks, nextTemp, nextEmf, setPinned, setClosed, quickMark } from './rooms.js';
import { planFor, buildFloor, fitLabel, scrollToFit } from './plan.js';
import { $, esc, scale } from './dom.js';
import { showToast } from './toast.js';
import { nameOf, shortOf, t, temperatureHint } from './i18n.js';
import { evidenceIcon, glyph, glyphShape } from './icons.js';

const SIZE_LABELS = { small: 'Малі', medium: 'Середні', large: 'Великі' };
const TEMP_LABELS = { cold: 'холодніше', freezing: 'мінус' };
const TEMP_BUTTONS = { null: 'Температура', cold: 'Холодніше', freezing: 'Мінус' };

let expandedRoom = null; // id розгорнутої кімнати (одна за раз)
let scrollToRoom = null;
let openItem = null; // id проклятого предмета з відкритим поясненням: його кімнату обведено на плані

const ZOOMS = [1, 1.5, 2, 3];
let zoom = 0; // індекс у ZOOMS
const TOOLS = ['empty', 'cold', 'here', 'more']; // «Ще» відкриває панель з усіма відмітками
let tool = 'empty'; // що ставить дотик до кімнати
const MANY_FLOORS = 4; // від стількох поверхів (Point Hope) усі маленькі й видно їх разом: кнопки лише додали б дотиків
const floorOf = new Map(); // карта → поверх, який видно на телефоні
const floorCache = new Map(); // «карта поверх» → результат buildFloor
const planScroll = new Map(); // «карта поверх» → прокрутка плану

/** Закрити панель відміток (напр., для нового розслідування). */
export function collapseRoom() {
  expandedRoom = null;
  openItem = null;
  tool = 'empty';
}

/**
 * Запам'ятати прокрутку планів, які зараз видно. Викликати перед перемальовуванням, доки вкладку не сховано:
 * схований план завжди показує нуль.
 */
export function rememberPlanScroll() {
  for (const el of $('room-floors').querySelectorAll('.plan-scroll')) {
    if (el.clientWidth > 0) planScroll.set(el.dataset.floor, el.scrollLeft);
  }
}

/** ctx: { state, data, update(mutator), updateFromInput(mutator), render() } */
export function bindRoomView(ctx) {
  $('map-select').addEventListener('change', (e) => onMapChange(ctx, e.target));
  const onWeight = (e) => {
    const input = e.target.closest('input[data-weight]');
    if (!input) return;
    const key = input.dataset.weight;
    const value = input.value.trim() === '' ? NaN : Number(input.value);
    if (Number.isFinite(value) && value !== ctx.data.weightDefs[key].value) ctx.state.roomWeights[key] = value;
    else delete ctx.state.roomWeights[key];
    // Поки гравець вводить, лише зберігаємо, а перемальовуємо, коли він закінчив.
    if (e.type === 'input') ctx.save();
    else ctx.updateFromInput(() => {});
  };
  for (const type of ['input', 'change']) $('weights').addEventListener(type, onWeight);
  $('weights-reset').addEventListener('click', () => ctx.update(() => (ctx.state.roomWeights = {})));

  // Кімнати на плані — елементи SVG: Enter і пробіл мають працювати, як на кнопках.
  $('room-floors').addEventListener('keydown', (e) => {
    const room = e.target.closest('g[data-action]');
    if (!room || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    room.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  // Поворот телефона змінює ширину — перемалювати план. Зміну лише висоти (панель браузера) ігноруємо.
  let width = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === width) return;
    width = window.innerWidth;
    if (ctx.state.tab !== 'room' || ctx.state.roomView !== 'plan') return;
    ctx.render();
    keepRoomVisible();
  });
}

/** Список карт мовою сторінки: перезаповнюємо, лише коли вона змінилась. */
function fillMapSelect(maps, lang) {
  if ($('map-select').dataset.lang === lang) return;
  $('map-select').dataset.lang = lang;
  const groups = Object.keys(SIZE_LABELS)
    .map((size) => {
      const options = maps
        .filter((m) => m.size === size)
        .map((m) => `<option value="${esc(m.id)}">${esc(t(m.name))}</option>`)
        .join('');
      return options ? `<optgroup label="${t(SIZE_LABELS[size])}">${options}</optgroup>` : '';
    })
    .join('');
  $('map-select').innerHTML = `<option value="">${t('Обери карту')}</option>${groups}`;
}

/** Зміна карти скидає відмітки кімнат одразу, а «Повернути» на смужці внизу відновлює їх. */
function onMapChange(ctx, select) {
  const { state } = ctx;
  const next = select.value || null;
  const previous = { mapId: state.mapId, rooms: structuredClone(state.rooms) };
  const hadMarks = Object.keys(state.rooms).length > 0;
  collapseRoom();
  ctx.update(() => {
    state.mapId = next;
    state.rooms = {};
  });
  if (hadMarks) {
    showToast(t('Карту змінено, відмітки кімнат скинуто.'), {
      actionLabel: t('Повернути'),
      onAction: () =>
        ctx.update(() => {
          ctx.state.mapId = previous.mapId;
          ctx.state.rooms = previous.rooms;
        }),
    });
  }
}

function marksOf(state, id) {
  return { ...emptyMarks(), ...state.rooms[id] };
}

function setMarks(state, id, marks) {
  const empty = emptyMarks();
  const isEmpty = Object.keys(empty).every((k) => marks[k] === empty[k]);
  if (isEmpty) delete state.rooms[id];
  else state.rooms[id] = marks;
}

/** Кімната привида одна. */
function unpinAll(state) {
  for (const id of Object.keys(state.rooms)) setMarks(state, id, setPinned(marksOf(state, id), false));
}

/** Перемкнути телефон на поверх, де лежить відкритий предмет. */
function showFloorOfItem({ data, state }) {
  const place = cursedPlaces(data.cursed, data.maps, state.mapId).find((p) => p.item.id === openItem);
  const floor = resolveMap(data.maps, state.mapId).floors.find((f) => f.name === place?.floor);
  if (floor) floorOf.set(state.mapId, floor.id);
}

export function handleRoomAction(ctx, action, id) {
  const { state } = ctx;
  const change = (fn) =>
    ctx.update(() => {
      const m = marksOf(state, id);
      fn(m);
      setMarks(state, id, m);
    });

  switch (action) {
    case 'room-tool':
      tool = TOOLS.includes(id) ? id : 'empty';
      expandedRoom = null;
      return ctx.render();
    case 'room-floor':
      floorOf.set(state.mapId, id);
      expandedRoom = null;
      return ctx.render();
    case 'room-mark':
      return ctx.update(() => {
        const next = quickMark(marksOf(state, id), tool);
        if (next.pinned) unpinAll(state);
        setMarks(state, id, next);
      });
    case 'room-toggle':
      expandedRoom = expandedRoom === id ? null : id;
      ctx.render();
      return keepRoomVisible();
    case 'room-hide':
      expandedRoom = null;
      return ctx.render();
    case 'room-item':
      openItem = openItem === id ? null : id;
      return ctx.render();
    case 'room-item-show':
      expandedRoom = null; // панель відміток закрила б план
      showFloorOfItem(ctx);
      ctx.update(() => (state.roomView = 'plan'));
      return document.querySelector('.pr-item')?.scrollIntoView({ block: 'center', inline: 'center' });
    case 'room-corridor':
      return showToast(t('{room}: тут кімнати привида не буває (коридор або прохід).', { room: id }), { timeout: 2500 });
    case 'room-view':
      return ctx.update(() => (state.roomView = id === 'tiles' ? 'tiles' : 'plan'));
    case 'room-zoom': {
      const before = ZOOMS[zoom];
      zoom = Math.max(0, Math.min(ZOOMS.length - 1, zoom + (id === 'in' ? 1 : -1)));
      const ratio = ZOOMS[zoom] / before;
      // лишити в центрі те саме місце
      const centers = [...document.querySelectorAll('.plan-scroll')].map((el) => (el.scrollLeft + el.clientWidth / 2) * ratio);
      ctx.render();
      document.querySelectorAll('.plan-scroll').forEach((el, i) => (el.scrollLeft = centers[i] - el.clientWidth / 2));
      return undefined;
    }
    case 'room-top':
      expandedRoom = id;
      scrollToRoom = id;
      floorOf.set(state.mapId, id.split(':')[0]);
      return ctx.render();
    case 'room-check':
      return change((m) => (m.checked = !m.checked));
    case 'room-temp':
      return change((m) => (m.temp = nextTemp(m.temp)));
    case 'room-emf':
      return change((m) => (m.emf = nextEmf(m.emf)));
    case 'room-act-inc':
      return change((m) => (m.activity = Math.min(99, m.activity + 1)));
    case 'room-act-dec':
      return change((m) => (m.activity = Math.max(0, m.activity - 1)));
    case 'room-ev-inc':
      return change((m) => (m.events = Math.min(99, m.events + 1)));
    case 'room-ev-dec':
      return change((m) => (m.events = Math.max(0, m.events - 1)));
    case 'room-close':
      return ctx.update(() => {
        const m = marksOf(state, id);
        setMarks(state, id, setClosed(m, !m.closed));
      });
    case 'room-pin':
      return ctx.update(() => {
        const pin = !marksOf(state, id).pinned;
        unpinAll(state);
        setMarks(state, id, setPinned(marksOf(state, id), pin));
      });
    case 'room-recheck': {
      // Друге коло: зняти «перевірено» з усіх кімнат, інші відмітки лишити.
      const before = structuredClone(state.rooms);
      ctx.update(() => {
        for (const roomId of Object.keys(state.rooms)) setMarks(state, roomId, { ...marksOf(state, roomId), checked: false });
      });
      return showToast(t('Друге коло: позначки «перевірено» знято.'), {
        actionLabel: t('Повернути'),
        onAction: () => ctx.update(() => (ctx.state.rooms = before)),
      });
    }
    case 'room-evidence':
      return ctx.update(() => (state.evidence[id] = 'found'));
    default:
      return false;
  }
}

// ---------- Малювання ----------

export function renderRooms(ctx) {
  const { state, data } = ctx;
  fillMapSelect(data.maps, state.lang);
  $('map-select').value = state.mapId ?? '';
  renderWeights(data.weightDefs, state.roomWeights);

  $('cursed-wrap').hidden = !state.mapId;
  if (!state.mapId) {
    $('room-panel').hidden = true;
    $('room-lead').hidden = true;
    $('map-note').textContent = t('З картою помічник покаже план будинку й порадить, куди йти.');
    return;
  }

  const map = resolveMap(data.maps, state.mapId);
  const notes = [];
  if (map.note) notes.push(esc(t(map.note)));
  if (map.needsVerification) notes.push(`<span class="verify">${glyph('warn')} ${t('Треба звірити: {text}', { text: esc(t(map.verificationNotes ?? '')) })}</span>`);
  $('map-note').innerHTML = notes.join('<br>');
  $('room-panel').hidden = false;
  const item = renderCursed(ctx, map);
  $('room-lead').hidden = false;

  const weights = effectiveWeights(data.weightDefs, state.roomWeights);
  const ranked = rankRooms(map, state.rooms, weights);
  const scoreById = new Map(ranked.map((r) => [r.room.id, r.score]));
  const topScore = ranked[0]?.score ?? 0;
  const unchecked = ranked.filter((r) => !r.marks.checked).length;
  const checked = ranked.length - unchecked;
  $('room-count').innerHTML = `<p>${t('Перевірено')} <span class="tally-count">${checked}</span> ${t('з {total}', { total: ranked.length })}</p>
    <div class="tally-scale" aria-hidden="true">${scale(checked, ranked.length)}</div>`;

  renderRoomSuggestion(
    suggestRoom(map, state.rooms, weights),
    data.difficulties.find((d) => d.id === state.difficulty),
  );

  const top = ranked.filter((r) => r.score > 0).slice(0, 3);
  $('room-top').innerHTML = top.length
    ? `<span class="note">${t('Найімовірніші')}</span> ${top
        .map(
          (r) =>
            `<button type="button" class="btn" data-action="room-top" data-id="${esc(r.room.id)}">${esc(r.room.name)} <b>${r.score}</b></button>`,
        )
        .join(' ')}`
    : '';

  const plan = state.roomView === 'plan' ? planFor(data.plans, data.maps, state.mapId) : null;
  for (const b of document.querySelectorAll('[data-action="room-view"]')) {
    b.setAttribute('aria-pressed', String(b.dataset.id === state.roomView));
  }
  for (const b of document.querySelectorAll('[data-action="room-zoom"]')) b.hidden = !plan;
  for (const b of document.querySelectorAll('[data-action="room-tool"]')) b.setAttribute('aria-pressed', String(b.dataset.id === tool));
  const untouched = Object.keys(state.rooms).length === 0;
  $('plan-hint').hidden = !untouched;
  $('room-count').hidden = untouched;
  const floorId = renderFloorTabs(state, map, plan);
  renderSheet(ctx, plan ? map : null);
  if (plan) {
    const things = thingsOnPlan(ctx);
    renderPlan(ctx, map, plan, { scoreById, topScore, item, things, floorId });
    $('room-hidden-note').textContent = [
      things.size ? t('Блакитне — прокляті предмети: крапка, якщо підпис не вмістився, «?», якщо місце не підтверджене.') : '',
      t('Найтемніші — коридори й проходи, там кімнати привида не буває. План спрощений: розміри приблизні.'),
    ].join(' ').trim();
    scrollToExpanded();
    return;
  }

  let hidden = 0;
  $('room-floors').innerHTML = map.floors
    .map((floor) => {
      const rooms = floor.rooms.filter((r) => {
        if (!r.ghostRoom) hidden++;
        return r.ghostRoom;
      });
      if (!rooms.length) return '';
      return `<h3 class="floor-title">${esc(t(floor.name))}</h3>
        <ul class="room-list">${rooms.map((r) => roomItem(ctx, r, scoreById.get(r.id), topScore)).join('')}</ul>`;
    })
    .join('');
  $('room-hidden-note').textContent = hidden
    ? t('Не показано {n}: ці кімнати не можуть бути кімнатою привида (коридори, проходи).', { n: hidden })
    : '';

  scrollToExpanded();
}

/** Кнопки поверхів для телефона. Повертає поверх, який видно, або null, якщо видно всі. */
function renderFloorTabs(state, map, plan) {
  const tabs = $('floor-tabs');
  tabs.hidden = !plan || map.floors.length < 2 || map.floors.length >= MANY_FLOORS;
  if (tabs.hidden) {
    tabs.innerHTML = '';
    return null;
  }
  const current = map.floors.find((f) => f.id === floorOf.get(map.id)) ?? map.floors[0];
  tabs.innerHTML = map.floors
    .map((f) => `<button type="button" data-action="room-floor" data-id="${esc(f.id)}" aria-pressed="${f === current}">${esc(t(f.name))}</button>`)
    .join('');
  return current.id;
}

function scrollToExpanded() {
  if (!scrollToRoom) return;
  document.querySelector(`[data-room="${CSS.escape(scrollToRoom)}"]`)?.scrollIntoView({ block: 'center', inline: 'center' });
  scrollToRoom = null;
  keepRoomVisible();
}

/**
 * Якщо обрану кімнату закрила панель відміток або край плану, підкрутити сторінку й план.
 * Панель лежить унизу екрана, а на широкому й на телефоні боком — ліворуч від плану.
 */
function keepRoomVisible() {
  const GAP = 12;
  const sheet = $('room-sheet');
  if (!expandedRoom || sheet.hidden) return;
  const g = document.querySelector(`g[data-room="${CSS.escape(expandedRoom)}"]`);
  if (!g) return;
  const room = g.getBoundingClientRect();
  const panel = sheet.getBoundingClientRect();
  const scroller = g.closest('.plan-scroll');
  const plan = scroller.getBoundingClientRect();
  const top = document.querySelector('.topbar').getBoundingClientRect().bottom;
  const beside = panel.left >= plan.right || panel.right <= plan.left;
  const bottom = beside ? window.innerHeight : panel.top;
  scroller.scrollLeft += scrollToFit([room.left, room.right], [plan.left, plan.right], GAP);
  window.scrollBy(0, scrollToFit([room.top, room.bottom], [top, bottom], GAP));
}

// ---------- Прокляті предмети ----------

/** Коротка таблиця «предмет — кімната», пояснення за дотиком. Повертає місце відкритого предмета, якщо воно є на плані. */
function renderCursed({ data, state }, map) {
  const { mapId, lang } = state;
  const unsure = ` <span class="tip-unsure" title="${t('Треба звірити')}">${glyph('warn', 15)}<span class="sr-only">${t('треба звірити')}</span></span>`;
  const places = cursedPlaces(data.cursed, data.maps, mapId);
  const [first] = places;
  const together = places.every((p) => p.room && p.room === first.room && p.floor === first.floor && !p.needsVerification);
  const onPlan = ({ room, floor }) => Boolean(planFor(data.plans, data.maps, mapId)) && map.floors.some((f) => f.name === floor && f.rooms.some((r) => r.name === room));
  const placeOf = ({ room, floor, text, needsVerification }) =>
    `<span class="cursed-place">${text ? esc(t(text)) : `${esc(room)} <span class="cursed-floor">${esc(t(floor))}</span>`}${needsVerification ? unsure : ''}</span>`;

  const rows = places.map((place) => {
    const { item } = place;
    const open = openItem === item.id;
    const details = open
      ? `<div class="cursed-more"><p>${esc(t(item.does))}</p>${
          onPlan(place) ? `<button type="button" class="link" data-action="room-item-show" data-id="${item.id}">${t('Показати на плані')}</button>` : ''
        }</div>`
      : '';
    return `<li><button type="button" class="cursed-row" data-action="room-item" data-id="${item.id}" aria-expanded="${open}">
      <span class="cursed-name">${esc(nameOf(item, lang))}</span>${together ? '' : placeOf(place)}</button>${details}</li>`;
  });
  $('cursed').innerHTML = (together ? `<li class="cursed-together"><span>${t('Усі сім')}</span>${placeOf(first)}</li>` : '') + rows.join('');

  const opened = places.find((p) => p.item.id === openItem);
  return opened && onPlan(opened) ? opened : null;
}

/** Предмети для підписів на плані: «поверх|кімната» → [{ short, name }]. На «Божевіллі» предметів немає. */
function thingsOnPlan({ data, state }) {
  const things = new Map();
  if (state.difficulty === 'insanity') return things;
  for (const { item, room, floor, text, needsVerification } of cursedPlaces(data.cursed, data.maps, state.mapId)) {
    if (!room || text) continue;
    const key = `${floor}|${room}`;
    if (!things.has(key)) things.set(key, []);
    things.get(key).push({ short: shortOf(item, state.lang) + (needsVerification ? '?' : ''), name: nameOf(item, state.lang) });
  }
  return things;
}

// ---------- План ----------

/** Клас і «жар» кімнати — однакові для плану й плиток. */
function roomLook(m, score, topScore) {
  const heat = !m.closed && !m.pinned && score > 0 && topScore > 0 ? Math.round(18 + 42 * (score / topScore)) : 0;
  if (m.pinned) return { look: 'pinned', heat };
  if (m.closed) return { look: 'closed', heat };
  if (score > 0) return { look: score === topScore ? 'hot' : 'warm', heat };
  return { look: m.checked ? 'empty' : '', heat };
}

/**
 * item — місце відкритого проклятого предмета { room, floor } або null, things — підписи предметів,
 * floorId — єдиний поверх, який видно на телефоні (null — усі). На широкому екрані видно всі завжди.
 */
function renderPlan(ctx, map, plan, { scoreById, topScore, item, things, floorId }) {
  const { state } = ctx;
  const box = $('room-floors');
  const floors = map.floors.map((floor) => {
    const key = `${map.id} ${floor.id}`;
    if (!floorCache.has(key)) floorCache.set(key, buildFloor(plan[floor.id], new Set(floor.rooms.map((r) => r.name))));
    return { floor, shape: floorCache.get(key) };
  });

  // Розмір клітинки: вміститись по ширині, але не дрібніше, ніж зручно натискати пальцем.
  const widest = Math.max(...floors.map((f) => f.shape.w + (f.shape.entrance?.side === 'left' ? 1 : 0))) + PAD * 2;
  const inPairs = floors.length >= MANY_FLOORS && zoom === 0;
  const width = Math.floor(box.getBoundingClientRect().width);
  const fit = (inPairs ? (width - 16) / 2 : width) / widest;
  const cell = Math.min(30, fit >= (inPairs ? 11 : 14) ? fit : 19) * ZOOMS[zoom];

  box.innerHTML = `<div class="plan-floors${inPairs ? ' plan-pairs' : ''}">${floors
    .map(({ floor, shape }) => {
      const itemRoom = item?.floor === floor.name ? item.room : null;
      return floorSvg(ctx, map, floor, shape, cell, { scoreById, topScore, itemRoom, things, off: floorId !== null && floor.id !== floorId });
    })
    .join('')}</div>`;
  for (const { floor, shape } of floors) {
    const key = `${map.id} ${floor.id}`;
    const el = box.querySelector(`[data-floor="${CSS.escape(key)}"]`);
    const start = ((shape.entrance?.x ?? shape.x + shape.w / 2) - shape.x + PAD) * cell - el.clientWidth / 2;
    el.scrollLeft = planScroll.get(key) ?? start;
  }
}

const PAD = 0.3; // поле навколо плану, у клітинках

function floorSvg(ctx, map, floor, shape, cell, { scoreById, topScore, itemRoom, things, off }) {
  const { state } = ctx;
  const byName = new Map(floor.rooms.map((r) => [r.name, r]));
  const maxName = Math.max(0.62, 12 / cell); // щонайменше 12 px, якщо кімната це дозволяє
  const lightRooms = new Set(); // кімнати світлого кольору: сходи на них малюємо темними
  const rooms = shape.rooms.map(({ name, d, label }) => {
    const room = byName.get(name);
    const m = marksOf(state, room.id);
    const { look, heat } = roomLook(m, scoreById.get(room.id), topScore);
    if (look === 'hot' || look === 'pinned') lightRooms.add(name);
    const marks = planMarks(m);
    const marksH = marks.length && label.h >= 2 ? 0.75 : 0;
    const inside = things.get(`${floor.name}|${name}`) ?? [];
    const thing = thingLabel(name, inside, { w: label.w, h: label.h - marksH }, cell);
    const dot = inside.length > 0 && !thing.lines.length;
    const fitted = fitLabel(name, { w: label.w - (dot ? 0.7 : 0), h: label.h - marksH - thing.height }, maxName);
    const cx = label.x + label.w / 2;
    const lineH = fitted.size * 1.1;
    const top = label.y + (label.h - marksH - thing.height - lineH * fitted.lines.length) / 2;
    // надто дрібний підпис лише заважає: повна назва є на панелі відміток
    const text =
      fitted.size * cell < 6.5
        ? ''
        : fitted.lines
            .map((l, i) => `<text x="${cx}" y="${(top + lineH * (i + 0.8)).toFixed(2)}" font-size="${fitted.size.toFixed(2)}">${esc(l)}</text>`)
            .join('');
    const thingText = thing.lines.length
      ? thing.lines
          .map((l, i) => `<text class="pr-thing" x="${cx}" y="${(top + lineH * fitted.lines.length + thing.size * 1.15 * (i + 0.85)).toFixed(2)}" font-size="${thing.size.toFixed(2)}">${esc(l)}</text>`)
          .join('')
      : dot
        ? `<circle class="pr-thing" cx="${(label.x + label.w - 0.3).toFixed(2)}" cy="${(label.y + 0.3).toFixed(2)}" r="0.17"></circle>`
        : '';
    const title = `<title>${esc([name, ...inside.map((x) => x.name)].join(' · '))}</title>`;
    const marksText = marksSvg(marks, cx, label.y + label.h - (marksH ? 0.15 : 0.1), label.w - 0.2);
    const hasItem = name === itemRoom;
    const itemClass = hasItem ? ' pr-item' : '';
    const shapePath = `<path d="${d}"></path>${hasItem ? `<path class="pr-ring" d="${d}"></path>` : ''}`;
    if (!room.ghostRoom) {
      return `<g class="pr pr-corridor${itemClass}" data-action="room-corridor" data-id="${esc(name)}">${title}${shapePath}${text}${thingText}</g>`;
    }
    const open = expandedRoom === room.id;
    const action = tool === 'more' ? 'room-toggle' : 'room-mark';
    const signals = m.checked ? t('{signals}, перевірено', { signals: signalText(m) }) : signalText(m);
    const spoken = [name, signals, ...inside.map((x) => x.name)].join(', ').replace(', ', ': ');
    return `<g class="pr${look ? ` pr-${look}` : ''}${open ? ' pr-open' : ''}${itemClass}" data-action="${action}" data-id="${esc(room.id)}" data-room="${esc(room.id)}"
      role="button" tabindex="0"${tool === 'more' ? ` aria-expanded="${open}"` : ''} aria-label="${esc(spoken)}"${
        heat ? ` style="--heat:${heat}%"` : ''
      }>${title}${open ? `<path class="pr-halo" d="${d}"></path>` : ''}${shapePath}${text}${thingText}${marksText}</g>`;
  });
  // обрані кімнати — останніми, щоб її рамку не перекрили сусіди
  const framed = (g) => /^<g class="[^"]* pr-(open|item)/.test(g);
  rooms.sort((a, b) => framed(a) - framed(b));

  const stairs = shape.stairs
    .map(([x, y, w, h]) => {
      let light = '';
      let dark = '';
      const along = h >= w;
      for (let i = 0.5; i < (along ? h : w); i += 0.5) {
        const step = along ? `M${x + 0.2} ${y + i}h${w - 0.4}` : `M${x + i} ${y + 0.2}v${h - 0.4}`;
        // Риска між двома кімнатами лежить на темній стіні, тому темною буває лише та, що вся в одній світлій кімнаті.
        const roomAt = (n) => shape.cells.get(along ? `${x},${y + n}` : `${x + n},${y}`);
        const under = roomAt(Math.floor(i));
        if (lightRooms.has(under) && roomAt(Math.ceil(i) - 1) === under) dark += step;
        else light += step;
      }
      return (light && `<path class="pr-stairs" d="${light}"></path>`) + (dark && `<path class="pr-stairs pr-stairs-dark" d="${dark}"></path>`);
    })
    .join('');

  const door = shape.entrance;
  const extra = { left: door?.side === 'left' ? 1 : 0, top: door?.side === 'top' ? 1 : 0, bottom: door?.side === 'bottom' && door.y >= shape.y + shape.h ? 1 : 0 };
  const vx = shape.x - PAD - extra.left;
  const vy = shape.y - PAD - extra.top;
  const vw = shape.w + PAD * 2 + extra.left;
  const vh = shape.h + PAD * 2 + extra.top + extra.bottom;
  // Біля краю плану підпис іде всередину, щоб не обрізався, а стрілка лишається навпроти дверей.
  const HALF = 1; // приблизна половина ширини підпису, у клітинках
  const doorLabel = (arrow, y) => {
    const at = door.x + 0.5;
    if (at - HALF < vx) return `<text class="pr-door" style="text-anchor:start" x="${door.x + 0.25}" y="${y}" font-size="0.6">${t('{arrow} вхід', { arrow })}</text>`;
    if (at + HALF > vx + vw) return `<text class="pr-door" style="text-anchor:end" x="${door.x + 0.75}" y="${y}" font-size="0.6">${t('вхід {arrow}', { arrow })}</text>`;
    return `<text class="pr-door" x="${at}" y="${y}" font-size="0.6">${t('{arrow} вхід', { arrow })}</text>`;
  };
  const doorText = !door
    ? ''
    : door.side === 'bottom'
      ? doorLabel('▲', door.y + 0.75)
      : door.side === 'top'
        ? doorLabel('▼', door.y - 0.3)
        : `<text class="pr-door" x="${door.x - 0.5}" y="${door.y + 0.75}" font-size="0.7">▶</text>`;
  return `<div class="plan-floor${off ? ' floor-off' : ''}">
    <h3 class="floor-title">${esc(t(floor.name))}</h3>
    <div class="plan-scroll" data-floor="${esc(`${map.id} ${floor.id}`)}">
      <svg class="plan" viewBox="${vx} ${vy} ${vw} ${vh}" width="${Math.floor(vw * cell)}" height="${Math.floor(vh * cell)}"
        role="group" aria-label="${esc(t('План: {floor}', { floor: t(floor.name) }))}">${rooms.join('')}${stairs}${doorText}</svg>
    </div>
  </div>`;
}

/**
 * Підписи предметів під назвою кімнати: { lines, size, height } у клітинках.
 * Якщо для них замало місця або назва через них стала б дрібною, рядків немає, і замість них стоїть крапка.
 */
function thingLabel(name, inside, box, cell) {
  const none = { lines: [], size: 0, height: 0 };
  if (!inside.length) return none;
  const lines = inside.length > 3 ? [t('Предметів: {n}', { n: inside.length })] : inside.map((x) => x.short);
  const size = Math.min(Math.max(0.55, 10 / cell), (box.w - 0.2) / (Math.max(...lines.map((l) => l.length)) * 0.5));
  const height = size * 1.15 * lines.length;
  const readable = size * cell >= 9;
  const nameSize = fitLabel(name, { w: box.w, h: box.h - height }).size;
  return readable && nameSize * cell >= 9 && nameSize >= size * 0.9 ? { lines, size, height } : none;
}

/** Відмітки кімнати для плану: [іконка, число]. */
function planMarks(m) {
  return [m.pinned && ['pin'], m.temp && ['cold'], m.emf && ['emf', m.emf], m.activity && ['hand', m.activity], m.events && ['eye', m.events], m.checked && ['check']].filter(Boolean);
}

/** Рядок відміток навколо cx, низом на bottom, не ширший за width (у клітинках). */
function marksSvg(marks, cx, bottom, width) {
  if (!marks.length) return '';
  const GAP = 0.25;
  const widthOf = ([, number]) => 1 + (number ? 0.05 + String(number).length * 0.55 : 0);
  const total = marks.reduce((sum, mark) => sum + widthOf(mark), GAP * (marks.length - 1));
  const size = Math.min(0.58, width / total);
  let x = 0;
  const parts = marks.map((mark) => {
    const [icon, number] = mark;
    const at = x;
    x += widthOf(mark) + GAP;
    return `<g class="pr-icon" transform="translate(${at.toFixed(2)} 0) scale(${(1 / 24).toFixed(4)})">${glyphShape(icon)}</g>${
      number ? `<text x="${(at + 1.05).toFixed(2)}" y="0.85" font-size="1">${number}</text>` : ''
    }`;
  });
  return `<g class="pr-marks" transform="translate(${(cx - (total * size) / 2).toFixed(2)} ${(bottom - size).toFixed(2)}) scale(${size.toFixed(3)})">${parts.join('')}</g>`;
}

/** Панель відміток унизу екрана для кімнати, обраної на плані. map = null ховає її. */
function renderSheet(ctx, map) {
  const sheet = $('room-sheet');
  let found = null;
  for (const floor of map?.floors ?? []) {
    const room = floor.rooms.find((r) => r.id === expandedRoom);
    if (room) found = { floor, room };
  }
  sheet.hidden = !found;
  $('room-panel').classList.toggle('sheet-open', Boolean(found));
  if (!found) {
    sheet.innerHTML = '';
    return;
  }
  const m = marksOf(ctx.state, found.room.id);
  const id = esc(found.room.id);
  sheet.innerHTML = `
    <div class="sheet-head">
      <div class="sheet-title">${esc(found.room.name)}</div>
      <div class="sheet-floor">${esc(t(found.floor.name))}</div>
      <button type="button" class="btn btn-square" data-action="room-hide" data-id="${id}" aria-label="${t('Закрити панель')}">${glyph('cross', 20)}</button>
    </div>
    <div class="sheet-grid">
      <button type="button" class="rc rc-checked${m.checked ? ' rc-on' : ''}" data-action="room-check" data-id="${id}" aria-pressed="${m.checked}">${glyph('check', 18)} ${t('Перевірено')}</button>
      ${controlButtons(ctx, found.room)}
    </div>`;
}

function renderRoomSuggestion(s, difficulty) {
  const box = $('room-suggestion');
  // Довге пояснення згорнуте, щоб план був видно одразу. Після перемальовування лишається відкритим, якщо гравець його відкрив.
  const wasOpen = box.querySelector('details')?.open ?? false;
  const how = `<details class="sugg-more"${wasOpen ? ' open' : ''}><summary>${t('Як шукати')}</summary><p>${esc(temperatureHint(difficulty))}</p></details>`;
  const name = (r) => `<strong>${esc(r.room.name)}</strong> <span class="hint-inline">(${esc(t(r.floor.name))})</span>`;
  const bestLine = (s.best ? `<div class="sugg-alt">${t('Найімовірніша зараз: {room}', { room: name(s.best) })}</div>` : '');
  box.className = 'suggestion';
  switch (s.type) {
    case 'found':
      box.className = 'suggestion suggestion-done';
      box.innerHTML = t('Кімната привида: {room}', { room: name(s.room) });
      break;
    case 'check':
      box.innerHTML = `<div class="sugg-title">${t('Перевір далі: {room}', { room: name(s.room) })}</div>
        <div class="sugg-how">${t('Сигнали: {signals}', { signals: signalText(s.room.marks) })}</div>${s.best && s.best !== s.room ? bestLine : ''}`;
      break;
    case 'sweep':
      box.innerHTML = `<div class="sugg-title">${t('Сигналів у неперевірених кімнатах немає')}</div>
        <div class="sugg-how">${t('Обійди їх із термометром (лишилось {n}) і прислухайся.', { n: s.remaining })}</div>${bestLine}${how}`;
      break;
    case 'allChecked':
      box.innerHTML = s.best
        ? t('Усі кімнати перевірені. Найімовірніша: {room}', { room: name(s.best) })
        : `<div class="sugg-title">${t('Усі кімнати перевірені, сигналів немає')}</div>
          <div class="sugg-how">${t('Так буває: привид охолоджує кімнату поступово, приблизно на 6 °C за хвилину, і перше коло могло бути зарано.')}</div>${how}
          <button type="button" class="btn sugg-btn" data-action="room-recheck" data-id="all">${t('Почати друге коло')}</button>`;
      break;
    default:
      box.className = 'suggestion suggestion-bad';
      box.innerHTML = t('Усі кімнати позначено як закриті.');
  }
}

function signalText(m) {
  const parts = [];
  if (m.temp) parts.push(t(TEMP_LABELS[m.temp]));
  if (m.emf) parts.push(t('ЕМП {n}', { n: m.emf }));
  if (m.activity) parts.push(t('взаємодій: {n}', { n: m.activity }));
  if (m.events) parts.push(t('подій: {n}', { n: m.events }));
  return parts.join(', ') || t('сигналів немає');
}

/**
 * Плитка кімнати на тепловій карті. Колір плитки — частка від найвищої оцінки (--heat),
 * найгарячіша місячно-біла, перевірена без сигналів темна, «привид тут» блакитна.
 * Відкриті відмітки малюються окремим елементом на всю ширину сітки відразу після плитки.
 */
function roomItem(ctx, room, score, topScore) {
  const { state, data } = ctx;
  const m = marksOf(state, room.id);
  const open = expandedRoom === room.id;
  const classes = ['room'];
  const { look, heat } = roomLook(m, score, topScore);
  if (look) classes.push(`room-${look}`);
  if (open) classes.push('room-open');

  const chips = [];
  if (m.pinned) chips.push(`<span class="mini mini-pin">${glyph('pin')} ${t('тут')}</span>`);
  if (m.closed) chips.push(`<span class="mini">${t('закрита')}</span>`);
  if (m.temp) chips.push(`<span class="mini mini-${m.temp}">${glyph('cold')} ${m.temp === 'freezing' ? t('мінус') : t('холод')}</span>`);
  if (m.emf) chips.push(`<span class="mini mini-emf">${t('ЕМП {n}', { n: m.emf })}</span>`);
  if (m.activity) chips.push(`<span class="mini" title="${t('Взаємодії')}">${glyph('hand')} ${m.activity}</span>`);
  if (m.events) chips.push(`<span class="mini" title="${t('Події привида')}">${glyph('eye')} ${m.events}</span>`);
  const scoreText = m.closed || score === undefined || score === 0 ? '' : `<span class="room-score">${score > 0 ? '+' : ''}${score}</span>`;

  const id = esc(room.id);
  const controls = open
    ? `<li class="room-controls" aria-label="${t('Відмітки: {room}', { room: esc(room.name) })}">
        <div class="rc-title">${esc(room.name)}</div>
        ${controlButtons(ctx, room)}
      </li>`
    : '';

  return `<li class="${classes.join(' ')}" data-room="${id}"${heat ? ` style="--heat:${heat}%"` : ''}>
      <button type="button" class="room-main" data-action="${tool === 'more' ? 'room-toggle' : 'room-mark'}" data-id="${id}"${tool === 'more' ? ` aria-expanded="${open}"` : ''}>
        <span class="room-name">${esc(room.name)}</span>
        <span class="room-chips">${chips.join('')}</span>
        ${scoreText}
      </button>
      <button type="button" class="room-check" data-action="room-check" data-id="${id}" aria-pressed="${m.checked}"
        aria-label="${esc(t(m.checked ? 'Зняти «перевірено»: {room}' : 'Позначити перевіреною: {room}', { room: room.name }))}">${glyph('check', 20)}</button>
    </li>${controls}`;
}

/** Кнопки відміток кімнати — спільні для плиток і панелі на плані. */
function controlButtons(ctx, room) {
  const { state, data } = ctx;
  const m = marksOf(state, room.id);
  const id = esc(room.id);
  const lang = state.lang;
  const evidenceLinks = [];
  if (m.temp === 'freezing' && state.evidence.freezing !== 'found') {
    evidenceLinks.push(['freezing', shortOf(data.evidenceById.get('freezing'), lang)]);
  }
  if (m.emf === 5 && state.evidence.emf !== 'found') {
    evidenceLinks.push(['emf', shortOf(data.evidenceById.get('emf'), lang)]);
  }

  return `<button type="button" class="rc${m.pinned ? ' rc-here' : ''}" data-action="room-pin" data-id="${id}" aria-pressed="${m.pinned}">${glyph('pin', 18)} ${t('Привид тут')}</button>
        <button type="button" class="rc rc-temp-${m.temp ?? 'none'}" data-action="room-temp" data-id="${id}">${evidenceIcon('freezing', 20)} ${t(TEMP_BUTTONS[m.temp])}</button>
        <button type="button" class="rc${m.emf ? ' rc-on' : ''}" data-action="room-emf" data-id="${id}">${evidenceIcon('emf', 20)} ${m.emf ? t('ЕМП {n}', { n: m.emf }) : t('ЕМП')}</button>
        <div class="rc-counter">
          <button type="button" class="rc rc-dec" data-action="room-act-dec" data-id="${id}" aria-label="${t('Мінус взаємодія')}">−</button>
          <button type="button" class="rc rc-inc" data-action="room-act-inc" data-id="${id}">${glyph('hand', 18)} ${t('Взаємодія')} <b>${m.activity}</b></button>
        </div>
        <div class="rc-counter">
          <button type="button" class="rc rc-dec" data-action="room-ev-dec" data-id="${id}" aria-label="${t('Мінус подія')}">−</button>
          <button type="button" class="rc rc-inc" data-action="room-ev-inc" data-id="${id}">${glyph('eye', 18)} ${t('Подія')} <b>${m.events}</b></button>
        </div>
        <button type="button" class="rc rc-close${m.closed ? ' rc-on' : ''}" data-action="room-close" data-id="${id}" aria-pressed="${m.closed}">${t('Закрита')}</button>
        ${evidenceLinks
          .map(
            ([ev, label]) =>
              `<button type="button" class="rc rc-link" data-action="room-evidence" data-id="${ev}">${t('Відмітити доказ «{name}»', { name: esc(label) })}</button>`,
          )
          .join('')}`;
}

function renderWeights(defs, overrides) {
  const box = $('weights');
  const focused = document.activeElement?.dataset?.weight;
  if (focused) {
    // поки гравець вводить число, поля не перемальовуємо, лише позначаємо змінені
    for (const input of box.querySelectorAll('input')) input.closest('label').classList.toggle('weight-changed', input.dataset.weight in overrides);
    return;
  }
  box.innerHTML = Object.entries(defs)
    .map(([key, def]) => {
      const value = overrides[key] ?? def.value;
      const changed = key in overrides;
      return `<label class="weight${changed ? ' weight-changed' : ''}">
        <span>${esc(t(def.label))}</span>
        <input type="number" step="1" data-weight="${key}" value="${value}">
      </label>`;
    })
    .join('');
}
