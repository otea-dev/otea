// The light under a real wheel: uneven bursts that run out with inertia, in bursts of a frame or two, down the page and up again at 1440.
// The tests of light-frames.e2e.mjs steady the reader (small steps, one decay); the faults here showed only with a wheel like this one:
//  - a node's glow that flips between lit and not, many times in a moment, while the light stands on the node of a block that holds
//    (the plan said «on the node» and the pen, that lags the scroll, said «not yet drawn there»);
//  - a light that rests as two (one on each lane, in shares of the scroll) after the reader has stopped; a change of lane is a short
//    handover in time, which completes by itself;
//  - a light that runs a long way in a frame (the loop's bar), many times what the scroll moved.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launch } from './browser.mjs';
import { useSite } from './scene-kit.mjs';
import { twice } from './twice.mjs';

const site = useSite();

const FLICK = 420; // px of a flick, the wheel's own sum
const K = 0.93; // each wheel step is this share of the one before: it runs out
const GAP = 250; // the reader's pause between flicks (every fifth is a rest, to look at the page)
const REST = 1300;
const FLIP_WINDOW = 400; // ms in which a glow may go from lit to out and back at most FLIP_MAX times
const FLIP_MAX = 2;
const GLOW_SWING = 120; // ms a glow takes at the least to go from lit to out, or back
const STAY_PX = 90; // px of scroll the last item of the story has the light for (the close takes over after it)
const STAY_MS = 1000; // and ms, at a slow pace
const SPLIT_MS = 320; // two lights on the one place for no longer than a handover takes
const STEP_MS = 18; // the most of a late frame the light takes as its time (a handover's step, light.ts)
const REST_MS = 500; // the page has not moved for this long: the reader is at rest (the light settles in 150 ms, and a handover takes 190)
const NOTCH = 35; // a wheel's click, the reader stopping after each one where the page changes lanes (the first screens)
const BEYOND = 45; // px a light moves in a 60 Hz frame beyond what the scroll moved
const SLACK = 12; // (the wheel comes in bursts of a frame or two)

// (a screen that refreshes faster than 60 Hz, as many do: the light's pace is in px a second, not px a frame)
const FAST_SCREEN = ['--disable-frame-rate-limit'];

test(
  'under a real wheel the glow does not flicker, the light rests whole and does not run',
  {
    timeout: 2 * 280000 * Math.max(1, Number(process.env.LIGHT_CPU) || 1),
  },
  (t) => twice(t, () => wheel(t)),
);

async function wheel(t) {
  const browser = await launch({ args: FAST_SCREEN });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    locale: 'es-ES',
  });
  const page = await context.newPage();
  // (a slow machine, to check the test on: LIGHT_CPU=4 runs the page with the CPU four times slower)
  if (process.env.LIGHT_CPU) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.LIGHT_CPU) });
  }
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(site.server.url);
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  await page.waitForFunction(() => typeof window.__light === 'function' && window.__light(), null, {
    timeout: 15000,
  });
  await page.waitForTimeout(6500);
  const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  await page.evaluate(() => {
    const frames = [];
    window.__wheel = { frames, stop: false };
    const read = () => {
      if (window.__wheel.stop) return;
      const lights = [];
      for (const e of document.querySelectorAll('.spine-top .lt')) {
        const m = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(e.style.transform);
        lights.push({
          id: e.classList.contains('lt2') ? 'fork' : e.classList.contains('lt3') ? 'ghost' : 'main',
          op: e.style.visibility === 'visible' ? Number.parseFloat(e.style.opacity || '0') : 0,
          seen: (() => {
            const r = e.querySelector('.lt-core').getBoundingClientRect();
            return r.bottom > 0 && r.top < innerHeight;
          })(),
          x: m ? Number.parseFloat(m[1]) : 0,
          y: m ? Number.parseFloat(m[2]) : 0,
        });
      }
      const lit = {};
      for (const e of document.querySelectorAll('.sn[data-node]')) {
        const v = Number.parseFloat(e.style.getPropertyValue('--lit')) || 0;
        if (v > 0) lit[`${e.dataset.node}#${e.dataset.face ?? ''}`] = v;
      }
      frames.push({
        // The clock the light moves by: the light is drawn in the scroll's own event, with performance.now(), and a late frame
        // of it moves it by no more than a capped step. The frame's own `now` is the screen's refresh, which on a slow machine
        // is not when this was read: two samples 17 ms of it apart may be 90 ms of real time apart, with the light's frames
        // between. So the time between two samples is the time that really passed (`now` is not used).
        t: performance.now(),
        sy: scrollY,
        lights,
        lit,
        state: document.querySelector('[data-close]')?.dataset.state,
        mix: lights.some((l) => l.id === 'ghost' && l.op > 0.05)
          ? window.__light().drawn.mix
          : null,
      });
      requestAnimationFrame(read);
    };
    requestAnimationFrame(read);
  });
  await page.mouse.move(1434, 450);
  let n = 0;
  async function read(direction) {
    for (let guard = 0; guard < 80; guard++) {
      const sy = await page.evaluate(() => scrollY);
      if (direction > 0 ? sy >= max - 2 : sy <= 2) break;
      let v = FLICK * (1 - K);
      while (v > 0.8) {
        await page.mouse.wheel(0, direction * v);
        await page.waitForTimeout(16);
        v *= K;
      }
      await page.waitForTimeout(++n % 5 === 0 ? REST : GAP);
    }
    await page.waitForTimeout(1200);
  }
  await read(1);
  await page.waitForTimeout(9000); // (the close plays)
  await read(-1);
  // and the first screens click by click, to stop wherever the light changes lane
  for (let guard = 0; guard < 90; guard++) {
    if ((await page.evaluate(() => scrollY)) > 2300) break;
    await page.mouse.wheel(0, NOTCH);
    await page.waitForTimeout(520);
  }
  const frames = await page.evaluate(() => {
    window.__wheel.stop = true;
    return window.__wheel.frames;
  });
  assert.ok(frames.length > 1000, `frames were recorded (${frames.length})`);
  const fails = [];
  // (one fault of a kind for each screen of the page, not one for every frame it lasts)
  const said = new Set();
  const fault = (text) => {
    const key =
      text.replace(/\d+(\.\d+)?/g, '#') + Math.round(Number(/scroll (\d+)/.exec(text)?.[1]) / 600);
    if (said.has(key)) return;
    said.add(key);
    fails.push(text);
  };

  // ── 1. a glow does not flip: it goes from lit (over 0.8) to out (under 0.2) and back no more than FLIP_MAX times in FLIP_WINDOW ms ──
  const crossings = new Map();
  const prev = new Map();
  for (const f of frames) {
    const keys = new Set([...Object.keys(f.lit), ...prev.keys()]);
    for (const k of keys) {
      const v = f.lit[k] ?? 0;
      const was = prev.get(k);
      const hi = v > 0.8 ? true : v < 0.2 ? false : was;
      if (hi === undefined) continue;
      if (was !== undefined && was !== hi) {
        const list = crossings.get(k) ?? [];
        list.push({
          t: f.t,
          sy: f.sy,
          lit: f.lit[k],
          lights: f.lights.map((l) => [l.id, +l.op.toFixed(2), Math.round(l.x), Math.round(l.y)]),
        });
        crossings.set(k, list);
      }
      prev.set(k, hi);
    }
  }
  for (const [k, list] of crossings)
    for (let i = 0; i + FLIP_MAX < list.length; i++)
      if (list[i + FLIP_MAX].t - list[i].t < FLIP_WINDOW) {
        fault(
          `the glow of ${k} flips ${FLIP_MAX + 1} times in ${(list[i + FLIP_MAX].t - list[i].t).toFixed(0)} ms (scroll ${list[i].sy.toFixed(0)}: ${list
            .slice(i, i + FLIP_MAX + 1)
            .map((c) => `${c.lit?.toFixed(2)} ${JSON.stringify(c.lights)}`)
            .join(' > ')})`,
        );
        break;
      }

  // ── 2. a lane change is a handover in time: two lights where there is one are there for a moment only, and at rest there is one ──
  let split = null;
  let still = 0; // ms the page has not moved, in the light's time (what a late frame gives the light is STEP_MS at most)
  for (let i = 1; i < frames.length; i++) {
    const f = frames[i];
    if (Math.abs(f.sy - frames[i - 1].sy) > 0.01) still = 0;
    else still += Math.min(f.t - frames[i - 1].t, STEP_MS);
    if (f.state === 'playing') {
      split = null;
      continue;
    }
    const m = f.lights.find((l) => l.id === 'main')?.op ?? 0;
    const g = f.lights.find((l) => l.id === 'ghost')?.op ?? 0;
    if (m > 0.1 && g > 0.1) {
      // (a handover runs in the light's own time, which after a late frame is a step of 18 ms at most: a late frame is no longer
      // for it, so the time is counted as the light counts it)
      split = (split ?? 0) + Math.min(f.t - frames[i - 1].t, STEP_MS);
      if (split > SPLIT_MS) {
        fault(`two lights share one place for ${split.toFixed(0)} ms (scroll ${f.sy.toFixed(0)})`);
        split = null;
      }
    } else split = null;
    if (still > REST_MS && g > 0.05 && m > 0.05)
      fault(
        `at rest there are two lights (scroll ${f.sy.toFixed(0)}: ${m.toFixed(2)} and ${g.toFixed(2)}; mix ${JSON.stringify(f.mix)}; ${still.toFixed(0)} ms after the page stopped)`,
      );
  }

  // ── 5. a light does not run: in the time of a frame at 60 Hz it moves BEYOND px at most more than the scroll did (a frame of the
  // screen is shorter than that on a fast one, and the light's pace is the same) ──
  const FRAME = 16.667;
  for (const id of ['main', 'fork', 'ghost']) {
    const seen = frames
      .map((f) => ({ t: f.t, sy: f.sy, l: f.lights.find((x) => x.id === id) }))
      .filter((f) => f.l && f.l.op > 0.25 && f.l.seen); // (a light that is off the screen, or all but out, is not seen to move)
    let j = 0;
    for (let i = 1; i < seen.length; i++) {
      while (j < i - 1 && seen[j + 1].t <= seen[i].t - FRAME) j++;
      const ref = seen[j];
      const span = seen[i].t - ref.t;
      if (span < FRAME * 0.9 || span > FRAME * 3) continue; // (a light that was not there in between is not followed)
      const d = Math.hypot(seen[i].l.x - ref.l.x, seen[i].l.y - ref.l.y);
      // (the scroll comes in bursts of a frame or two: what it moved over the last three frames of 60 Hz is what the light may follow)
      let k = i;
      while (k > 0 && seen[i].t - seen[k].t < FRAME * 3) k--;
      let burst = 0;
      for (let m = k + 1; m <= i; m++)
        burst = Math.max(burst, Math.abs(seen[m].sy - seen[m - 1].sy));
      const scrolled = Math.max(Math.abs(seen[i].sy - ref.sy), burst);
      if (d > ((BEYOND + SLACK) * span) / FRAME + scrolled)
        fault(
          `the ${id} light runs ${d.toFixed(0)} px in ${span.toFixed(0)} ms while the scroll moved ${scrolled.toFixed(0)} (scroll ${seen[i].sy.toFixed(0)}; from ${ref.l.x},${ref.l.y} op ${ref.l.op.toFixed(2)} to ${seen[i].l.x},${seen[i].l.y} op ${seen[i].l.op.toFixed(2)}; ${seen
            .slice(Math.max(0, i - 8), i + 1)
            .map(
              (q) =>
                `${(q.t - ref.t).toFixed(0)}:${q.sy.toFixed(0)}:${Math.round(q.l.x)},${Math.round(q.l.y)}`,
            )
            .join(' ')})`,
        );
    }
  }
  // ── a glow comes and goes in time: from lit to out (or back) is never less than GLOW_SWING ms, whoever takes the light away ──
  const swing = new Map(); // for each node: whether it was last lit or out, and when it last was
  let before = frames[0].t;
  for (const f of frames) {
    for (const k of new Set([...Object.keys(f.lit), ...swing.keys()])) {
      const v = f.lit[k] ?? 0;
      // (a node not yet in is out, since the frame before the one it is first seen in)
      if (!swing.has(k)) swing.set(k, { kind: 'out', t: before });
      const was = swing.get(k);
      if (v >= 0.9) {
        if (was?.kind === 'out' && f.t - was.t < GLOW_SWING)
          fault(
            `the glow of ${k} comes in in ${(f.t - was.t).toFixed(0)} ms (scroll ${f.sy.toFixed(0)})`,
          );
        swing.set(k, { kind: 'lit', t: f.t });
      } else if (v <= 0.1) {
        if (was?.kind === 'lit' && f.t - was.t < GLOW_SWING)
          fault(
            `the glow of ${k} goes out in ${(f.t - was.t).toFixed(0)} ms (scroll ${f.sy.toFixed(0)})`,
          );
        swing.set(k, { kind: 'out', t: f.t });
      }
    }
    before = f.t;
  }
  // ── the last item of the story stays under the light for as long as the page lets it (the close takes over at the foot): 90 px ──
  {
    const run = frames.filter((f) => (f.lit['story-yours#'] ?? 0) > 0.5 && f.state !== 'done');
    const first = run[0];
    const upTo = frames.findIndex((f) => f.t > (first?.t ?? 0) && f.state === 'playing');
    const held = run.filter((f) => upTo < 0 || f.t <= frames[upTo].t);
    const extent = held.length
      ? Math.max(...held.map((f) => f.sy)) - Math.min(...held.map((f) => f.sy))
      : 0;
    if (extent < STAY_PX)
      fault(
        `the last item of the story has the light for ${extent.toFixed(0)} px of scroll (scroll ${(first?.sy ?? 0).toFixed(0)})`,
      );
  }
  // ...and for a second, at a reader's slow pace (a new page: the close plays once)
  {
    const slow = await context.newPage();
    await slow.goto(site.server.url);
    await slow.waitForSelector('#stage');
    await slow.keyboard.press('Escape');
    await slow.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    await slow.waitForFunction(
      () => typeof window.__light === 'function' && window.__light(),
      null,
      { timeout: 15000 },
    );
    await slow.waitForTimeout(6500);
    const tIn = await slow.evaluate(
      () => window.__light().lights[0].keys.find((k) => k.id === 'story-yours').tIn,
    );
    const end = await slow.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    await slow.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), tIn - 300);
    await slow.waitForTimeout(2500);
    await slow.evaluate(() => {
      const rec = { rows: [], stop: false };
      window.__slow = rec;
      const read = (now) => {
        if (rec.stop) return;
        const e = document.querySelector('.sn[data-node="story-yours"]');
        rec.rows.push({
          t: now,
          sy: scrollY,
          v: Number.parseFloat(e?.style.getPropertyValue('--lit')) || 0,
          state: document.querySelector('[data-close]')?.dataset.state,
        });
        requestAnimationFrame(read);
      };
      requestAnimationFrame(read);
    });
    await slow.mouse.move(1434, 450);
    for (let guard = 0; guard < 120; guard++) {
      if ((await slow.evaluate(() => scrollY)) >= end - 2) break;
      await slow.mouse.wheel(0, 12);
      await slow.waitForTimeout(100);
    }
    await slow.waitForTimeout(1500);
    const rows = await slow.evaluate(() => {
      window.__slow.stop = true;
      return window.__slow.rows;
    });
    const held = rows.filter((r) => r.v > 0.3 && r.state !== 'playing' && r.state !== 'done');
    const ms = held.length ? held.at(-1).t - held[0].t : 0;
    const px = held.length ? held.at(-1).sy - held[0].sy : 0;
    if (ms < STAY_MS || px < STAY_PX)
      fault(
        `at a slow pace the last item of the story has the light for ${ms.toFixed(0)} ms and ${px.toFixed(0)} px (scroll ${(held[0]?.sy ?? 0).toFixed(0)})`,
      );
  }
  const shown = [
    ...new Set(fails.map((x) => x.replace(/\(scroll [\d.]+/, '').replace(/\d+/g, '#'))),
  ];
  assert.deepEqual(fails.slice(0, 12), [], `${fails.length} faults of ${shown.length} kinds`);
  assert.deepEqual(problems, []);
}
