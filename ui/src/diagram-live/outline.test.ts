import { describe, expect, it } from 'vitest';
import { compareDiagrams } from '../../../src/core/diagram.ts';
import { boxHeight } from './box-size.ts';
import { detailed, outline } from './flor.fixture.ts';
import type { DiagramFile } from './format.ts';
import { arrange, BOX, clearOf, type Positions, type Rect, zoneRects } from './layout.ts';
import { drawn } from './model.ts';
import { routeAll } from './route.ts';

const DESK = 1.8;
const PHONE = 0.5;

function laid(file: DiagramFile, aspect: number, held: Positions = {}) {
  const view = drawn(file, undefined, [], []);
  const at = arrange(view, held, aspect);
  const boxes = new Map<string, Rect>(
    view.nodes.map((n) => [
      n.id,
      { ...(at[n.id] as { x: number; y: number }), w: BOX.w, h: boxHeight(n) },
    ]),
  );
  return { view, at, boxes, zones: zoneRects(view.nodes, view.zones, at) };
}

const meet = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function overlapping(boxes: ReadonlyMap<string, Rect>): string[] {
  const all = [...boxes];
  return all.flatMap(([id, a], i) =>
    all.slice(i + 1).flatMap(([other, b]) => (meet(a, b) ? [`${id}+${other}`] : [])),
  );
}

// Every run of every line against every box that is not one of its two ends.
function crossings(shown: ReturnType<typeof laid>): string[] {
  const routes = routeAll(shown.boxes, shown.view.edges);
  return shown.view.edges.flatMap((e) => {
    const points = routes.get(e.id)?.points ?? [];
    return [...shown.boxes].flatMap(([id, box]) => {
      if (id === e.from || id === e.to) return [];
      const through = points.slice(1).some((q, i) => {
        const p = points[i] as { x: number; y: number };
        return meet(box, {
          x: Math.min(p.x, q.x),
          y: Math.min(p.y, q.y),
          w: Math.abs(q.x - p.x) || 0.1,
          h: Math.abs(q.y - p.y) || 0.1,
        });
      });
      return through ? [`${e.id} over ${id}`] : [];
    });
  });
}

describe.each([
  ['on a desk', DESK],
  ['on a phone', PHONE],
])('%s', (_, aspect) => {
  it.each([
    ['details inside the box', detailed],
    ['a box for each detail', outline],
  ])('draws %s with no box on another and no line over one', (__, file) => {
    const shown = laid(file, aspect);

    expect(overlapping(shown.boxes)).toEqual([]);
    expect(crossings(shown)).toEqual([]);
  });

  it('keeps the zones in the file order, one under the other', () => {
    const { zones } = laid(outline, aspect);
    const [start, learn, read] = ['start', 'learn', 'read'].map((id) => zones.get(id) as Rect);

    expect((start as Rect).y + (start as Rect).h).toBeLessThan((learn as Rect).y);
    expect((learn as Rect).y + (learn as Rect).h).toBeLessThan((read as Rect).y);
  });

  it('stands each detail under its box, in order, inside the zone frame', () => {
    const { boxes, zones } = laid(outline, aspect);
    const head = boxes.get('s04') as Rect;
    const under = [0, 1, 2].map((i) => boxes.get(`s04-${i}`) as Rect);
    let above = head.y + head.h;
    for (const box of under) {
      expect(box.x).toBeGreaterThan(head.x);
      expect(box.x).toBeLessThan(head.x + head.w);
      expect(box.y - above).toBeGreaterThan(0);
      expect(box.y - above).toBeLessThan(20);
      above = box.y + box.h;
    }
    const frame = zones.get('learn') as Rect;
    expect(above).toBeLessThan(frame.y + frame.h);
    for (const [id, zone] of zones) if (id !== 'learn') expect(meet(zone, frame), id).toBe(false);
  });
});

it('keeps the file order of the boxes in a zone, row by row', () => {
  const { at } = laid(detailed, DESK);
  const places = detailed.nodes
    .filter((n) => n.zone === 'learn')
    .map((n) => at[n.id] as { x: number; y: number });

  expect([...places].sort((a, b) => a.y - b.y || a.x - b.x)).toEqual(places);
});

// A window of 1440x900 leaves the canvas about 1.66 wide over tall: six across would be read
// smaller than the same boxes wrapped.
it('wraps a long zone where that draws the whole larger, every zone by the same count', () => {
  const { at } = laid(detailed, 1.66);
  const across = (zone: string) =>
    new Set(detailed.nodes.filter((n) => n.zone === zone).map((n) => at[n.id]?.x));

  expect(across('learn').size).toBeLessThan(6);
  expect([...across('read')]).toEqual([...across('learn')]);
});

it('gives a box with no details exactly the size it had', () => {
  expect(boxHeight({})).toBe(BOX.h);
  expect(boxHeight({ description: '  \n ' })).toBe(BOX.h);
});

it('leaves a box the person placed where they left it', () => {
  const held = { s01: { x: 40, y: -900 }, 's01-0': { x: 900, y: -900 } };
  const { at } = laid(outline, DESK, held);

  expect(at.s01).toEqual(held.s01);
  expect(at['s01-0']).toEqual(held['s01-0']);
});

it('adds a new detail under the ones already there', () => {
  const first = laid(outline, DESK).at;
  const more: DiagramFile = {
    ...outline,
    nodes: [...outline.nodes, { id: 'new', label: '+ Otra' }],
    edges: [...outline.edges, { id: 'n', from: 's13', to: 'new' }],
  };
  const { at, boxes } = laid(more, DESK, first);

  expect(at.new).toEqual({ x: first['s13-2']?.x, y: expect.any(Number) });
  expect((at.new as { y: number }).y).toBeGreaterThan((first['s13-2'] as { y: number }).y);
  expect(overlapping(boxes)).toEqual([]);
});

// A database or a service outside is joined by one line too, and is no detail of the box.
it('does not take a box of a telling kind for a detail', () => {
  const view = drawn(
    {
      format: 1,
      zones: [{ id: 'z', label: 'Z' }],
      nodes: [
        { id: 'api', label: 'API', zone: 'z' },
        { id: 'db', label: 'DB', kind: 'database' },
      ],
      edges: [{ id: 'e', from: 'api', to: 'db' }],
    },
    undefined,
    [],
    [],
  );

  expect(view.nodes.find((n) => n.id === 'db')?.under).toBeUndefined();
});

it('places a tall box clear of the others', () => {
  const others = [{ x: 0, y: 100, h: 140 }];
  const to = clearOf({ x: 0, y: 0 }, others, 140);

  expect(meet({ ...to, w: BOX.w, h: 140 }, { x: 0, y: 100, w: BOX.w, h: 140 })).toBe(false);
});

// Places kept from when the boxes were small: one saved drag keeps them all.
describe('kept places under boxes that grew', () => {
  const small = { ...detailed, nodes: detailed.nodes.map(({ description: _, ...n }) => n) };
  const held = laid(small, DESK).at;

  it('moves down only what would cover another, keeping the order of each column', () => {
    const before = structuredClone(held);
    const shown = laid(detailed, DESK, held);

    expect(overlapping(shown.boxes)).toEqual([]);
    expect(held).toEqual(before);
    for (const n of detailed.nodes) {
      const was = held[n.id] as { x: number; y: number };
      const now = shown.at[n.id] as { x: number; y: number };
      expect(now.x).toBe(was.x);
      expect(now.y).toBeGreaterThanOrEqual(was.y);
      for (const other of detailed.nodes) {
        const above = held[other.id] as { x: number; y: number };
        if (above.x === was.x && above.y < was.y)
          expect((shown.at[other.id] as { y: number }).y).toBeLessThan(now.y);
      }
    }
  });

  it('leaves the frames of two zones apart', () => {
    const zones = [...laid(detailed, DESK, held).zones.values()];
    for (const [i, a] of zones.entries())
      for (const b of zones.slice(i + 1)) expect(meet(a, b)).toBe(false);
  });
});

it('draws the rest by itself around the few boxes the person moved', () => {
  const free = laid(outline, DESK);
  const moved = {
    s01: { x: (free.at.s02 as { x: number }).x, y: (free.at.s02 as { y: number }).y },
  };
  const shown = laid(outline, DESK, moved);

  expect(shown.at.s01).toEqual(moved.s01);
  expect(overlapping(shown.boxes)).toEqual([]);
  // The zone that grew under the drop sends the ones below down, each whole.
  const from = (at: typeof free.at, a: string, b: string) => {
    const [p, q] = [at[a], at[b]] as { x: number; y: number }[];
    return { x: (p?.x ?? 0) - (q?.x ?? 0), y: (p?.y ?? 0) - (q?.y ?? 0) };
  };
  expect(from(shown.at, 's13', 's09')).toEqual(from(free.at, 's13', 's09'));
  expect((shown.at.s13 as { x: number }).x).toBe((free.at.s13 as { x: number }).x);
  const zones = [...shown.zones.values()];
  for (const [i, a] of zones.entries())
    for (const b of zones.slice(i + 1)) expect(meet(a, b)).toBe(false);
});

it('draws what was removed clear of the boxes the person placed in the file alone', () => {
  // Kept from the file alone, where the 13 boxes close the room their details had.
  const stored = laid(detailed, DESK).at;
  const view = drawn(detailed, outline, compareDiagrams(outline, detailed), []);
  const at = arrange(
    view,
    { ...laid(outline, DESK).at, ...stored },
    DESK,
    new Set(Object.keys(stored)),
  );
  const boxes = new Map(
    view.nodes.map((n) => [
      n.id,
      { ...(at[n.id] as { x: number; y: number }), w: BOX.w, h: boxHeight(n) },
    ]),
  );

  expect(view.nodes.filter((n) => n.mark === 'removed')).toHaveLength(39);
  expect(overlapping(boxes)).toEqual([]);
  for (const id of Object.keys(stored)) expect(at[id]).toEqual(stored[id]);
});
