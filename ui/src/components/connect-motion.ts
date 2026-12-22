import { type RefObject, useLayoutEffect } from 'react';
import { currentProjectId } from '../base.ts';
import { C } from '../motion/curves.ts';
import { fallingLight, type Light, pageHidden, ring } from '../motion/line.ts';
import { reduced } from '../motion/reduced.ts';

// The moment the assistant is there (the state the desk reads, never a timer): a light goes down the
// three steps, the last node settles and the assistant's mark answers. A reconnection within five
// minutes only settles the node.

const AGAIN = 5 * 60_000;
// The centre of a step's numbered node inside its row (hablar.css).
const X = 10;
const Y = 11;

function lately(): boolean {
  const key = `otea.connected.${currentProjectId() ?? ''}`;
  try {
    const was = Number(localStorage.getItem(key));
    localStorage.setItem(key, String(Date.now()));
    return was > 0 && Date.now() - was < AGAIN;
  } catch {
    return false;
  }
}

// The assistant's mark that is in sight, wherever this page puts it.
const mark = (): HTMLElement | undefined =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '.hb-orb, .ap-orb, .ask-btn .orb, .rail .orb, .orb-disc .orb',
    ),
  ].find((el) => el.getClientRects().length > 0 && !el.closest('[inert]'));

function play(list: HTMLElement, quiet: boolean): { lights: Light[]; anims: Animation[] } {
  const lights: Light[] = [];
  const anims: Animation[] = [];
  const [first, , third] = [...list.querySelectorAll<HTMLElement>(':scope > li')];
  if (!first || !third) return { lights, anims };
  const short = reduced();
  if (!quiet) {
    const to = third.offsetTop + Y;
    if (short) lights.push(ring(list, X, to, 36));
    else {
      lights.push(fallingLight(list, X, first.offsetTop + Y, to, 620), ring(list, X, to, 36, 520));
      const orb = mark();
      if (orb) {
        const at = orb.offsetWidth / 2;
        lights.push(ring(orb, at, orb.offsetHeight / 2, at * 2 + 12, 640));
        anims.push(
          orb.animate(
            [
              { transform: 'scale(1)' },
              { transform: 'scale(1.14)', offset: 0.3 },
              { transform: 'none' },
            ],
            { duration: 520, delay: 640, easing: C.settle },
          ),
        );
      }
    }
  }
  if (!short)
    anims.push(
      third.animate([{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], {
        duration: 460,
        delay: quiet ? 0 : 520,
        easing: C.settle,
        pseudoElement: '::before',
      }),
    );
  return { lights, anims };
}

// When steps last stopped waiting: they turned connected, or the page drew them anew elsewhere in
// that same moment (the first connection replaces the «no assistant yet» page).
let waited = Number.NEGATIVE_INFINITY;
const SAME_MOMENT = 2000;
export function resetConnected(): void {
  waited = Number.NEGATIVE_INFINITY;
}

export function useConnected(list: RefObject<HTMLElement | null>, live: boolean): void {
  useLayoutEffect(() => {
    if (!live)
      return () => {
        waited = performance.now();
      };
    const node = list.current;
    if (!node || performance.now() - waited > SAME_MOMENT) return;
    waited = Number.NEGATIVE_INFINITY;
    const quiet = lately();
    if (pageHidden()) return;
    const { lights, anims } = play(node, quiet);
    return () => {
      for (const a of anims) a.cancel();
      for (const light of lights) {
        light.anim.cancel();
        light.el.remove();
      }
    };
  }, [live, list]);
}
