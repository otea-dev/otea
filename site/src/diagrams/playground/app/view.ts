// A diagram as the canvas takes it, and as the exports draw it: the same dressing (looks.ts), the
// same arrangement (layout.ts), the same arrows (route.ts) and the same places for their words.

import type { Hue } from '../../../../../src/core/diagram-look.ts';
import {
  arrange,
  nameGround,
  type Positions,
  type Rect,
  zoneRects,
} from '../../../../../ui/src/diagram-live/layout.ts';
import {
  type Dressed,
  type DressedArrow,
  dressArrow,
  dressBox,
  outlineOf,
} from '../../../../../ui/src/diagram-live/looks.ts';
import { type Drawn, hung } from '../../../../../ui/src/diagram-live/model.ts';
import {
  groundOf,
  type Route,
  routeAll,
  type Shaped,
  spreadLabels,
} from '../../../../../ui/src/diagram-live/route.ts';
import type { Box, Diagram } from '../format/diagram.ts';
import type { Dress } from '../format/mermaid-write.ts';

export const BOX = { w: 216, h: 64 };

export function drawnOf(doc: Diagram): Drawn {
  return hung({
    nodes: doc.nodes.map((n) => ({
      id: n.id,
      label: n.label,
      ...(n.kind ? { kind: n.kind } : {}),
      ...(n.zone ? { zone: n.zone } : {}),
      ...(n.status ? { status: n.status } : {}),
      mine: [],
    })),
    edges: doc.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      ...(e.label ? { label: e.label } : {}),
      ...(e.style ? { style: e.style } : {}),
      mine: [],
    })),
    zones: doc.zones,
  });
}

const mineBox = (n: Box) => ({
  ...(n.shape ? { shape: n.shape } : {}),
  ...(n.color ? { color: n.color } : {}),
  ...(n.icon ? { icon: n.icon } : {}),
});

export const dressedOf = (doc: Diagram): Map<string, Dressed> =>
  new Map(
    doc.nodes.map((n) => [n.id, dressBox(n.kind ? { kind: n.kind } : {}, mineBox(n), doc.style)]),
  );

export const arrowsOf = (doc: Diagram): Map<string, DressedArrow> =>
  new Map(
    doc.edges.map((e) => [
      e.id,
      dressArrow(
        e.style ? { style: e.style } : {},
        {
          ...(e.color ? { color: e.color } : {}),
          ...(e.line ? { line: e.line } : {}),
          ...(e.width ? { width: e.width } : {}),
        },
        doc.style,
      ),
    ]),
  );

export const zoneHuesOf = (doc: Diagram): Map<string, Hue> =>
  new Map(doc.zones.flatMap((z) => (z.color && doc.style.colour ? [[z.id, z.color]] : [])));

// The shape a kind's own silhouette is written as in Mermaid.
const KIND_SHAPE = {
  client: 'pill',
  person: 'pill',
  worker: 'hexagon',
  store: 'drum',
  queue: 'queue',
} as const;

export const dress: Dress = (box, doc) => {
  const d = dressBox(box.kind ? { kind: box.kind } : {}, mineBox(box), doc.style);
  const own = KIND_SHAPE[box.kind as keyof typeof KIND_SHAPE];
  return { shape: d.shape ?? own, hue: d.hue };
};

// The boxes with no place get one, around those that have theirs.
export function placed(doc: Diagram, aspect = 1.8): Diagram {
  if (doc.nodes.every((n) => doc.positions[n.id])) return doc;
  const view = drawnOf(doc);
  const all = arrange(view, doc.positions, aspect);
  const positions: Positions = {};
  for (const n of doc.nodes) {
    const p = all[n.id];
    if (p) positions[n.id] = { x: Math.round(p.x), y: Math.round(p.y) };
  }
  return { ...doc, positions };
}

export type Picture = {
  doc: Diagram;
  drawn: Drawn;
  dressed: Map<string, Dressed>;
  arrows: Map<string, DressedArrow>;
  zoneHues: Map<string, Hue>;
  boxes: Map<string, Shaped>;
  routes: Map<string, Route>;
  labels: Map<string, { x: number; y: number }>;
  zones: Map<string, Rect>;
};

// The geometry, as the canvas works it out from the same places.
export function pictureOf(doc: Diagram): Picture {
  const drawn = drawnOf(doc);
  const dressed = dressedOf(doc);
  const boxes = new Map<string, Shaped>();
  for (const n of drawn.nodes) {
    const p = doc.positions[n.id];
    if (!p) continue;
    const outline = outlineOf(n.kind, dressed.get(n.id)?.shape);
    boxes.set(n.id, { ...p, ...BOX, edge: outline.edge, bleed: outline.bleed });
  }
  const zones = zoneRects(drawn.nodes, drawn.zones, doc.positions);
  const names = drawn.zones.flatMap((z) => {
    const r = zones.get(z.id);
    return r ? [nameGround(r, z.label)] : [];
  });
  const hands = new Map(Object.entries(doc.paths));
  const routes = routeAll(boxes, drawn.edges, undefined, names, undefined, hands, true);
  const words = new Map(drawn.edges.flatMap((e) => (e.label ? [[e.id, e.label]] : [])));
  const written: Rect[] = [...boxes.values()].map(groundOf);
  written.push(...names);
  return {
    doc,
    drawn,
    dressed,
    arrows: arrowsOf(doc),
    zoneHues: zoneHuesOf(doc),
    boxes,
    routes,
    labels: spreadLabels(routes, words, written),
    zones,
  };
}
