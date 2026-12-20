// Прості власні іконки доказів і позначок (SVG 24×24, лінії кольором currentColor).

const PATHS = {
  // ЕМП: прилад зі шкалою й стрілкою
  emf: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M7.5 11a4.5 4.5 0 0 1 9 0"/><path d="M12 11l2.5-3"/><path d="M8 16h8"/>',
  // D.O.T.S: сітка точок
  dots: '<g fill="currentColor" stroke="none"><circle cx="6" cy="6" r="1.7"/><circle cx="12" cy="6" r="1.7"/><circle cx="18" cy="6" r="1.7"/><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/><circle cx="6" cy="18" r="1.7"/><circle cx="12" cy="18" r="1.7"/><circle cx="18" cy="18" r="1.7"/></g>',
  // Ультрафіолет: відбиток пальця
  uv: '<path d="M7 18c-1-2-1.5-4-1.5-6a6.5 6.5 0 0 1 13 0"/><path d="M9.5 19.5c-.8-2-1.2-4.4-1.2-7.5a3.7 3.7 0 0 1 7.4 0c0 2.5-.3 4.8-1 7"/><path d="M12 12c0 3 .3 5.6 1 8"/><path d="M18.5 15.5c-.2 1.3-.5 2.5-1 3.5"/>',
  // Мінусова температура: термометр
  freezing: '<path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z"/><path d="M12 8v8"/><path d="M17 5h3M17 8h2M17 11h3"/>',
  // Примарний вогник: кулька з сяйвом
  orbs: '<circle cx="12" cy="12" r="3.5"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  // Примарні записи: розгорнута книга
  writing: '<path d="M3 5.5c3-1 6-1 9 1 3-2 6-2 9-1V19c-3-1-6-1-9 1-3-2-6-2-9-1z"/><path d="M12 6.5V20"/><path d="M5.5 9.5c1.5-.4 2.8-.3 4 .3M14 11c1.3-.6 2.7-.7 4-.3"/>',
  // Радіоприймач: корпус, антена, динамік
  spiritBox: '<rect x="3" y="9" width="18" height="12" rx="2"/><path d="M7 9l9-6"/><circle cx="8.5" cy="15" r="2.5"/><path d="M14 13h4M14 16h4M14 19h2"/>',
};

/** SVG-іконка доказу. size — у пікселях; колір береться з CSS (color). */
export function evidenceIcon(id, size = 20) {
  const body = PATHS[id];
  if (!body) return '';
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

export const ICON_IDS = Object.keys(PATHS);

// Позначки: у шрифтах сторінки таких знаків немає, а емодзі на кожному пристрої інші.
const GLYPHS = {
  check: '<path d="M4.5 12.5l5 5L19.5 7"/>',
  cross: '<path d="M6 6l12 12M18 6L6 18"/>',
  undo: '<path d="M4 9h10a5.5 5.5 0 0 1 0 11H8"/><path d="M8 4.5L3.5 9 8 13.5"/>',
  star: '<path fill="currentColor" d="M12 3.5l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.8l6.1-.7z"/>',
  warn: '<path d="M12 4L2.8 20h18.4z"/><path d="M12 10.5v4M12 17.2v.1"/>',
  pin: '<path d="M12 21.5s7-7 7-12a7 7 0 0 0-14 0c0 5 7 12 7 12z"/><circle cx="12" cy="9.5" r="2" fill="currentColor"/>',
  cold: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/><path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>',
  hand: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V11V5a1.5 1.5 0 0 1 3 0v6V6.5a1.5 1.5 0 0 1 3 0V14c0 4-2.2 6.5-5.5 6.5-2.6 0-4-1.2-5.3-3.4L4 13.6c-.8-1.5 1-2.6 2-1.4l2 2.3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8" fill="currentColor"/>',
};

/** Позначка окремою іконкою. */
export function glyph(name, size = 16) {
  return `<svg class="glyph" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${GLYPHS[name]}</svg>`;
}

/** Лише лінії, щоб намалювати позначку чи доказ усередині іншого SVG (на плані). */
export const glyphShape = (name) => GLYPHS[name] ?? PATHS[name];
