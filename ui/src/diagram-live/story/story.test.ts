import { describe, expect, it } from 'vitest';
import type { StoryStep } from '../../../../src/core/diagram-forms.ts';
import { storyFrame } from './frame.ts';
import { dwellMs, type Geometry, restAt, storyScript } from './script.ts';

const edges = [
  { id: 'e1', from: 'form', to: 'server' },
  { id: 'e2', from: 'server', to: 'hash' },
  { id: 'e3', from: 'hash', to: 'db' },
];
const story: StoryStep[] = [
  { id: '1', say: 'You type it.', nodes: ['server'], edges: ['e1'], carries: 'password' },
  { id: '2', say: 'It becomes a fingerprint.', nodes: ['hash'], edges: ['e2'], becomes: 'hash' },
  { id: '3', say: 'Only that is kept.', nodes: ['db'], edges: ['e3'] },
  { id: '4', say: 'Look at the server.', nodes: ['server'] },
];

const places: Record<string, { x: number; y: number; w: number; h: number }> = {
  form: { x: 0, y: 0, w: 100, h: 40 },
  server: { x: 0, y: 100, w: 100, h: 40 },
  hash: { x: 0, y: 200, w: 100, h: 40 },
  db: { x: 0, y: 300, w: 100, h: 40 },
};
const geo: Geometry = {
  sequence: false,
  box: (id) => places[id],
  stroke: (id) => {
    const e = edges.find((each) => each.id === id);
    const [a, b] = [places[e?.from ?? ''], places[e?.to ?? '']];
    return a && b
      ? [
          { x: 50, y: a.y + a.h },
          { x: 50, y: b.y },
        ]
      : undefined;
  },
};
const size = () => ({ w: 60, h: 30 });

describe('what a step shows', () => {
  it('is the same however the step is reached', () => {
    const forward = [0, 1, 2, 3].map((n) => storyFrame(story, edges, n));
    for (const n of [2, 1, 0]) expect(storyFrame(story, edges, n)).toEqual(forward[n]);
  });

  it('names the datum before and after the change, at the box that changes it', () => {
    const frame = storyFrame(story, edges, 1);
    expect(frame.datum).toEqual({ before: 'password', after: 'hash', moves: true });
    expect(frame.beats.map((b) => b.t)).toEqual(['travel', 'change']);
    expect(frame.beats[1]).toMatchObject({ box: 'hash', before: 'password', after: 'hash' });
  });

  it('only lights what a step with no datum names', () => {
    const frame = storyFrame(story, edges, 3);
    expect(frame.nodes).toEqual(['server']);
    expect(frame.beats).toEqual([]);
    expect(frame.datum).toBeUndefined();
  });

  it('shows a datum with no arrow at its box', () => {
    const frame = storyFrame([{ id: '1', say: 'Here.', nodes: ['db'], carries: 'row' }], edges, 0);
    expect(frame.beats).toEqual([{ t: 'here', box: 'db', name: 'row' }]);
  });
});

describe('the motion of a step', () => {
  it('rides the arrow and leaves the new name where the old one changed', () => {
    const { actors, total } = storyScript(storyFrame(story, edges, 1), geo, size);
    const rider = actors.find((a) => a.name === 'password');
    // Along the stroke, between the two boxes.
    expect(rider?.keys.some((k) => k.x === 50 && k.y > 140 && k.y < 200)).toBe(true);
    // The old name is gone and the pair stands at the box when the motion ends.
    expect(rider?.keys.at(-1)?.o).toBe(0);
    const pair = actors.find((a) => a.kind === 'pair');
    expect(pair?.keys.at(-1)).toMatchObject({
      ...restAt(geo, 'hash', undefined, size()),
      o: 1,
      t: total,
    });
  });

  it('rests lower where the arrow that came down has words of its own', () => {
    const came = { edge: 'e1', end: 'to' } as const;
    const chip = { w: 120, h: 30 };
    const top = places.server?.y as number;
    // The words stand just over the box, on the arrow: the label starts under their foot.
    expect(restAt({ ...geo, worded: () => true }, 'server', came, chip).y).toBeGreaterThan(
      top - chip.h / 2,
    );
    expect(restAt(geo, 'server', came, chip).y).toBeLessThan(top - chip.h / 4);
  });

  it('never covers the words of an arrow, however close the boxes are', () => {
    const came = { edge: 'e1', end: 'to' } as const;
    // A box and the one under it, the arrow's words half way down the room between them.
    for (const gap of [28, 40, 56, 72, 96, 140]) {
      const box = { x: 0, y: 64 + gap, w: 216, h: 64 };
      const words = { x: 108 - 50, y: 64 + gap / 2 - 8, w: 100, h: 15 };
      const above = { x: 0, y: 0, w: 216, h: 64 };
      const close: Geometry = {
        ...geo,
        box: () => box,
        worded: () => true,
        taken: () => [words, above],
      };
      for (const chip of [
        { w: 147, h: 30 },
        { w: 147, h: 52 },
      ]) {
        const p = restAt(close, 'server', came, chip);
        const under = (r: typeof words) =>
          Math.min(p.x + chip.w / 2, r.x + r.w) > Math.max(p.x - chip.w / 2, r.x) &&
          Math.min(p.y + chip.h / 2, r.y + r.h) > Math.max(p.y - chip.h / 2, r.y);
        expect([gap, chip.h, under(words), under(above)]).toEqual([gap, chip.h, false, false]);
        // And it stays by its box.
        expect(Math.abs(p.y - box.y)).toBeLessThanOrEqual(box.h + chip.h / 2);
      }
    }
  });

  it('covers a box before an arrow’s words where no place is free', () => {
    const box = { x: 300, y: 200, w: 216, h: 64 };
    const size = { w: 147, h: 52 };
    // A dense flow: the arrow's words over the box, and boxes close on both sides and below it.
    const words = { x: 358, y: 168, w: 100, h: 24 };
    const around = [
      { x: 30, y: 200, w: 262, h: 64, box: true },
      { x: 524, y: 200, w: 262, h: 64, box: true },
      { x: 300, y: 272, w: 216, h: 64, box: true },
    ];
    const dense: Geometry = { ...geo, box: () => box, taken: () => [words, ...around] };
    const p = restAt(dense, 'server', undefined, size);
    const covers = (r: typeof words) =>
      Math.min(p.x + size.w / 2, r.x + r.w) > Math.max(p.x - size.w / 2, r.x) &&
      Math.min(p.y + size.h / 2, r.y + r.h) > Math.max(p.y - size.h / 2, r.y);
    expect(covers(words)).toBe(false);
    expect(around.some(covers)).toBe(true);
  });

  it('keeps clear of what is written over a box', () => {
    const box = places.db as { x: number; y: number; w: number; h: number };
    const top = restAt(geo, 'db', undefined, size());
    const below = restAt({ ...geo, rest: 'below' }, 'db', undefined, size());
    const corner = restAt({ ...geo, rest: 'corner' }, 'db', undefined, size());
    expect(top.y).toBeLessThan(box.y);
    expect(below.y).toBeGreaterThan(box.y + box.h);
    // Past the middle, where a zone's title does not reach.
    expect(corner.x - 30).toBeGreaterThan(box.x + box.w / 2);
  });

  it('gives a longer sentence longer, and never less than its motion', () => {
    expect(dwellMs('x'.repeat(120), 0)).toBeGreaterThan(dwellMs('x'.repeat(40), 0));
    expect(dwellMs('Short.', 9000)).toBeGreaterThan(9000);
  });
});
