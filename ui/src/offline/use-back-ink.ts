import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { C } from '../motion/curves.ts';
import { pageHidden } from '../motion/line.ts';
import { reduced } from '../motion/reduced.ts';
import type { SyncState } from './sync-state.ts';

// While the PC does not answer, the lanes are dashed (offline.css). When it answers again (a read
// that came from it, never a clock), they are inked from the top and the offline line leaves behind
// the ink, the page coming up into its room.

const INK = 700;
const BEHIND = 300;
const LEAVE = 260;
const ROOM = 8;

function play(bar: HTMLElement, at: DOMRect | undefined) {
  const anims: Animation[] = [];
  const temps: Element[] = [];
  const app = bar.closest('.app') ?? document.body;
  const short = reduced();
  for (const line of app.querySelectorAll<SVGPathElement>('.lanes .lines path')) {
    if (short) {
      anims.push(line.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 160 }));
      continue;
    }
    // The dashed lane stays under the ink until it has passed.
    const ghost = line.cloneNode() as SVGPathElement;
    ghost.setAttribute('class', 'ln-ghost');
    line.parentElement?.before(ghost);
    temps.push(ghost);
    line.setAttribute('pathLength', '1');
    const ink = line.animate(
      [
        { strokeDasharray: '1 1', strokeDashoffset: 1 },
        { strokeDasharray: '1 1', strokeDashoffset: 0 },
      ],
      { duration: INK, easing: C.ink },
    );
    anims.push(ink);
    ink.finished.then(
      () => {
        ghost.remove();
        line.removeAttribute('pathLength');
      },
      () => undefined,
    );
  }
  // The bar is out of the page's flow from here: it goes where it stood.
  if (at) {
    Object.assign(bar.style, {
      position: 'fixed',
      top: `${at.top}px`,
      left: `${at.left}px`,
      width: `${at.width}px`,
      margin: '0',
    });
  }
  const going = bar.animate(
    short
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'translateY(-100%)' },
        ],
    {
      duration: short ? 160 : LEAVE,
      delay: short ? 0 : BEHIND,
      easing: C.settle,
      fill: 'forwards',
    },
  );
  anims.push(going);
  if (!short && at && at.height > 0)
    for (const part of app.querySelectorAll(':scope > .rail, :scope > .main'))
      anims.push(
        part.animate([{ transform: `translateY(${at.height + ROOM}px)` }, { transform: 'none' }], {
          duration: 360,
          delay: BEHIND,
          easing: C.settle,
          fill: 'backwards',
        }),
      );
  const undo = () => {
    for (const a of anims) a.cancel();
    for (const el of temps) el.remove();
    for (const line of app.querySelectorAll('.lanes .lines path[pathLength="1"]'))
      line.removeAttribute('pathLength');
    bar.removeAttribute('style');
  };
  return { going, undo };
}

// What the line under the bar shows: the state now, or, leaving, the last one that was offline.
export function useBackInk(
  sync: SyncState,
  bar: RefObject<HTMLDivElement | null>,
): { shown: SyncState; leaving: boolean } {
  const [held, setHeld] = useState<SyncState>();
  if (sync.offline && held !== sync) setHeld(sync);
  const leaving = !sync.offline && !sync.signedOut && held !== undefined;
  const at = useRef<DOMRect>(undefined);
  useLayoutEffect(() => {
    if (sync.offline && bar.current) at.current = bar.current.getBoundingClientRect();
  });
  useLayoutEffect(() => {
    const node = bar.current;
    if (!leaving || !node) return;
    if (pageHidden()) {
      setHeld(undefined);
      return;
    }
    const { going, undo } = play(node, at.current);
    let over = false;
    going.finished.then(
      () => {
        if (!over) setHeld(undefined);
      },
      () => undefined,
    );
    return () => {
      over = true;
      undo();
    };
  }, [leaving, bar]);
  return { shown: leaving && held ? held : sync, leaving };
}
