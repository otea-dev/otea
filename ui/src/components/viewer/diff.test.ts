import { describe, expect, it } from 'vitest';
import { diffAsync, diffSync, NOISE, shareWord } from './diff.ts';

// A grey page of w x h with a block painted on it.
function page(w: number, h: number, paint: (x: number, y: number) => number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = paint(x, y);
      out[i] = out[i + 1] = out[i + 2] = v;
      out[i + 3] = 255;
    }
  return out;
}

const W = 160;
const H = 400;
const base = page(W, H, () => 200);

describe('what changed between two captures', () => {
  it('says nothing changed for the same pixels, and for noise below the threshold', () => {
    expect(diffSync({ a: base, b: base, w: W, h: H }).zones).toEqual([]);
    const noisy = page(W, H, (x, y) => 200 + ((x + y) % 2 ? NOISE : 0));
    const none = diffSync({ a: base, b: noisy, w: W, h: H });
    expect(none.changed).toBe(0);
    expect(none.zones).toEqual([]);
  });

  it('marks the changed pixels and gathers them in one zone around the change', () => {
    const edited = page(W, H, (x, y) => (x >= 40 && x < 100 && y >= 200 && y < 240 ? 20 : 200));
    const r = diffSync({ a: base, b: edited, w: W, h: H });
    expect(r.changed).toBe(60 * 40);
    expect(r.zones).toHaveLength(1);
    const [zone] = r.zones;
    expect(zone?.x).toBeLessThanOrEqual(40);
    expect(zone?.y).toBeLessThanOrEqual(200);
    expect((zone?.x ?? 0) + (zone?.w ?? 0)).toBeGreaterThanOrEqual(100);
    expect((zone?.y ?? 0) + (zone?.h ?? 0)).toBeGreaterThanOrEqual(240);
    // A marked pixel is opaque enough to see, an unchanged one is clear.
    const inside = (205 * W + 60) * 4;
    expect(r.marks[inside + 3]).toBeGreaterThan(100);
    expect(r.marks[3]).toBe(0);
  });

  // Differences no zone holds are told apart from none at all.
  it('says it left differences out when some pixel differs outside every zone', async () => {
    const dot = (x: number, y: number) => x === 100 && y === 300;
    const block = (x: number, y: number) => x >= 40 && x < 100 && y >= 40 && y < 80;
    const of = (paint: (x: number, y: number) => number) =>
      diffSync({ a: base, b: page(W, H, paint), w: W, h: H });
    expect(of(() => 200).faint).toBe(false);
    // Under the noise level.
    expect(of((x, y) => (dot(x, y) ? 200 + NOISE : 200)).faint).toBe(true);
    // Above it, too few to make a zone.
    expect(of((x, y) => (dot(x, y) ? 20 : 200)).faint).toBe(true);
    expect(of((x, y) => (block(x, y) ? 20 : 200)).faint).toBe(false);
    // Under the noise level, inside a zone and outside every one.
    expect(of((x, y) => (block(x, y) ? 20 : x === 41 && y === 90 ? 204 : 200)).faint).toBe(false);
    const beside = (x: number, y: number) => (block(x, y) ? 20 : dot(x, y) ? 204 : 200);
    expect(of(beside).faint).toBe(true);
    const sliced = await diffAsync(
      { a: base, b: page(W, H, beside), w: W, h: H },
      { cancelled: false },
      5000,
    );
    expect(sliced?.faint).toBe(true);
  });

  it('lists two apart changes as two zones, top to bottom', () => {
    const edited = page(W, H, (x, y) =>
      (x < 30 && y >= 300 && y < 330) || (x >= 100 && y >= 20 && y < 50) ? 0 : 200,
    );
    const { zones } = diffSync({ a: base, b: edited, w: W, h: H });
    expect(zones).toHaveLength(2);
    expect(zones[0]?.y).toBeLessThan(zones[1]?.y ?? 0);
  });

  it('gives the same answer in slices, and stops when cancelled', async () => {
    const edited = page(W, H, (_x, y) => (y >= 100 && y < 130 ? 0 : 200));
    const whole = diffSync({ a: base, b: edited, w: W, h: H });
    const sliced = await diffAsync({ a: base, b: edited, w: W, h: H }, { cancelled: false }, 5000);
    expect(sliced?.changed).toBe(whole.changed);
    expect(sliced?.zones).toEqual(whole.zones);
    expect(await diffAsync({ a: base, b: edited, w: W, h: H }, { cancelled: true })).toBeNull();
  });

  it('says how much changed without rounding it to nothing', () => {
    expect(shareWord(0, 1000, '.')).toBe('0');
    expect(shareWord(1, 100000, '.')).toBe('<0.1');
    expect(shareWord(32, 1000, ',')).toBe('3,2');
    expect(shareWord(500, 1000, '.')).toBe('50');
  });
});
