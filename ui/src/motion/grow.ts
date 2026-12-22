import { C } from './curves.ts';
import { ARRIVES_MS } from './gather.ts';
import { pageHidden } from './line.ts';
import { reduced } from './reduced.ts';

// New points on a lane, newest first: the lane grows from the point that was on top up to the new
// one, which settles, and then its words. The list is left as it was drawn when it ends or is
// stopped.

const GROW_MS = 280;

const dotY = (li: HTMLElement) => {
  const dot = li.querySelector<HTMLElement>('.dt');
  return li.offsetTop + (dot ? dot.offsetTop + dot.offsetHeight / 2 : 0);
};

export function growLane(
  list: HTMLElement,
  fresh: readonly HTMLElement[],
  // A decision's dot is on its way here: the point settles as it arrives.
  awaited = false,
): () => void {
  const [top] = fresh;
  if (!top || pageHidden() || list.closest('details:not([open])')) return () => {};
  const anims: Animation[] = [];
  const stop = () => {
    for (const a of anims) a.cancel();
  };
  if (reduced()) {
    for (const li of fresh)
      anims.push(li.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift }));
    return stop;
  }
  const after = awaited ? ARRIVES_MS - GROW_MS : 0;
  const was = [...list.querySelectorAll<HTMLElement>(':scope > li')].find(
    (li) =>
      !fresh.includes(li) && top.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  let grown: HTMLElement | undefined;
  const clear = () => {
    grown?.remove();
    list.style.removeProperty('--tl-top');
  };
  if (was) {
    const from = dotY(was);
    grown = document.createElement('i');
    grown.className = 'o-grow';
    grown.setAttribute('aria-hidden', 'true');
    Object.assign(grown.style, {
      left: '4.5px',
      top: `${dotY(top)}px`,
      height: `${Math.max(0, from - dotY(top))}px`,
    });
    // The lane's own line starts at the old point while the new stretch is drawn.
    list.style.setProperty('--tl-top', `${from}px`);
    list.appendChild(grown);
    const line = grown.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], {
      duration: GROW_MS,
      delay: after,
      easing: C.ink,
      fill: 'both',
    });
    anims.push(line);
    line.finished.then(clear, () => undefined);
  }
  // The oldest of the new ones first, as the line reaches it; three at most are told apart.
  [...fresh].reverse().forEach((li, i) => {
    const delay = after + GROW_MS - 40 + Math.min(i, 2) * 60;
    const dot = li.querySelector('.dt');
    if (dot)
      anims.push(
        dot.animate(
          [
            { opacity: 0, transform: 'scale(0.3)' },
            { opacity: 1, transform: 'scale(1)' },
          ],
          { duration: 360, delay, easing: C.settle, fill: 'backwards' },
        ),
      );
    for (const words of li.querySelectorAll('.tm, .tx'))
      anims.push(
        words.animate(
          [
            { opacity: 0, clipPath: 'inset(-4px 100% -4px 0)' },
            { opacity: 1, clipPath: 'inset(-4px 0% -4px 0)' },
          ],
          { duration: 300, delay: delay + 60, easing: C.glide, fill: 'backwards' },
        ),
      );
  });
  return () => {
    stop();
    clear();
  };
}
