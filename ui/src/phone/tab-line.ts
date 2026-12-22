import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { C } from '../motion/curves.ts';
import { reduced } from '../motion/reduced.ts';

// A short line under the tab you are on. It carries to the next one, stretched on the way, and the
// tab's mark lifts as it lands. The tab is lit at the tap; the line only follows.

const W = 32;

const place = (x: number, stretch?: number) =>
  `translateX(${x}px)${stretch === undefined ? '' : ` scaleX(${stretch})`}`;

// Where the line is drawn now, mid-way or at rest.
function drawnX(line: HTMLElement, rest: number): number {
  const transform = getComputedStyle(line).transform;
  return transform && transform !== 'none' && typeof DOMMatrixReadOnly === 'function'
    ? new DOMMatrixReadOnly(transform).m41
    : rest;
}

export function useTabLine(on: string | null): RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement>(null);
  const at = useRef<number | null>(null);
  const moving = useRef<Animation[]>([]);

  const rest = (tab: HTMLElement) => tab.offsetLeft + tab.offsetWidth / 2 - W / 2;
  const tabOf = (key: string | null) =>
    key ? ref.current?.parentElement?.querySelector<HTMLElement>(`[data-tab="${key}"]`) : null;

  useLayoutEffect(() => {
    const line = ref.current;
    if (!line) return;
    const tab = tabOf(on);
    if (!tab) {
      for (const a of moving.current) a.cancel();
      line.style.opacity = '0';
      at.current = null;
      return;
    }
    const to = rest(tab);
    const was = at.current;
    if (was === to) return;
    const from = was === null ? null : drawnX(line, was);
    for (const a of moving.current) a.cancel();
    moving.current = [];
    at.current = to;
    line.style.opacity = '1';
    line.style.transform = place(to);
    // The first place is not a move: the bar rises with its line already there.
    if (from === null) return;
    if (reduced()) {
      moving.current = [
        line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: C.drift }),
      ];
      return;
    }
    const stretch = 1 + Math.abs(to - from) / 100;
    moving.current = [
      line.animate(
        [
          { transform: place(from, 1) },
          { transform: place((from + to) / 2, stretch), offset: 0.4 },
          { transform: place(to, 1) },
        ],
        { duration: 320, easing: C.settle },
      ),
    ];
    const orb = tab.querySelector('.orb-disc');
    const icon = orb ?? tab.querySelector('.ic');
    if (icon)
      moving.current.push(
        icon.animate(
          orb
            ? [
                { transform: 'none' },
                { transform: 'scale(1.1)', offset: 0.3 },
                { transform: 'none' },
              ]
            : [{ transform: 'translateY(-2px)' }, { transform: 'none' }],
          { duration: orb ? 420 : 320, easing: C.settle, composite: 'add' },
        ),
      );
  });

  // A turned phone lays the bar out again: the line goes to its place at once.
  useEffect(() => {
    const again = () => {
      const tab = tabOf(on);
      if (!tab || !ref.current) return;
      at.current = rest(tab);
      ref.current.style.transform = place(at.current);
    };
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  });

  return ref;
}
