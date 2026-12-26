// Чиста логіка пошуку кімнати привида. Без DOM.

export const TEMP_STATES = [null, 'cold', 'freezing'];
export const EMF_STATES = [0, 2, 3, 4, 5];

export function slugify(name) {
  return name
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const cycle = (list, value) => list[(list.indexOf(value) + 1) % list.length];
export const nextTemp = (value) => cycle(TEMP_STATES, value ?? null);
export const nextEmf = (value) => cycle(EMF_STATES, value ?? 0);

export function emptyMarks() {
  return { temp: null, emf: 0, activity: 0, events: 0, checked: false, closed: false, pinned: false };
}

/** Перевіряє відмітки кімнати з localStorage; повертає null, якщо там сміття. */
export function normalizeMarks(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const m = emptyMarks();
  if (TEMP_STATES.includes(raw.temp)) m.temp = raw.temp;
  if (EMF_STATES.includes(raw.emf)) m.emf = raw.emf;
  for (const key of ['activity', 'events']) {
    if (Number.isInteger(raw[key]) && raw[key] >= 0 && raw[key] <= 99) m[key] = raw[key];
  }
  for (const key of ['checked', 'closed', 'pinned']) {
    if (typeof raw[key] === 'boolean') m[key] = raw[key];
  }
  return m.pinned ? setPinned(m, true) : m;
}

// «Привид тут» і «Закрита» суперечать одне одному, тому діє остання натиснута позначка, а інша знімається.
export const setPinned = (marks, pinned) => ({ ...marks, pinned, closed: marks.closed && !pinned });
export const setClosed = (marks, closed) => ({ ...marks, closed, pinned: marks.pinned && !closed });

/**
 * Відмітка одним дотиком на плані. tool: 'empty' | 'cold' | 'here'. Другий дотик тією самою позначкою знімає її.
 * Порожня кімната не може бути ні холодною, ні кімнатою привида, тому ці позначки замінюють одна одну.
 * ЕМП, взаємодій і подій не чіпає: їх гравець ввів сам у панелі «Ще».
 */
export function quickMark(marks, tool) {
  if (tool === 'here') return { ...setPinned(marks, !marks.pinned), checked: false };
  if (tool === 'cold') return { ...marks, temp: marks.temp ? null : 'cold', checked: false };
  const wasEmpty = marks.checked && !marks.temp && !marks.pinned;
  return { ...marks, checked: !wasEmpty, temp: null, pinned: false };
}

export function hasSignals(marks) {
  return Boolean(marks.temp || marks.emf || marks.activity || marks.events);
}

/**
 * Розгортає карту з maps.json у поверхи з кімнатами.
 * Restricted-варіант бере кімнати основної карти (parent), фільтрує onlyRooms / excludeRooms
 * і може мати власний notGhostRooms. Застереження основної карти переймає, якщо в ньому не названо кімнат
 * (verificationRooms) або хоч одна з них є у варіанті.
 */
export function resolveMap(maps, mapId) {
  const map = maps.find((m) => m.id === mapId);
  if (!map) throw new Error(`Невідома карта: ${mapId}`);
  const base = map.parent ? maps.find((m) => m.id === map.parent) : map;
  if (!base?.floors) throw new Error(`Карта ${mapId} не має кімнат`);

  // Варіант може мати власний список: напр., у деяких Restricted-варіантах Foyer буває кімнатою привида.
  const notGhost = new Set(map.notGhostRooms ?? base.notGhostRooms ?? []);
  const keep = (name) =>
    (!map.onlyRooms || map.onlyRooms.includes(name)) && !(map.excludeRooms ?? []).includes(name);

  const floors = base.floors
    .map((floor) => ({
      id: floor.id,
      name: floor.name,
      rooms: floor.rooms.filter(keep).map((name) => ({
        id: `${floor.id}:${slugify(name)}`,
        name,
        ghostRoom: !notGhost.has(name),
      })),
    }))
    .filter((floor) => floor.rooms.length > 0);

  const hasRoom = (name) => floors.some((floor) => floor.rooms.some((room) => room.name === name));
  const caveat = [map, base].find((m) => m.needsVerification && (m === map || !m.verificationRooms || m.verificationRooms.some(hasRoom)));

  return {
    id: map.id,
    name: map.name,
    size: map.size,
    note: map.note ?? null,
    needsVerification: Boolean(caveat),
    verificationNotes: caveat?.verificationNotes ?? null,
    floors,
  };
}

/** Оцінка кімнати за відмітками. weights — об'єкт чисел { cold, freezing, emf2..emf5, activity, event, checkedEmpty }. */
export function scoreRoom(marks, weights) {
  const m = { ...emptyMarks(), ...marks };
  let score = 0;
  if (m.temp === 'cold') score += weights.cold;
  if (m.temp === 'freezing') score += weights.freezing;
  if (m.emf) score += weights[`emf${m.emf}`] ?? 0;
  score += weights.activity * m.activity + weights.event * m.events;
  if (m.checked && !hasSignals(m)) score += weights.checkedEmpty;
  return score;
}

/** Кімнати, які можуть бути кімнатою привида і не закриті, від найімовірнішої. */
export function rankRooms(resolvedMap, marksById, weights) {
  const list = [];
  for (const floor of resolvedMap.floors) {
    for (const room of floor.rooms) {
      if (!room.ghostRoom) continue;
      const marks = { ...emptyMarks(), ...marksById[room.id] };
      if (marks.closed) continue;
      list.push({ room, floor, marks, score: scoreRoom(marks, weights), order: list.length });
    }
  }
  return list.sort((a, b) => b.score - a.score || a.order - b.order);
}

/**
 * Що робити далі:
 *  found      — кімнату позначено як кімнату привида;
 *  check      — є неперевірена кімната із сигналами, перевір її;
 *  sweep      — сигналів у неперевірених кімнатах немає, обходь їх;
 *  allChecked — усі кімнати перевірені;
 *  none       — немає жодної доступної кімнати.
 * best — найімовірніша кімната (якщо в неї оцінка > 0).
 */
export function suggestRoom(resolvedMap, marksById, weights) {
  const ranked = rankRooms(resolvedMap, marksById, weights);
  const pinned = ranked.find((r) => r.marks.pinned);
  if (pinned) return { type: 'found', room: pinned };
  if (ranked.length === 0) return { type: 'none' };

  const best = ranked[0].score > 0 ? ranked[0] : null;
  const unchecked = ranked.filter((r) => !r.marks.checked);
  if (unchecked.length === 0) return { type: 'allChecked', best };
  const next = unchecked.find((r) => r.score > 0);
  if (next) return { type: 'check', room: next, best };
  return { type: 'sweep', remaining: unchecked.length, best };
}

/** Числові ваги: значення за замовчуванням із room-weights.json + зміни гравця. */
export function effectiveWeights(defaults, overrides) {
  const result = {};
  for (const [key, def] of Object.entries(defaults)) {
    const v = overrides?.[key];
    result[key] = typeof v === 'number' && Number.isFinite(v) ? v : def.value;
  }
  return result;
}

/**
 * Де на карті лежать прокляті предмети: [{ item, room, floor, text, needsVerification }] у порядку cursed.items.
 * Закритий варіант без власних місць бере місця основної карти. Кімната, якої у варіанті немає, — під сумнівом.
 */
export function cursedPlaces(cursed, maps, mapId) {
  const map = maps.find((m) => m.id === mapId);
  const base = maps.find((m) => m.id === (map.parent ?? map.id));
  const places = cursed.places[map.id] ?? cursed.places[base.id];
  return cursed.items.map((item) => {
    const place = places[item.id];
    const { room, text, needsVerification = false } = typeof place === 'string' ? { room: place } : place;
    const closed = Boolean(room && map.onlyRooms && !map.onlyRooms.includes(room));
    return { item, room, floor: base.floors.find((f) => f.rooms.includes(room))?.name, text, needsVerification: needsVerification || closed };
  });
}
