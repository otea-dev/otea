import { useState } from 'react';

// The marked part of a picture, small, beside its note: the file the browser already has, moved so
// that only the zone shows. The zone is in percent of the picture, so its shape is known once the
// picture says its size.

const WIDTH = 96;
const HEIGHT = 48;

export function NoteCrop({
  src,
  zone,
}: {
  src: string;
  zone: { x: number; y: number; w: number; h: number };
}) {
  const [shape, setShape] = useState<number>();
  // Height over width of the zone, in the picture's own pixels.
  const ratio = shape === undefined ? 0 : (zone.h / zone.w) * shape;
  const width = ratio ? Math.min(WIDTH, HEIGHT / ratio) : WIDTH;
  const whole = (width * 100) / zone.w;
  return (
    <span
      className="rv-crop"
      aria-hidden="true"
      hidden={!ratio}
      style={{ width, height: width * ratio }}
    >
      <img
        src={src}
        alt=""
        onLoad={(e) => {
          const img = e.currentTarget;
          if (img.naturalWidth) setShape(img.naturalHeight / img.naturalWidth);
        }}
        style={{
          width: whole,
          left: (-zone.x / 100) * whole,
          top: (-zone.y / 100) * whole * (shape ?? 0),
        }}
      />
    </span>
  );
}
