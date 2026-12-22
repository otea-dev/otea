import { Cord, clamp, P } from '../views/hablar/sides-cord.ts';
import { C } from './curves.ts';
import { cordRun, cordWay, pageHidden } from './line.ts';
import { reduced } from './reduced.ts';

// The one recipe for what resolves: a block waits for its line and comes in 80 ms later, up a few
// pixels. A group that arrives at once gets one sweep of the lanes' cord down it, and each block
// resolves as the line passes.

const LAG = 300;
const NS = 'http://www.w3.org/2000/svg';
const RISE: Keyframe[] = [
  { opacity: 0, translate: '0 6px' },
  { opacity: 1, translate: '0 0' },
];

const stopAll = (anims: readonly Animation[]) => () => {
  for (const a of anims) a.cancel();
};

const fade = (b: HTMLElement) =>
  b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift });

// One block that arrives alone: the recipe, with no line.
export function resolveIn(block: HTMLElement): () => void {
  if (pageHidden()) return () => {};
  return stopAll([
    reduced()
      ? fade(block)
      : block.animate(RISE, { duration: 420, delay: 80, easing: C.glide, fill: 'backwards' }),
  ]);
}

export function sweepIn(
  box: HTMLElement,
  blocks: readonly HTMLElement[],
  // The line has gone, or there was none to draw.
  done?: () => void,
): () => void {
  if (pageHidden() || blocks.length === 0 || reduced()) {
    const stop = stopAll(pageHidden() ? [] : blocks.map(fade));
    done?.();
    return stop;
  }
  // Measured once: nothing is read while it moves.
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  const lag = (x: number) => LAG * clamp(x / (w || 1)) ** P.curve;
  const way = cordWay(0, w, lag, 16);
  const middle = Math.floor(way.axis.length / 2);
  const reached = (y: number) => {
    const i = way.frames.findIndex((q) => (q[middle] ?? 0) * h >= y);
    return i < 0 ? way.ms : i * 16;
  };
  // A block deeper in the box is measured against it, not against its own parent.
  const topIn = (b: HTMLElement) =>
    b.parentElement === box
      ? b.offsetTop
      : b.getBoundingClientRect().top - box.getBoundingClientRect().top;
  const anims = blocks.map((b) =>
    b.animate(RISE, {
      duration: 420,
      delay: 80 + reached(topIn(b) + 6),
      easing: C.glide,
      fill: 'backwards',
    }),
  );

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'o-sweep');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  const paths = ['glow', 'ink'].map((name) => {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('class', name);
    svg.appendChild(path);
    return path;
  });
  box.appendChild(svg);
  const run = cordRun(new Cord(0, w, 0), (cord) => {
    const d = Array.from(
      cord.axis,
      (x, k) => `${k ? 'L' : 'M'}${x.toFixed(1)} ${((cord.q[k] ?? 0) * h).toFixed(1)}`,
    ).join('');
    for (const path of paths) path.setAttribute('d', d);
  });
  run.aim(1, lag).then((there) => {
    if (!there) return;
    const out = svg.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 240,
      easing: C.drift,
      fill: 'forwards',
    });
    const gone = () => {
      svg.remove();
      done?.();
    };
    out.finished.then(gone, gone);
  });
  return () => {
    run.stop();
    svg.remove();
    for (const a of anims) a.cancel();
  };
}
