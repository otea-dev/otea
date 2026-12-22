import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { T } from '../../motion/time.ts';
import * as line from './line-motion.ts';
import { bringRoute, type Exit, type Leave, type Origin, type Run } from './transition.ts';

// The review's way in and out: «Cuerda» (line-motion.ts) from the card the person pressed and back
// into it, or into the route's dot on a move. With less motion, or with nowhere to come from or go
// to, a plain fade.

export type { Exit, Leave, Origin, Run } from './transition.ts';
export { takeOrigin } from './transition.ts';

function fade(root: HTMLElement, way: 'in' | 'out', ms: number): Animation | undefined {
  const frames = [{ opacity: 0 }, { opacity: 1 }];
  return root.animate?.(way === 'in' ? frames : [...frames].reverse(), {
    duration: ms,
    easing: C.drift,
    fill: way === 'in' ? 'backwards' : 'forwards',
  });
}

const settled = (a: Animation | undefined): Promise<void> =>
  a
    ? a.finished.then(
        () => undefined,
        () => undefined,
      )
    : Promise.resolve();

export function enter(root: HTMLElement, o: Origin | null): Run {
  if (!reduced() && o?.el.isConnected && line.canLeave(o, 'back')) return line.enter(root, o);
  const a = fade(root, 'in', reduced() ? T.reduced : 300);
  return { done: settled(a), cancel: () => a?.cancel() };
}

export function leave(
  root: HTMLElement,
  o: Origin | null,
  kind: Exit,
  ask: { notes?: number } = {},
): Leave {
  // A move goes into the route's dot: the route is brought into sight first.
  if (kind !== 'back') bringRoute();
  if (!reduced() && line.canLeave(o, kind)) return line.leave(root, o, kind, ask);
  root.style.pointerEvents = 'none';
  const a = fade(root, 'out', reduced() ? T.reduced : 220);
  const back = () => {
    a?.cancel();
    root.style.pointerEvents = '';
  };
  return { done: settled(a), cancel: back, revert: back };
}

// How long after it starts to leave the page is told of a move.
export const moveAfterMs = (kind: Exit): number => (reduced() ? 100 : line.moveAfterMs(kind));

export function followRoute(kind: 'approve' | 'sendback'): void {
  if (!reduced()) line.flowRoute(kind);
}
