// The lanes' geometry (src/scripts/spine/lanes.ts, pure): each lane is ONE path from the conversation's top to the end
// of the route, its bends are concentric, it never turns back up, and every straight run lies on the device's pixel
// grid at the page's own DPR. These are the things a seam, a doubled stroke or a blurred hairline would break.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildLanes, gridFor } from '../src/scripts/spine/lanes.ts';

const CASES = [
  { name: 'desktop 1440', conv: [1014.3, 1038.3], margin: [24, 48], pass: 790.7 },
  { name: 'tablet 768', conv: [330.6, 354.6], margin: [20, 38], pass: 640.2 },
  { name: 'phone 390', conv: [60.5, 84.5], margin: [14, 28], pass: 1730.9 },
];
const DPRS = [1, 1.25, 1.5, 2, 3];

const build = (c, dpr, extra = {}) =>
  buildLanes({
    grid: gridFor(dpr, 0, 79.6),
    conv: { xa: c.conv[0], xb: c.conv[1], top: 120.4, bottom: c.pass - 20 },
    pass: c.pass,
    margin: { xa: c.margin[0], xb: c.margin[1] },
    fuse: { y: 5000.3, bend: 56 },
    end: { y: 6100.2 },
    ...extra,
  });

// the points of a trace as a list, by walking its length
const walk = (t, step = 1) => {
  const pts = [];
  for (let s = 0; s <= t.len; s += step) pts.push(t.at(s));
  return pts;
};
// the straight runs of a path's `d`: V and H commands
const runs = (d) => {
  const out = { xs: [], ys: [] };
  for (const m of d.matchAll(/([MVHLAC])([^MVHLAC]*)/g)) {
    const n = m[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (m[1] === 'M') {
      out.xs.push(n[0]);
      out.ys.push(n[1]);
    } else if (m[1] === 'V') out.ys.push(n[0]);
    else if (m[1] === 'H') out.xs.push(n[0]);
  }
  return out;
};

describe('the lanes are one line each', () => {
  for (const c of CASES) {
    test(`${c.name}: one path per lane, which never turns back up`, () => {
      const L = build(c, 2);
      for (const t of [L.ag, L.you]) {
        assert.equal((t.d.match(/M/g) ?? []).length, 1, 'a single moveto: no second piece');
        let y = Number.NEGATIVE_INFINITY;
        for (const p of walk(t, 2)) {
          assert.ok(p.y >= y - 0.01, `the line goes up at y ${p.y} (was ${y})`);
          y = p.y;
        }
      }
      // from the conversation's top to the end of the route
      assert.equal(L.ag.at(0).y, 120.4);
      assert.ok(
        Math.abs(L.ag.at(L.ag.len).y - 6100.2) < 0.5,
        'the agents lane (the trunk) runs to the end',
      );
    });

    test(`${c.name}: no corner at a join of two pieces (the direction is continuous)`, () => {
      const L = build(c, 2);
      for (const t of [L.ag, L.you]) {
        const dir = (s) => {
          const a = t.at(s - 0.5);
          const b = t.at(s + 0.5);
          return Math.atan2(b.y - a.y, b.x - a.x);
        };
        // the joins of the pieces drawn one after another: the bridge's start, the run, the second bend, the margin
        for (const name of ['bridge', 'run', 'bend2', 'margin', 'fuse']) {
          const s = t.marks.get(name);
          if (s === undefined) continue;
          let d = Math.abs(dir(s - 1) - dir(s + 1));
          d = Math.min(d, 2 * Math.PI - d);
          // a 24 px bend of 90 degrees turns 0.1 rad per 2 px at most; a corner would be a jump
          assert.ok(d < 0.2, `a corner at ${name} (${d.toFixed(3)} rad)`);
        }
      }
    });
  }

  test('the bridge: the bends are concentric and the lanes keep their distance', () => {
    const c = CASES[0];
    const L = build(c, 2);
    const s = L.xb - L.xa;
    // the lanes are `s` apart in the margin; in the bridge the inner lane is always `s` from the outer one
    const mark = (t, n) => t.marks.get(n);
    // along the horizontal run the lanes are s apart
    const mid = (t) => t.at((mark(t, 'run') + mark(t, 'bend2')) / 2);
    const yRunAg = mid(L.ag).y;
    const yRunYou = mid(L.you).y;
    assert.ok(
      Math.abs(yRunYou - yRunAg - s) < 0.01,
      `the runs are ${yRunYou - yRunAg} apart, not ${s}`,
    );
    // every point of the outer lane's bends is `s` from the inner lane (nearest point)
    const inner = walk(L.ag, 0.5);
    for (const [from, to] of [
      ['bridge', 'run'],
      ['bend2', 'margin'],
    ]) {
      for (let k = mark(L.you, from) + 1; k < mark(L.you, to) - 1; k += 4) {
        const p = L.you.at(k);
        const nearest = Math.min(...inner.map((q) => Math.hypot(q.x - p.x, q.y - p.y)));
        assert.ok(
          Math.abs(nearest - s) < 0.6,
          `at ${from} the lanes are ${nearest.toFixed(2)} apart, not ${s}`,
        );
      }
    }
  });

  for (const dpr of DPRS) {
    for (const c of CASES) {
      test(`${c.name} at DPR ${dpr}: every straight run is on the pixel grid`, () => {
        const g = gridFor(dpr, 0, 79.6);
        const L = build(c, dpr);
        const on = (v, o) => {
          const d = (v + o) * dpr - (g.w % 2 ? 0.5 : 0);
          return Math.abs(d - Math.round(d)) < 0.02;
        };
        for (const t of [L.ag, L.you]) {
          // where the line starts (a vertical run's x) and the horizontal run's height
          assert.ok(on(runs(t.d).xs[0], 0), `the conversation's lane x is off the grid at ${dpr}`);
          const y = t.at(t.marks.get('run')).y;
          assert.ok(on(y, 79.6), `the horizontal run's y ${y} is off the grid at ${dpr}`);
        }
        for (const x of [L.xa, L.xb, L.xm])
          assert.ok(on(x, 0), `the margin's x ${x} is off the grid at ${dpr}`);
        // and the stroke is a whole number of device pixels
        assert.equal(g.w, Math.max(1, Math.round(dpr)));
        assert.ok(Math.abs(g.width * dpr - g.w) < 1e-9);
      });
    }
  }

  test('the route ends on the trunk at its last node, where the close of the page goes on from', () => {
    const L = build(CASES[0], 2, {
      fuse: { y: 5000.3, bend: 56 },
      end: { y: 6100.2 },
    });
    const end = L.ag.at(L.ag.len);
    assert.ok(Math.abs(end.x - L.xm) < 0.5, 'on the trunk');
    assert.ok(Math.abs(end.y - 6100.2) < 0.5, 'at the last node');
  });
});
