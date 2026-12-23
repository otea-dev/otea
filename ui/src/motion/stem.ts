import { Cord, clamp, P } from '../views/hablar/sides-cord.ts';
import { C, F, lerp } from './curves.ts';
import { cordRun, pageHidden } from './line.ts';
import { reduced } from './reduced.ts';

// A box that grows from the button under it: a line goes up from the button as tall as the box, and
// opens to both sides as the lanes' cord, the top first and the foot last, until it is the box's own
// outline. It closes the same way back, sooner: the sides gather in the line and the line goes down
// into the button. The box already stands at its place and size; only its clip moves.

const NS = 'http://www.w3.org/2000/svg';
// Of the box's corners (pops.css, .pop.s-stem).
export const STEM_RADIUS = 12;
// The line goes up, and opens before it has arrived; both in ms of the page's clock.
const RISE = 250;
const OPENS = 150;
const OPEN_LAG = 100;
const FALL = 140;
const FALLS = 135;
const CLOSE_LAG = 40;
// How much faster than the lanes it moves: a menu is waited for.
const OPEN_RATE = 1.6;
const CLOSE_RATE = 3.4;

export type Stem = {
  open(): void;
  // Resolves true once it is gone, false when it was opened again meanwhile.
  close(): Promise<boolean>;
  dispose(): void;
};

export type StemBox = { w: number; h: number; x: number; gap: number };

// How far in from the side a corner is, `d` px from the box's top or foot.
const corner = (d: number): number =>
  d >= STEM_RADIUS ? 0 : STEM_RADIUS - Math.sqrt(STEM_RADIUS ** 2 - (STEM_RADIUS - d) ** 2);

// The heights the outline is drawn at: close together where it turns.
function heights(h: number): number[] {
  const turn = [0, 0.5, 1.5, 3, 5, 8, STEM_RADIUS];
  const from = STEM_RADIUS;
  const to = Math.max(from, h - STEM_RADIUS);
  const count = Math.max(1, Math.ceil((to - from) / 14));
  const sides = Array.from({ length: count - 1 }, (_, i) => lerp(from, to, (i + 1) / count));
  return [...turn, ...sides, ...turn.map((d) => h - d).reverse()].filter((y) => y >= 0 && y <= h);
}

// The outline with the line risen to `rise` (0 at the button, 1 at the box's top): its left side from
// the foot up and its right side down, in the box's own pixels.
export function stemOutline(
  { w, h, x, gap }: StemBox,
  rise: number,
  openAt: (y: number) => number,
): [number, number][] {
  const head = (1 - rise) * (h + gap);
  const ys = heights(h).filter((y) => y > head);
  if (head < h) ys.unshift(Math.max(0, head));
  const side = (y: number, way: -1 | 1): [number, number] => {
    const q = Math.max(0, openAt(y));
    const inset = corner(Math.min(y - Math.max(0, head), h - y));
    return [way < 0 ? x - q * (x - inset) : x + q * (w - inset - x), y];
  };
  return [...ys.map((y) => side(y, -1)).reverse(), ...ys.map((y) => side(y, 1))];
}

const px = ([x, y]: readonly [number, number]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`;

// `at`: where the line stands in the box, and how far under it the button is.
export function stemSweep(
  node: HTMLElement,
  surface: HTMLElement,
  at: () => { x: number; gap: number },
): Stem {
  let box: StemBox = { w: 0, h: 0, x: 0, gap: 0 };
  let svg: SVGSVGElement | null = null;
  let paths: SVGPathElement[] = [];
  let run: ReturnType<typeof cordRun> | null = null;
  // The fade of a close with motion reduced: it holds the box unseen until it is taken back.
  let fading: Animation | null = null;
  // The line's own way: from where, to where, since when and for how long.
  let way = { from: 0, to: 0, since: 0, ms: 1 };

  const rise = () =>
    lerp(way.from, way.to, F.glide(clamp((performance.now() - way.since) / way.ms)));

  const unline = () => {
    svg?.remove();
    svg = null;
    paths = [];
  };
  const line = () => {
    for (const a of svg?.getAnimations?.() ?? []) a.cancel();
    if (svg) return;
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'o-stem');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', String(box.w));
    svg.setAttribute('height', String(box.h));
    paths = ['glow', 'ink'].map((name) => {
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('class', name);
      svg?.appendChild(path);
      return path;
    });
    node.appendChild(svg);
  };

  const draw = (cord: Cord) => {
    const { h, x, gap } = box;
    const up = rise();
    const points = stemOutline(box, up, (y) => cord.qAt(y));
    surface.style.clipPath = points.length
      ? `polygon(${points.map(px).join(', ')})`
      : 'polygon(0 0, 0 0, 0 0)';
    const head = Math.max(h, (1 - up) * (h + gap));
    const sides = points.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join('L');
    const d = `M${x.toFixed(1)} ${h + gap}V${head.toFixed(1)}${sides && `M${sides}Z`}`;
    for (const path of paths) path.setAttribute('d', d);
  };

  // Read once per gesture. `whole`: it stands open, whoever drew it.
  const measure = (whole = false) => {
    const [w, h] = [node.offsetWidth, node.offsetHeight];
    const { x, gap } = at();
    box = { w, h, x: clamp(x, STEM_RADIUS, w - STEM_RADIUS), gap };
    const axis = run?.cord.axis;
    if (whole || !run || axis?.[axis.length - 1] !== h) {
      const q = whole ? 1 : (run?.cord.q[0] ?? 0);
      run?.stop();
      run = cordRun(new Cord(0, h, q), draw);
    }
    return run;
  };
  const lag = (ms: number, part: number) => ms * clamp(part) ** P.curve;

  const still = () => {
    surface.style.clipPath = '';
    delete node.dataset.growing;
  };

  return {
    open() {
      fading?.cancel();
      fading = null;
      if (pageHidden()) return;
      if (reduced()) {
        node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift });
        return;
      }
      const cord = measure();
      const from = rise();
      node.dataset.growing = '';
      line();
      way = { from, to: 1, since: performance.now(), ms: Math.max(1, RISE * (1 - from)) };
      cord.rate = OPEN_RATE;
      cord
        .aim(1, (y) => (OPENS * (1 - from) + lag(OPEN_LAG, y / (box.h || 1))) * OPEN_RATE)
        .then((there) => {
          if (!there) return;
          still();
          // The outline drawn gives way to the box's own.
          const out = svg?.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 320,
            easing: C.drift,
            fill: 'forwards',
          });
          if (out?.finished) out.finished.then(unline, () => undefined);
          else unline();
        });
    },
    close() {
      if (pageHidden()) return Promise.resolve(true);
      if (reduced()) {
        fading = node.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 120,
          easing: C.drift,
          fill: 'forwards',
        });
        return fading.finished.then(
          () => true,
          () => false,
        );
      }
      const whole = node.dataset.growing === undefined;
      const cord = measure(whole);
      const from = whole ? 1 : rise();
      node.dataset.growing = '';
      line();
      way = { from, to: 0, since: performance.now() + FALLS, ms: FALL };
      cord.rate = CLOSE_RATE;
      return cord.aim(
        0,
        (y) => lag(CLOSE_LAG, 1 - y / (box.h || 1)) * CLOSE_RATE,
        () => rise() <= 0.001,
      );
    },
    dispose() {
      run?.stop();
      unline();
    },
  };
}
