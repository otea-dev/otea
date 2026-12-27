// Where the boxes go. dagre lays out each zone's own contents, then the zones as blocks, so nested
// zones never need a second library; with many zones the blocks are packed in rows. What the
// person (or a round before) already placed stays; only what is new finds a free spot beside its
// neighbours.

import dagre from '@dagrejs/dagre';
import type { BoxShape } from '../../../src/core/diagram-look.ts';
import { BOX, boxHeight, INDENT, STEM_GAP, stackedUnder } from './box-size.ts';
import type { DiagramChange, DiagramZone } from './format.ts';
import type { Drawn, DrawnEdge, DrawnNode, Point } from './model.ts';
import { wordsWidth } from './route.ts';
import { SHAPE_OUTLINES } from './shapes.ts';

export { BOX };
export const ZONE_PAD = { x: 26, top: 50, bottom: 26 };

export type Rect = { x: number; y: number; w: number; h: number };
export type Positions = Record<string, Point>;

// An id is the agent's word and may be a name every object has (`constructor`, `__proto__`): a place
// is read only when it is the record's own, and written as one.
export const spotOf = (from: Readonly<Positions>, id: string): Point | undefined =>
  Object.hasOwn(from, id) ? from[id] : undefined;
export function setSpot(into: Positions, id: string, point: Point): void {
  Object.defineProperty(into, id, {
    value: point,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

type Item = { id: string; w: number; h: number; zone: boolean };

const COL_GAP = 96;
const ROW_GAP = 28;

// Past this many boxes the first draw is staged and the ranking is the quick one.
export const LARGE = 80;

type Dir = 'LR' | 'TB';

// A kind that says nothing: only such a box is taken for a detail of the one it hangs from. A
// database or an outside service keeps its own place, outside the frame.
const plainKind = (kind: string | undefined) => !kind || kind === 'other' || kind === 'otro';

// Which box hangs from which: in no zone, one line into it with no words, none out of it, from a box
// that is in a zone. The file is not changed: this is only where the box is drawn.
export function hanging(
  nodes: readonly { id: string; zone?: string | undefined; kind?: string | undefined }[],
  edges: readonly { from: string; to: string; label?: string | undefined }[],
  zones: readonly DiagramZone[],
): Map<string, string> {
  const zoneIds = new Set(zones.map((z) => z.id));
  const framed = new Set(nodes.flatMap((n) => (n.zone && zoneIds.has(n.zone) ? [n.id] : [])));
  const touching = new Map<string, { from: string; to: string; label?: string | undefined }[]>();
  for (const e of edges)
    for (const id of new Set([e.from, e.to])) {
      const list = touching.get(id);
      if (list) list.push(e);
      else touching.set(id, [e]);
    }
  const out = new Map<string, string>();
  for (const n of nodes) {
    const [e, more] = touching.get(n.id) ?? [];
    if (framed.has(n.id) || !plainKind(n.kind) || !e || more) continue;
    if (e.to === n.id && !e.label && framed.has(e.from)) out.set(n.id, e.from);
  }
  return out;
}

// The boxes hanging from each one, in the file's order.
function childrenOf(nodes: readonly DrawnNode[]): Map<string, DrawnNode[]> {
  const ids = new Set(nodes.map((n) => n.id));
  const out = new Map<string, DrawnNode[]>();
  for (const n of nodes) {
    if (!n.under || !ids.has(n.under)) continue;
    const list = out.get(n.under);
    if (list) list.push(n);
    else out.set(n.under, [n]);
  }
  return out;
}

// A box with what hangs from it, as one block.
const blockHeight = (n: DrawnNode, kids: readonly DrawnNode[] = []) =>
  kids.reduce((h, k) => h + STEM_GAP + boxHeight(k), boxHeight(n));
const blockWidth = (kids: readonly DrawnNode[] | undefined) => BOX.w + (kids ? INDENT : 0);

function setBlock(out: Positions, n: DrawnNode, kids: readonly DrawnNode[] = [], at: Point) {
  setSpot(out, n.id, at);
  let y = at.y + boxHeight(n);
  for (const kid of kids) {
    setSpot(out, kid.id, { x: at.x + INDENT, y: y + STEM_GAP });
    y += STEM_GAP + boxHeight(kid);
  }
}

const FRAME_GAP = 28;
const CELL_GAP = 24;
// A grid of plain lists is packed closer: with no lines to pass between, air costs size.
const SHELF_GAP = 16;

// Zones with no line between their boxes, nor between themselves: the file's order, one zone under
// the other, each a tidy grid. The number of columns is the one read largest in the window.
function shelf(
  nodes: readonly DrawnNode[],
  zones: readonly DiagramZone[],
  aspect: number,
): Positions {
  const kids = childrenOf(nodes);
  const hung = new Set([...kids.values()].flat().map((n) => n.id));
  const zoneIds = new Set(zones.map((z) => z.id));
  const heads = nodes.filter((n) => !hung.has(n.id));
  const groups = zones.map((z) => heads.filter((n) => n.zone === z.id)).filter((g) => g.length);
  const loose = heads.filter((n) => !n.zone || !zoneIds.has(n.zone));
  if (loose.length) groups.push(loose);
  const step = blockWidth(kids.size ? [] : undefined) + SHELF_GAP;
  const lay = (cols: number) => {
    const at: Positions = {};
    let y = 0;
    let w = 0;
    for (const group of groups) {
      y += ZONE_PAD.top;
      for (let i = 0; i < group.length; i += cols) {
        const row = group.slice(i, i + cols);
        row.forEach((n, col) => {
          setBlock(at, n, kids.get(n.id), { x: col * step, y });
        });
        y += Math.max(...row.map((n) => blockHeight(n, kids.get(n.id)))) + SHELF_GAP;
        w = Math.max(w, row.length * step - SHELF_GAP);
      }
      y += ZONE_PAD.bottom;
    }
    // As the window really fits it: the frames' padding across, and about the 40 px of height the
    // shape given leaves out of the free room.
    return { at, fits: Math.min(aspect / (w + 2 * ZONE_PAD.x), 1.06 / y) };
  };
  // A tall window reads by scrolling down: one across, so that nothing is cut at a side.
  if (aspect < 1) return lay(1).at;
  let best = lay(1);
  for (let cols = 2; cols <= Math.max(...groups.map((g) => g.length)); cols++) {
    const next = lay(cols);
    if (next.fits > best.fits) best = next;
  }
  return best.at;
}

function dag(
  items: Item[],
  edges: [string, string][],
  dir: Dir,
  quick: boolean,
): Map<string, Point> {
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    // dagre's own ranking costs more than twice as much and, at this size, reads no better.
    ranker: quick ? 'tight-tree' : 'network-simplex',
    rankdir: dir,
    nodesep: dir === 'LR' ? ROW_GAP : 36,
    ranksep: dir === 'LR' ? COL_GAP : 54,
    edgesep: 12,
  });
  g.setDefaultEdgeLabel(() => ({}));
  for (const i of items) g.setNode(i.id, { width: i.w, height: i.h });
  for (const [a, b] of edges) g.setEdge(a, b);
  dagre.layout(g);
  const out = new Map<string, Point>();
  for (const i of items) {
    const p = g.node(i.id) as { x: number; y: number };
    out.set(i.id, { x: p.x - i.w / 2, y: p.y - i.h / 2 });
  }
  return out;
}

// Blocks in rows of about the same width, in the order given: a big diagram stays near a screen's
// shape (`aspect`, wide over tall) instead of one long strip.
function pack(items: Item[], aspect = 1.7): Map<string, Point> {
  const gap = 72;
  const area = items.reduce((s, i) => s + (i.w + gap) * (i.h + gap), 0);
  const limit = Math.max(Math.sqrt(area * aspect), ...items.map((i) => i.w));
  const out = new Map<string, Point>();
  let x = 0;
  let y = 0;
  let tall = 0;
  for (const i of items) {
    if (x > 0 && x + i.w > limit) {
      x = 0;
      y += tall + gap;
      tall = 0;
    }
    out.set(i.id, { x, y });
    x += i.w + gap;
    tall = Math.max(tall, i.h);
  }
  return out;
}

// Zones that are plain lists: no line between their boxes, nor between themselves, save the stems of
// the details that hang from a box.
export const isList = (
  nodes: readonly DrawnNode[],
  edges: readonly DrawnEdge[],
  zones: readonly DiagramZone[],
): boolean =>
  zones.some((z) => nodes.some((n) => n.zone === z.id)) &&
  zones.every((z) => !z.parent) &&
  edges.every((e) => nodes.some((n) => n.id === e.to && n.under === e.from));

// Under this shape the boxes stand in one column.
export const ONE_COLUMN = 0.4;

// Which way the zones flow and which way their insides do, or the zones wrapped in rows. The ways
// are tried and the one that can be read largest in a window of the shape given (`aspect`, wide over
// tall) is kept.
export function autoLayout(
  nodes: readonly DrawnNode[],
  edges: readonly DrawnEdge[],
  zones: readonly DiagramZone[],
  aspect = 1.8,
): Positions {
  if (isList(nodes, edges, zones)) return shelf(nodes, zones, aspect);
  if (aspect < 1) return columns(nodes, edges, zones, aspect < ONE_COLUMN);
  const ways: [Dir, Dir, boolean?][] = [['LR', 'LR']];
  // Past this, a way costs too much to try for little gain.
  if (nodes.length <= 60) ways.push(['LR', 'TB'], ['TB', 'LR'], ['TB', 'TB']);
  if (zones.filter((z) => !z.parent).length > 2) ways.push(['LR', 'LR', true], ['LR', 'TB', true]);
  let best: { at: Positions; fits: number } | undefined;
  for (const [outer, inner, wrap] of ways) {
    const { at, w, h } = flow(nodes, edges, zones, outer, inner, wrap ? aspect : undefined);
    // Left to right reads as a flow: another way has to be clearly larger to win.
    const fits = Math.min(aspect / (w + 80), 1 / (h + 80)) * (outer === 'LR' && !wrap ? 1.08 : 1);
    if (!best || fits > best.fits) best = { at, fits };
  }
  return best?.at ?? {};
}

// The ground a zone's name and count take, at its top left: arrows and their words keep off it.
export const nameGround = (zone: Rect, label: string): Rect => ({
  x: zone.x + 14,
  y: zone.y + 12,
  w: label.length * 8 + 40,
  h: 26,
});

// A tall, narrow window (a phone): each zone two boxes wide, the zones one under another, both in
// the order the flow from top to bottom gives them, so it is read by scrolling down. A zone's own
// boxes and the zones inside it stand together, so no other box falls within its frame.
function columns(
  nodes: readonly DrawnNode[],
  edges: readonly DrawnEdge[],
  zones: readonly DiagramZone[],
  // One box under another, for a column too thin for two.
  single = false,
): Positions {
  const down = flow(nodes, edges, zones, 'TB', 'TB').at;
  const kids = childrenOf(nodes);
  const hung = new Set([...kids.values()].flat().map((n) => n.id));
  const order = (a: DrawnNode, b: DrawnNode) => {
    const p = spotOf(down, a.id) as Point;
    const q = spotOf(down, b.id) as Point;
    return p.y - q.y || p.x - q.x;
  };
  const heads = nodes.filter((n) => !hung.has(n.id));
  // With no arrow there is no flow to follow: the boxes keep the order of the file.
  const sorted = edges.length ? heads.sort(order) : heads;
  const rank = new Map(sorted.map((n, i) => [n.id, i]));
  const zoneIds = new Set(zones.map((z) => z.id));
  const within = (id: string | undefined) => (id && zoneIds.has(id) ? id : undefined);
  // Where the first box of a zone, or of the zones inside it, comes in the flow.
  const first = (zone: string): number =>
    Math.min(
      ...sorted.filter((n) => n.zone === zone).map((n) => rank.get(n.id) as number),
      ...zones.filter((z) => z.parent === zone).map((z) => first(z.id)),
    );
  const out: Positions = {};
  const step = { x: blockWidth(kids.size ? [] : undefined) + 40 };
  const tall = (row: readonly DrawnNode[]) =>
    Math.max(...row.map((n) => blockHeight(n, kids.get(n.id)))) + 40;
  // The words of an arrow between two boxes side by side lie in the ground between them: two whose
  // words do not fit there stand one under the other.
  const apart = (a: DrawnNode, b: DrawnNode) =>
    edges.some(
      (e) =>
        ((e.from === a.id && e.to === b.id) || (e.from === b.id && e.to === a.id)) &&
        !!e.label &&
        wordsWidth(e.label) > step.x - BOX.w,
    );
  let y = 0;
  const lay = (list: readonly DrawnNode[]) => {
    const rows: DrawnNode[][] = [];
    for (const n of list) {
      const open = rows[rows.length - 1];
      if (!single && open?.length === 1 && !apart(open[0] as DrawnNode, n)) open.push(n);
      else rows.push([n]);
    }
    // Of two in a row, each on the side its arrows come from, so that they do not cross over.
    const from = (n: DrawnNode) => {
      const at = edges.flatMap((e) => (e.to === n.id ? (spotOf(out, e.from)?.x ?? []) : []));
      return at.length ? at.reduce((sum, x) => sum + x, 0) / at.length : step.x / 2;
    };
    for (const row of rows) {
      const [left, right] = row;
      if (left && right && from(left) > from(right) && !apart(right, left)) row.reverse();
      row.forEach((n, i) => {
        // One alone in its row stands in the middle.
        const x = row.length === 1 ? step.x / 2 : i * step.x;
        setBlock(out, n, kids.get(n.id), { x, y });
      });
      y += tall(row);
    }
  };
  // The room of a frame around what `inside` lays, and the ground to the next one.
  const framed = (inside: () => void) => {
    y += ZONE_PAD.top;
    inside();
    y += ZONE_PAD.bottom + 8;
  };
  const place = (container: string | undefined) => {
    const own = sorted.filter((n) => within(n.zone) === container);
    const parts = zones
      .filter((z) => within(z.parent) === container)
      .map((z) => ({ at: first(z.id), lay: () => framed(() => place(z.id)) }))
      // A zone with nothing in it has no frame.
      .filter((part) => Number.isFinite(part.at));
    if (own.length)
      parts.push({
        at: rank.get((own[0] as DrawnNode).id) as number,
        // Boxes in no zone keep the same distance from the frames around them.
        lay: () => (container === undefined ? framed(() => lay(own)) : lay(own)),
      });
    for (const part of parts.sort((a, b) => a.at - b.at)) part.lay();
  };
  place(undefined);
  return out;
}

function flow(
  nodes: readonly DrawnNode[],
  edges: readonly DrawnEdge[],
  zones: readonly DiagramZone[],
  outer: Dir,
  inner: Dir,
  // The zones at the top wrapped in rows of this shape, in the order the flow gives them.
  wrap?: number,
): { at: Positions; w: number; h: number } {
  const zoneIds = new Set(zones.map((z) => z.id));
  const parentOfZone = new Map(zones.map((z) => [z.id, z.parent]));
  const zoneOf = (n: DrawnNode) => (n.zone && zoneIds.has(n.zone) ? n.zone : undefined);
  const kids = childrenOf(nodes);
  const hung = new Set([...kids.values()].flat().map((n) => n.id));
  // The chain from a box up to the root: itself, its zone, that zone's parent…
  const chain = new Map<string, string[]>();
  for (const n of nodes) {
    const up = [`n:${n.id}`];
    let z = zoneOf(n);
    while (z && !up.includes(`z:${z}`)) {
      up.push(`z:${z}`);
      z = parentOfZone.get(z);
    }
    chain.set(n.id, up);
  }
  // What hangs from a box goes where that box goes: the line between them ranks nothing.
  for (const [parent, list] of kids)
    for (const kid of list) chain.set(kid.id, chain.get(parent) as string[]);
  const solve = (container: string | undefined): { at: Positions; w: number; h: number } => {
    const inside = new Map<string, { at: Positions; w: number; h: number }>();
    const items: Item[] = [];
    for (const z of zones) {
      if (z.parent !== container) continue;
      const r = solve(z.id);
      if (!Object.keys(r.at).length) continue;
      inside.set(`z:${z.id}`, r);
      items.push({
        id: `z:${z.id}`,
        w: r.w + 2 * ZONE_PAD.x,
        h: r.h + ZONE_PAD.top + ZONE_PAD.bottom,
        zone: true,
      });
    }
    const heads = new Map<string, DrawnNode>();
    for (const n of nodes) {
      if (hung.has(n.id) || zoneOf(n) !== container) continue;
      heads.set(`n:${n.id}`, n);
      const under = kids.get(n.id);
      items.push({ id: `n:${n.id}`, w: blockWidth(under), h: blockHeight(n, under), zone: false });
    }
    const own = new Set(items.map((i) => i.id));
    const links = new Map<string, [string, string]>();
    for (const e of edges) {
      const a = chain.get(e.from)?.find((k) => own.has(k));
      const b = chain.get(e.to)?.find((k) => own.has(k));
      if (a && b && a !== b) links.set(`${a}>${b}`, [a, b]);
    }
    const top = container === undefined;
    const ranked = () => dag(items, [...links.values()], top ? outer : inner, nodes.length > LARGE);
    const inRows = () => {
      const order = ranked();
      const spot = (i: Item) => order.get(i.id) as Point;
      return pack(
        [...items].sort((a, b) => spot(a).x - spot(b).x || spot(a).y - spot(b).y),
        wrap,
      );
    };
    // Zones with no line between them keep the file's order, one under the other, and what is in
    // no zone comes last.
    const inOrder = () => {
      const zoned = items.filter((i) => i.zone);
      const spots = new Map<string, Point>();
      let y = 0;
      for (const i of zoned) {
        spots.set(i.id, { x: 0, y });
        y += i.h + FRAME_GAP;
      }
      let x = 0;
      for (const i of items)
        if (!i.zone) {
          spots.set(i.id, { x, y });
          x += i.w + CELL_GAP;
        }
      return spots;
    };
    const unlinked = top && links.size === 0 && items.length > 1 && items.some((i) => i.zone);
    const at = unlinked
      ? inOrder()
      : top && wrap !== undefined
        ? inRows()
        : items.length > 4 && items.every((i) => i.zone)
          ? pack(items)
          : ranked();
    const out: Positions = {};
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = 0;
    let maxY = 0;
    for (const i of items) {
      const p = at.get(i.id) as Point;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + i.w);
      maxY = Math.max(maxY, p.y + i.h);
    }
    for (const i of items) {
      const p = at.get(i.id) as Point;
      const sub = inside.get(i.id);
      if (!sub) {
        const head = heads.get(i.id) as DrawnNode;
        setBlock(out, head, kids.get(head.id), { x: p.x - minX, y: p.y - minY });
      } else
        for (const [id, q] of Object.entries(sub.at))
          setSpot(out, id, {
            x: p.x - minX + ZONE_PAD.x + q.x,
            y: p.y - minY + ZONE_PAD.top + q.y,
          });
    }
    return items.length ? { at: out, w: maxX - minX, h: maxY - minY } : { at: {}, w: 0, h: 0 };
  };
  return solve(undefined);
}

export const union = (rects: readonly Rect[]): Rect | undefined => {
  if (!rects.length) return undefined;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((r) => r.x + r.w)) - x,
    h: Math.max(...rects.map((r) => r.y + r.h)) - y,
  };
};

type Framed = { id: string; zone?: string; under?: string; description?: string | undefined };

// Each zone around what it holds, inner zones first. A box hanging from one of its boxes is inside
// the frame while it stands under it.
export function zoneRects(
  nodes: readonly Framed[],
  zones: readonly DiagramZone[],
  at: Positions,
): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const visit = (z: DiagramZone, seen: Set<string>): Rect | undefined => {
    if (out.has(z.id)) return out.get(z.id);
    if (seen.has(z.id)) return undefined;
    seen.add(z.id);
    const parts: Rect[] = [];
    for (const n of nodes) {
      const p = spotOf(at, n.id);
      if (!p) continue;
      const head = n.under ? nodes.find((x) => x.id === n.under) : undefined;
      const spot = head && spotOf(at, head.id);
      const hangs = !!spot && stackedUnder(p, { ...spot, h: boxHeight(head) });
      if (n.zone === z.id || (hangs && head?.zone === z.id))
        parts.push({ ...p, w: BOX.w, h: boxHeight(n) });
    }
    for (const child of zones) {
      if (child.parent !== z.id) continue;
      const r = visit(child, seen);
      if (r) parts.push(r);
    }
    const u = union(parts);
    if (!u) return undefined;
    const r = {
      x: u.x - ZONE_PAD.x,
      y: u.y - ZONE_PAD.top,
      w: u.w + 2 * ZONE_PAD.x,
      h: u.h + ZONE_PAD.top + ZONE_PAD.bottom,
    };
    out.set(z.id, r);
    return r;
  };
  for (const z of zones) visit(z, new Set());
  return out;
}

const overlaps = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

// A free spot for each box of `ids`, near the boxes it talks to and inside its zone, moving
// nothing else.
export function placeNew(
  base: Positions,
  nodes: readonly DrawnNode[],
  edges: readonly DrawnEdge[],
  zones: readonly DiagramZone[],
  ids: ReadonlySet<string>,
): Positions {
  const out: Positions = { ...base };
  for (const id of ids) delete out[id];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const waiting = [...ids].filter((id) => byId.has(id));
  const known = (id: string) => spotOf(out, id);
  waiting.sort((a, b) => neighbours(b) - neighbours(a));
  function neighbours(id: string): number {
    return edges.filter((e) => (e.from === id && known(e.to)) || (e.to === id && known(e.from)))
      .length;
  }
  const rectAt = (x: DrawnNode) => ({ ...(known(x.id) as Point), w: BOX.w, h: boxHeight(x) });
  // Those in no one's block first, so that what hangs from them has where to hang.
  waiting.sort((a, b) => Number(!!byId.get(a)?.under) - Number(!!byId.get(b)?.under));
  for (const id of waiting) {
    const n = byId.get(id) as DrawnNode;
    const tallness = boxHeight(n);
    const head = n.under ? byId.get(n.under) : undefined;
    if (head && known(head.id)) {
      // At the foot of what already hangs there, when that ground is free.
      const top = rectAt(head);
      const bottom = Math.max(
        top.y + top.h,
        ...nodes
          .filter((x) => x.under === head.id && known(x.id))
          .map(rectAt)
          .filter((r) => stackedUnder(r, top))
          .map((r) => r.y + r.h),
      );
      const hang = { x: top.x + INDENT, y: bottom + STEM_GAP };
      const taken = nodes.some(
        (x) => known(x.id) && overlaps({ ...hang, w: BOX.w, h: tallness }, rectAt(x), 8),
      );
      if (!taken) {
        setSpot(out, id, hang);
        continue;
      }
    }
    const wishes: Point[] = [];
    // What it joins stands farther off, so the arrow between them has room for its words.
    const joined = new Set(
      edges.flatMap((e) => (e.from === id ? [e.to] : e.to === id ? [e.from] : [])),
    );
    for (const e of edges) {
      const step = BOX.w + COL_GAP;
      const up = e.to === id ? known(e.from) : undefined;
      const down = e.from === id ? known(e.to) : undefined;
      if (up) wishes.push({ x: up.x + step, y: up.y });
      if (down) wishes.push({ x: down.x - step, y: down.y });
    }
    const placed = nodes.filter((x) => known(x.id));
    const rects = zoneRects(placed, zones, out);
    const own = n.zone ? rects.get(n.zone) : undefined;
    const mean = (ps: Point[]) => ({
      x: ps.reduce((s, p) => s + p.x, 0) / ps.length,
      y: ps.reduce((s, p) => s + p.y, 0) / ps.length,
    });
    let wish: Point = wishes.length ? mean(wishes) : { x: 0, y: 0 };
    // Its zone comes first: from the neighbours' place pulled into it.
    if (own) {
      wish = {
        x: Math.min(Math.max(wish.x, own.x + ZONE_PAD.x), own.x + own.w - ZONE_PAD.x - BOX.w),
        y: Math.min(
          Math.max(wish.y, own.y + ZONE_PAD.top),
          own.y + own.h - ZONE_PAD.bottom - tallness,
        ),
      };
    }
    const ancestors = new Set<string>();
    let z = n.zone;
    while (z && !ancestors.has(z)) {
      ancestors.add(z);
      z = zones.find((q) => q.id === z)?.parent;
    }
    // Zones the person's own moves already made touch are not held against a new box.
    const near = own ? 16 : ZONE_PAD.x + 4;
    const foreign = [...rects]
      .filter(([k, r]) => !ancestors.has(k) && !(own && overlaps(own, r, near)))
      .map(([, r]) => r);
    // Nor may its zone grow over a box that is not in it: that box would read as inside.
    const within = (zone: string | undefined) => {
      for (let q = zone, hops = 0; q && hops <= zones.length; hops++) {
        if (q === n.zone) return true;
        q = zones.find((x) => x.id === q)?.parent;
      }
      return false;
    };
    if (own)
      for (const x of placed) {
        const r = rectAt(x);
        if (!within(x.zone) && !overlaps(own, r, near)) foreign.push(r);
      }
    let best: { p: Point; cost: number } | undefined;
    for (let dx = -960; dx <= 960; dx += 24) {
      for (let dy = -720; dy <= 720; dy += 22) {
        const p = { x: Math.round(wish.x + dx), y: Math.round(wish.y + dy) };
        const box = { ...p, w: BOX.w, h: tallness };
        // Cheap bound first: a farther spot cannot beat a near one already found.
        let cost = Math.abs(dx) + Math.abs(dy) * 1.2;
        if (best && cost >= best.cost) continue;
        const crowds = (x: DrawnNode) => overlaps(box, rectAt(x), joined.has(x.id) ? 64 : 24);
        if (placed.some(crowds)) continue;
        // What its zone would be with it in: grown as little as can be, and over no other.
        let grown: Rect = box;
        if (own) {
          grown = union([
            own,
            {
              x: box.x - ZONE_PAD.x,
              y: box.y - ZONE_PAD.top,
              w: box.w + 2 * ZONE_PAD.x,
              h: box.h + ZONE_PAD.top + ZONE_PAD.bottom,
            },
          ]) as Rect;
          cost += (grown.w - own.w + (grown.h - own.h)) * 3;
          if (best && cost >= best.cost) continue;
        }
        if (foreign.some((r) => overlaps(grown, r, near))) continue;
        best = { p, cost };
      }
    }
    // With no spot clear of the other zones, at least one that covers no box.
    setSpot(out, id, best?.p ?? clearOf(wish, placed.map(rectAt), tallness));
  }
  return out;
}

// The places of a round: what the person's layout already holds stays, the rest is laid out around
// it (all of it by dagre when nothing is held yet).
// The nearest spot to `p` where a box covers none of the others.
export function clearOf(
  p: Point,
  others: readonly (Point & { h?: number })[],
  // How tall the box being placed is.
  h = BOX.h,
): Point {
  const free = (q: Point) =>
    !others.some((o) => overlaps({ ...q, w: BOX.w, h }, { ...o, w: BOX.w, h: o.h ?? BOX.h }, 12));
  if (free(p)) return p;
  let best: { q: Point; far: number } | undefined;
  for (let dx = -720; dx <= 720; dx += 24)
    for (let dy = -440; dy <= 440; dy += 22) {
      // Sideways before up or down: a row stays a row.
      const far = Math.hypot(dx, dy * 2.5);
      const q = { x: p.x + dx, y: p.y + dy };
      if ((!best || far < best.far) && free(q)) best = { q, far };
    }
  return best?.q ?? p;
}

// What an arrow with words needs in sight between two boxes: the words, and some stroke and the
// head past them.
const WORDS_TALL = 46;
const STROKE = 30;

// Where an arrow with words is too short for them, everything from its far box on moves away by
// what is missing, so rows and columns stay rows and columns.
export function roomForWords(
  at: Positions,
  nodes: readonly DrawnNode[],
  edges: readonly DrawnEdge[],
): Positions {
  const out: Positions = { ...at };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const drawn = (n: DrawnNode) => {
    const p = spotOf(out, n.id) as Point;
    const h = boxHeight(n);
    // A diamond and an oval pass their box, unless details made a sheet of them.
    const bleed = h === BOX.h ? SHAPE_OUTLINES[n.shape as BoxShape]?.bleed : undefined;
    const x = bleed?.x ?? 0;
    const y = bleed?.y ?? 0;
    return { x: p.x - x, y: p.y - y, w: BOX.w + 2 * x, h: h + 2 * y };
  };
  const links = edges.flatMap((e) => {
    const from = byId.get(e.from);
    const to = byId.get(e.to);
    return e.label && from && to && spotOf(out, from.id) && spotOf(out, to.id)
      ? [{ from, to, label: e.label }]
      : [];
  });
  const push = (axis: 'x' | 'y', from: number, by: number) => {
    for (const n of nodes) {
      const p = spotOf(out, n.id);
      if (p && p[axis] >= from) setSpot(out, n.id, { ...p, [axis]: p[axis] + by });
    }
  };
  for (const { from, to, label } of links) {
    const a = drawn(from);
    const b = drawn(to);
    const beside = a.y < b.y + b.h && b.y < a.y + a.h;
    const axis = beside ? 'x' : 'y';
    // Boxes off both ways have a turn between them, and room with it.
    if (!beside && !(a.x < b.x + b.w && b.x < a.x + a.w)) continue;
    const forward = a[axis] < b[axis];
    const [first, last] = forward ? [a, b] : [b, a];
    const far = forward ? to : from;
    const gap = last[axis] - first[axis] - (beside ? first.w : first.h);
    const need = beside ? wordsWidth(label) + STROKE : WORDS_TALL;
    if (gap >= 0 && gap < need) push(axis, (spotOf(out, far.id) as Point)[axis], need - gap);
  }
  return out;
}

export function arrange(
  view: {
    nodes: readonly DrawnNode[];
    edges: readonly DrawnEdge[];
    zones: readonly DiagramZone[];
  },
  held: Readonly<Record<string, Point>>,
  aspect = 1.8,
  // The boxes the person put where they are: they stand, and the others make way.
  theirs: ReadonlySet<string> = new Set(),
  // The boxes just put there: they stand even before the person's others.
  last: ReadonlySet<string> = new Set(),
): Positions {
  const fixed: Positions = {};
  const missing = new Set<string>();
  for (const n of view.nodes) {
    const p = spotOf(held, n.id);
    if (p) setSpot(fixed, n.id, p);
    else missing.add(n.id);
  }
  // Otea's own layout is of the file: an open proposal moves only the box it is about, and what it
  // adds or carries is then placed around the rest.
  const asked = view.nodes.filter((n) => n.home || n.mine.includes('new'));
  const layout = (nodes: readonly DrawnNode[]) =>
    roomForWords(
      autoLayout(
        nodes.flatMap((n) => (n.mine.includes('new') ? [] : [n.home ? atHome(n, n.home.zone) : n])),
        view.edges.filter((e) => !e.mine?.includes('new')),
        view.zones,
        aspect,
      ),
      nodes,
      view.edges,
    );
  const ofFile = () => {
    const at = layout(view.nodes);
    const brought = new Set(asked.filter((n) => !spotOf(fixed, n.id)).map((n) => n.id));
    for (const id of brought) delete at[id];
    return brought.size ? placeNew(at, view.nodes, view.edges, view.zones, brought) : at;
  };
  // Read over the file alone, so it is the same in every view: what was removed frames no zone.
  const given = Object.keys(fixed).filter((id) => theirs.has(id) && !last.has(id));
  const there = view.nodes.filter((n) => n.mark !== 'removed');
  const stray = given.length
    ? strayed({ ...view, nodes: there }, { ...layout(there), ...fixed }, given)
    : [];
  if (stray.length) {
    for (const id of stray) {
      delete fixed[id];
      missing.add(id);
    }
    theirs = new Set([...theirs].filter((id) => !stray.includes(id)));
  }
  if (!missing.size) return settle(fixed, view, theirs, last);
  if (!Object.keys(fixed).length)
    return asked.length ? settle(ofFile(), view, theirs, last) : ofFile();
  // With only places the person gave, the rest stands where it stood before they gave them: what
  // they saw after moving a box is what they see when they open it again.
  if (
    missing.size * 2 > view.nodes.length ||
    Object.keys(fixed).every((id) => theirs.has(id) || last.has(id))
  ) {
    const at = ofFile();
    for (const [id, p] of Object.entries(fixed)) setSpot(at, id, p);
    return settle(at, view, new Set([...theirs, ...Object.keys(fixed)]), last);
  }
  const placed =
    missing.size > MANY
      ? below(fixed, view, missing, aspect)
      : placeNew(fixed, view.nodes, view.edges, view.zones, missing);
  return settle(placed, view, theirs, last);
}

// A box as the file has it, in its own zone.
function atHome({ zone: _, ...n }: DrawnNode, zone: string | undefined): DrawnNode {
  return zone ? { ...n, zone } : n;
}

// The places the person gave that are no longer theirs to give: in another zone than the box's own
// and outside its own. Only an open proposal puts a box there (moving one across asks for it), so
// the place goes with the proposal and the box stands in its zone again.
function strayed(
  view: Parameters<typeof arrange>[0],
  at: Positions,
  ids: readonly string[],
): string[] {
  const parents = new Map(view.zones.map((z) => [z.id, z.parent]));
  return ids.filter((id) => {
    const n = view.nodes.find((x) => x.id === id);
    const p = spotOf(at, id);
    if (!n || !p) return false;
    const c = { x: p.x + BOX.w / 2, y: p.y + boxHeight(n) / 2 };
    const holds = (r: Rect) => c.x > r.x && c.x < r.x + r.w && c.y > r.y && c.y < r.y + r.h;
    const rects = zoneRects(
      view.nodes.filter((x) => x.id !== id),
      view.zones,
      at,
    );
    const own: string[] = [];
    for (let z = n.zone; z && !own.includes(z); z = parents.get(z)) own.push(z);
    const mine = n.zone ? rects.get(n.zone) : undefined;
    if (mine && holds(mine)) return false;
    return [...rects].some(([z, r]) => !own.includes(z) && holds(r));
  });
}

// The room a first arrangement is made for. It never comes from the window, and where the person
// put boxes (on the desk) the rest stands as the desk has it, so a file reads the same every time.
export const arrangementShape = (phone: boolean, placed: boolean) =>
  phone && !placed ? 0.55 : 1.8;

// Kept between two zones pushed apart.
const ZONE_GAP = 16;

// One rule for what the person placed and what Otea places. What the person placed stays, unless two
// of their boxes really overlap. Otea's boxes give way: off any box, with room under it for the
// words of an arrow that joins them, and no zone of theirs drawn over another. What was removed
// gives way last. Nothing kept is rewritten here.
function settle(
  at: Positions,
  view: Parameters<typeof arrange>[0],
  theirs: ReadonlySet<string>,
  last: ReadonlySet<string>,
): Positions {
  const held = (n: DrawnNode) => last.has(n.id) || theirs.has(n.id);
  const rank = (n: DrawnNode) =>
    last.has(n.id) ? -1 : theirs.has(n.id) ? 0 : n.mark === 'removed' ? 2 : 1;
  const out: Positions = { ...at };
  const spot = (n: DrawnNode) => spotOf(out, n.id) as Point;
  const there = view.nodes.filter((n) => spotOf(at, n.id));
  const worded = new Set(
    view.edges.flatMap((e) => (e.label ? [`${e.from}\n${e.to}`, `${e.to}\n${e.from}`] : [])),
  );
  const boxes = () => {
    const order = [...there].sort(
      (a, b) => rank(a) - rank(b) || spot(a).y - spot(b).y || spot(a).x - spot(b).x,
    );
    const placed: (Rect & { id: string; pushed: boolean })[] = [];
    for (const n of order) {
      const box = { ...spot(n), w: BOX.w, h: boxHeight(n), id: n.id, pushed: false };
      for (let again = true; again; ) {
        again = false;
        for (const o of placed) {
          const gap = worded.has(`${n.id}\n${o.id}`) ? ROW_GAP : STEM_GAP;
          const room = box.pushed || o.pushed ? gap : 0;
          const clear =
            box.x >= o.x + o.w ||
            o.x >= box.x + box.w ||
            box.y >= o.y + o.h + room ||
            box.y + box.h <= o.y;
          if (clear) continue;
          box.y = o.y + o.h + gap;
          box.pushed = true;
          again = true;
        }
      }
      placed.push(box);
      setSpot(out, n.id, { x: box.x, y: box.y });
    }
  };
  boxes();
  if (keepZonesApart(out, there, view.zones, held)) boxes();
  return out;
}

// Zones of one level are never drawn over each other, inner ones first: the one with nothing the
// person placed goes down whole, else what Otea placed in it. Says whether anything moved.
function keepZonesApart(
  at: Positions,
  nodes: readonly DrawnNode[],
  zones: readonly DiagramZone[],
  held: (n: DrawnNode) => boolean,
): boolean {
  const parents = new Map(zones.map((z) => [z.id, z.parent]));
  const chain = (zone: string | undefined) => {
    const out: string[] = [];
    for (let z = zone; z && !out.includes(z); z = parents.get(z)) out.push(z);
    return out;
  };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const zoneOf = (n: DrawnNode) => n.zone ?? (n.under ? byId.get(n.under)?.zone : undefined);
  const members = (zone: string) => nodes.filter((n) => chain(zoneOf(n)).includes(zone));
  const levels = new Map<string | undefined, DiagramZone[]>();
  for (const z of zones) levels.set(z.parent, [...(levels.get(z.parent) ?? []), z]);
  const inner = [...levels.values()].sort(
    (a, b) => chain(b[0]?.id).length - chain(a[0]?.id).length,
  );
  let moved = false;
  for (const level of inner) {
    for (let turns = level.length * 4; turns > 0 && part(level); turns--) moved = true;
  }
  return moved;

  // Moves what is needed for the first two found over each other.
  function part(level: readonly DiagramZone[]): boolean {
    const rects = zoneRects(nodes, zones, at);
    const found = level.flatMap((z) => {
      const rect = rects.get(z.id);
      return rect ? [{ rect, all: members(z.id), pinned: members(z.id).some(held) }] : [];
    });
    found.sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || a.rect.y - b.rect.y || a.rect.x - b.rect.x,
    );
    for (const [i, low] of found.entries()) {
      for (const high of found.slice(0, i)) {
        if (!overlaps(low.rect, high.rect, 0)) continue;
        const free = low.all.filter((n) => !held(n));
        if (!free.length) continue;
        const top = low.pinned
          ? Math.min(...free.map((n) => (spotOf(at, n.id) as Point).y)) - ZONE_PAD.top
          : low.rect.y;
        const down = high.rect.y + high.rect.h + ZONE_GAP - top;
        if (down <= 0) continue;
        for (const n of free) {
          const p = spotOf(at, n.id) as Point;
          setSpot(at, n.id, { x: p.x, y: p.y + down });
        }
        return true;
      }
    }
    return false;
  }
}

// Past this many new boxes a spot is not searched for each: that froze the page for seconds and,
// with no room left near their neighbours, stood them one on another.
const MANY = 40;

// The new boxes laid out among themselves, under all that is already placed.
function below(
  fixed: Positions,
  view: Parameters<typeof arrange>[0],
  missing: ReadonlySet<string>,
  aspect: number,
): Positions {
  const fresh = view.nodes.filter((n) => missing.has(n.id));
  const among = view.edges.filter((e) => missing.has(e.from) && missing.has(e.to));
  const block = autoLayout(fresh, among, view.zones, aspect);
  const held = view.nodes.filter((n) => !missing.has(n.id));
  const under = union([
    ...zoneRects(held, view.zones, fixed).values(),
    ...held.map((n) => ({ ...(spotOf(fixed, n.id) as Point), w: BOX.w, h: boxHeight(n) })),
  ]) as Rect;
  const top = union([...zoneRects(fresh, view.zones, block).values()]);
  const spots = Object.values(block);
  const x = under.x - Math.min(...spots.map((p) => p.x), top?.x ?? Number.POSITIVE_INFINITY);
  const y =
    under.y +
    under.h +
    ROW_GAP * 2 -
    Math.min(...spots.map((p) => p.y), top?.y ?? Number.POSITIVE_INFINITY);
  const out: Positions = { ...fixed };
  for (const n of fresh) {
    const p = spotOf(block, n.id) as Point;
    setSpot(out, n.id, { x: Math.round(p.x + x), y: Math.round(p.y + y) });
  }
  return out;
}

// A box that stands in another zone than it did.
export const changedZone = (c: DiagramChange): c is DiagramChange & { id: string } =>
  c.change !== 'retitled' &&
  c.what === 'box' &&
  (c.change === 'moved' || (c.change === 'changed' && c.fields.some((f) => f.field === 'zone')));

// A box's place is kept when the person put it there; one that changed zone since finds a new place
// unless it stands where its zone now is.
export function keptPlaces(
  saved: Positions,
  view: Drawn,
  changes: readonly DiagramChange[],
): Positions {
  const moved = changes.filter(changedZone).map((c) => c.id);
  if (!moved.length) return saved;
  const others = view.nodes.filter((n) => !moved.includes(n.id));
  const zones = zoneRects(others, view.zones, saved);
  const within = (p: Point, r: Rect, h: number) =>
    p.x + BOX.w > r.x && p.x < r.x + r.w && p.y + h > r.y && p.y < r.y + r.h;
  const out = { ...saved };
  for (const id of moved) {
    const p = spotOf(out, id);
    const node = view.nodes.find((n) => n.id === id);
    const rect = node?.zone ? zones.get(node.zone) : undefined;
    if (p && !(rect && within(p, rect, boxHeight(node ?? {})))) delete out[id];
  }
  return out;
}
