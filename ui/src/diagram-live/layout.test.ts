import { describe, expect, it } from 'vitest';
import { arrange, BOX, type Positions } from './layout.ts';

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
