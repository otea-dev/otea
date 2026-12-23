import { describe, expect, it } from 'vitest';
import {
  GIF_BUDGET,
  GIF_FILE_LIMIT,
  gifPlan,
  gifTiming,
  gifTrack,
  stepTime,
  videoTrack,
} from './video-math.ts';

// A GIF of `delays` (hundredths of a second), 4×2, with no pixels worth decoding: only its blocks.
function gif(delays: number[], width = 4, height = 2): Uint8Array {
  const out = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width, 0, height, 0, 0x00, 0, 0];
  for (const delay of delays) {
    out.push(0x21, 0xf9, 4, 0, delay & 0xff, delay >> 8, 0, 0);
    out.push(0x2c, 0, 0, 0, 0, width, 0, height, 0, 0x00);
    out.push(2, 2, 0x44, 0x01, 0);
  }
  out.push(0x3b);
  return new Uint8Array(out);
}

describe('the frames of a recording', () => {
  const at25 = videoTrack(2, 25, 50);

  it('counts frames at the rate read from the file, never at a fixed 30', () => {
    expect(at25.count).toBe(50);
    expect(at25.frameAt(1)).toBe(25);
    expect(videoTrack(2, 24).frameAt(1)).toBe(24);
    expect(videoTrack(2, 29.97).frameAt(1)).toBe(29);
  });

  it('steps exactly one frame and lands in its middle, so the player shows that frame', () => {
    let t = 0;
    for (let n = 1; n < 50; n++) {
      t = stepTime(at25, t, 1);
      expect(at25.frameAt(t)).toBe(n);
    }
    expect(at25.frameAt(stepTime(at25, t, 1))).toBe(49);
    expect(at25.frameAt(stepTime(at25, t, -10))).toBe(39);
    expect(at25.frameAt(stepTime(at25, 0, -1))).toBe(0);
  });

  it('keeps the last frame past the end: two rounds on one clock', () => {
    expect(at25.frameAt(5)).toBe(49);
  });

  it('says no frame number when the rate is unknown, and steps a tenth of a second', () => {
    const track = videoTrack(2, undefined);
    expect(track.count).toBeUndefined();
    expect(track.frameAt(1)).toBeUndefined();
    expect(stepTime(track, 1, 1)).toBeCloseTo(1.1);
    expect(stepTime(track, 1.95, 1)).toBeLessThan(2);
  });
});

describe('a GIF', () => {
  it('reads each frame delay from its blocks, a delay under 2 hundredths being 10', () => {
    const read = gifTiming(gif([20, 50, 0]));
    expect(read).toMatchObject({ width: 4, height: 2 });
    expect(read?.delays).toEqual([0.2, 0.5, 0.1]);
    expect(gifTiming(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('finds the frame of a moment by the delays, not by an average rate', () => {
    const track = gifTrack([0.2, 0.5, 0.1]);
    expect(track.count).toBe(3);
    expect(track.duration).toBeCloseTo(0.8);
    expect(track.frameAt(0.19)).toBe(0);
    expect(track.frameAt(0.21)).toBe(1);
    expect(track.frameAt(0.69)).toBe(1);
    expect(track.frameAt(0.71)).toBe(2);
    expect(track.frameAt(stepTime(track, 0.21, 1))).toBe(2);
    expect(track.frameAt(stepTime(track, 0.21, -1))).toBe(0);
  });

  it('is decoded only within the memory limit', () => {
    const small = { width: 320, height: 240, frames: 60, size: 90_000 };
    expect(gifPlan(small, false)).toBe('decode');
    // 1920×1080×4×60 ≈ 475 MB.
    expect(gifPlan({ ...small, width: 1920, height: 1080 }, false)).toBe('too-big');
    const phoneOnly = { width: 640, height: 480, frames: 80, size: 1000 };
    expect(640 * 480 * 4 * 80).toBeGreaterThan(GIF_BUDGET.phone);
    expect(gifPlan(phoneOnly, true)).toBe('too-big');
    expect(gifPlan(phoneOnly, false)).toBe('decode');
    expect(gifPlan({ ...small, size: GIF_FILE_LIMIT + 1 }, false)).toBe('too-big');
  });
});
