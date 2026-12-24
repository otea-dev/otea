// The clock of a route on screen: where in the plan it is, and whether it is running. A store of its
// own, so that each frame redraws only what moves.

import { frameAt, type Plan, restingAt, type Timing, timingOf } from '../play/timeline.ts';

export type Shown = { time: number; playing: boolean };

export function playerOf(plan: Plan, loops: () => boolean) {
  const timing: Timing = timingOf(plan);
  let shown: Shown = { time: restingAt(plan, 0, timing), playing: false };
  let frame = 0;
  let before: number | undefined;
  const listeners = new Set<() => void>();
  const set = (next: Shown) => {
    shown = next;
    for (const l of listeners) l();
  };
  const halt = () => {
    cancelAnimationFrame(frame);
    before = undefined;
  };
  const tick = (now: number) => {
    // A tab left aside does not leap ahead when it comes back.
    const passed = before === undefined ? 0 : Math.min(0.1, (now - before) / 1000);
    before = now;
    let time = shown.time + passed;
    if (time >= timing.total) {
      if (!loops()) {
        halt();
        set({ time: restingAt(plan, plan.steps.length - 1, timing), playing: false });
        return;
      }
      time %= timing.total;
    }
    set({ time, playing: true });
    frame = requestAnimationFrame(tick);
  };
  const stepNow = () => frameAt(plan, shown.time, timing).step;
  const pause = () => {
    halt();
    set({ ...shown, playing: false });
  };
  const to = (step: number) => {
    halt();
    const n = plan.steps.length;
    const at = loops() ? (step + n) % n : Math.max(0, Math.min(n - 1, step));
    set({ time: restingAt(plan, at, timing), playing: false });
  };
  return {
    plan,
    timing,
    read: (): Shown => shown,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    step: stepNow,
    play: () => {
      if (shown.playing) return;
      // From a rest at the last box, from the start again.
      const over = shown.time >= restingAt(plan, plan.steps.length - 1, timing) - 1e-6;
      set({ time: over ? 0 : shown.time, playing: true });
      halt();
      frame = requestAnimationFrame(tick);
    },
    pause,
    next: () => to(stepNow() + 1),
    previous: () => to(stepNow() - 1),
    to,
    stop: halt,
  };
}

export type Player = ReturnType<typeof playerOf>;
