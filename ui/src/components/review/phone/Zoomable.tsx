import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { reduced } from '../../../motion/reduced.ts';
import { Camera } from '../../viewer/camera.ts';

// Pinch, pan and double-tap on anything that is not a picture of the viewer's stage (a video, a GIF):
// the same camera as the captures, moving its child by transform alone. With `drawing` the finger
// draws instead, and nothing moves.

const DOUBLE_MS = 320;
const SLOP = 24;
export const DOUBLE_ZOOM = 2.5;

export function Zoomable({
  children,
  drawing = false,
}: {
  children: ReactNode;
  drawing?: boolean;
}) {
  const view = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const camera = useMemo(() => new Camera(), []);
  const draws = useRef(drawing);
  draws.current = drawing;
  useEffect(() => () => camera.destroy(), [camera]);
  useEffect(() => {
    const el = view.current;
    const moved = world.current;
    if (!el || !moved) return;
    camera.instant = reduced();
    const measure = () => {
      const w = el.clientWidth || el.getBoundingClientRect().width || 1;
      const h = el.clientHeight || el.getBoundingClientRect().height || 1;
      camera.setContent({ w, h });
      camera.setView({ w, h }, { top: 0, right: 0, bottom: 0, left: 0 });
    };
    measure();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watch?.observe(el);
    const stop = camera.follow((f) => {
      moved.style.transform = `translate3d(${f.x}px, ${f.y}px, 0) scale(${f.s})`;
      el.dataset.zoomed = f.s > 1.05 ? 'true' : 'false';
    });

    const pointers = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; x: number; y: number } | null = null;
    let down = { x: 0, y: 0 };
    let dragged = false;
    let tap = { t: 0, x: 0, y: 0 };
    const local = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      return { x: x - r.left, y: y - r.top };
    };
    const two = () => {
      const [a, b] = [...pointers.values()];
      return a && b
        ? { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        : null;
    };
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element).closest('button, input, select')) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        down = { x: e.clientX, y: e.clientY };
        dragged = false;
      } else {
        pinch = two();
        dragged = true;
      }
    };
    const onMove = (e: PointerEvent) => {
      const was = pointers.get(e.pointerId);
      if (!was) return;
      const dx = e.clientX - was.x;
      const dy = e.clientY - was.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2 && pinch) {
        const now = two();
        if (!now) return;
        const at = local(now.x, now.y);
        camera.pinch(
          pinch.d > 0 ? now.d / pinch.d : 1,
          at.x,
          at.y,
          now.x - pinch.x,
          now.y - pinch.y,
        );
        pinch = now;
        return;
      }
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) dragged = true;
      if (dragged && !draws.current) camera.panBy(dx, dy);
    };
    const onUp = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      if (pointers.size < 2) pinch = null;
      if (pointers.size > 0 || dragged || draws.current || e.type === 'pointercancel') return;
      const now = performance.now();
      if (now - tap.t < DOUBLE_MS && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < SLOP) {
        tap = { t: 0, x: 0, y: 0 };
        if (camera.scale > 1.05) camera.refit(true);
        else {
          const at = local(e.clientX, e.clientY);
          camera.zoomTo(DOUBLE_ZOOM, at.x, at.y);
        }
        return;
      }
      tap = { t: now, x: e.clientX, y: e.clientY };
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      watch?.disconnect();
      stop();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
  }, [camera]);
  return (
    <div ref={view} className="rvp-zoom">
      <div ref={world} className="rvp-zoom-world">
        {children}
      </div>
    </div>
  );
}
