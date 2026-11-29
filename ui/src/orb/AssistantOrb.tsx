import { useEffect, useRef } from 'react';
import { SMALL_BELOW } from './orb-draw.ts';
import { orbLoop } from './orb-loop.ts';

// The assistant's living mark at a given size: a canvas the page's one loop draws (orb-loop.ts). It
// is a picture; what it means is said in words beside it (the status line, the button's description),
// so it is hidden from a reader.
export function AssistantOrb({
  size,
  className,
  ground,
}: {
  size: number;
  className?: string;
  // 'dark' when the mark sits on a dark ground of its own whatever the theme (the phone bar's disc).
  ground?: 'dark';
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = Math.round(size * dpr);
    el.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return orbLoop().add({ ctx, size, small: size < SMALL_BELOW, ...(ground ? { ground } : {}) });
  }, [size, ground]);
  return (
    <span
      className={['orb', className].filter(Boolean).join(' ')}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <canvas ref={canvas} width={size} height={size} style={{ width: size, height: size }} />
    </span>
  );
}
