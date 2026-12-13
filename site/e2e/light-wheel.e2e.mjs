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

const site = useSite();

const FLICK = 420; // px of a flick, the wheel's own sum
const K = 0.93; // each wheel step is this share of the one before: it runs out
const GAP = 250; // the reader's pause between flicks (every fifth is a rest, to look at the page)
const REST = 1300;
const FLIP_WINDOW = 400; // ms in which a glow may cross half at most FLIP_MAX times
const FLIP_MAX = 2;
const SPLIT_MS = 320; // two lights on the one place for no longer than a handover takes
const REST_MS = 350; // the page has not moved for this long: the reader is at rest
const NOTCH = 35; // a wheel's click, the reader stopping after each one where the page changes lanes (the first screens)
const BEYOND = 45; // px a light moves in a 60 Hz frame beyond what the scroll moved
const SLACK = 12; // (the wheel comes in bursts of a frame or two)

// (a screen that refreshes faster than 60 Hz, as many do: the light's pace is in px a second, not px a frame)
const FAST_SCREEN = ['--disable-frame-rate-limit'];

test('under a real wheel the glow does not flicker, the light rests whole and does not run', {
  timeout: 280000,
}, async (t) => {
  const browser = await launch({ args: FAST_SCREEN });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    locale: 'es-ES',
  });
  const page = await context.newPage();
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
    const read = (now) => {
      if (window.__wheel.stop) return;
      const lights = [];
      for (const e of document.querySelectorAll('.spine-top .lt')) {
        const m = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(e.style.transform);
        lights.push({
          id: e.classList.contains('lt2') ? 'fork' : e.classList.contains('lt3') ? 'ghost' : 'main',
          op: e.style.visibility === 'visible' ? Number.parseFloat(e.style.opacity || '0') : 0,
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
        t: now,
        sy: scrollY,
        lights,
        lit,
        state: document.querySelector('[data-close]')?.dataset.state,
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

  // ── 1. a glow does not flip: it crosses half no more than FLIP_MAX times in FLIP_WINDOW ms ──
  const crossings = new Map();
  const prev = new Map();
  for (const f of frames) {
    const keys = new Set([...Object.keys(f.lit), ...prev.keys()]);
    for (const k of keys) {
      const hi = (f.lit[k] ?? 0) > 0.5;
      if (prev.has(k) && prev.get(k) !== hi) {
        const list = crossings.get(k) ?? [];
        list.push({ t: f.t, sy: f.sy });
        crossings.set(k, list);
      }
      if (hi || f.lit[k] !== undefined) prev.set(k, hi);
      else prev.delete(k);
    }
  }
  for (const [k, list] of crossings)
    for (let i = 0; i + FLIP_MAX < list.length; i++)
      if (list[i + FLIP_MAX].t - list[i].t < FLIP_WINDOW) {
        fault(
          `the glow of ${k} crosses half ${FLIP_MAX + 1} times in ${(list[i + FLIP_MAX].t - list[i].t).toFixed(0)} ms (scroll ${list[i].sy.toFixed(0)})`,
        );
        break;
      }

  // ── 2. a lane change is a handover in time: two lights where there is one are there for a moment only, and at rest there is one ──
  let split = null;
  let still = frames[0].t;
  for (let i = 1; i < frames.length; i++) {
    const f = frames[i];
    if (Math.abs(f.sy - frames[i - 1].sy) > 0.01) still = f.t;
    if (f.state === 'playing') {
      split = null;
      continue;
    }
    const m = f.lights.find((l) => l.id === 'main')?.op ?? 0;
    const g = f.lights.find((l) => l.id === 'ghost')?.op ?? 0;
    if (m > 0.1 && g > 0.1) {
      split ??= f.t;
      if (f.t - split > SPLIT_MS) {
        fault(
          `two lights share one place for ${(f.t - split).toFixed(0)} ms (scroll ${f.sy.toFixed(0)})`,
        );
        split = null;
      }
    } else split = null;
    if (f.t - still > REST_MS && g > 0.05 && m > 0.05)
      fault(
        `at rest there are two lights (scroll ${f.sy.toFixed(0)}: ${m.toFixed(2)} and ${g.toFixed(2)})`,
      );
  }

  // ── 5. a light does not run: in a 60 Hz frame it moves BEYOND px at most more than the scroll did ──
  const bins = [];
  for (const f of frames) {
    const b = Math.floor(f.t / 16.667);
    if (bins.length && bins.at(-1).b === b) bins[bins.length - 1] = { ...f, b };
    else bins.push({ ...f, b });
  }
  const last = {};
  for (let i = 1; i < bins.length; i++) {
    const a = bins[i - 1];
    const f = bins[i];
    const scrolled = Math.max(
      Math.abs(f.sy - a.sy),
      ...[1, 2, 3].map((k) => Math.abs((bins[i - k]?.sy ?? 0) - (bins[i - k - 1]?.sy ?? 0))),
    );
    for (const l of f.lights) {
      const was = last[l.id];
      last[l.id] = l.op > 0.05 ? l : null;
      if (!was || l.op <= 0.05) continue;
      const frames60 = Math.max(1, f.b - a.b);
      const d = Math.hypot(l.x - was.x, l.y - was.y);
      if (d > (BEYOND + SLACK) * frames60 + scrolled)
        fault(
          `the ${l.id} light runs ${d.toFixed(0)} px in ${frames60} frames while the scroll moved ${scrolled.toFixed(0)} (scroll ${f.sy.toFixed(0)})`,
        );
    }
  }
  const shown = [
    ...new Set(fails.map((x) => x.replace(/\(scroll [\d.]+/, '').replace(/\d+/g, '#'))),
  ];
  assert.deepEqual(fails.slice(0, 12), [], `${fails.length} faults of ${shown.length} kinds`);
  assert.deepEqual(problems, []);
});
