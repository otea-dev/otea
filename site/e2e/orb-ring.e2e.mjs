// The ring of the orb must not spin faster the longer the page has been open.
//
// The orb loop's clock only grows. In orb-draw.ts the ring's spin in its plane used to be written as
// `t * TAU / 23 * (1 - LG)`, with t the clock and LG how far the ring is gathered into the logo. While
// the ring gathers or lets go (every 14.2 s) LG moves, and the product swings the ring by t * 0.27 rad:
// 25 rad/s after two minutes. The spin has to be the rate integrated over time instead (0.27 rad/s
// while free, none while the logo forms), whatever the clock says: `ringSpin` in orb-draw.ts accumulates it in
// the mark, one frame at a time.
//
// This runs the real drawMark with a recording context, in Node (which strips the types). The angle the
// ring is rotated by (`az`) is read from the trigonometry drawMark asks for: the strand's first point
// is rot([cos f, sin f, 0], ax, ay, az) at f = 0, and rot() takes cos and sin of ax, ay and az in
// that order. If the drawing is restructured so that order is gone, the test says so instead of passing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawMark } from '../../ui/src/orb/orb-draw.ts';
import { TARGET } from '../../ui/src/orb/orb-state.ts';

const TAU = Math.PI * 2;
const MAX_RAD_PER_S = 0.3;

// A context that accepts every call and every property the drawing uses.
function recordingContext() {
  const gradient = { addColorStop() {} };
  return new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'createRadialGradient' || key === 'createLinearGradient'
          ? () => gradient
          : () => {},
      set: () => true,
    },
  );
}

// A mark as the loop keeps it: one object for the whole run, because the ring's spin is accumulated frame by frame
// in the mark (`ringSpin`, orb-draw.ts) and not read off the clock. A test that made a fresh mark for each frame
// would see no history and always read a turn of zero.
const newMark = () => ({ ctx: recordingContext(), size: 300, small: true });

// The ring's angle az, as drawMark rotates it, at clock t and logo phase real.
function ringAngle(mark, t, real) {
  const { sin, cos } = Math;
  const calls = [];
  Math.sin = (x) => {
    calls.push(['sin', x]);
    return sin(x);
  };
  Math.cos = (x) => {
    calls.push(['cos', x]);
    return cos(x);
  };
  try {
    const palette = {
      v: [178, 150, 255],
      b: [120, 150, 255],
      core: [244, 238, 255],
      grey: [120, 126, 140],
      light: false,
    };
    drawMark(mark, t, real, { ...TARGET.listening }, palette);
  } finally {
    Math.sin = sin;
    Math.cos = cos;
  }
  // the first strand's first point: cos 0, sin 0, then rot's cos/sin of ax, ay and az
  for (let k = 0; k + 7 < calls.length; k++) {
    const run = calls.slice(k, k + 8);
    const shape = run.map(([name]) => name).join();
    const pairs = [0, 2, 4, 6].every((i) => run[i][1] === run[i + 1][1]);
    if (shape === 'cos,sin,cos,sin,cos,sin,cos,sin' && pairs && run[0][1] === 0) return run[6][1];
  }
  throw new Error(
    'drawMark no longer rotates the ring through rot(cos f, sin f, ax, ay, az): update this test',
  );
}

test('the ring spins at most 0.3 rad/s at clock 120 s, through a whole 14.2 s cycle', () => {
  const dt = 1 / 60;
  const clock0 = 120;
  let worst = { rate: 0, real: 0 };
  const mark = newMark();
  let prev = ringAngle(mark, clock0, 0);
  for (let i = 1; i <= Math.round(14.2 / dt); i++) {
    const real = i * dt;
    const az = ringAngle(mark, clock0 + real, real);
    const rate = Math.abs(az - prev) / dt;
    if (rate > worst.rate) worst = { rate, real };
    prev = az;
  }
  assert.ok(
    worst.rate <= MAX_RAD_PER_S,
    `the ring turned at ${worst.rate.toFixed(2)} rad/s (${(worst.rate / TAU).toFixed(1)} turns/s) ${worst.real.toFixed(1)} s into the logo's cycle, at clock ${clock0} s; at most ${MAX_RAD_PER_S} rad/s is allowed`,
  );
});

test('while the ring is free it still turns once in 23 s (so the reading above is the spin)', () => {
  const dt = 1 / 60;
  for (const clock0 of [5, 120]) {
    const mark = newMark();
    const first = ringAngle(mark, clock0, 1);
    const rate = (ringAngle(mark, clock0 + dt, 1 + dt) - first) / dt;
    assert.ok(
      Math.abs(rate - TAU / 23) < 0.01,
      `at clock ${clock0} s the ring turned at ${rate.toFixed(3)} rad/s`,
    );
  }
});
