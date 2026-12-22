// Вкладка «Таймери»: таймери, нотатки, підказки. Плюс смужка таймерів у шапці.
// id вкладки лишився «scenario» з часів покрокового сценарію: він записаний у збереженому стані гравців.

import { timerSpec, timerStatus, formatTime, huntPhase, isHuntForgotten } from './timers.js';
import { $, esc } from './dom.js';
import { mergeHuntTime } from './filter.js';
import { seconds, t, withNames } from './i18n.js';

let lastPassed = {}; // id таймера → скільки позначок уже пройдено (для вібрації)
let huntCollapsedFor = null; // мітка старту полювання, для якого великий екран згорнуто
let huntOpenedAt = 0; // коли гравець востаннє сам відкрив великий екран із шапки
let lastHuntPhase = null;
let huntLevel = null; // { spec, startedAt } полювання на великому екрані
let levelFrame = 0; // запитаний кадр для рівня, 0 — кадрів не просимо

/** ctx: { state, data, update(mutator), render(), save(), goTab(tab) } */
export function bindScenarioView(ctx) {
  $('notes').addEventListener('input', (e) => {
    ctx.state.notes = e.target.value;
    ctx.save(); // одразу: сторінку можуть оновити чи закрити відразу після останньої літери
  });
  setInterval(() => tick(ctx), 250);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('hunt-overlay').hidden) {
      huntCollapsedFor = ctx.state.timers.hunt ?? null;
      tick(ctx);
    }
  });
}

/** Текст із даних мовою сторінки, з назвами привидів і доказів. */
const namer =
  ({ state, data }) =>
  (text) =>
    withNames(t(text), data.namedById, state.lang);

function specs(ctx) {
  const { state, data } = ctx;
  const difficulty = data.difficulties.find((d) => d.id === state.difficulty);
  const mapSize = data.maps.find((m) => m.id === state.mapId)?.size;
  const named = namer(ctx);
  return data.timers.map((def) => {
    const spec = timerSpec(def, { difficulty, mapSize });
    return { ...spec, title: t(spec.title), short: t(def.short ?? def.title), note: spec.note && t(spec.note), hint: named(spec.hint), markers: spec.markers.map((m) => ({ ...m, text: named(m.text) })) };
  });
}

export function handleScenarioAction(ctx, action, id) {
  const { state } = ctx;
  switch (action) {
    case 'timer-start':
      lastPassed[id] = 0;
      return ctx.update(() => (state.timers[id] = Date.now()));
    case 'timer-stop':
      delete lastPassed[id];
      return ctx.update(() => delete state.timers[id]);
    case 'timer-show':
      document.querySelector(`.timer[data-timer="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' });
      return true;
    case 'timer-hunt': {
      // «Полювання почалось»: записати, через скільки секунд від старту таймера (з кількох полювань
      // лишається найшвидше), зупинити його й одразу запустити таймер полювання. Якщо йдуть і «Пахощі»,
      // і «Пауза», полювання стосується обох, хоч на якій картці натиснули.
      const recording = ctx.data.timers.filter((def) => def.records && state.timers[def.id]);
      if (!recording.some((def) => def.id === id)) return false;
      const now = Date.now();
      for (const def of recording) delete lastPassed[def.id];
      lastPassed.hunt = 0;
      return ctx.update(() => {
        for (const def of recording) {
          const after = Math.max(0, Math.round((now - state.timers[def.id]) / 1000));
          state.obs[def.records] = mergeHuntTime(ctx.data.ghosts, def.records, state.obs[def.records], after);
          delete state.timers[def.id];
        }
        state.timers.hunt = now;
      });
    }
    case 'hunt-end':
      // Полювання скінчилось: зупинити його таймер і одразу запустити паузу між полюваннями.
      delete lastPassed.hunt;
      lastPassed.cooldown = 0;
      return ctx.update(() => {
        delete state.timers.hunt;
        state.timers.cooldown = Date.now();
      });
    case 'hunt-hide':
      huntCollapsedFor = state.timers.hunt ?? null;
      return tick(ctx);
    case 'hunt-show':
      huntCollapsedFor = null;
      huntOpenedAt = Date.now();
      return tick(ctx);
    case 'go':
      // «timers» — назва в посиланнях, «scenario» — id тієї самої вкладки.
      return ctx.goTab(id === 'timers' ? 'scenario' : id);
    default:
      return false;
  }
}

export const SCENARIO_ACTIONS = [
  'timer-start',
  'timer-stop',
  'timer-show',
  'timer-hunt',
  'hunt-end',
  'hunt-hide',
  'hunt-show',
  'go',
];

// ---------- Малювання ----------

export function renderScenario(ctx) {
  const { state, data } = ctx;
  const list = specs(ctx);
  const now = Date.now();

  const rows = list.map((spec) => [spec, timerStatus(spec, state.timers[spec.id] ?? null, now)]);
  $('timers').innerHTML = `<div class="pads">${rows.map(([spec, st]) => timerPad(spec, st)).join('')}</div>
    ${rows.map(([spec, st]) => timerCard(spec, st, state.obs)).join('')}`;
  $('timers-help').innerHTML = list.map((spec) => `<li><b>${esc(spec.title)}</b> ${esc(spec.note ?? spec.hint)}</li>`).join('');

  const named = namer(ctx);
  $('tips').innerHTML = data.tips.map((tip) => `<li>${esc(named(tip))}</li>`).join('');

  const notes = $('notes');
  if (document.activeElement !== notes && notes.value !== state.notes) notes.value = state.notes;

  tick(ctx);
}

/** Кнопка таймера. Стоїть завжди на своєму місці: запущена світиться й показує час, повторний дотик веде до подробиць. */
function timerPad(spec, st) {
  const id = esc(spec.id);
  const classes = ['pad', `pad-${id}`];
  if (spec.records) classes.push('pad-big');
  const name = `<span class="pad-name">${esc(spec.short)}</span>`;
  if (st.running) {
    const action = spec.id === 'hunt' ? 'hunt-show' : 'timer-show';
    return `<button type="button" class="${classes.join(' ')} pad-on" data-pad="${id}" data-action="${action}" data-id="${id}">${name}<span class="pad-time"></span></button>`;
  }
  if (spec.disabled) return `<div class="${classes.join(' ')} pad-off" data-pad="${id}">${name}<span class="pad-sub">${t('не потрібна')}</span></div>`;
  const summary = spec.markers.map((m) => formatTime(m.at)).join(', ');
  return `<button type="button" class="${classes.join(' ')}" data-pad="${id}" data-action="timer-start" data-id="${id}">${name}${
    summary ? `<span class="pad-sub">${summary}</span>` : ''
  }</button>`;
}

const BAR_STEPS = [1, 5, 10, 30]; // скільки секунд в одній поділці смужки
const barParts = (duration) => Math.round(duration / (BAR_STEPS.find((s) => duration / s <= 60) ?? 60));

/** Подробиці запущеного таймера. У незапущеного лишається тільки записаний час полювання. */
export function timerCard(spec, st, obs) {
  const id = esc(spec.id);
  if (!st.running) {
    const recorded = spec.records ? obs?.[spec.records] : null;
    return recorded === null || recorded === undefined
      ? ''
      : `<p class="timer-recorded"><b>${esc(spec.short)}</b>. ${t('Найшвидше полювання: через {time}.', { time: seconds(recorded) })}
          <button type="button" class="link" data-action="go" data-id="ghost">${t('До привидів')}</button></p>`;
  }
  const ticks = spec.duration
    ? spec.markers
        .filter((m) => m.at < spec.duration)
        .map((m) => `<span class="timer-tick" style="left:${(m.at / spec.duration) * 100}%"></span>`)
        .join('')
    : '';
  const marks = spec.markers
    .map((m) => `<li data-at="${m.at}"><span class="mark-time">${formatTime(m.at)}</span> ${esc(m.text)}</li>`)
    .join('');
  return `<div class="timer" data-timer="${id}">
    <div class="timer-head">
      <h3 class="timer-title">${esc(spec.title)}</h3>
    </div>
    ${spec.duration ? `<div class="timer-bar" style="--parts:${barParts(spec.duration)}"><div class="timer-fill" data-t="fill"></div>${ticks}</div>` : ''}
    ${marks ? `<ul class="timer-marks">${marks}</ul>` : ''}
    <div class="timer-next" data-t="next"></div>
    ${
      spec.records
        ? `<button type="button" class="btn timer-hunt" data-action="timer-hunt" data-id="${id}">${t('Полювання почалось')}</button>`
        : ''
    }
    <div class="timer-actions">
      ${spec.disabled ? '' : `<button type="button" class="btn timer-start" data-action="timer-start" data-id="${id}">${t('Заново')}</button>`}
      <button type="button" class="btn" data-action="timer-stop" data-id="${id}">${t('Стоп')}</button>
    </div>
    ${spec.note ? `<p class="hint">${esc(spec.note)}</p>` : ''}
  </div>`;
}

/** Оновлює лише цифри й смужки, не перемальовуючи сторінку (щоб не збивати фокус і прокрутку). */
function tick(ctx) {
  const { state } = ctx;
  if (!state) return;
  const now = Date.now();
  const running = [];

  for (const spec of specs(ctx)) {
    const startedAt = state.timers[spec.id] ?? null;
    const st = timerStatus(spec, startedAt, now);
    if (st.running) running.push({ spec, st });

    const pad = st.running && document.querySelector(`[data-pad="${CSS.escape(spec.id)}"] .pad-time`);
    if (pad) pad.textContent = formatTime(st.elapsed);
    const card = document.querySelector(`.timer[data-timer="${CSS.escape(spec.id)}"]`);
    if (card && st.running) {
      card.classList.toggle('timer-running', st.running && !st.done);
      card.classList.toggle('timer-finished', st.done);
      const fill = card.querySelector('[data-t="fill"]');
      if (fill) fill.style.width = `${st.progress * 100}%`;
      for (const li of card.querySelectorAll('.timer-marks li')) {
        li.classList.toggle('mark-passed', st.running && st.elapsed >= Number(li.dataset.at));
      }
      card.querySelector('[data-t="next"]').textContent = !st.running
        ? ''
        : st.next
          ? t('До «{text}»: {time}', { text: st.next.text, time: formatTime(st.next.at - st.elapsed) })
          : spec.markers.length
            ? t('Усі позначки пройдено')
            : '';
    }

    // Коротка вібрація на кожній новій позначці (лише там, де браузер це вміє).
    if (st.running) {
      const prev = lastPassed[spec.id];
      // Браузер дозволяє вібрацію лише після першого дотику до сторінки.
      const canVibrate = navigator.userActivation?.hasBeenActive ?? true;
      if (prev !== undefined && st.passed.length > prev && canVibrate) navigator.vibrate?.(200);
      lastPassed[spec.id] = st.passed.length;
    }
  }

  // Кнопки в шапці створюємо, лише коли змінився набір таймерів, а щосекунди міняємо тільки текст:
  // нова кнопка забрала б фокус і натискання, яке саме триває.
  const strip = $('timer-strip');
  // На вкладці «Таймери» смужки немає: час стоїть на кнопках, а поява смужки зсувала б їх під пальцем.
  strip.hidden = running.length === 0 || state.tab === 'scenario';
  const names = running.map(({ spec }) => spec.short).join();
  if (strip.dataset.timers !== names) {
    strip.dataset.timers = names;
    strip.innerHTML = running
      .map(({ spec }) => {
        // Полювання в шапці відкриває великий екран, решта — вкладку з таймерами.
        const action = spec.id === 'hunt' ? 'data-action="hunt-show"' : 'data-action="go" data-id="timers"';
        return `<button type="button" class="strip-item" ${action}><span class="strip-name">${esc(spec.short)}</span> <span class="strip-time"></span></button>`;
      })
      .join('');
  }
  const times = strip.querySelectorAll('.strip-time');
  running.forEach(({ st }, i) => {
    const text = formatTime(st.elapsed);
    if (times[i] && times[i].textContent !== text) times[i].textContent = text;
    strip.children[i].classList.toggle('strip-done', st.done);
  });

  const hunt = running.find((r) => r.spec.id === 'hunt');
  updateHuntOverlay(hunt?.spec, hunt?.st, state.timers.hunt ?? null);
}

const PHASE_TEXT = {
  grace: { title: 'Пільговий період', sub: 'Привид стоїть і не бачить гравців. Далі полювання {time}.' },
  hunt: { title: 'Полювання', sub: 'Стільки до кінця, якщо полювання звичайне.' },
  over: { title: 'Мало б закінчитись', sub: 'Прокляте полювання триває на 20 с довше. Не закінчилось — ховайся далі.' },
  open: { title: 'Полювання', sub: 'Тривалість залежить від налаштувань складності.' },
};

function updateHuntOverlay(spec, st, startedAt) {
  const overlay = $('hunt-overlay');
  const visible = Boolean(
    spec && st?.running && startedAt !== null && huntCollapsedFor !== startedAt && !isHuntForgotten(startedAt, huntOpenedAt, Date.now()),
  );
  if (overlay.hidden === visible) {
    const focused = document.activeElement;
    const keyboardInside = overlay.contains(focused) && focused.matches(':focus-visible');
    overlay.hidden = !visible;
    if (visible) overlay.focus({ preventScroll: true }); // інакше фокус лишиться під цим екраном
    // Tab не має виводити на те, чого під екраном не видно. Смужка «Повернути» — над ним, її не чіпаємо.
    for (const id of ['topbar', 'app', 'footer']) $(id).inert = visible;
    if (keyboardInside && !visible) {
      const timers = $($('timer-strip').hidden ? 'timers' : 'timer-strip');
      (timers.querySelector('[data-action="hunt-show"]') ?? timers.querySelector('button'))?.focus();
    }
  }
  if (!visible) {
    lastHuntPhase = null;
    huntLevel = null;
    return;
  }
  huntLevel = { spec, startedAt };
  const p = huntPhase(spec, st);
  const text = PHASE_TEXT[p.phase];
  overlay.dataset.phase = p.phase;
  $('ho-phase').textContent = t(text.title);
  $('ho-time').textContent = `${p.phase === 'over' ? '+' : ''}${formatTime(p.phase === 'open' || p.phase === 'over' ? p.big : Math.ceil(p.big))}`;
  $('ho-sub').textContent = t(text.sub, { time: formatTime(p.rest ?? 0) });
  setHuntLevel(p);
  // Між тиками рівень малюємо щокадру. CSS-перехід, який починався б щочверть секунди,
  // на телефоні стартував з місця на початку секунди, і рівень стрибав угору.
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!levelFrame && !reduce && typeof requestAnimationFrame === 'function') levelFrame = requestAnimationFrame(drawHuntLevel);
  if (lastHuntPhase !== null && lastHuntPhase !== p.phase) {
    // зміна фази — коротке блимання екрана
    overlay.classList.remove('ho-flash');
    void overlay.offsetWidth;
    overlay.classList.add('ho-flash');
  }
  lastHuntPhase = p.phase;
}

/** Рівень на весь екран: спадає донизу разом із часом, що лишився. */
function setHuntLevel(p) {
  $('ho-progress').style.transform = `scaleY(${1 - Math.min(1, p.progress)})`;
}

function drawHuntLevel() {
  levelFrame = 0;
  if (!huntLevel || $('hunt-overlay').hidden) return;
  const { spec, startedAt } = huntLevel;
  const p = huntPhase(spec, timerStatus(spec, startedAt, Date.now()));
  setHuntLevel(p);
  if (p.phase === 'grace' || p.phase === 'hunt') levelFrame = requestAnimationFrame(drawHuntLevel) || 1; // далі рівень стоїть
}
