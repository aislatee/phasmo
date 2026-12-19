// Чиста логіка таймерів і сценарію. Без DOM; час передається параметром.

/**
 * Конкретний таймер з урахуванням складності й розміру карти.
 * Повертає { id, title, hint, duration (с або null — без кінця), markers, disabled, note }.
 */
export function timerSpec(def, { difficulty, mapSize }) {
  const base = {
    id: def.id,
    title: def.title,
    hint: def.hint,
    records: def.records ?? null,
    duration: null,
    markers: [],
    disabled: false,
    note: null,
  };

  switch (def.type) {
    case 'fixed':
      return { ...base, duration: def.duration, markers: [...def.markers] };

    case 'setup': {
      const s = difficulty?.setupSeconds;
      if (s === null || s === undefined) {
        return { ...base, duration: null, note: 'Для індивідуальної складності тривалість підготовки задається в налаштуваннях: стеж за секундоміром.' };
      }
      if (s === 0) return { ...base, disabled: true, note: 'На цій складності фази підготовки немає.' };
      return { ...base, duration: s, markers: [{ at: s, text: 'Підготовка скінчилась: привид може полювати' }] };
    }

    case 'hunt': {
      const grace = difficulty?.graceSeconds;
      const size = mapSize ?? 'medium';
      const hunt = difficulty?.huntSeconds?.[size];
      if (grace === null || grace === undefined || !hunt) {
        return { ...base, duration: null, note: 'Для індивідуальної складності тривалість задається в налаштуваннях: лічильник іде без кінця.' };
      }
      return {
        ...base,
        duration: grace + hunt,
        markers: [
          { at: grace, text: 'Пільговий період скінчився: привид рушає' },
          { at: grace + hunt, text: 'Полювання мало б закінчитись' },
        ],
        note: mapSize ? null : 'Карту не обрано: тривалість як для середньої карти.',
      };
    }

    default:
      return base; // stopwatch
  }
}

/** Стан таймера на момент now (мс). startedAt — мітка часу старту в мс або null. */
export function timerStatus(spec, startedAt, now) {
  if (startedAt === null || startedAt === undefined) {
    return { running: false, elapsed: 0, remaining: spec.duration, passed: [], next: spec.markers[0] ?? null, done: false, progress: 0 };
  }
  const elapsed = Math.max(0, (now - startedAt) / 1000);
  const passed = spec.markers.filter((m) => elapsed >= m.at);
  const next = spec.markers.find((m) => elapsed < m.at) ?? null;
  const done = spec.duration !== null && elapsed >= spec.duration;
  return {
    running: true,
    elapsed,
    remaining: spec.duration === null ? null : Math.max(0, spec.duration - elapsed),
    passed,
    next,
    done,
    progress: spec.duration ? Math.min(1, elapsed / spec.duration) : 0,
  };
}

/**
 * Фаза полювання для великого екрана (spec — таймер «hunt», st — його timerStatus):
 *  grace — пільговий період (big — скільки до його кінця), hunt — полювання (big — скільки до кінця),
 *  over — мало б закінчитись (big — скільки понад), open — тривалість невідома (big — скільки минуло).
 * progress — частка кола 0…1 для поточної фази.
 */
export function huntPhase(spec, st) {
  const grace = spec.markers[0]?.at ?? null;
  if (spec.duration === null || grace === null) {
    return { phase: 'open', big: st.elapsed, progress: 0 };
  }
  const end = spec.duration;
  if (st.elapsed < grace) {
    return { phase: 'grace', big: grace - st.elapsed, progress: st.elapsed / grace, rest: end - grace };
  }
  if (st.elapsed < end) return { phase: 'hunt', big: end - st.elapsed, progress: (st.elapsed - grace) / (end - grace) };
  return { phase: 'over', big: st.elapsed - end, progress: 1 };
}

const HUNT_SCREEN_SECONDS = 300; // найдовше звичайне полювання — 63 с, прокляте — на 20 с довше

/**
 * Полювання давно мало скінчитись, а його таймер ніхто не зупинив: великий екран уже не потрібен.
 * openedAt — коли гравець востаннє сам відкрив цей екран; час — у мс.
 */
export function isHuntForgotten(startedAt, openedAt, now) {
  return now - Math.max(startedAt, openedAt) > HUNT_SCREEN_SECONDS * 1000;
}

/** 75 → «1:15», 5.4 → «0:05». */
export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** Скільки кроків сценарію виконано: загалом і по фазах. */
export function scenarioProgress(phases, doneIds) {
  const done = new Set(doneIds);
  const byPhase = phases.map((p) => ({
    id: p.id,
    total: p.steps.length,
    done: p.steps.filter((s) => done.has(s.id)).length,
  }));
  const total = byPhase.reduce((a, p) => a + p.total, 0);
  const doneCount = byPhase.reduce((a, p) => a + p.done, 0);
  const current = byPhase.find((p) => p.done < p.total)?.id ?? null;
  return { total, done: doneCount, byPhase, current };
}
