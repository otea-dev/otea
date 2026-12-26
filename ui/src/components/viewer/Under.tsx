import { useEffect, useRef } from 'react';

// A small copy of a big picture, under it, in one texture that is never cut in tiles: where a phone
// has not drawn a tile of the picture yet, the copy shows through, soft for an instant, and never
// the ground. A picture with anything see-through has none: the copy would show under it.
export const UNDER_SIDE = 1024;

function opaque(copy: ImageBitmap): boolean {
  const canvas = document.createElement('canvas');
  canvas.width = copy.width;
  canvas.height = copy.height;
  const ink = canvas.getContext('2d', { willReadFrequently: true });
  if (!ink) return false;
  ink.drawImage(copy, 0, 0);
  const { data } = ink.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}

// It goes inside the picture's box, before the picture, and is keyed by the picture's address.
export function Under() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const picture = canvas?.parentElement?.querySelector('img');
    if (!canvas || !picture) return;
    let gone = false;
    const draw = async () => {
      await picture.decode();
      const { naturalWidth: w, naturalHeight: h } = picture;
      const k = UNDER_SIDE / Math.max(w, h);
      // A small picture needs none.
      if (gone || !(k < 1)) return;
      // From the file and not from the <img>: from the element the whole decode and resize run on
      // the main thread. The browser already holds the file, so it is at most asked if it changed.
      const file = await (await fetch(picture.currentSrc || picture.src)).blob();
      if (gone) return;
      const copy = await createImageBitmap(file, {
        resizeWidth: Math.max(1, Math.round(w * k)),
        resizeHeight: Math.max(1, Math.round(h * k)),
        resizeQuality: 'medium',
      });
      if (!gone && opaque(copy)) {
        canvas.width = copy.width;
        canvas.height = copy.height;
        canvas.getContext('bitmaprenderer')?.transferFromImageBitmap(copy);
      }
      copy.close();
    };
    // Whatever fails leaves the picture as it is.
    draw().catch(() => {});
    return () => {
      gone = true;
    };
  }, []);
  // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas with no tab stop is never focused
  return <canvas ref={ref} className="vw-under" width={0} height={0} aria-hidden="true" />;
}
