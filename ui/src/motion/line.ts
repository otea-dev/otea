import { Cord } from '../views/hablar/sides-cord.ts';
import { C } from './curves.ts';
import { reduced } from './reduced.ts';

// What several moments of «the line leads» share: the lanes' cord run to a goal, a light that falls
// down a lane and a soft ring at a node. Each one plays once, on its own elements, and takes them
// away; nothing is left running at rest.

// A page nobody looks at animates nothing: what changed meanwhile is simply there.
export const pageHidden = (): boolean =>
  typeof document !== 'undefined' && document.visibilityState === 'hidden';

export type CordRun = {
  readonly cord: Cord;
  // How many ms of the cord go by in one of the page's.
  rate: number;
  // Aims the cord at `goal` from where it is now. Resolves true when it got there, false when a
  // later aim or a stop took over.
  aim(
    goal: number,
    delay: (at: number) => number,
    done?: (cord: Cord) => boolean,
  ): Promise<boolean>;
  stop(): void;
};

export function cordRun(cord: Cord, draw: (cord: Cord) => void): CordRun {
  let frame = 0;
  let last = 0;
  let done: (c: Cord) => boolean = () => true;
  let settle: ((ok: boolean) => void) | null = null;
  const end = (ok: boolean) => {
    cancelAnimationFrame(frame);
    frame = 0;
    const resolve = settle;
    settle = null;
    resolve?.(ok);
  };
  const step = () => {
    const now = performance.now();
    cord.step(Math.min(48, Math.max(0, now - last)) * run.rate);
    last = now;
    draw(cord);
    if (done(cord)) end(true);
    else frame = requestAnimationFrame(step);
  };
  const run: CordRun = {
    cord,
    rate: 1,
    aim(goal, delay, until = (c) => c.settled()) {
      end(false);
      cord.aim(goal, delay);
      done = until;
      last = performance.now();
      draw(cord);
      frame = requestAnimationFrame(step);
      return new Promise((resolve) => {
        settle = resolve;
      });
    },
    stop: () => end(false),
  };
  return run;
}

// The whole way of a cord from 0 to 1, sampled: what a keyframe animation is made of, so that a
// gesture runs with no script per frame.
export function cordWay(
  from: number,
  to: number,
  delay: (at: number) => number,
  step = 16,
): { ms: number; axis: number[]; frames: number[][] } {
  const cord = new Cord(from, to, 0);
  cord.aim(1, delay);
  const frames = [Array.from(cord.q)];
  let ms = 0;
  while (!cord.settled() && ms < 2000) {
    cord.step(step);
    ms += step;
    frames.push(Array.from(cord.q));
  }
  frames.push(new Array(cord.length).fill(1));
  return { ms: ms + step, axis: Array.from(cord.axis), frames };
}

export type Light = { el: HTMLElement; anim: Animation };

function temp(host: Element, className: string): HTMLElement {
  const el = document.createElement('i');
  el.className = className;
  el.setAttribute('aria-hidden', 'true');
  host.appendChild(el);
  return el;
}

function gone({ el, anim }: Light): Light {
  anim.finished?.then(
    () => el.remove(),
    () => el.remove(),
  );
  return { el, anim };
}

const TAIL = 60;

// A light that runs down a lane, from `from` to `to` (px in `host`), its head at the far end.
export function fallingLight(
  host: Element,
  x: number,
  from: number,
  to: number,
  ms: number,
  delay = 0,
): Light {
  const el = temp(host, 'o-fall');
  const at = (y: number) => `translate(${x - 1}px, ${y - TAIL}px)`;
  const anim = el.animate(
    [
      { transform: at(from), opacity: 0 },
      { opacity: 1, offset: 0.15 },
      { opacity: 1, offset: 0.82 },
      { transform: at(to), opacity: 0 },
    ],
    { duration: ms, delay, easing: C.settle, fill: 'both' },
  );
  return gone({ el, anim });
}

// A soft ring that opens at a node: the node says «here». With motion reduced it only lights.
export function ring(
  host: Element,
  x: number,
  y: number,
  size = 30,
  delay = 0,
  color?: string,
): Light {
  const el = temp(host, 'o-ring');
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  if (color) el.style.borderColor = color;
  const short = reduced();
  const anim = el.animate(
    short
      ? [{ opacity: 0.65 }, { opacity: 0 }]
      : [
          { opacity: 0.65, transform: 'translate(-50%, -50%) scale(0.35)' },
          { opacity: 0, transform: 'translate(-50%, -50%) scale(1.6)' },
        ],
    {
      duration: short ? 160 : 720,
      delay,
      easing: short ? C.drift : C.settle,
      fill: 'both',
    },
  );
  return gone({ el, anim });
}
