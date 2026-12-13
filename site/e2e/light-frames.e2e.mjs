// The light at every frame of the page being read: position tests say where it is when the page is still; these say how it gets there.
// The page is scrolled down at a reader's pace (stopping at the two demos that play on their own clock, as a reader does, until they
// have said their last word) and up again, and every animation frame is recorded: where each light is, how bright, and which nodes
// are lit. A light never moves further in one frame than the page and the pace of the scroll account for, never comes in or goes out
// in a step, is on a line that is drawn (the pen's tip, not the pen's target) while it moves, and every node of the page is lit once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLights } from './light-kit.mjs';
import { useSite } from './scene-kit.mjs';

const site = useSite();

const HOP = 90; // px a light may move in a frame, besides six times the scroll's own step (the light's own trips go faster than the page)
const HOP_PER_SCROLL = 6;
const OP_STEP = 0.15; // opacity change in a frame
const ON_LINE = 2; // px from the line that is drawn, while it moves

const SIZES = [
  [2560, 1300],
  [1440, 900],
  [390, 844],
];

for (const [width, height] of SIZES) {
  test(`no light jumps, none comes in or goes out in a step, every node is lit (${width} wide)`, async () => {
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
      {
        timeout: 15000,
      },
    );
    await page.waitForTimeout(3500);
    const plan = await page.evaluate(() => window.__light());
    const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    const main = plan.lights.find((l) => l.id === 'main');
    // where a reader stops: at the demos that play on their own clock, until they are done
    const stayOf = (id) => {
      const i = main.keys.findIndex((k) => k.id === id);
      const k = main.keys[i];
      return Math.round(k.tIn + Math.min((main.keys[i + 1]?.tripFrom ?? max) - k.tIn, 300) / 2);
    };
    const stops = [
      { y: stayOf('handoff'), until: 'handoff' },
      { y: stayOf('phone'), until: 'phone' },
    ];
    const log = await page.evaluate(
      async ({ max, stops }) => {
        const frames = [];
        const lit = {};
        let n = 0;
        let stop = false;
        const nodesLit = () => {
          for (const e of document.querySelectorAll('.sn[data-node]')) {
            const k = `${e.dataset.node}#${e.dataset.face ?? ''}`;
            const v = Number.parseFloat(e.style.getPropertyValue('--lit')) || 0;
            if (v > (lit[k] ?? 0)) lit[k] = v;
          }
        };
        const read = (now) => {
          if (stop) return;
          const lights = [...document.querySelectorAll('.spine-top .lt')].map((e) => {
            const m = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(e.style.transform);
            return {
              id: e.classList.contains('lt2') ? 'fork' : 'main',
              vis: e.style.visibility === 'visible',
              op: e.style.visibility === 'visible' ? Number.parseFloat(e.style.opacity || '0') : 0,
              x: m ? Number.parseFloat(m[1]) : 0,
              y: m ? Number.parseFloat(m[2]) : 0,
            };
          });
          const f = { t: now, sy: scrollY, lights };
          if (n++ % 4 === 0) {
            const r = window.__readLights();
            f.onLine = r.lights.map((l) => ({ id: l.id, d: l.onLine, op: l.op }));
          }
          nodesLit();
          frames.push(f);
          requestAnimationFrame(read);
        };
        requestAnimationFrame(read);
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        // a reader: the wheel's steady pace, in steps of the frame
        const go = (to, speed) =>
          new Promise((done) => {
            let last = performance.now();
            const tick = (now) => {
              const dt = Math.min(0.05, (now - last) / 1000);
              last = now;
              const dir = Math.sign(to - scrollY);
              const next = scrollY + dir * speed * dt;
              const y = dir > 0 ? Math.min(next, to) : Math.max(next, to);
              scrollTo({ top: y, behavior: 'instant' });
              if (Math.abs(to - scrollY) < 1) done();
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });
        await go(0, 2000);
        await sleep(400);
        for (const s of stops) {
          await go(s.y, 900);
          // (the demo plays: the reader waits for its last word, and the light waits with him)
          const t0 = performance.now();
          const lastFace = { handoff: '2', phone: '1' }[s.until];
          while (performance.now() - t0 < 60000) {
            const e = document.querySelector(
              `.sn[data-node="${s.until}"][data-face="${lastFace}"][data-on]`,
            );
            if (e && Number.parseFloat(e.style.getPropertyValue('--lit')) > 0.3) break;
            await sleep(100);
          }
          await sleep(300);
        }
        await go(max, 900);
        await sleep(9000);
        // and up again
        await go(0, 1100);
        await sleep(600);
        stop = true;
        return { frames, lit };
      },
      { max, stops },
    );
    const { frames, lit } = log;
    assert.ok(frames.length > 400, `frames were recorded (${frames.length})`);
    // ── no light jumps, none comes in or goes out in a step ──
    let worstHop = 0;
    let worstOp = 0;
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1];
      const b = frames[i];
      const dScroll = Math.abs(b.sy - a.sy);
      for (const l of b.lights) {
        const p = a.lights.find((x) => x.id === l.id);
        if (!p) continue;
        const dOp = Math.abs(l.op - p.op);
        worstOp = Math.max(worstOp, dOp);
        assert.ok(
          dOp <= OP_STEP + 0.005,
          `the ${l.id} light's opacity changes by ${dOp.toFixed(2)} in a frame (scroll ${b.sy.toFixed(0)})`,
        );
        if (p.op > 0.05 && l.op > 0.05) {
          const d = Math.hypot(l.x - p.x, l.y - p.y);
          worstHop = Math.max(worstHop, d - HOP_PER_SCROLL * dScroll);
          assert.ok(
            d <= HOP + HOP_PER_SCROLL * dScroll,
            `the ${l.id} light moves ${d.toFixed(0)} px in a frame with the scroll at ${b.sy.toFixed(0)} (step ${dScroll.toFixed(0)})`,
          );
        }
      }
    }
    // ── on a line that is drawn, as it moves ──
    for (const f of frames)
      for (const l of f.onLine ?? [])
        if (l.op > 0.2)
          assert.ok(
            l.d <= ON_LINE,
            `the ${l.id} light is ${l.d.toFixed(1)} px from a line that is drawn (scroll ${f.sy.toFixed(0)})`,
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
