import { describe, expect, it } from 'vitest';
import { compareDiagrams, type DiagramDoc, readDiagramJson } from '../../../src/core/diagram.ts';
import { arrange, type Positions, zoneRects } from './layout.ts';
import { drawn } from './model.ts';

// An id is the agent's word: one that is also a name every object has must be a box like any other.

const IDS = ['constructor', '__proto__', 'toString', 'hasOwnProperty'];

const read = (): DiagramDoc => {
  const read = readDiagramJson(
    JSON.stringify({
      format: 1,
      zones: [{ id: '__proto__', label: 'Zone' }],
      nodes: IDS.map((id) => ({ id, label: id, zone: '__proto__' })),
      edges: IDS.slice(1).map((id) => ({ id, from: 'constructor', to: id })),
    }),
  );
  if (!read.ok) throw new Error(read.why);
  return read.doc;
};

const spots = (at: Positions) =>
  IDS.map((id) => (Object.hasOwn(at, id) ? typeof at[id]?.x : 'missing'));

describe('a diagram with ids that are names of every object', () => {
  it('compares them as boxes of their own', () => {
    expect(compareDiagrams(read(), read())).toEqual([]);
  });

  it.each([1.8, 0.5])('gives each box a place of its own (%s wide over tall)', (aspect) => {
    const view = drawn(read(), undefined, [], []);

    const at = arrange(view, {}, aspect);

    expect(spots(at)).toEqual(IDS.map(() => 'number'));
    expect(new Set(IDS.map((id) => `${at[id]?.x},${at[id]?.y}`)).size).toBe(IDS.length);
    expect(zoneRects(view.nodes, view.zones, at).get('__proto__')?.w).toBeGreaterThan(0);
  });

  it('keeps a place held for one and finds one for the others', () => {
    const view = drawn(read(), undefined, [], []);
    const held: Positions = Object.fromEntries([['__proto__', { x: 900, y: 900 }]]);

    const at = arrange(view, held);

    expect(spots(at)).toEqual(IDS.map(() => 'number'));
    expect(at['__proto__']).toEqual({ x: 900, y: 900 });
    expect(arrange(view, at)).toEqual(at);
  });
});
