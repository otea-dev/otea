// The lanes leave the hero as ONE stroke: the last turn's line goes on, with no stop and no jump, out of the conversation, through
// the bend and down the margin. The drawn length of each lane is read at every frame, from the first line of the conversation to the
// end of the bend, and has to grow by what the pen's speed explains and by nothing else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useSite } from './scene-kit.mjs';

const site = useSite();

// the fastest the pen goes (px per ms, scripts/spine/work.ts CRUISE_V) with room for a frame's jitter
const V_MAX = 0.78 * 1.35;

for (const [width, height] of [
  [1440, 900],
  [2560, 1300],
]) {
  test(`the lanes leave the hero in one stroke (${width} wide)`, async () => {
    const context = await site.newContext({
      viewport: { width, height },
      colorScheme: 'dark',
      locale: 'es-ES',
    });
    const page = await context.newPage();
    // A slow machine on demand (OTEA_E2E_CPU_THROTTLE=2 runs the page at half speed): the frames
    // come late as on a loaded runner, and the test must hold all the same.
    const throttle = Number(process.env.OTEA_E2E_CPU_THROTTLE ?? 1);
    if (throttle > 1) {
      const session = await context.newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', { rate: throttle });
    }
    const problems = [];
    page.on('pageerror', (e) => problems.push(e.message));
    await page.addInitScript(() => {
      window.__lane = [];
      // This callback runs before the page's own in a frame (it was registered first), so what it
      // reads is what the page drew in the frame before, with that frame's clock: it is dated with
      // that frame's time. Dated with its own, a frame that came late (a slow runner) divides one
      // frame's stroke by the next frame's gap, and a pen moving evenly reads as changing speed by
      // more than 1 px/ms (2560 wide with the CPU throttled to half: 63 frames over the limit, and
      // none when the same page is read after the frame).
      let drawnAt = 0;
      const loop = (now) => {
        const read = (sel) => {
          const p = document.querySelector(sel);
          if (!p || p.style.visibility === 'hidden') return 0;
          return Number.parseFloat(p.style.strokeDasharray) || 0;
        };
        if (drawnAt > 0)
          window.__lane.push({
            t: drawnAt,
            ag: read('.sp-lines .lag'),
            you: read('.sp-lines .lyou'),
            ghost: Number.parseFloat(
              document.querySelector('.sp-lines .tag')?.style.opacity || '0',
            ),
          });
        drawnAt = now;
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    });
    await page.goto(site.server.url);
    await page.waitForSelector('#stage[data-intro="done"]', { timeout: 30000 });
    await page.waitForTimeout(2500);
    const log = await page.evaluate(() => window.__lane);
    assert.deepEqual(problems, []);
    for (const lane of ['ag', 'you']) {
      const rows = log.filter((r) => r[lane] > 0);
      // the last turn's line begins where the run does: from there to the end of the bend
      const start = rows.findIndex((r) => r[lane] > 95);
      assert.ok(start >= 0, `${lane}: the line is drawn`);
      const run = rows.slice(start);
      const end = run.at(-1)[lane];
      assert.ok(end > 400, `${lane}: the line goes on down the margin (${end})`);
      let idle = 0;
      for (let i = 1; i < run.length; i++) {
        const dt = run[i].t - run[i - 1].t;
        const ds = run[i][lane] - run[i - 1][lane];
        assert.ok(ds >= -0.5, `${lane}: the line is never taken back (${ds})`);
        // a frame that was held up by the machine (a long frame) may carry more: the speed is what is judged
        assert.ok(
          ds <= V_MAX * Math.min(dt, 100) + 2,
          `${lane}: drawn length jumps ${ds.toFixed(1)} px in ${dt.toFixed(0)} ms at ${run[i][lane].toFixed(0)}`,
        );
        // (the pen's speed changes gently: no frame is a step in it)
        if (i > 2 && dt < 40) {
          const dsPrev = run[i - 1][lane] - run[i - 2][lane];
          const dtPrev = run[i - 1].t - run[i - 2].t;
          assert.ok(
            Math.abs(ds / dt - dsPrev / dtPrev) < 0.5,
            `${lane}: the pen's speed changes by ${Math.abs(ds / dt - dsPrev / dtPrev).toFixed(2)} px/ms in a frame at ${run[i][lane].toFixed(0)}`,
          );
        }
        if (ds < 0.05 && run[i][lane] < end - 3) idle += dt;
        else idle = 0;
        assert.ok(
          idle < 250,
          `${lane}: the pen stops for ${idle.toFixed(0)} ms at ${run[i][lane].toFixed(0)}`,
        );
      }
    }
    // the road ahead comes in with the pen, never all at once
    const ghosts = log.map((r) => r.ghost).filter((g) => g > 0);
    for (let i = 1; i < ghosts.length; i++)
      assert.ok(ghosts[i] - ghosts[i - 1] < 0.4, 'the road ahead fades in');
  });
}
