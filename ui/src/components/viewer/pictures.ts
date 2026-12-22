import { useEffect, useState } from 'react';

// Pictures for the viewer, decoded before they are shown: a capture is asked for once, decoded off
// the page's thread, and its size is known before a single pixel of it is drawn, so the viewer lays
// it out and fits it with no jump and nothing half painted. The neighbours of the one open are
// asked for ahead, and what was decoded stays (a handful of them) for the way back.

export type Loaded = { src: string; w: number; h: number };

const KEEP = 12;
const cache = new Map<string, Promise<Loaded>>();

export function load(src: string): Promise<Loaded> {
  const hit = cache.get(src);
  if (hit) {
    // Most recent last, so the oldest is the one that goes.
    cache.delete(src);
    cache.set(src, hit);
    return hit;
  }
  const made = new Promise<Loaded>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    const done = () => resolve({ src, w: img.naturalWidth, h: img.naturalHeight });
    const fail = () => reject(new Error(`could not load ${src}`));
    img.onerror = fail;
    img.src = src;
    // Decoded, not only downloaded: what is shown next is ready to paint.
    if (typeof img.decode === 'function') img.decode().then(done, fail);
    else img.onload = done;
  });
  // A failure is not kept: asking again may work.
  made.catch(() => cache.delete(src));
  cache.set(src, made);
  while (cache.size > KEEP) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return made;
}

export function ahead(srcs: readonly (string | undefined)[]): void {
  for (const src of srcs) if (src) void load(src).catch(() => undefined);
}

export type Picture =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; w: number; h: number };

// The pictures asked for, together: ready only when every one is, so a pair is drawn whole.
export function usePictures(
  srcs: readonly string[],
  tries = 0,
): { state: 'loading' | 'failed' | 'ready'; sizes: Record<string, Loaded> } {
  const key = srcs.join('\n');
  const [got, setGot] = useState<{
    key: string;
    state: 'loading' | 'failed' | 'ready';
    sizes: Record<string, Loaded>;
  }>({ key: '', state: 'loading', sizes: {} });
  // biome-ignore lint/correctness/useExhaustiveDependencies: key stands for srcs
  useEffect(() => {
    let live = true;
    if (srcs.length === 0) {
      setGot({ key, state: 'ready', sizes: {} });
      return undefined;
    }
    Promise.all(srcs.map(load)).then(
      (all) => {
        if (live)
          setGot({ key, state: 'ready', sizes: Object.fromEntries(all.map((p) => [p.src, p])) });
      },
      () => {
        if (live) setGot({ key, state: 'failed', sizes: {} });
      },
    );
    return () => {
      live = false;
    };
  }, [key, tries]);
  // What was asked for is what is answered: a stale answer is a loading one.
  return got.key === key ? { state: got.state, sizes: got.sizes } : { state: 'loading', sizes: {} };
}

// The most pixels a difference is worked out on: a very large capture is looked at smaller.
export const MAX_DIFF_PIXELS = 9_000_000;

// The pixels of two pictures laid in one reference box (width `w`, height `h`), each scaled to the
// reference's width and placed at its top, on white: what the difference compares.
export async function pixelsOf(
  pictures: readonly { src: string; width: number; height: number }[],
  box: { w: number; h: number },
): Promise<{ data: Uint8ClampedArray[]; w: number; h: number }> {
  const f = Math.min(1, Math.sqrt(MAX_DIFF_PIXELS / (box.w * box.h)));
  const w = Math.max(1, Math.round(box.w * f));
  const h = Math.max(1, Math.round(box.h * f));
  const data: Uint8ClampedArray[] = [];
  for (const picture of pictures) {
    const img = new Image();
    img.src = picture.src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('no canvas');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, picture.width * f, picture.height * f);
    data.push(ctx.getImageData(0, 0, w, h).data);
  }
  return { data, w, h };
}
