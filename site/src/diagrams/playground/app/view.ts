// A diagram as the canvas takes it, and as the exports draw it: the same dressing (looks.ts), the
// same arrangement (layout.ts), the same arrows (route.ts) and the same places for their words.

import type { Hue } from '../../../../../src/core/diagram-look.ts';
import { boxHeight, boxWidth, sheetPath } from '../../../../../ui/src/diagram-live/box-size.ts';
import { formBoxes, formScene } from '../../../../../ui/src/diagram-live/forms/form.ts';
import type { Scene } from '../../../../../ui/src/diagram-live/forms/scene.ts';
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
import { type Drawn, type DrawnNode, hung } from '../../../../../ui/src/diagram-live/model.ts';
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
  const view: Drawn = {
    nodes: doc.nodes.map((n) => ({
      id: n.id,
      label: n.label,
      ...(n.kind ? { kind: n.kind } : {}),
      ...(n.zone ? { zone: n.zone } : {}),
      ...(n.status ? { status: n.status } : {}),
      // A form writes names whole, so its boxes are as tall as the icon leaves the name room.
      ...(doc.view && n.icon && n.icon !== 'none' ? { icon: n.icon } : {}),
      ...(n.when ? { when: n.when } : {}),
      ...(n.row ? { row: n.row } : {}),
      mine: [],
    })),
    edges: doc.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      ...(e.label ? { label: e.label } : {}),
      ...(e.style ? { style: e.style } : {}),
      ...(e.headless ? { arrow: 'none' as const } : {}),
      mine: [],
    })),
    zones: doc.zones,
  };
  if (!doc.view) return hung(view);
  return { ...view, form: doc.view, ...(doc.frames ? { frames: doc.frames } : {}) };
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

// The boxes with no place get one, around those that have theirs. A sequence, a timeline and a
// comparison have none of their own: the order of the file places them, and what the file keeps for
// a flow is left as it is.
export function placed(doc: Diagram, aspect = 1.8): Diagram {
  if (doc.view || doc.nodes.every((n) => doc.positions[n.id])) return doc;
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
  // Of a sequence, a timeline or a comparison: what the form draws besides boxes and arrows, as
  // the app works it out. `zones` are then its grounds, by their keys.
  scene: Scene | undefined;
};

// The outline of a box as tall as it is: a form's box grows with its name, and a sheet holds it.
export function outlineAt(
  picture: Picture,
  node: DrawnNode,
): { outline: string; face?: string | undefined; detail?: string | undefined } {
  const shape = picture.dressed.get(node.id)?.shape;
  const height = picture.boxes.get(node.id)?.h ?? BOX.h;
  if (height > BOX.h) return { outline: sheetPath(height, shape === 'rect' ? 0 : 12) };
  return outlineOf(node.kind, shape);
}

// The geometry, as the canvas works it out from the same places. `narrow`: of a phone, where a
// form stands its own way.
export function pictureOf(doc: Diagram, narrow = false): Picture {
  const drawn = formBoxes(drawnOf(doc), narrow);
  const scene = formScene(drawn, narrow);
  const positions: Positions = scene?.positions ?? doc.positions;
  const dressed = dressedOf(doc);
  const boxes = new Map<string, Shaped>();
  for (const n of drawn.nodes) {
    const p = positions[n.id];
    if (!p) continue;
    const outline = outlineOf(n.kind, dressed.get(n.id)?.shape);
    boxes.set(n.id, {
      ...p,
      w: boxWidth(n),
      h: scene ? boxHeight(n) : BOX.h,
      edge: outline.edge,
      bleed: outline.bleed,
    });
  }
  const zones = scene
    ? new Map(scene.grounds.map((g) => [g.key, g.rect]))
    : zoneRects(drawn.nodes, drawn.zones, positions);
  const names = scene
    ? []
    : drawn.zones.flatMap((z) => {
        const r = zones.get(z.id);
        return r ? [nameGround(r, z.label)] : [];
      });
  const hands = new Map(scene ? [] : Object.entries(doc.paths));
  const routes =
    scene?.routes ?? routeAll(boxes, drawn.edges, undefined, names, undefined, hands, true);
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
    // A sequence's words stand where its routes put them.
    labels: scene?.routes
      ? new Map([...scene.routes].map(([id, r]) => [id, r.label]))
      : spreadLabels(routes, words, written),
    zones,
    scene,
  };
}
