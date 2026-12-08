// The light/dark switch of the whole site (the landing's header and the docs'). The transition is the app's: the new
// theme grows as a circle from the pressed button, 820 ms on the app's `settle` curve, its edge feathered
// (ui/src/theme-dom.ts switchChoice, with the styles copied from base.css into styles/site.css); instant under reduced
// motion or without View Transitions. The choice is kept under Starlight's own key, so a visitor picks once for the
// landing and the docs.
//
// Clicks while the circle grows are not lost: the last wish is applied as soon as the circle is done, so a burst of
// clicks always ends on the theme the last click asked for.
import { switchChoice } from '../../../ui/src/theme-dom.ts';

const KEY = 'starlight-theme';
const root = document.documentElement;
const current = (): 'light' | 'dark' => (root.dataset.theme === 'light' ? 'light' : 'dark');

let want = current();
let settling = false;
const settle = (button: Element) => {
  if (settling) return;
  settling = true;
  const step = () => {
    if (current() === want) {
      settling = false;
      return;
    }
    switchChoice(current(), want, button);
    setTimeout(step, 120);
  };
  step();
};

const buttons = [...document.querySelectorAll<HTMLElement>('[data-theme-switch]')];
for (const button of buttons) {
  button.addEventListener('click', () => {
    want = want === 'light' ? 'dark' : 'light';
    try {
      localStorage.setItem(KEY, want);
    } catch {}
    settle(button);
  });
}

// While the circle grows the browser shows the page as pictures and sends every press to the document, not to what is
// under the pointer (not even with pointer-events off on the pictures). The button must stay usable, so a press that
// lands on its place then is the button's.
document.addEventListener(
  'click',
  (e) => {
    if (!root.classList.contains('theme-switching') || e.target !== root) return;
    for (const b of buttons) {
      const r = b.getBoundingClientRect();
      // (the landing is zoomed on a wide screen: the pointer is in the screen's pixels, the buttons in the page's)
      const k = Number.parseFloat(getComputedStyle(root).getPropertyValue('--z')) || 1;
      const x = e.clientX / k;
      const y = e.clientY / k;
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        b.click();
        return;
      }
    }
  },
  true,
);
