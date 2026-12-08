// The held blocks (styles/hold.css, scripts/hold.ts): on a wide screen the second and third demos, the install and «when not to
// use it» stand whole in the screen under the bar, at the top of their hold, in it and at its end.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openLanding, useSite } from './scene-kit.mjs';

const site = useSite();

test('at each held block the content is whole inside the visible area', async () => {
  const { page } = await openLanding(site, '/', {
    locale: 'es-ES',
    viewport: { width: 1440, height: 900 },
  });
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  const seen = await page.evaluate(async () => {
    const out = [];
    for (const id of ['handoff', 'phone', 'install', 'not']) {
      const sec = document.getElementById(id);
      if (!sec.hasAttribute('data-held')) {
        out.push({ id, held: false });
        continue;
      }
      const extra = Number.parseFloat(getComputedStyle(sec, '::after').height);
      sec.scrollIntoView({ block: 'start', behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 120));
      const y0 = scrollY;
      const rows = [];
      for (const d of [0, extra / 2, extra]) {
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
      out.push({ id, held: true, rows, vh: innerHeight });
    }
    return out;
  });
  assert.ok(
    seen.every((s) => s.held),
    'every block holds at 1440x900',
  );
  for (const s of seen) {
    for (const r of s.rows) {
      assert.ok(r.top >= 55.5, `${s.id} at +${r.d}: its top (${r.top}) is under the bar`);
      assert.ok(
        r.bottom <= s.vh + 0.5,
        `${s.id} at +${r.d}: its bottom (${r.bottom}) is in the screen`,
      );
    }
  }
});
