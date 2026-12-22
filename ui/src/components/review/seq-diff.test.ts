import { describe, expect, it } from 'vitest';
import { diffSeq, type SeqOp } from './seq-diff.ts';

const rebuild = (ops: SeqOp[], a: string[], b: string[]) => ({
  a: ops.filter((o) => o.op !== 'ins').map((o) => a[o.a]),
  b: ops.filter((o) => o.op !== 'del').map((o) => b[o.b]),
});
const changed = (ops: SeqOp[]) => ops.filter((o) => o.op !== 'same').length;

describe('two sequences', () => {
  it('finds the smallest edit and gives both sides back', () => {
    const a = ['a', 'b', 'c', 'd', 'e'];
    const b = ['a', 'c', 'd', 'x', 'e'];
    const ops = diffSeq(a, b);
    expect(rebuild(ops, a, b)).toEqual({ a, b });
    expect(changed(ops)).toBe(2);
  });

  it('puts what went before what came at one place', () => {
    expect(diffSeq(['a', 'b', 'c'], ['a', 'z', 'c']).map((o) => o.op)).toEqual([
      'same',
      'del',
      'ins',
      'same',
    ]);
  });

  it('reads two long files without a table of one by the other', () => {
    const a = Array.from({ length: 60_000 }, (_, i) => `line ${i}`);
    const b = [...a];
    b[10] = 'edited early';
    b.splice(30_000, 3);
    b.splice(50_000, 0, 'new one', 'new two');
    const ops = diffSeq(a, b);
    expect(rebuild(ops, a, b)).toEqual({ a, b });
    expect(changed(ops)).toBe(7);
  });

  it('gives up on two sequences with nothing in common as one replaced by the other', () => {
    // Repeated lines, so no line anchors the two: the bounded search must still end and be whole.
    const a = Array.from({ length: 20_000 }, (_, i) => (i % 2 ? 'x' : 'y'));
    const b = Array.from({ length: 20_000 }, (_, i) => (i % 3 ? 'p' : 'q'));
    const ops = diffSeq(a, b);
    expect(rebuild(ops, a, b)).toEqual({ a, b });
  });
});
