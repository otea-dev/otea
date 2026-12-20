import { useEffect, useRef } from 'react';
import { drawMark, STILL } from '../orb/orb-draw.ts';
import { readPalette } from '../orb/orb-loop.ts';
import { TARGET } from '../orb/orb-state.ts';

// The mark the box speaks with: Otea's, not the assistant's. The living mark says only real states
// (the assistant listening, thinking, a message waiting), and the guide is no state of it, so here it
// is the logo at rest, drawn once with the same drawing and the page's colours and never put in a
// loop: no frame runs for it, and it is redrawn only when the theme changes.
export function GuideMark({ size = 36 }: { size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const paint = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      el.width = Math.round(size * dpr);
      el.height = Math.round(size * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      drawMark(
        { ctx, size, small: true },
        STILL.t,
        STILL.real,
        { ...TARGET.listening },
        readPalette(),
      );
    };
    paint();
    const watch = new MutationObserver(paint);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => watch.disconnect();
  }, [size]);
  return (
    <span className="gd-mark" style={{ width: size, height: size }} aria-hidden="true">
      <canvas ref={canvas} style={{ width: size, height: size }} />
    </span>
  );
}
