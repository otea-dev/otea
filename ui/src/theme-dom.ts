import { C } from './motion/curves.ts';
import { reduced } from './motion/reduced.ts';
import { revealRadius } from './motion.ts';
import {
  readChoice,
  switchMotion,
  type ThemeChoice,
  type ThemeStorage,
  writeChoice,
} from './theme.ts';

// Reading window.localStorage itself can throw when site data is blocked.
function browserStorage(): ThemeStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

// System is the default: no attribute, the stylesheet follows prefers-color-scheme.
export function applyChoice(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
  applyBars(choice);
}

// The phone's status bar is the page's `theme-color`, which index.html gives twice, for a light and
// a dark system. A theme chosen inside Otea is the page's whatever the system says, so under it both
// tags say that theme's ground; `system` puts each back as the page was served.
function applyBars(choice: ThemeChoice): void {
  const bars = [...document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
  const own = (scheme: string) =>
    bars.find((bar) => bar.getAttribute('media')?.includes(scheme))?.dataset.served;
  for (const bar of bars) bar.dataset.served ??= bar.content;
  const ground = choice === 'system' ? undefined : own(`: ${choice})`);
  for (const bar of bars) bar.content = ground ?? bar.dataset.served ?? bar.content;
}

export function loadChoice(): ThemeChoice {
  return readChoice(browserStorage());
}

export function saveChoice(choice: ThemeChoice): void {
  writeChoice(browserStorage(), choice);
  applyChoice(choice);
}

// A switch in flight: one at a time, as in the mock (a press while the circle grows is ignored).
let running = false;

const NS = 'http://www.w3.org/2000/svg';
// The light on the circle's front, from the wide faint one to the line: width, opacity.
const RING: readonly (readonly [number, number])[] = [
  [11, 0.08],
  [5, 0.2],
  [1.6, 1],
];

// The line with its light that leads the circle. It is drawn in the page itself, so the new theme's
// live picture holds it, just inside the circle that clips it.
function edgeRing(x: number, y: number): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'theme-ring');
  svg.setAttribute('aria-hidden', 'true');
  for (const [width, opacity] of RING) {
    const circle = document.createElementNS(NS, 'circle');
    circle.setAttribute('cx', String(x));
    circle.setAttribute('cy', String(y));
    circle.setAttribute('r', '0');
    circle.setAttribute('stroke-width', String(width));
    circle.setAttribute('stroke-opacity', String(opacity));
    svg.appendChild(circle);
  }
  document.body.appendChild(svg);
  return svg;
}

// The theme circle (mock:4074-4095, SPEC §7.3): the new theme grows from the pressed button's
// centre until it covers the window, 820 ms on settle, its edge a lit line. Without View
// Transitions the colours crossfade 240 ms; under reduced motion, or when nothing on screen
// changes, the theme swaps at once. Returns false when a switch is still running and this one was
// not taken.
export function switchChoice(from: ThemeChoice, next: ThemeChoice, origin?: Element): boolean {
  if (running) return false;
  const root = document.documentElement;
  const mode = switchMotion(from, next, {
    prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
    reduced: reduced() || !origin,
    transitions: typeof document.startViewTransition === 'function',
  });
  if (mode === 'instant') {
    // Nothing tweens its colours for two frames: the new theme is drawn whole, then they come back.
    root.classList.add('theme-switching');
    saveChoice(next);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!running) root.classList.remove('theme-switching');
      }),
    );
    return true;
  }
  if (mode === 'fade') {
    root.classList.add('theme-fade');
    saveChoice(next);
    window.setTimeout(() => root.classList.remove('theme-fade'), 300);
    return true;
  }
  const box = origin?.getBoundingClientRect();
  const x = box ? box.left + box.width / 2 : window.innerWidth / 2;
  const y = box ? box.top + box.height / 2 : 0;
  const r = revealRadius(x, y, window.innerWidth, window.innerHeight);
  running = true;
  root.classList.add('theme-switching');
  let ring: SVGSVGElement | undefined;
  const vt = document.startViewTransition(() => {
    saveChoice(next);
    ring = edgeRing(x, y);
  });
  vt.ready
    .then(() => {
      const timing = { duration: 820, easing: C.settle };
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { ...timing, pseudoElement: '::view-transition-new(root)' },
      );
      for (const circle of ring?.children ?? []) {
        const half = Number(circle.getAttribute('stroke-width')) / 2;
        circle.animate({ r: ['0px', `${r - half}px`] }, { ...timing, fill: 'forwards' });
      }
      // The light goes out as the circle arrives.
      ring?.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], {
        duration: 820,
        fill: 'forwards',
      });
    })
    .catch(() => {});
  vt.finished
    .catch(() => {})
    .finally(() => {
      running = false;
      ring?.remove();
      root.classList.remove('theme-switching');
    });
  return true;
}
