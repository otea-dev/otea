import { describe, expect, it } from 'vitest';
import { arrange, BOX, type Positions } from './layout.ts';
import { routeAll, spreadLabels } from './route.ts';

// A round that adds more boxes than were there: each still stands on a spot of its own, and what
// was placed stays where it was.

const zones = [
  { id: 'a', label: 'A' },
  { id: 'b', label: 'B' },
];
const nodes = Array.from({ length: 121 }, (_, i) => ({
  id: `n${i}`,
  label: `n${i}`,
  ...(i % 3 === 2 ? {} : { zone: i % 3 === 0 ? 'a' : 'b' }),
  mine: [],
}));
const edges = Array.from({ length: 180 }, (_, i) => ({
  id: `e${i}`,
  from: `n${(i * 7) % 121}`,
  to: `n${(i * 13 + 3) % 121}`,
  mine: [],
}));

// On a phone a zone is two boxes wide, with too little ground between them for an arrow's words.
describe('on a tall, narrow window', () => {
  const box = (id: string) => ({ id, label: id, zone: 'a', mine: [] });
  const link = (from: string, to: string) => ({ id: `${from}-${to}`, from, to, mine: [] });
  const place = (label: string) => {
    const joined = { ...link('api', 'pay'), label };
    const view = {
      nodes: [box('api'), box('pay'), box('ok'), box('mail')],
      edges: [joined, link('pay', 'ok'), link('ok', 'mail')],
      zones,
    };
    const at = arrange(view, {}, 0.5);
    const boxes = new Map(
      view.nodes.map((n) => [n.id, { ...(at[n.id] as { x: number; y: number }), ...BOX }]),
    );
    const routes = routeAll(boxes, view.edges);
    const words = new Map([[joined.id, label]]);
    const word = spreadLabels(routes, words, [...boxes.values()]).get(joined.id);
    return { at, boxes: [...boxes.values()], word: word as { x: number; y: number } };
  };

  it('stands two joined boxes apart enough for their words to lie over neither', () => {
    const { boxes, word } = place('pide el cobro');

    // As wide as the words are drawn, with the ground painted around them.
    const half = ('pide el cobro'.length * 5.6 + 12) / 2;
    const under = boxes.filter(
      (b) =>
        word.x - half < b.x + b.w &&
        b.x < word.x + half &&
        word.y - 8 < b.y + b.h &&
        b.y < word.y + 7,
    );
    expect(under).toHaveLength(0);
  });

  it('keeps two boxes side by side when their words fit between them', () => {
    const { at } = place('sí');

    expect((at.api as { y: number }).y).toBe((at.pay as { y: number }).y);
  });
});

describe('a round with many new boxes', () => {
  it('puts none on another and moves none that was placed', () => {
    const held: Positions = { n0: { x: 40, y: 50 } };

    const at = arrange({ nodes, edges, zones }, held);

    const spots = nodes.map((n) => at[n.id] as { x: number; y: number });
    const stacked = spots.flatMap((a, i) =>
      spots.slice(i + 1).filter((b) => Math.abs(a.x - b.x) < BOX.w && Math.abs(a.y - b.y) < BOX.h),
    );
    expect(stacked).toHaveLength(0);
    expect(at.n0).toEqual({ x: 40, y: 50 });
  });
});
