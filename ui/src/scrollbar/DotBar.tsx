import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../app/context.tsx';
import { attachDotBar, type Options } from './dot-bar.ts';

// The desk's scroll bar for a box that scrolls: put one beside the box, give it the box's ref. It draws
// nothing of its own in the page's flow (the dots are laid over the window, above the page and under
// every menu, notice and dialog) and takes the native bar off the box (`data-dotbar`, scrollbar.css),
// whose room stays. The box scrolls as ever: wheel, touch, keys, a reader, find in page. Not on the
// phone, which keeps the system's.
export function DotBar({
  target,
  day,
  peek = true,
  z,
}: {
  target: RefObject<HTMLElement | null>;
  // The day of what is at the top of the box, said while the bar is dragged.
  day?: Options['day'];
  // Wakes for a moment when the box opens with more to read than it shows.
  peek?: boolean;
  // Above the box's own layer, where the box stands over the page (a panel).
  z?: number;
}) {
  const app = useApp();
  const bar = useRef<HTMLDivElement>(null);
  const kept = useRef<{ box: HTMLElement; off: () => void } | null>(null);
  const dayRef = useRef(day);
  dayRef.current = day;
  // The box may be another element after a render (a view that draws again): the bar follows it.
  useLayoutEffect(() => {
    const box = target.current;
    const el = bar.current;
    if (kept.current && kept.current.box === box) return;
    kept.current?.off();
    kept.current = null;
    if (!box || !el || app.phone) return;
    const options: Options = {
      day: dayRef.current ? (b) => dayRef.current?.(b) ?? '' : undefined,
      peek,
    };
    kept.current = { box, off: attachDotBar(box, el, options) };
  });
  useEffect(
    () => () => {
      kept.current?.off();
      kept.current = null;
    },
    [],
  );
  // Drawn over a page: with none (a view written to text) there is no bar to draw.
  if (app.phone || typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={bar}
      className="dotbar"
      aria-hidden="true"
      style={z === undefined ? undefined : { zIndex: z }}
    >
      <i />
      <i />
      <i />
      <i />
      <i />
      <i />
      <i />
      <em />
    </div>,
    document.body,
  );
}
