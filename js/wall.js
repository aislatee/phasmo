// Стіна імен: усі привиди, кожен завжди на своєму місці. Можливі яскраві й відкривають картку, решта тьмяні й викреслені.
// Над іменами шкала: поділка на кожного привида, світлі — скільки ще можливих.

import { $, esc } from './dom.js';
import { nameOf, t } from './i18n.js';

let shown = null; // { key, ids } — що зараз на стіні

/** ghosts — усі привиди в порядку даних, remaining — ті, хто ще можливий. */
export function renderWall(ghosts, remaining, lang) {
  const ids = remaining.map((g) => g.id);
  const key = `${lang} ${ids}`;
  if (shown?.key === key) return; // інакше згасання починалося б спочатку після кожного натискання
  const before = shown?.ids ?? [];
  shown = { key, ids };

  $('wall-box').dataset.left = ids.length > 1 ? 'many' : ids.length === 1 ? 'one' : 'none';
  $('tally-scale').innerHTML = ghosts.map((_, i) => (i < ids.length ? '<i class="on"></i>' : '<i></i>')).join('');
  $('wall').innerHTML =
    ghosts
      .map((g) => {
        const name = esc(nameOf(g, lang));
        if (ids.includes(g.id)) return `<li data-name="${name}"><button type="button" tabindex="-1" data-action="table-open" data-id="${g.id}">${name}</button></li>`;
        return `<li data-name="${name}" aria-hidden="true"${before.includes(g.id) ? ' class="gone"' : ''}>${name}</li>`;
      })
      .join('') + (ids.length ? '' : `<li class="wall-none">${t('Жоден не підходить')}</li>`);
}
