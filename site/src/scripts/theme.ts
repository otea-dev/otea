// The light/dark switch of the whole site (the home's header, «Diagramas» and the docs'). The new theme
// grows as a circle from the pressed button (theme-circle.ts), with the pictures in sight decoded in it before.
// The choice is kept under Starlight's own key, so a visitor picks once for the whole site; until then
// the page follows the system. An «otea:theme» event says it changed.
//
// A click while the circle grows is not lost: the browser then sends every press to the document,
// so a press that lands on a button's place is the button's.

import { pictures } from '../shell/pictures.js';
import { grow } from './theme-circle.ts';

const KEY = 'starlight-theme';
const root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: light)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

type Theme = 'light' | 'dark';
const stored = (): Theme | null => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'dark' || v === 'light' ? v : null;
  } catch {
    return null;
  }
};
// (the same rule as the pages' own inline script: the saved choice, else the system's, dark when it has none)
const wanted = (): Theme => stored() ?? (system.matches ? 'light' : 'dark');

// The pictures in sight, in the theme about to show, before the circle starts (500 ms at most).
function inSight(theme: Theme) {
  const jobs: Promise<unknown>[] = [];
  for (const s of document.querySelectorAll<HTMLSourceElement>('source[data-dark]')) {
    const img = s.parentElement?.querySelector('img');
    if (!img) continue;
    const r = img.getBoundingClientRect();
    if (
      r.bottom < -40 ||
      r.top > innerHeight + 40 ||
      r.width === 0 ||
      getComputedStyle(img).visibility === 'hidden'
    )
      continue;
    const next = new Image();
    next.sizes = img.sizes;
    next.srcset = theme === 'dark' ? s.srcset : img.srcset;
    next.src = img.getAttribute('src') ?? '';
    jobs.push(next.decode().catch(() => {}));
  }
  return Promise.race([Promise.all(jobs), new Promise((done) => setTimeout(done, 500))]);
}

function apply(theme: Theme) {
  root.dataset.theme = theme;
  pictures();
  dispatchEvent(new CustomEvent('otea:theme', { detail: theme }));
}

let want: Theme = root.dataset.theme === 'light' ? 'light' : 'dark';
let changing = false;

async function change(theme: Theme, from?: Element) {
  want = theme;
  if (changing || want === root.dataset.theme) return;
  changing = true;
  if (from && !reduced.matches) await inSight(want);
  await grow(() => apply(want), from);
  changing = false;
  change(want, from);
}

const buttons = [...document.querySelectorAll<HTMLElement>('[data-theme-switch]')];
for (const button of buttons) {
  button.addEventListener('click', () => {
    const next = want === 'light' ? 'dark' : 'light';
    try {
      localStorage.setItem(KEY, next);
    } catch {}
    change(next, button);
  });
}

document.addEventListener(
  'click',
  (e) => {
    if (!changing || e.target !== root) return;
    for (const b of buttons) {
      const r = b.getBoundingClientRect();
      if (
        e.clientX >= r.left &&
        e.clientX <= r.right &&
        e.clientY >= r.top &&
        e.clientY <= r.bottom
      ) {
        b.click();
        return;
      }
    }
  },
  true,
);

system.addEventListener('change', () => change(wanted()));
addEventListener('storage', (e) => e.key === KEY && change(wanted()));
pictures();
