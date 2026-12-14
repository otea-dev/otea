// The light at every frame of the page being read: position tests say where it is when the page is still; these say how it gets there.
// The page is read down and up with the wheel, slowly (steady small steps) and at a reader's pace (flicks that run out with inertia), at
// the three widths, stopping at the two demos that play on their own clock until they have said their last word; every animation frame
// is recorded: where each light is, how bright, which nodes are lit. Then, at every frame: a light moves no more than 40 px (at 60 Hz)
// beyond the scroll's own step; its opacity changes by little and never turns round within 200 ms; it is on a line that is drawn
// (the pen's tip, not the pen's target); there is a light on the line for as much as 60 px of scroll at most between the hero and the
// close; and every node of the page is lit once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLights } from './light-kit.mjs';
import { useSite } from './scene-kit.mjs';

const site = useSite();

// (the page is read from the top to the foot and back, at a reader's pace and slowly, and the demos play on their own clock: on a slow
// machine it is a few minutes, more than the 120 s a test has by default)
const TIMEOUT = 420000;

const STEP = 40; // px a light may move along its line in a 60 Hz frame, besides the scroll's own step (and half as much again: the wheel comes in bursts)
const PER_SCROLL = 1.5;
const OP_STEP = 0.15; // opacity change in a frame
const REVERSAL = 0.6; // a rise and a fall (or a fall and a rise) of this much within the same 200 ms is a flicker (a light going over to the other lane is on both, at half each: that is a half)
const DARK = 60; // px of scroll with no light on the line
const ON_LINE = 2; // px from the line that is drawn, while it moves

const SIZES = [
  [2560, 1300],
  [1440, 900],
  [390, 844],
];
const MODES = ['slow', 'normal'];

for (const [width, height] of SIZES)
  for (const mode of MODES) {
    test(`the light moves well, never flickers, is never missing, and every node is lit (${width} wide, ${mode})`, {
      timeout: TIMEOUT,
    }, async () => {
      const context = await site.newContext({
        viewport: { width, height },
        colorScheme: 'dark',
        locale: 'es-ES',
      });
      const page = await context.newPage();
      const problems = [];
      page.on('pageerror', (e) => problems.push(e.message));
      await page.addInitScript(`window.__readLights = ${readLights.toString()};`);
      await page.goto(site.server.url);
      await page.waitForSelector('#stage');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
      await page.waitForFunction(
        () => typeof window.__light === 'function' && window.__light(),
        null,
        { timeout: 15000 },
      );
      await page.waitForTimeout(3500);
      const plan = await page.evaluate(() => window.__light());
      const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
      const zoom = await page.evaluate(
        () =>
          Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) ||
          1,
      );
      const main = plan.lights.find((l) => l.id === 'main');
      const stayOf = (id) => {
        const i = main.keys.findIndex((k) => k.id === id);
        const k = main.keys[i];
        return Math.round(k.tIn + Math.min((main.keys[i + 1]?.tripFrom ?? max) - k.tIn, 300) / 2);
      };
      // the recorder: every frame
      await page.evaluate(() => {
        const frames = [];
        const lit = {};
        let n = 0;
        window.__rec = { frames, lit, stop: false, dwelling: false, since: 0 };
        // (the sample is read after the frame's own callbacks, the light's among them: the light is drawn in the scroll's event when the page
        // scrolled in the frame and in its frame's callback when not, and a sample read in between would see one or the other)
        const sample = (now) => {
          if (window.__rec.stop) return;
          const lights = [...document.querySelectorAll('.spine-top .lt')].map((e) => {
            const m = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(e.style.transform);
            return {
              id: e.classList.contains('lt2')
                ? 'fork'
                : e.classList.contains('lt3')
                  ? 'ghost'
                  : 'main',
              op: e.style.visibility === 'visible' ? Number.parseFloat(e.style.opacity || '0') : 0,
              x: m ? Number.parseFloat(m[1]) : 0,
              y: m ? Number.parseFloat(m[2]) : 0,
            };
          });
          const f = {
            t: now,
            sy: scrollY,
            state: document.querySelector('[data-close]')?.dataset.state,
            dwell: window.__rec.dwelling && now - window.__rec.since > 900,
            lights,
          };
          if (n++ % 4 === 0) {
            const r = window.__readLights();
            f.onLine = r.lights.map((l) => ({ id: l.id, d: l.onLine, op: l.op }));
          }
          for (const e of document.querySelectorAll('.sn[data-node]')) {
            const k = `${e.dataset.node}#${e.dataset.face ?? ''}`;
            const v = Number.parseFloat(e.style.getPropertyValue('--lit')) || 0;
            if (v > (lit[k] ?? 0)) lit[k] = v;
          }
          frames.push(f);
        };
        const loop = (now) => {
          if (window.__rec.stop) return;
          requestAnimationFrame(loop);
          setTimeout(() => sample(now), 0);
        };
        requestAnimationFrame(loop);
      });
      // the reader: the wheel's steps, slowly, or flicks that run out with inertia (the page's units on the wheel are the screen's)
      const wheel = async (d) => page.mouse.wheel(0, d * zoom);
      await page.mouse.move(width - 6, Math.round(height / 2));
      const here = () => page.evaluate(() => scrollY);
      async function go(target) {
        for (let guard = 0; guard < 3000; guard++) {
          const d = target - (await here());
          if (Math.abs(d) < 6) break;
          if (mode === 'slow') {
            const k = Math.min(Math.abs(d), 24) * Math.sign(d);
            await wheel(k);
            await page.waitForTimeout(34);
          } else {
            // a flick: it starts at a tenth of the way and runs out
            const part = Math.sign(d) * Math.min(Math.abs(d), 520);
            let v = part * 0.1;
            let acc = 0;
            while (Math.abs(acc) < Math.abs(part) - 2 && Math.abs(v) > 0.5) {
              await wheel(v);
              acc += v;
              await page.waitForTimeout(16);
              v *= 0.9;
            }
            await page.waitForTimeout(120);
          }
        }
      }
      const dwell = async (id, lastFace) => {
        const t0 = Date.now();
        await page.evaluate(() => {
          window.__rec.dwelling = true;
          window.__rec.since = performance.now();
        });
        while (Date.now() - t0 < 60000) {
          const ok = await page.evaluate(
            ([i, f]) => {
              const e = document.querySelector(`.sn[data-node="${i}"][data-face="${f}"][data-on]`);
              return !!e && Number.parseFloat(e.style.getPropertyValue('--lit')) > 0.3;
            },
            [id, lastFace],
          );
          if (ok) break;
          await page.waitForTimeout(100);
        }
        await page.waitForTimeout(300);
        await page.evaluate(() => {
          window.__rec.dwelling = false;
        });
      };
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(500);
      await go(stayOf('handoff'));
      await dwell('handoff', '2');
      await go(stayOf('phone'));
      await dwell('phone', '1');
      await go(max);
      await page.waitForTimeout(9000);
      // and up again
      await go(0);
      await page.waitForTimeout(600);
      const { frames, lit } = await page.evaluate(() => {
        window.__rec.stop = true;
        return { frames: window.__rec.frames, lit: window.__rec.lit };
      });
      assert.ok(frames.length > 400, `frames were recorded (${frames.length})`);

      // ── a light moves no more than its step; its opacity changes by little and never turns round within a moment ──
      // (a light is compared with where it was when it last moved: a frame in which it was not drawn is drawn with the next)
      const moved = {};
      for (let i = 1; i < frames.length; i++) {
        const a = frames[i - 1];
        const b = frames[i];
        for (const l of b.lights) {
          const p = a.lights.find((x) => x.id === l.id);
          if (!p) continue;
          const dOp = Math.abs(l.op - p.op);
          assert.ok(
            dOp <= OP_STEP + 0.005,
            `the ${l.id} light's opacity changes by ${dOp.toFixed(2)} in a frame (scroll ${b.sy.toFixed(0)})`,
          );
          const ref = moved[l.id] ?? { x: p.x, y: p.y, t: a.t, sy: a.sy, op: p.op };
          if (l.x === ref.x && l.y === ref.y) continue;
          if (ref.op > 0.05 && l.op > 0.05) {
            const frame60 = Math.max(1, (b.t - ref.t) / 16.7);
            // (the wheel's scroll comes in bursts of a frame or two: its step is what it has been since, or over the last six frames)
            const dScroll = Math.max(
              Math.abs(b.sy - ref.sy),
              (Math.abs(b.sy - (frames[Math.max(0, i - 6)]?.sy ?? a.sy)) / 6) * 2,
              ...[0, 1, 2].map((n) =>
                Math.abs((frames[i - n]?.sy ?? 0) - (frames[i - n - 1]?.sy ?? 0)),
              ),
            );
            const d = Math.hypot(l.x - ref.x, l.y - ref.y);
            assert.ok(
              d <= STEP * frame60 + PER_SCROLL * dScroll + 6,
              `the ${l.id} light moves ${d.toFixed(0)} px in ${frame60.toFixed(1)} frames with the scroll at ${b.sy.toFixed(0)} (step ${dScroll.toFixed(0)}; ref sy ${ref.sy.toFixed(0)} at ${ref.t.toFixed(0)}, now ${b.t.toFixed(0)}; last sy ${frames
                .slice(Math.max(0, i - 6), i + 1)
                .map((x) => x.sy.toFixed(0))
                .join(
                  ',',
                )}; op ${ref.op.toFixed(2)}→${l.op.toFixed(2)}; from ${ref.x.toFixed(0)},${ref.y.toFixed(0)} to ${l.x.toFixed(0)},${l.y.toFixed(0)})`,
            );
          }
          moved[l.id] = { x: l.x, y: l.y, t: b.t, sy: b.sy, op: l.op };
        }
      }
      for (const id of ['main', 'fork', 'ghost']) {
        const series = frames.map((f) => ({
          t: f.t,
          op: f.lights.find((l) => l.id === id)?.op ?? 0,
          sy: f.sy,
        }));
        for (let j = 0; j < series.length; j++) {
          // a peak (or a trough) of at least REVERSAL over what is within 100 ms before and after it: opacity that turns round within 200 ms
          const near = series.filter((x, k) => k !== j && Math.abs(x.t - series[j].t) <= 100);
          const before = near.filter((x) => x.t < series[j].t).map((x) => x.op);
          const after = near.filter((x) => x.t > series[j].t).map((x) => x.op);
          if (!before.length || !after.length) continue;
          const peak =
            series[j].op - Math.min(...before) >= REVERSAL &&
            series[j].op - Math.min(...after) >= REVERSAL;
          const trough =
            Math.max(...before) - series[j].op >= REVERSAL &&
            Math.max(...after) - series[j].op >= REVERSAL;
          assert.ok(
            !peak && !trough,
            `the ${id} light flickers around scroll ${series[j].sy.toFixed(0)}: its opacity turns round within 200 ms`,
          );
        }
      }
      // ── on a line that is drawn, as it moves ──
      for (const f of frames)
        for (const l of f.onLine ?? [])
          if (l.op > 0.2)
            assert.ok(
              l.d <= ON_LINE,
              `the ${l.id} light is ${l.d.toFixed(1)} px from a line that is drawn (scroll ${f.sy.toFixed(0)}; lights ${JSON.stringify(f.lights.map((x) => [x.id, +x.op.toFixed(2), Math.round(x.x), Math.round(x.y)]))})`,
            );
      // ── there is a light on the line: never missing for more than 60 px of scroll between the hero and the close ──
      let began = false;
      let dark = 0;
      let worst = { run: 0, at: 0 };
      for (let i = 1; i < frames.length; i++) {
        const f = frames[i];
        const seen = f.lights.some((l) => l.op > 0.05);
        if (seen) began = true;
        if (!began || f.state !== 'idle') {
          dark = 0;
          continue;
        }
        if (seen) dark = 0;
        else {
          dark += Math.abs(f.sy - frames[i - 1].sy);
          if (dark > worst.run) worst = { run: dark, at: f.sy };
        }
      }
      assert.ok(
        worst.run <= DARK,
        `there is no light for ${worst.run.toFixed(0)} px of scroll, at ${worst.at.toFixed(0)}`,
      );
      // ── at a demo that is playing, with the reader still, a light is on it at every frame (a look that changes hands is no dark frame) ──
      const still = frames.filter((f) => f.dwell);
      assert.ok(still.length > 30, 'the reader stood at the demos');
      const dim = still.find((f) => f.lights.reduce((n, l) => n + l.op, 0) < 0.45);
      assert.ok(
        !dim,
        `there is a frame with no light on the demo the reader stands at (scroll ${dim?.sy.toFixed(0)}; frames ${frames
          .slice(Math.max(0, frames.indexOf(dim) - 14), frames.indexOf(dim) + 14)
          .map((f) => f.lights.map((l) => (l.op > 0 ? l.id[0] + l.op.toFixed(2) : '-')).join('/'))
          .join(' ')})`,
      );
      // ── every node is lit once ──
      const unlit = Object.entries(lit)
        .filter(([, v]) => v < 0.3)
        .map(([k]) => k);
      assert.deepEqual(
        unlit,
        [],
        `every node the page draws is lit by a light at some moment (${Object.keys(lit).length} nodes)`,
      );
      assert.ok(Object.keys(lit).length >= 14, 'the nodes were read');
      assert.deepEqual(problems, []);
    });
  }
