import { useEffect, useLayoutEffect, useRef } from 'react';
import { F, lerp } from '../motion/curves.ts';
import { drive } from '../motion/drive.ts';
import { reduced } from '../motion/reduced.ts';
import { keepSize, readSize, resizeKey, sizeOf } from './resize.ts';

// The handle on the inner edge of a side of the desk: drag it, or use the arrow keys, to size the
// rail, «Historial» or the assistant's panel; a double click (or Enter) returns to the default. The
// width is a CSS variable on <html>, so the layout that reads it (a grid column, a panel's width)
// follows without a React render per pixel, and the centre re-centres itself with the space that is
// left. It is the divider beside an open item's grammar (separator, grip, hover, focus), quiet until
// the pointer or the focus is on it. What was set is kept on this device (localStorage), and held
// inside the bounds of the moment on load and as the window changes.

export type ResizerProps = {
  // The variable the layout reads (`--rail-set`), set on <html> in pixels.
  cssVar: string;
  // Where the width is kept (`otea.railWidth`).
  storeKey: string;
  // The width when nothing was set.
  def: number;
  // The least and the most it may be now (the window and the room the centre needs decide).
  bounds: () => [number, number];
  // 1: the handle is on the right of what it sizes, so moving it right grows it; -1: on its left.
  dir: 1 | -1;
  label: string;
  // Where the layout puts it (`rail`, `side`, `panel`).
  at: string;
  hidden?: boolean;
};

export function Resizer({ cssVar, storeKey, def, bounds, dir, label, at, hidden }: ResizerProps) {
  const el = useRef<HTMLDivElement>(null);
  // What the person chose (the stored width, else the default), before the bounds of the moment.
  const chosen = useRef<number>(readSize(storeKey) ?? def);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const motion = useRef<{ cancel(): void } | null>(null);

  // Puts a width in force: the variable, and what a reader of the separator is told.
  const apply = (w?: number) => {
    const range = boundsRef.current();
    const v = sizeOf(w ?? chosen.current, def, range);
    document.documentElement.style.setProperty(cssVar, `${v}px`);
    const node = el.current;
    if (node) {
      node.setAttribute('aria-valuemin', String(Math.round(range[0])));
      node.setAttribute('aria-valuemax', String(Math.round(Math.max(range[0], range[1]))));
      node.setAttribute('aria-valuenow', String(v));
    }
    return v;
  };

  // Once on mount, and as the window changes size: what was stored is held inside the new bounds.
  // biome-ignore lint/correctness/useExhaustiveDependencies: apply reads refs; it runs on mount and on resize
  useLayoutEffect(() => {
    chosen.current = readSize(storeKey) ?? def;
    apply();
    const again = () => apply();
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  }, [storeKey, def, cssVar]);
  useEffect(() => () => motion.current?.cancel(), []);

  const now = () => Number(el.current?.getAttribute('aria-valuenow')) || def;

  const set = (w: number, persist = true) => {
    chosen.current = w;
    const v = apply(w);
    if (persist) keepSize(storeKey, v);
  };
  const home = () => {
    motion.current?.cancel();
    keepSize(storeKey, null);
    chosen.current = def;
    const from = now();
    const to = sizeOf(def, def, boundsRef.current());
    if (reduced() || from === to) {
      apply(def);
      return;
    }
    motion.current = drive(200, (k) => {
      apply(lerp(from, to, F.settle(k)));
    });
  };

  const range = bounds();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a separator that holds its grip and takes the keys
    <div
      ref={el}
      className="sizer"
      data-at={at}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={Math.round(range[0])}
      aria-valuemax={Math.round(Math.max(range[0], range[1]))}
      aria-valuenow={sizeOf(chosen.current, def, range)}
      tabIndex={0}
      hidden={hidden}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        motion.current?.cancel();
        const node = e.currentTarget;
        node.setPointerCapture?.(e.pointerId);
        node.classList.add('drag');
        const x0 = e.clientX;
        const w0 = now();
        // One write per frame: the layout is read once per paint however fast the pointer moves.
        let frame = 0;
        let last = w0;
        const mv = (ev: PointerEvent) => {
          last = w0 + dir * (ev.clientX - x0);
          if (frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            chosen.current = last;
            apply(last);
          });
        };
        const up = () => {
          cancelAnimationFrame(frame);
          node.classList.remove('drag');
          node.removeEventListener('pointermove', mv);
          node.removeEventListener('pointerup', up);
          node.removeEventListener('pointercancel', up);
          set(last);
        };
        node.addEventListener('pointermove', mv);
        node.addEventListener('pointerup', up);
        node.addEventListener('pointercancel', up);
      }}
      onDoubleClick={home}
      onKeyDown={(e) => {
        const r = resizeKey(e.key, e.shiftKey, now(), boundsRef.current(), dir);
        if (!r) return;
        e.preventDefault();
        if (r === 'home') home();
        else set(r.w);
      }}
    >
      <i className="dl" />
      <i className="grip" />
    </div>
  );
}
