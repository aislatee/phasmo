// Вкладка «Кімната»: вибір карти, відмітки кімнат, порада, ваги.

import { resolveMap, rankRooms, suggestRoom, effectiveWeights, emptyMarks, nextTemp, nextEmf } from './rooms.js';
import { $, esc } from './dom.js';
import { showToast } from './toast.js';
import { shortOf, temperatureHint } from './i18n.js';

const SIZE_LABELS = { small: 'Малі', medium: 'Середні', large: 'Великі' };
const TEMP_LABELS = { null: '—', cold: 'холодніше', freezing: 'мінус' };

let expandedRoom = null; // id розгорнутої кімнати (одна за раз)
let scrollToRoom = null;

/** ctx: { state, data, update(mutator), render() } */
export function bindRoomView(ctx) {
  $('map-select').addEventListener('change', (e) => onMapChange(ctx, e.target));
  $('weights').addEventListener('change', (e) => {
    const input = e.target.closest('input[data-weight]');
    if (!input) return;
    const key = input.dataset.weight;
    const value = input.value.trim() === '' ? NaN : Number(input.value);
    ctx.update(() => {
      if (Number.isFinite(value) && value !== ctx.data.weightDefs[key].value) ctx.state.roomWeights[key] = value;
      else delete ctx.state.roomWeights[key];
    });
  });
  $('weights-reset').addEventListener('click', () => ctx.update(() => (ctx.state.roomWeights = {})));
  fillMapSelect(ctx.data.maps);
}

function fillMapSelect(maps) {
  const groups = Object.keys(SIZE_LABELS)
    .map((size) => {
      const options = maps
        .filter((m) => m.size === size)
        .map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`)
        .join('');
      return options ? `<optgroup label="${SIZE_LABELS[size]}">${options}</optgroup>` : '';
    })
    .join('');
  $('map-select').innerHTML = `<option value="">— обери карту —</option>${groups}`;
}

/** Зміна карти скидає відмітки кімнат одразу, а «Повернути» на смужці внизу відновлює їх. */
function onMapChange(ctx, select) {
  const { state } = ctx;
  const next = select.value || null;
  const previous = { mapId: state.mapId, rooms: structuredClone(state.rooms) };
  const hadMarks = Object.keys(state.rooms).length > 0;
  expandedRoom = null;
  ctx.update(() => {
    state.mapId = next;
    state.rooms = {};
  });
  if (hadMarks) {
    showToast('Карту змінено, відмітки кімнат скинуто.', {
      actionLabel: 'Повернути',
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

export function handleRoomAction(ctx, action, id) {
  const { state } = ctx;
  const change = (fn) =>
    ctx.update(() => {
      const m = marksOf(state, id);
      fn(m);
      setMarks(state, id, m);
    });

  switch (action) {
    case 'room-toggle':
      expandedRoom = expandedRoom === id ? null : id;
      return ctx.render();
    case 'room-top':
      expandedRoom = id;
      scrollToRoom = id;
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
      return change((m) => (m.closed = !m.closed));
    case 'room-pin':
      return ctx.update(() => {
        const pin = !marksOf(state, id).pinned;
        for (const other of Object.keys(state.rooms)) {
          const m = marksOf(state, other);
          m.pinned = false;
          setMarks(state, other, m);
        }
        const m = marksOf(state, id);
        m.pinned = pin;
        setMarks(state, id, m);
      });
    case 'room-recheck': {
      // Друге коло: зняти «перевірено» з усіх кімнат, інші відмітки лишити.
      const before = structuredClone(state.rooms);
      ctx.update(() => {
        for (const roomId of Object.keys(state.rooms)) setMarks(state, roomId, { ...marksOf(state, roomId), checked: false });
      });
      return showToast('Друге коло: позначки «перевірено» знято.', {
        actionLabel: 'Повернути',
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
  $('map-select').value = state.mapId ?? '';
  renderWeights(data.weightDefs, state.roomWeights);

  if (!state.mapId) {
    $('room-panel').hidden = true;
    $('map-note').textContent = 'Обери карту, щоб відмічати кімнати.';
    return;
  }

  const map = resolveMap(data.maps, state.mapId);
  const notes = [];
  if (map.note) notes.push(esc(map.note));
  if (map.needsVerification) notes.push(`<span class="verify">⚠ Треба звірити: ${esc(map.verificationNotes ?? '')}</span>`);
  $('map-note').innerHTML = notes.join('<br>');
  $('room-panel').hidden = false;

  const weights = effectiveWeights(data.weightDefs, state.roomWeights);
  const ranked = rankRooms(map, state.rooms, weights);
  const scoreById = new Map(ranked.map((r) => [r.room.id, r.score]));
  const topScore = ranked[0]?.score ?? 0;
  const unchecked = ranked.filter((r) => !r.marks.checked).length;
  $('room-count').textContent = `неперевірено ${unchecked} з ${ranked.length}`;

  renderRoomSuggestion(
    suggestRoom(map, state.rooms, weights),
    data.difficulties.find((d) => d.id === state.difficulty),
  );

  const top = ranked.filter((r) => r.score > 0).slice(0, 3);
  $('room-top').innerHTML = top.length
    ? `<span class="hint">Найімовірніші:</span> ${top
        .map(
          (r) =>
            `<button type="button" class="chip chip-small" data-action="room-top" data-id="${esc(r.room.id)}">${esc(r.room.name)} · ${r.score}</button>`,
        )
        .join(' ')}`
    : '';

  let hidden = 0;
  $('room-floors').innerHTML = map.floors
    .map((floor) => {
      const rooms = floor.rooms.filter((r) => {
        if (!r.ghostRoom) hidden++;
        return r.ghostRoom;
      });
      if (!rooms.length) return '';
      return `<h3 class="floor-title">${esc(floor.name)}</h3>
        <ul class="room-list">${rooms.map((r) => roomItem(ctx, r, scoreById.get(r.id), topScore)).join('')}</ul>`;
    })
    .join('');
  $('room-hidden-note').textContent = hidden
    ? `Не показано ${hidden}: ці кімнати не можуть бути кімнатою привида (коридори, проходи).`
    : '';

  if (scrollToRoom) {
    document.querySelector(`[data-room="${CSS.escape(scrollToRoom)}"]`)?.scrollIntoView({ block: 'center' });
    scrollToRoom = null;
  }
}

function renderRoomSuggestion(s, difficulty) {
  const box = $('room-suggestion');
  const name = (r) => `<strong>${esc(r.room.name)}</strong> <span class="hint-inline">(${esc(r.floor.name)})</span>`;
  const bestLine = (s.best ? `<div class="sugg-alt">Найімовірніша зараз: ${name(s.best)}</div>` : '');
  box.className = 'suggestion';
  switch (s.type) {
    case 'found':
      box.className = 'suggestion suggestion-done';
      box.innerHTML = `Кімната привида: ${name(s.room)}`;
      break;
    case 'check':
      box.innerHTML = `<div class="sugg-title">Перевір далі: ${name(s.room)}</div>
        <div class="sugg-how">Сигнали: ${signalText(s.room.marks)}</div>${s.best && s.best !== s.room ? bestLine : ''}`;
      break;
    case 'sweep':
      box.innerHTML = `<div class="sugg-title">Сигналів у неперевірених кімнатах немає</div>
        <div class="sugg-how">Обійди їх із термометром (лишилось ${s.remaining}) і прислухайся. ${esc(temperatureHint(difficulty))}</div>${bestLine}`;
      break;
    case 'allChecked':
      box.innerHTML = s.best
        ? `Усі кімнати перевірені. Найімовірніша: ${name(s.best)}`
        : `<div class="sugg-title">Усі кімнати перевірені, сигналів немає</div>
          <div class="sugg-how">Так буває: привид охолоджує кімнату поступово, приблизно на 6 °C за хвилину, і перше коло могло бути зарано. ${esc(temperatureHint(difficulty))}</div>
          <button type="button" class="btn sugg-btn" data-action="room-recheck" data-id="all">Почати друге коло</button>`;
      break;
    default:
      box.className = 'suggestion suggestion-bad';
      box.innerHTML = 'Усі кімнати позначено як закриті.';
  }
}

function signalText(m) {
  const parts = [];
  if (m.temp) parts.push(TEMP_LABELS[m.temp]);
  if (m.emf) parts.push(`ЕМП ${m.emf}`);
  if (m.activity) parts.push(`взаємодій: ${m.activity}`);
  if (m.events) parts.push(`подій: ${m.events}`);
  return parts.join(', ') || 'немає';
}

/**
 * Плитка кімнати на тепловій карті. Колір плитки — частка від найвищої оцінки (--heat),
 * найгарячіша має рамку, перевірена без сигналів сіра, «привид тут» зелена.
 * Відкриті відмітки малюються окремим елементом на всю ширину сітки відразу після плитки.
 */
function roomItem(ctx, room, score, topScore) {
  const { state, data } = ctx;
  const m = marksOf(state, room.id);
  const open = expandedRoom === room.id;
  const classes = ['room'];
  if (m.pinned) classes.push('room-pinned');
  else if (m.closed) classes.push('room-closed');
  else if (score > 0 && score === topScore) classes.push('room-hot');
  else if (score > 0) classes.push('room-warm');
  else if (m.checked) classes.push('room-empty');
  if (open) classes.push('room-open');
  const heat = !m.closed && !m.pinned && score > 0 && topScore > 0 ? Math.round(18 + 42 * (score / topScore)) : 0;

  const chips = [];
  if (m.pinned) chips.push('<span class="mini mini-pin">📍 тут</span>');
  if (m.closed) chips.push('<span class="mini">закрита</span>');
  if (m.temp) chips.push(`<span class="mini mini-${m.temp}">${m.temp === 'freezing' ? '❄ мінус' : '❄ холод'}</span>`);
  if (m.emf) chips.push(`<span class="mini mini-emf">ЕМП ${m.emf}</span>`);
  if (m.activity) chips.push(`<span class="mini" title="Взаємодії">✋ ${m.activity}</span>`);
  if (m.events) chips.push(`<span class="mini" title="Події привида">👁 ${m.events}</span>`);
  const scoreText = m.closed || score === undefined || score === 0 ? '' : `<span class="room-score">${score > 0 ? '+' : ''}${score}</span>`;

  const id = esc(room.id);
  const lang = state.lang;
  const evidenceLinks = [];
  if (m.temp === 'freezing' && state.evidence.freezing !== 'found') {
    evidenceLinks.push(['freezing', shortOf(data.evidenceById.get('freezing'), lang)]);
  }
  if (m.emf === 5 && state.evidence.emf !== 'found') {
    evidenceLinks.push(['emf', shortOf(data.evidenceById.get('emf'), lang)]);
  }

  const controls = open
    ? `<li class="room-controls" aria-label="Відмітки: ${esc(room.name)}">
        <div class="rc-title">${esc(room.name)}</div>
        <button type="button" class="rc rc-temp-${m.temp ?? 'none'}" data-action="room-temp" data-id="${id}">🌡 ${TEMP_LABELS[m.temp]}</button>
        <button type="button" class="rc${m.emf ? ' rc-on' : ''}" data-action="room-emf" data-id="${id}">ЕМП ${m.emf || '—'}</button>
        <div class="rc-counter">
          <button type="button" class="rc rc-dec" data-action="room-act-dec" data-id="${id}" aria-label="Мінус взаємодія">−</button>
          <button type="button" class="rc rc-inc" data-action="room-act-inc" data-id="${id}">Взаємодія ${m.activity}</button>
        </div>
        <div class="rc-counter">
          <button type="button" class="rc rc-dec" data-action="room-ev-dec" data-id="${id}" aria-label="Мінус подія">−</button>
          <button type="button" class="rc rc-inc" data-action="room-ev-inc" data-id="${id}">Подія ${m.events}</button>
        </div>
        <button type="button" class="rc${m.pinned ? ' rc-on' : ''}" data-action="room-pin" data-id="${id}" aria-pressed="${m.pinned}">📍 Привид тут</button>
        <button type="button" class="rc${m.closed ? ' rc-on' : ''}" data-action="room-close" data-id="${id}" aria-pressed="${m.closed}">Закрита</button>
        ${evidenceLinks
          .map(
            ([ev, label]) =>
              `<button type="button" class="rc rc-link" data-action="room-evidence" data-id="${ev}">Відмітити доказ «${esc(label)}»</button>`,
          )
          .join('')}
      </li>`
    : '';

  return `<li class="${classes.join(' ')}" data-room="${id}"${heat ? ` style="--heat:${heat}%"` : ''}>
      <button type="button" class="room-main" data-action="room-toggle" data-id="${id}" aria-expanded="${open}">
        <span class="room-name">${esc(room.name)}</span>
        <span class="room-chips">${chips.join('')}</span>
        ${scoreText}
      </button>
      <button type="button" class="room-check" data-action="room-check" data-id="${id}" aria-pressed="${m.checked}"
        aria-label="${m.checked ? 'Зняти «перевірено»' : 'Позначити перевіреною'}: ${esc(room.name)}">✓</button>
    </li>${controls}`;
}

function renderWeights(defs, overrides) {
  const box = $('weights');
  const focused = document.activeElement?.dataset?.weight;
  if (focused) return; // не перемальовуємо, поки гравець вводить число
  box.innerHTML = Object.entries(defs)
    .map(([key, def]) => {
      const value = overrides[key] ?? def.value;
      const changed = key in overrides;
      return `<label class="weight${changed ? ' weight-changed' : ''}">
        <span>${esc(def.label)}</span>
        <input type="number" step="1" data-weight="${key}" value="${value}">
      </label>`;
    })
    .join('');
}
