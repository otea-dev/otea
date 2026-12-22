import type { Evidence } from '../../../types.ts';
import type { ReviewItem } from '../model.ts';

// Which files of an item the person has in front of them, read off its view: nothing while it waits,
// compares, or says it could not open; a capture of several sizes, the sizes drawn; a recording and a
// PDF say it themselves (`data-shown`), since only they know a cut or a half-read document.

const WAITING = '.rv-wait, .vw-wait, [role="alert"], [aria-busy="true"]';

export function shownIn(
  view: HTMLElement,
  item: ReviewItem,
  urlOf: (file: Evidence) => string,
): number[] {
  const declared = view.querySelector('[data-shown]')?.getAttribute('data-shown');
  if (declared === 'false' || view.querySelector(WAITING)) return [];
  const drawn = new Set(
    [...view.querySelectorAll<HTMLImageElement>('img.vw-img')]
      .filter((img) => img.complete && img.naturalWidth > 0)
      .filter((img) => img.closest<HTMLElement>('.vw-layer')?.style.opacity !== '0')
      .map((img) => img.getAttribute('src')),
  );
  if (item.kind === 'picture') {
    const sizes = item.pairs ? item.pairs.flatMap((p) => (p.after ? [p.after] : [])) : [item.after];
    return sizes.filter((file) => drawn.has(urlOf(file))).map((file) => file.id);
  }
  const shown =
    item.kind === 'video' || item.kind === 'pdf'
      ? declared === 'true'
      : item.kind === 'diagram'
        ? drawn.size > 0
        : !!view.textContent?.trim();
  return shown ? [item.after.id] : [];
}
