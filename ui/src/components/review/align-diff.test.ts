import { describe, expect, it } from 'vitest';
import { diffSync } from '../viewer/diff.ts';
import { alignedDiff, alignRows, joinZones, rowHashes } from './align-diff.ts';

const W = 64;

// A page of rows, each row a flat colour from its list (distinct text-like rows between white).
function page(rowsOf: number[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * rowsOf.length * 4);
  rowsOf.forEach((v, y) => {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      // A little texture so that rows with one value differ from each other by position.
      const n = (v + (x % 7) * 3) & 255;
      out[i] = out[i + 1] = out[i + 2] = v === 255 ? 255 : n;
      out[i + 3] = 255;
    }
  });
  return out;
}

// Rows 0..n-1 with a distinct look each; 255 is blank.
const base = Array.from({ length: 120 }, (_, i) => (i % 5 === 4 ? 255 : 20 + ((i * 11) % 200)));

describe('a difference that lines the rows up first', () => {
  it('lines up a page with a band inserted in the middle', () => {
    const band = Array.from({ length: 30 }, (_, i) => 90 + ((i * 13) % 60));
    const after = [...base.slice(0, 60), ...band, ...base.slice(60)];
    const map = alignRows(
      rowHashes(page(base), W, base.length),
      rowHashes(page(after), W, after.length),
    );
    // Rows under the band line up with their own rows, shifted by its height.
    expect(map[100]).toBe(70);
    expect(map[10]).toBe(10);
    expect(map.slice(60, 90).every((v) => v === -1)).toBe(true);
  });

  it('marks the band once and none of what moved down, where a plain compare marks it all', () => {
    const band = Array.from({ length: 30 }, (_, i) => 90 + ((i * 13) % 60));
    const after = [...base.slice(0, 60), ...band, ...base.slice(60)];
    const b = page(base);
    const a = page(after);
    const aligned = alignedDiff(b, base.length, a, after.length, W);
    expect(aligned.inserted).toEqual([{ y: 60, h: 30 }]);
    expect(aligned.changed).toBe(0);
    expect(aligned.zones).toHaveLength(1);
    expect(aligned.zones[0]).toMatchObject({ y: 60, w: W });
    // The same two captures, row against row, call everything under the band changed.
    const padded = new Uint8ClampedArray(a.length);
    padded.set(b);
    const plain = diffSync({ a: padded, b: a, w: W, h: after.length });
    expect(plain.changed).toBeGreaterThan(W * 40);
  });

  it('still finds a change in what lines up, and says the rows that went', () => {
    const edited = [...base];
    edited[20] = 5;
    const gone = [...edited.slice(0, 70), ...edited.slice(85)];
    const aligned = alignedDiff(page(base), base.length, page(gone), gone.length, W);
    expect(aligned.changed).toBeGreaterThan(0);
    expect(aligned.zones.some((z) => z.y <= 20 && z.y + z.h > 20)).toBe(true);
    // Fifteen rows went at row 70, give or take the blank row that stands beside the seam.
    expect(aligned.removed.some((r) => Math.abs(r.y - 70) <= 1 && r.h >= 14 && r.h <= 16)).toBe(
      true,
    );
  });

  it('compares a stretch that was redone in place, and calls a band only what came in excess', () => {
    // Twenty rows turned into twenty others (a header of another colour), and ten more came after them.
    const redone = Array.from({ length: 20 }, (_, i) => 225 + i);
    const extra = Array.from({ length: 10 }, (_, i) => 245 + i);
    const after = [...base.slice(0, 30), ...redone, ...extra, ...base.slice(50)];
    const aligned = alignedDiff(page(base), base.length, page(after), after.length, W);
    // The twenty are rows changed and compared as such; the ten are the band that came in.
    expect(aligned.changed).toBeGreaterThan(0);
    expect(aligned.inserted.reduce((s, b) => s + b.h, 0)).toBe(10);
    expect(aligned.zones.some((z) => z.y < 50 && z.y + z.h > 30)).toBe(true);
  });

  it('says nothing about the same page', () => {
    const aligned = alignedDiff(page(base), base.length, page(base), base.length, W);
    expect(aligned.changed).toBe(0);
    expect(aligned.zones).toEqual([]);
    expect(aligned.inserted).toEqual([]);
  });
});

describe('the places outlined', () => {
  it('joins what overlaps or stands near, and says gone only of a place where all went', () => {
    const zones = [
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 100, y: 100, w: 5, h: 5, gone: true as const },
      { x: 30, y: 0, w: 10, h: 10, gone: true as const },
      // Near the two only once they are joined to it: one place of the three.
      { x: 8, y: 14, w: 20, h: 10, gone: true as const },
    ];
    expect(joinZones(zones, 6)).toEqual([
      { x: 0, y: 0, w: 40, h: 24 },
      { x: 100, y: 100, w: 5, h: 5, gone: true },
    ]);
  });
});
