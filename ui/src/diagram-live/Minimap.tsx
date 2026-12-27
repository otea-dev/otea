// The small map: every box at its place, and the part in sight framed in the person's blue.

import { memo, type Ref } from 'react';
import { t } from '../i18n/i18n.ts';
import { boxHeight, boxWidth } from './box-size.ts';
import type { Size, View } from './camera.ts';
import { BOX, type Positions, type Rect, spotOf } from './layout.ts';
import type { Dressed } from './looks.ts';
import type { DrawnNode, Point } from './model.ts';

export const MAP = { w: 176, h: 108 };

// The world as the map frames it: everything, with a little air, in the map's shape.
export function mapBounds(all: Rect): Rect {
  const air = Math.max(all.w, all.h) * 0.04 + 24;
  let w = all.w + air * 2;
  let h = all.h + air * 2;
  if (w / h > MAP.w / MAP.h) h = (w * MAP.h) / MAP.w;
  else w = (h * MAP.w) / MAP.h;
  return { x: all.x + all.w / 2 - w / 2, y: all.y + all.h / 2 - h / 2, w, h };
}

export function frameOf(v: View, size: Size): Rect {
  return { x: -v.x / v.k, y: -v.y / v.k, w: size.w / v.k, h: size.h / v.k };
}

type Props = {
  bounds: Rect;
  nodes: readonly DrawnNode[];
  dressed: ReadonlyMap<string, Dressed>;
  positions: Positions;
  zones: ReadonlyMap<string, Rect>;
  // The lines of a sequence, a timeline or a comparison.
  lines?: readonly { key: string; from: Point; to: Point }[] | undefined;
  frameRef: Ref<SVGRectElement>;
  onGo: (world: Point) => void;
};

export const Minimap = memo(function Minimap({
  bounds,
  nodes,
  dressed,
  positions,
  zones,
  lines,
  frameRef,
  onGo,
}: Props) {
  const go = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onGo({
      x: bounds.x + ((e.clientX - r.left) / r.width) * bounds.w,
      y: bounds.y + ((e.clientY - r.top) / r.height) * bounds.h,
    });
  };
  return (
    <svg
      className="dl-map"
      width={MAP.w}
      height={MAP.h}
      viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}
      aria-label={t('live.map')}
      role="img"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        go(e);
      }}
      onPointerMove={(e) => {
        if (e.buttons) go(e);
      }}
    >
      {[...zones].map(([id, z]) => (
        <rect key={id} className="dl-map-zone" x={z.x} y={z.y} width={z.w} height={z.h} rx={20} />
      ))}
      {lines?.map((l) => (
        <line
          key={l.key}
          className="dl-map-line"
          x1={l.from.x}
          y1={l.from.y}
          x2={l.to.x}
          y2={l.to.y}
        />
      ))}
      {nodes.map((n) => {
        const p = spotOf(positions, n.id);
        return p ? (
          <rect
            key={n.id}
            className="dl-map-box"
            data-hue={dressed.get(n.id)?.hue}
            data-mark={n.mark}
            data-mine={n.mine.length ? true : undefined}
            x={p.x}
            y={p.y}
            width={boxWidth(n)}
            height={boxHeight(n)}
            rx={12}
          />
        ) : null;
      })}
      <rect ref={frameRef} className="dl-map-frame" rx={8} />
    </svg>
  );
});
