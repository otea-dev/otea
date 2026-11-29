import { describe, expect, it, vi } from 'vitest';
import type { Mark, Palette } from './orb-draw.ts';
import { createOrbLoop, type LoopHost } from './orb-loop.ts';

// One loop for every mark: it runs only while a mark is mounted and the page is visible, and under
// reduced motion it draws a still frame and does not run.

const palette: Palette = {
  v: [120, 78, 214],
  b: [64, 96, 225],
  core: [255, 255, 255],
  grey: [150, 155, 168],
  light: true,
};

// A canvas context that accepts every call and draws nothing.
function fakeContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop: () => undefined };
  return new Proxy({} as CanvasRenderingContext2D, {
    get: (target, key) =>
      key === 'createRadialGradient' || key === 'createLinearGradient'
        ? () => gradient
        : ((target as never)[key] ?? (() => undefined)),
    set: () => true,
  });
}

function host() {
  const state = { hidden: false, reduced: false, next: 1 };
  const frames = new Map<number, (now: number) => void>();
  const listeners: { visibility: (() => void)[]; motion: (() => void)[]; theme: (() => void)[] } = {
    visibility: [],
    motion: [],
    theme: [],
  };
  const on = (list: (() => void)[], fn: () => void) => {
    list.push(fn);
    return () => list.splice(list.indexOf(fn), 1);
  };
  const h: LoopHost = {
    now: () => 0,
    request: (fn) => {
      const id = state.next++;
      frames.set(id, fn);
      return id;
    },
    cancel: (id) => void frames.delete(id),
    hidden: () => state.hidden,
    reduced: () => state.reduced,
    onVisibility: (fn) => on(listeners.visibility, fn),
    onMotion: (fn) => on(listeners.motion, fn),
    onTheme: (fn) => on(listeners.theme, fn),
    palette: () => palette,
  };
  return {
    h,
    state,
    frames,
    listeners,
    tick: (now = 16) => {
      const due = [...frames];
      frames.clear();
      for (const [, fn] of due) fn(now);
    },
  };
}

const mark = (): Mark => ({ ctx: fakeContext(), size: 68, small: false });

describe('the assistant’s mark loop', () => {
  it('runs while a mark is mounted and stops, with its listeners, when the last one goes', () => {
    const w = host();
    const loop = createOrbLoop(w.h);
    expect(loop.running()).toBe(false);
    const off = loop.add(mark());
    expect(loop.running()).toBe(true);
    w.tick();
    expect(loop.running()).toBe(true);
    off();
    expect(loop.running()).toBe(false);
    expect(w.frames.size).toBe(0);
    expect(w.listeners.visibility).toHaveLength(0);
  });

  it('shares one frame between every mark', () => {
    const w = host();
    const loop = createOrbLoop(w.h);
    loop.add(mark());
    loop.add(mark());
    loop.add(mark());
    expect(w.frames.size).toBe(1);
    expect(loop.count()).toBe(3);
  });

  it('stops while the page is hidden and starts again when it shows', () => {
    const w = host();
    const loop = createOrbLoop(w.h);
    loop.add(mark());
    w.state.hidden = true;
    for (const fn of w.listeners.visibility) fn();
    expect(loop.running()).toBe(false);
    expect(w.frames.size).toBe(0);
    w.state.hidden = false;
    for (const fn of w.listeners.visibility) fn();
    expect(loop.running()).toBe(true);
  });

  it('draws one still frame per state and does not run under reduced motion', () => {
    const w = host();
    w.state.reduced = true;
    const draws = vi.fn();
    const m = mark();
    m.ctx = new Proxy(fakeContext(), {
      get: (target, key) => {
        if (key === 'clearRect') return draws;
        return Reflect.get(target, key);
      },
    });
    const loop = createOrbLoop(w.h);
    loop.add(m);
    expect(loop.running()).toBe(false);
    expect(draws).toHaveBeenCalledTimes(1);
    loop.setState('thinking');
    expect(draws).toHaveBeenCalledTimes(2);
    loop.setState('thinking');
    expect(draws).toHaveBeenCalledTimes(2);
  });

  it('moves again when the preference lifts reduced motion', () => {
    const w = host();
    w.state.reduced = true;
    const loop = createOrbLoop(w.h);
    loop.add(mark());
    expect(loop.running()).toBe(false);
    w.state.reduced = false;
    for (const fn of w.listeners.motion) fn();
    expect(loop.running()).toBe(true);
  });
});

// A mark on the night disc of the phone's bar is drawn for its own dark ground, whatever the page's
// theme (owner, 2026-11-29: in the light theme it looked dull and unlike the dark one). The dark
// palette draws its light additively ('lighter'); the light one never does.
describe('a mark on a dark ground', () => {
  const recorder = () => {
    const ops: string[] = [];
    const base = fakeContext();
    const ctx = new Proxy(base, {
      get: (t, k) => (t as never)[k],
      set: (_t, k, v) => {
        if (k === 'globalCompositeOperation') ops.push(String(v));
        return true;
      },
    });
    return { ctx, ops };
  };
  it('is drawn with the dark palette on a light page', () => {
    const w = host();
    w.state.reduced = true; // one still frame, drawn at once
    const loop = createOrbLoop(w.h);
    const onLight = recorder();
    const onDark = recorder();
    loop.add({ ctx: onLight.ctx, size: 44, small: true });
    loop.add({ ctx: onDark.ctx, size: 44, small: true, ground: 'dark' });
    expect(onLight.ops).not.toContain('lighter');
    expect(onDark.ops).toContain('lighter');
  });
});
