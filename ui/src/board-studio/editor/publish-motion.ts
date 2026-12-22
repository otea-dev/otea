import { drawIn } from '../../lanes/draw-in.ts';
import { C } from '../../motion/curves.ts';
import { pageHidden } from '../../motion/line.ts';
import { reduced } from '../../motion/reduced.ts';

// A board just published (the server said so): its route is inked from end to end, one step after
// another, the last one settles with a breath and the line goes under its name. Once.

const INK = 900;
// The publish dialog leaves first.
const AFTER = 220;
const NS = 'http://www.w3.org/2000/svg';

const running = new WeakMap<Element, () => void>();

export function inkPublished(root: Element | null): void {
  if (!root || pageHidden()) return;
  running.get(root)?.();
  const anims: Animation[] = [];
  const temps: Element[] = [];
  const stop = () => {
    for (const a of anims) a.cancel();
    for (const el of temps) el.remove();
    temps.length = 0;
  };
  running.set(root, stop);
  const play = (el: Element, kf: Keyframe[], options: KeyframeAnimationOptions) => {
    const one = el.animate(kf, options);
    anims.push(one);
    return one;
  };
  const passing = (el: Element, one: Animation) => {
    temps.push(el);
    one.finished.then(
      () => el.remove(),
      () => el.remove(),
    );
  };

  for (const route of root.querySelectorAll('.se-route')) {
    if (reduced()) {
      play(route, [{ opacity: 0.25 }, { opacity: 1 }], { duration: 160, easing: C.drift });
      continue;
    }
    for (const path of route.querySelectorAll('path[data-ink], path.se-walked')) {
      path.setAttribute('pathLength', '1');
      play(
        path,
        [
          { strokeDasharray: '1 1', strokeDashoffset: 1 },
          { strokeDasharray: '1 1', strokeDashoffset: 0 },
        ],
        { duration: INK, delay: AFTER, easing: C.ink, fill: 'backwards' },
      );
    }
    const stops = [...route.querySelectorAll('g[data-key]')];
    const labels = [...(route.parentElement?.querySelectorAll('.se-stoplab') ?? [])];
    stops.forEach((node, i) => {
      const last = i === stops.length - 1;
      const at = AFTER + 120 + (i * (INK - 220)) / Math.max(1, stops.length - 1);
      for (const dot of node.querySelectorAll(':scope > circle'))
        play(dot, [{ transform: 'scale(0.3)' }, { transform: 'scale(1)' }], {
          duration: 420,
          delay: at,
          easing: C.settle,
          fill: 'backwards',
        });
      const ring = document.createElementNS(NS, 'circle');
      ring.setAttribute('class', 'o-node-ring');
      ring.setAttribute('r', last ? '20' : '13');
      node.appendChild(ring);
      passing(
        ring,
        play(
          ring,
          [
            { opacity: 0.65, transform: 'scale(0.35)' },
            { opacity: 0, transform: 'scale(1.6)' },
          ],
          { duration: 720, delay: at, easing: C.settle, fill: 'both' },
        ),
      );
      const label = labels[i];
      if (label)
        play(label, [{ opacity: 0.2 }, { opacity: 1 }], {
          duration: 340,
          delay: at,
          easing: C.drift,
          fill: 'backwards',
        });
    });
  }

  // The narrow editor draws the route down its lanes.
  for (const list of root.querySelectorAll<HTMLElement>('[data-guide="editor-route"] .lanes'))
    drawIn(list, { delay: AFTER, T: INK });

  const name = root.querySelector<HTMLElement>('.se-bigname');
  if (!name?.parentElement || reduced()) return;
  const under = document.createElement('i');
  under.className = 'o-underline';
  under.setAttribute('aria-hidden', 'true');
  under.style.left = `${name.offsetLeft}px`;
  under.style.top = `${name.offsetTop + name.offsetHeight}px`;
  under.style.width = `${name.offsetWidth}px`;
  name.parentElement.appendChild(under);
  passing(
    under,
    play(
      under,
      [
        { transform: 'scaleX(0)', opacity: 1 },
        { transform: 'scaleX(1)', opacity: 1, offset: 0.35 },
        { transform: 'scaleX(1)', opacity: 1, offset: 0.75 },
        { transform: 'scaleX(1)', opacity: 0 },
      ],
      { duration: 1100, delay: AFTER + INK - 200, easing: C.ink, fill: 'both' },
    ),
  );
}
