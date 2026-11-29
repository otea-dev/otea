import { onMotionPref, reduced } from '../motion/reduced.ts';
import { drawMark, type Mark, type Palette, STILL } from './orb-draw.ts';
import { type Blend, type OrbState, TARGET } from './orb-state.ts';

// One loop for every mark on the page (a phone's button, the rail's row, the floating button, the
// panel's head, Hablar's title): one requestAnimationFrame, one clock, one soft blend between states.
// It runs only while a mark is mounted and the page is visible, and under reduced motion (the
// system's or the app's own Movimiento preference) it draws one still frame per state and does not
// run at all.

export type LoopHost = {
  now(): number;
  request(fn: (now: number) => void): number;
  cancel(id: number): void;
  hidden(): boolean;
  reduced(): boolean;
  // Calls back when the page is shown or hidden, the motion preference changes or the theme does.
  onVisibility(fn: () => void): () => void;
  onMotion(fn: () => void): () => void;
  onTheme(fn: () => void): () => void;
  palette(): Palette;
};

export type OrbLoop = {
  add(mark: Mark): () => void;
  setState(state: OrbState): void;
  state(): OrbState;
  // How many marks are mounted, and whether the frame loop is running (for tests and the page).
  count(): number;
  running(): boolean;
};

export function createOrbLoop(host: LoopHost): OrbLoop {
  const marks = new Set<Mark>();
  const cur: Blend = { ...TARGET.listening };
  let state: OrbState = 'listening';
  let clock = 0;
  let last = host.now();
  let frameId: number | null = null;
  let palette: Palette | null = null;
  let unwatch: (() => void)[] = [];

  const pal = () => {
    palette ??= host.palette();
    return palette;
  };
  const paletteOf = (mark: Mark) => (mark.ground === 'dark' ? DARK_GROUND : pal());
  const drawAll = (t: number, real: number) => {
    for (const mark of marks) drawMark(mark, t, real, cur, paletteOf(mark));
  };
  // One still frame of the state, the way the reference draws it: the logo, with its light on.
  const still = () => {
    Object.assign(cur, TARGET[state]);
    drawAll(STILL.t, STILL.real);
  };
  const wanted = () => marks.size > 0 && !host.hidden() && !host.reduced();

  const stop = () => {
    if (frameId !== null) host.cancel(frameId);
    frameId = null;
  };
  const frame = (now: number) => {
    frameId = null;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    const target = TARGET[state];
    for (const k of Object.keys(cur) as (keyof Blend)[]) {
      cur[k] += (target[k] - cur[k]) * Math.min(1, dt * 2.2); // soft blend between states
    }
    clock += dt * cur.speed;
    drawAll(clock, now / 1000);
    if (wanted()) frameId = host.request(frame);
  };
  // Starts, stops or redraws as the facts stand: the one place that decides.
  const settle = () => {
    if (marks.size === 0) return stop();
    if (host.reduced()) {
      stop();
      still();
      return;
    }
    if (host.hidden()) return stop();
    if (frameId === null) {
      last = host.now();
      frameId = host.request(frame);
    }
  };
  const watch = () => {
    unwatch = [
      host.onVisibility(settle),
      host.onMotion(settle),
      host.onTheme(() => {
        palette = null;
        if (host.reduced() && marks.size > 0) still();
      }),
    ];
  };
  const unwatchAll = () => {
    for (const off of unwatch) off();
    unwatch = [];
  };

  return {
    add(mark) {
      if (marks.size === 0) watch();
      marks.add(mark);
      // A new mark paints at once, so it is never an empty box until the next frame.
      if (!host.reduced()) drawMark(mark, clock, host.now() / 1000, cur, paletteOf(mark));
      settle();
      return () => {
        marks.delete(mark);
        if (marks.size === 0) {
          stop();
          unwatchAll();
          palette = null;
        }
      };
    },
    setState(next) {
      if (next === state) return;
      state = next;
      if (host.reduced() && marks.size > 0) still();
    },
    state: () => state,
    count: () => marks.size,
    running: () => frameId !== null,
  };
}

// ── the page's loop ──

// The theme as the page wears it: an explicit choice on the root, else the system's.
function isDark(): boolean {
  const chosen = document.documentElement.dataset.theme;
  if (chosen) return chosen === 'dark';
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches === true;
}

// The reference's colours, the fallback where a colour cannot be read (a test, an old browser).
const FALLBACK = {
  dark: {
    v: [178, 150, 255],
    b: [120, 150, 255],
    core: [244, 238, 255],
    grey: [120, 126, 140],
  },
  light: {
    v: [120, 78, 214],
    b: [64, 96, 225],
    core: [255, 255, 255],
    grey: [150, 155, 168],
  },
} as const;

// A mark on a dark ground of its own (the phone bar's night disc) wears the reference's dark colours
// in both themes: the light theme's darker violet would look dull there.
const DARK_GROUND: Palette = {
  v: [...FALLBACK.dark.v],
  b: [...FALLBACK.dark.b],
  core: [...FALLBACK.dark.core],
  grey: [...FALLBACK.dark.grey],
  light: false,
};

let probe: CanvasRenderingContext2D | null | undefined;

// A CSS colour (the tokens are oklch) as red, green and blue, read through a one-pixel canvas.
function rgbOf(css: string): [number, number, number] | null {
  if (!css) return null;
  try {
    if (probe === undefined) {
      const c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      probe = c.getContext('2d', { willReadFrequently: true });
    }
    if (!probe) return null;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#000';
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
    if (r === undefined || g === undefined || b === undefined || !a) return null;
    return [r, g, b];
  } catch {
    return null;
  }
}

// The palette from the theme's tokens: the assistant's violet, the blue of the person (the mark's
// own blue, the same on both grounds), the quiet grey of closed work. The light is the theme's too.
export function readPalette(): Palette {
  const light = !isDark();
  const base = light ? FALLBACK.light : FALLBACK.dark;
  const style = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: readonly number[]): [number, number, number] =>
    rgbOf(style.getPropertyValue(name).trim()) ?? [
      fallback[0] ?? 0,
      fallback[1] ?? 0,
      fallback[2] ?? 0,
    ];
  return {
    v: token('--assistant', base.v),
    b: token('--mark-you', base.b),
    core: [...base.core],
    grey: token('--closed', base.grey),
    light,
  };
}

function pageHost(): LoopHost {
  return {
    now: () => performance.now(),
    request: (fn) => requestAnimationFrame(fn),
    cancel: (id) => cancelAnimationFrame(id),
    hidden: () => document.hidden,
    reduced,
    onVisibility(fn) {
      document.addEventListener('visibilitychange', fn);
      return () => document.removeEventListener('visibilitychange', fn);
    },
    onMotion: onMotionPref,
    onTheme(fn) {
      const watcher = new MutationObserver(fn);
      watcher.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
      const system = window.matchMedia?.('(prefers-color-scheme: dark)');
      system?.addEventListener('change', fn);
      return () => {
        watcher.disconnect();
        system?.removeEventListener('change', fn);
      };
    },
    palette: readPalette,
  };
}

let page: OrbLoop | undefined;

// The page's one loop, made on first use.
export function orbLoop(): OrbLoop {
  page ??= createOrbLoop(pageHost());
  return page;
}
