// План поверху: з прямокутників у plans.json робить контури кімнат для SVG. Без DOM.

/** План карти; Restricted-варіант бере план основної карти, але може мати власний вхід. null, якщо плану немає. */
export function planFor(plans, maps, mapId) {
  const map = maps.find((m) => m.id === mapId);
  const plan = plans[mapId] ?? plans[map?.parent] ?? null;
  if (!plan) return null;
  return Object.fromEntries(
    Object.entries(plan).map(([id, floor]) => [id, { ...floor, entrance: floor.entranceFor?.[mapId] ?? floor.entrance }]),
  );
}

/** Розкладає кімнати по клітинках; пізніші перекривають попередні. Повертає Map «x,y» → назва. */
export function rasterize(floorPlan, names = null) {
  const cells = new Map();
  for (const [name, ...rects] of floorPlan.rooms) {
    for (const [x, y, w, h] of rects) {
      for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) cells.set(`${cx},${cy}`, name);
    }
  }
  if (names) for (const [key, name] of cells) if (!names.has(name)) cells.delete(key);
  return cells;
}

/** Контур набору клітинок одним SVG-шляхом (з дірками, якщо вони є). */
export function outline(cellSet) {
  const next = new Map(); // «x,y» початку ребра → список кінців
  const add = (a, b) => (next.has(a) ? next.get(a).push(b) : next.set(a, [b]));
  for (const key of cellSet) {
    const [x, y] = key.split(',').map(Number);
    if (!cellSet.has(`${x},${y - 1}`)) add(`${x},${y}`, `${x + 1},${y}`);
    if (!cellSet.has(`${x + 1},${y}`)) add(`${x + 1},${y}`, `${x + 1},${y + 1}`);
    if (!cellSet.has(`${x},${y + 1}`)) add(`${x + 1},${y + 1}`, `${x},${y + 1}`);
    if (!cellSet.has(`${x - 1},${y}`)) add(`${x},${y + 1}`, `${x},${y}`);
  }
  let d = '';
  while (next.size) {
    const start = next.keys().next().value;
    const points = [start];
    let at = start;
    do {
      const ends = next.get(at);
      const to = ends.pop();
      if (!ends.length) next.delete(at);
      at = to;
      points.push(at);
    } while (at !== start);
    const p = points.map((s) => s.split(',').map(Number));
    const corners = p.slice(0, -1).filter((c, i, arr) => {
      const a = arr[(i + arr.length - 1) % arr.length];
      const b = arr[(i + 1) % arr.length];
      return !((a[0] === c[0] && c[0] === b[0]) || (a[1] === c[1] && c[1] === b[1]));
    });
    d += `M${corners.map((c) => c.join(' ')).join('L')}Z`;
  }
  return d;
}

/** Найбільший прямокутник усередині кімнати — туди ставимо підпис. */
export function labelBox(cellSet) {
  let best = null;
  for (const key of cellSet) {
    const [x, y] = key.split(',').map(Number);
    let maxW = Infinity;
    for (let h = 1; cellSet.has(`${x},${y + h - 1}`) && maxW > 0; h++) {
      let w = 0;
      while (w < maxW && cellSet.has(`${x + w},${y + h - 1}`)) w++;
      maxW = w;
      // трохи важливіша ширина: підписи горизонтальні
      const value = Math.min(w, 6) * Math.min(h, 4) + Math.min(w, 6) * 0.5 + w * h * 0.01;
      if (w > 0 && (!best || value > best.value)) best = { x, y, w, h, value };
    }
  }
  const { value, ...box } = best;
  return box;
}

/**
 * Поверх для малювання: { x, y, w, h, rooms: [{ name, d, label }], cells, stairs, entrance }; cells — яка кімната в клітинці «x,y».
 * names — які кімнати показати (для Restricted-варіантів); поле обрізається під них.
 */
export function buildFloor(floorPlan, names) {
  const cells = rasterize(floorPlan, names);
  const byRoom = new Map();
  for (const [key, name] of cells) {
    if (!byRoom.has(name)) byRoom.set(name, new Set());
    byRoom.get(name).add(key);
  }
  const xs = [];
  const ys = [];
  for (const key of cells.keys()) {
    const [x, y] = key.split(',').map(Number);
    xs.push(x, x + 1);
    ys.push(y, y + 1);
  }
  const box = { x: Math.min(...xs), y: Math.min(...ys) };
  box.w = Math.max(...xs) - box.x;
  box.h = Math.max(...ys) - box.y;
  // Вхід показуємо, лише якщо біля нього є намальована кімната; side — з якого боку стоїть стрілка.
  const doorAt = (x, y) => {
    const has = (cx, cy) => cells.has(`${cx},${cy}`);
    if (has(x, y - 1) && !has(x, y)) return { x, y, side: 'bottom' };
    if (has(x, y) && !has(x, y - 1)) return { x, y, side: 'top' };
    if (has(x, y) && !has(x - 1, y)) return { x, y, side: 'left' };
    return null;
  };
  // Сходи показуємо, лише якщо вони в намальованій частині поверху.
  const near = (x, y, pad) => x >= box.x - pad && x <= box.x + box.w + pad && y >= box.y - pad && y <= box.y + box.h + pad;
  const stairs = (floorPlan.stairs ?? []).filter(([x, y, w, h]) => near(x, y, 0) && near(x + w, y + h, 1));
  // Підпис і відмітки ставимо поруч зі сходами, щоб їхні риски не йшли крізь текст.
  const labelOf = (set) => {
    const free = new Set(set);
    for (const [x, y, w, h] of stairs) {
      for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) free.delete(`${cx},${cy}`);
    }
    return labelBox(free.size ? free : set);
  };
  return {
    ...box,
    rooms: [...byRoom].map(([name, set]) => ({ name, d: outline(set), label: labelOf(set) })),
    cells,
    stairs,
    entrance: floorPlan.entrance ? doorAt(...floorPlan.entrance) : null,
  };
}

/**
 * Підпис кімнати рядками й розмір шрифту (у клітинках), щоб вліз у box.
 * max — найбільший розмір: на дрібному плані він більший, щоб підпис можна було прочитати.
 * «Class Room 12» скорочується до «12»: на плані їх десятки, а повна назва є на панелі відміток.
 */
export function fitLabel(name, box, max = 0.62) {
  const numbered = name.match(/^(?:Class|Male|Female|Hospital|Restricted|Padded) Room (\d+)$/);
  const words = numbered ? [numbered[1]] : name.replace(/^(Downstairs|Upstairs|Basement|Cabin) (?=\S)/, '').split(' ');
  let best = null;
  // пробуємо кількість рядків від 1 до числа слів і беремо найбільший шрифт
  for (let n = 1; n <= words.length; n++) {
    const lines = [];
    const limit = Math.ceil(words.join(' ').length / n);
    for (const w of words) {
      const last = lines[lines.length - 1];
      if (last !== undefined && (last + ' ' + w).length <= Math.max(limit, 3)) lines[lines.length - 1] = `${last} ${w}`;
      else lines.push(w);
    }
    const longest = Math.max(...lines.map((l) => l.length));
    const size = Math.min(max, (box.w - 0.25) / (longest * 0.56), (box.h - 0.2) / (lines.length * 1.1));
    if (!best || size > best.size) best = { lines, size };
  }
  return best;
}

/**
 * На скільки прокрутити вздовж однієї осі, щоб кімнату lo…hi було видно в полі from…to із запасом gap.
 * Кімнату, довшу за поле, показуємо від початку; якщо вона вже займає все поле, нічого не рухаємо.
 */
export function scrollToFit([lo, hi], [from, to], gap) {
  const beyondEnd = hi + gap - to;
  const beforeStart = from + gap - lo;
  if (beyondEnd > 0 && beforeStart > 0) return 0;
  if (beyondEnd > 0) return Math.min(beyondEnd, -beforeStart);
  if (beforeStart > 0) return -Math.min(beforeStart, -beyondEnd);
  return 0;
}
