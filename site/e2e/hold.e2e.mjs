// The held blocks (styles/hold.css, scripts/hold.ts): on a wide screen the second and third demos, the install and «when not to
// use it» stand whole in the screen under the bar. Where the content is taller than the screen they do not hold.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openLanding, useSite } from './scene-kit.mjs';

const site = useSite();

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
  { width: 3840, height: 2160 },
]) {
  describe(`${viewport.width}x${viewport.height}`, () => {
    test('at each held block the content is whole inside the visible area, at the top of the hold, in it and at its end', async () => {
      const { page } = await openLanding(site, '/', { locale: 'es-ES', viewport });
      await page.waitForSelector('#stage');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
      const seen = await page.evaluate(async () => {
        const bar = 56;
        const out = [];
        for (const id of ['handoff', 'phone', 'install', 'not']) {
          const sec = document.getElementById(id);
          if (!sec.hasAttribute('data-held')) {
            out.push({ id, held: false });
            continue;
          }
          const pin = sec.querySelector('.hold-in');
          const extra = Number.parseFloat(getComputedStyle(sec, '::after').height);
          // a link lands with the pin just under the bar
          sec.scrollIntoView({ block: 'start', behavior: 'instant' });
          await new Promise((r) => setTimeout(r, 120));
          const stops = [0, extra / 2, extra];
          const rows = [];
          const landed = Math.round(pin.getBoundingClientRect().top);
          const y0 = scrollY;
          for (const d of stops) {
            scrollTo({ top: y0 + d, behavior: 'instant' });
            await new Promise((r) => setTimeout(r, 120));
            let top = Infinity;
            let bottom = -Infinity;
            for (const e of sec.querySelectorAll(
              sec.dataset.fit ?? ':scope > .hold-in > :not(.hold-lanes)',
            )) {
              const r = e.getBoundingClientRect();
              top = Math.min(top, r.top);
              bottom = Math.max(bottom, r.bottom);
            }
            rows.push({ d, top, bottom });
          }
          out.push({ id, held: true, landed, rows, vh: innerHeight, bar });
        }
        return out;
      });
      for (const s of seen) {
        if (!s.held) continue;
        assert.equal(s.landed, 56, `${s.id}: a link lands with the pin under the bar`);
        for (const r of s.rows) {
          assert.ok(
            r.top >= s.bar - 0.5,
            `${s.id} at +${r.d}: its top (${r.top}) is under the bar`,
          );
          assert.ok(
            r.bottom <= s.vh + 0.5,
            `${s.id} at +${r.d}: its bottom (${r.bottom}) is in the screen`,
          );
        }
      }
      // the demos hold wherever they fit, the rest keep the flow
      const held = Object.fromEntries(seen.map((s) => [s.id, s.held]));
      if (viewport.height >= 900)
        assert.deepEqual(held, { handoff: true, phone: true, install: true, not: true });
      if (viewport.height === 720)
        assert.equal(held.handoff, false, 'a desk taller than the screen does not hold');
    });
  });
}

// What the route draws in a block that holds travels with its text (the install's node and join, «when not»'s nodes and branch are
// drawn inside the sticky inner): through the whole hold, down and up, each node stays on its row to a pixel.
describe('the nodes of a held block stay on their rows', () => {
  test('stepping 40 px at a time through the install and «when not», down and up, no node leaves its row', async () => {
    const { page } = await openLanding(site, '/', {
      locale: 'es-ES',
      viewport: { width: 1440, height: 900 },
    });
    await page.waitForSelector('#stage');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    const read = () =>
      page.evaluate(() => {
        const out = {};
        for (const e of document.querySelectorAll('.hold-lanes .sn[data-node]')) {
          const id = e.dataset.node;
          const row =
            id === 'install'
              ? document.querySelector('#install-title')
              : document.querySelector(`[data-spine="${id}"]`);
          if (!row) continue;
          const lh = Number.parseFloat(getComputedStyle(row).lineHeight) || 0;
          let want = row.getBoundingClientRect().top + lh * 0.52;
          if (id.startsWith('not-')) {
            const rg = document.createRange();
            rg.selectNodeContents(row);
            const f = rg.getClientRects()[0];
            want = f.top + f.height / 2;
          }
          const r = e.getBoundingClientRect();
          out[id] = r.top + r.height / 2 - want;
        }
        return out;
      });
    const base = {};
    let moved = 0;
    for (const id of ['install', 'not']) {
      const span = await page.evaluate((i) => {
        const s = document.getElementById(i);
        const r = s.getBoundingClientRect();
        return { top: r.top + scrollY, h: r.height, held: s.hasAttribute('data-held') };
      }, id);
      assert.ok(span.held, `${id} holds at 1440x900`);
      const seq = [];
      for (let y = Math.round(span.top - 560); y <= span.top + span.h + 100; y += 40) seq.push(y);
      for (const list of [seq, [...seq].reverse()]) {
        for (const y of list) {
          await page.evaluate((v) => scrollTo({ top: v, behavior: 'instant' }), y);
          await page.waitForTimeout(40);
          for (const [node, dy] of Object.entries(await read())) {
            base[node] ??= dy;
            assert.ok(
              Math.abs(dy - base[node]) <= 1,
              `${node} at scroll ${y}: ${dy} against ${base[node]} (it left its row)`,
            );
            moved++;
          }
        }
      }
    }
    assert.ok(
      Object.keys(base).length >= 8,
      `the nodes of both blocks are measured (${Object.keys(base)})`,
    );
    assert.ok(moved > 100);
  });
});
