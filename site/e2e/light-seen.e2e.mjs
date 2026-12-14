// The light is SEEN: not only where it should be, but painted at a size the eye finds. A light that has shrunk into a node is seen as
// that node's glow; one that has shrunk with no node to glow is not there for the reader, however right its place and its opacity.
// The first demo is the case: its thread begins empty, and its nodes are the app's, which take no glow from the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openLanding, useSite } from './scene-kit.mjs';

const site = useSite();

// what of the light is painted in the screen: the width of its halo and its core, and the brightest glow of a node
function seen() {
  const inView = (r) => r.bottom > 0 && r.top < innerHeight;
  const out = { y: Math.round(scrollY), halo: 0, core: 0, glow: 0 };
  for (const e of document.querySelectorAll('.lt')) {
    const cs = getComputedStyle(e);
    if (cs.visibility === 'hidden' || Number(cs.opacity) < 0.4) continue;
    const h = e.querySelector('.lt-halo').getBoundingClientRect();
    if (!inView({ top: h.top + h.height / 2, bottom: h.top + h.height / 2 })) continue;
    out.halo = Math.max(out.halo, h.width);
    out.core = Math.max(out.core, e.querySelector('.lt-core').getBoundingClientRect().width);
  }
  for (const g of document.querySelectorAll('.lt-glow, .lt-pad')) {
    if (inView(g.getBoundingClientRect()))
      out.glow = Math.max(
        out.glow,
        Number.parseFloat(getComputedStyle(g).getPropertyValue('--lit')) || 0,
      );
  }
  out.seen = out.halo >= 12 || out.core >= 2.5 || out.glow >= 0.4;
  return out;
}

for (const [width, height] of [
  [2560, 1300],
  [1440, 900],
  [390, 844],
]) {
  const open = async () => {
    const { page } = await openLanding(site, '/', {
      locale: 'es-ES',
      viewport: { width, height },
      hasTouch: width < 600,
    });
    await page.waitForSelector('#stage');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    await page.waitForTimeout(2500);
    return page;
  };
  const glide = (page, to) =>
    page.evaluate(
      (y) =>
        new Promise((done) => {
          const step = () => {
            const d = y - scrollY;
            if (Math.abs(d) < 1) return done();
            const was = scrollY;
            scrollTo({
              top: scrollY + Math.sign(d) * Math.min(40, Math.abs(d)),
              behavior: 'instant',
            });
            if (scrollY === was) return done();
            requestAnimationFrame(step);
          };
          step();
        }),
      to,
    );

  test(`the light is seen all through the first demo (${width} wide)`, async () => {
    const page = await open();
    const at = await page.evaluate(() => {
      const r = document.querySelector('#talk [data-stage]').getBoundingClientRect();
      const z =
        Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
      return r.top * z + scrollY + (r.height * z - innerHeight) / 2;
    });
    await glide(page, at);
    await page.waitForTimeout(900);
    const bad = [];
    for (let i = 0; i < 32; i++) {
      const s = await page.evaluate(seen);
      if (!s.seen) bad.push({ t: i * 450, ...s });
      await page.waitForTimeout(450);
    }
    // (one reading may fall in the middle of a change of lane)
    assert.ok(bad.length <= 1, `moments with no light to see: ${JSON.stringify(bad)}`);
  });

  test(`wherever the reader stops, the light is seen (${width} wide)`, async () => {
    const page = await open();
    const [from, to] = await page.evaluate(() => {
      const z =
        Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
      const y = (s) => document.querySelector(s).getBoundingClientRect().top * z + scrollY;
      // (the close has a light of its own: it begins in the last half screen)
      const last = document.documentElement.scrollHeight - innerHeight * 1.5;
      return [y('#talk') - innerHeight * 0.4, last];
    });
    const bad = [];
    for (let y = from; y < to; y += height * 0.37) {
      await glide(page, y);
      await page.waitForTimeout(700);
      const s = await page.evaluate(seen);
      if (s.seen) continue;
      // (a node that leaves by the top takes its light under the bar, and the next stretch begins within 100 px)
      await glide(page, y + 100);
      await page.waitForTimeout(700);
      if (!(await page.evaluate(seen)).seen) bad.push(s);
    }
    assert.deepEqual(bad, [], 'stops with no light to see');
  });
}
