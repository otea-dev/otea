// What the page around the demos owes the reader: the wheel over a demo scrolls the page (nothing in a frame keeps it), the story at
// the foot is whole in both languages, the demos' frames are named for the app as it is now, the language pill keeps the section
// the reader is in, and without scripts the demos are their first screens, not blank gaps.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openLanding, useSite } from './scene-kit.mjs';

const site = useSite();

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`a wheel over a demo scrolls the page (${width} wide)`, async () => {
    const { page } = await openLanding(site, '/', {
      locale: 'es-ES',
      viewport: { width, height },
      hasTouch: false,
    });
    await page.waitForSelector('#stage');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    await page.waitForTimeout(2500);
    for (const id of ['talk', 'handoff', 'phone']) {
      await page.evaluate(
        (i) =>
          document
            .querySelector(`#${i} [data-stage]`)
            .scrollIntoView({ block: 'center', behavior: 'instant' }),
        id,
      );
      await page.waitForTimeout(1500);
      const box = await page.evaluate((i) => {
        const r = document.querySelector(`#${i} iframe`).getBoundingClientRect();
        const z =
          Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) ||
          1;
        return {
          x: (r.left + r.width / 2) * z,
          y: (r.top + Math.min(r.height, innerHeight) / 2) * z,
        };
      }, id);
      const before = await page.evaluate(() => scrollY);
      await page.mouse.move(
        Math.max(5, Math.min(width - 5, box.x)),
        Math.max(60, Math.min(height - 5, box.y)),
      );
      await page.mouse.wheel(0, 240);
      await page.waitForTimeout(500);
      const after = await page.evaluate(() => scrollY);
      assert.ok(
        after - before > 100,
        `the wheel over the ${id} demo scrolls the page (${before} to ${after})`,
      );
    }
  });
}

for (const [width, height] of [
  [2560, 1300],
  [1440, 900],
]) {
  test(`the first demo's message box is whole and stands beside the lanes (${width} wide)`, async () => {
    const { page } = await openLanding(site, '/', {
      locale: 'es-ES',
      viewport: { width, height },
    });
    await page.waitForSelector('#stage');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    await page.evaluate(() =>
      document
        .querySelector('#talk [data-stage]')
        .scrollIntoView({ block: 'center', behavior: 'instant' }),
    );
    await page.waitForFunction(() =>
      document.querySelector('#talk iframe')?.contentDocument?.querySelector('.hb-composer'),
    );
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      const stage = document.querySelector('#talk [data-stage]');
      const frame = document.querySelector('#talk iframe');
      const s = stage.getBoundingClientRect();
      const f = frame.getBoundingClientRect();
      const b = frame.contentDocument.querySelector('.hb-composer').getBoundingClientRect();
      const css = getComputedStyle(stage);
      // how far past its own box the stage still paints, on the left
      const cut = /inset\(([^)]*)\)/.exec(css.clipPath)?.[1].trim().split(/\s+/) ?? ['0px'];
      const left = Number.parseFloat(cut[3] ?? cut[1] ?? cut[0]);
      const clips = css.overflowX !== 'visible' || css.contain.includes('paint');
      const bar = frame.contentDocument.querySelector('header.topbar');
      return {
        room: f.left + b.left - (s.left + (clips ? 0 : left)),
        right: s.right - (f.left + b.right),
        // the lanes are the page's and run on past the demo: the box is never across them
        lanes:
          f.left +
          b.left -
          stage.closest('section').getBoundingClientRect().left -
          Number.parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue('--lane-xb'),
          ),
        bar: bar ? getComputedStyle(bar).visibility : 'hidden',
      };
    });
    // the ring is 3 px round the border
    assert.ok(r.room >= 4, `the box has ${r.room} px of room on its left`);
    assert.ok(r.right >= 4, `the box has ${r.right} px of room on its right`);
    assert.ok(r.lanes >= 16, `the box begins ${r.lanes} px right of the last lane`);
    assert.equal(r.bar, 'hidden', 'no hairline of the bar over the thread');
  });
}

test('a node stands over the lane it is on, in every block that holds', async () => {
  const { page } = await openLanding(site, '/', {
    locale: 'es-ES',
    viewport: { width: 2560, height: 1300 },
  });
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  await page.waitForSelector('.hold-lanes .sn', { state: 'attached' });
  const r = await page.evaluate(() => {
    const z = (e) => Number.parseInt(getComputedStyle(e).zIndex, 10) || 0;
    const lanes = z(document.querySelector('.spine'));
    return [...document.querySelectorAll('.hold-lanes')]
      .filter((s) => s.querySelector('.sn'))
      .map((s) => ({
        block: s.closest('section').className,
        over: z(s.closest('.hold-in')) > lanes,
      }));
  });
  assert.ok(r.length >= 3, `blocks with nodes of their own: ${r.length}`);
  for (const b of r) assert.ok(b.over, `the lane is painted over the nodes of «${b.block}»`);
});

for (const lang of ['es', 'en']) {
  test(`the story at the foot is whole, and the frames are named for the app (${lang})`, async () => {
    const { page } = await openLanding(site, lang === 'es' ? '/' : '/en/', {
      locale: lang === 'es' ? 'es-ES' : 'en-US',
    });
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.story-chip')].map((c) => ({
        id: c.querySelector('.hb-id')?.textContent?.trim() ?? '',
        title: c.querySelector('.hb-ttl')?.textContent?.trim() ?? '',
        state: c.querySelector('.hb-st')?.textContent?.trim() ?? '',
      })),
    );
    assert.equal(rows.length, 3);
    for (const r of rows) {
      assert.ok(
        r.id && r.title && r.state,
        `the row ${JSON.stringify(r)} says its id, title and state`,
      );
    }
    assert.equal(new Set(rows.map((r) => r.id)).size, 3, 'three different ids');
    const labels = await page.evaluate(() =>
      [...document.querySelectorAll('.scene-frame, [data-stage] iframe')].map(
        (f) => f.getAttribute('title') ?? '',
      ),
    );
    await page.waitForTimeout(500);
    const all = await page.evaluate(() => JSON.stringify(window.otea ?? {}));
    assert.ok(
      !/en Hablar|in Talk/.test(all) && !labels.some((t) => /en Hablar|in Talk/.test(t)),
      'no frame says it is in Hablar or Talk',
    );
  });
}

test('the language pill keeps the section the reader is in, the foot included', async () => {
  const { page } = await openLanding(site, '/', {
    locale: 'es-ES',
    viewport: { width: 1440, height: 900 },
  });
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  const hrefAt = async (y) => {
    await page.evaluate((v) => scrollTo({ top: v, behavior: 'instant' }), y);
    await page.waitForTimeout(400);
    await page.evaluate(() => document.activeElement?.blur());
    await page.focus('.bar .langs a:not([aria-current])');
    return page.getAttribute('.bar .langs a:not([aria-current])', 'href');
  };
  const at = (id) =>
    page.evaluate((i) => document.getElementById(i).getBoundingClientRect().top + scrollY - 70, id);
  await page.waitForTimeout(2500);
  const handoff = await at('handoff');
  const phone = await at('phone');
  assert.match(await hrefAt(handoff), /#handoff$/);
  assert.match(await hrefAt(phone), /#phone$/);
  assert.match(
    await hrefAt(await page.evaluate(() => document.documentElement.scrollHeight)),
    /#story-title$/,
  );
});

test('without scripts each demo is its first screen as a picture, not a blank gap', async () => {
  const context = await site.newContext({
    viewport: { width: 1440, height: 900 },
    javaScriptEnabled: false,
    locale: 'es-ES',
  });
  const page = await context.newPage();
  await page.goto(site.server.url);
  const pics = await page.evaluate(() =>
    [...document.querySelectorAll('.scene-nojs img')].map((i) => ({
      src: i.getAttribute('src'),
      w: i.getBoundingClientRect().width,
    })),
  );
  assert.equal(pics.length, 3, 'one picture for each demo');
  for (const p of pics) assert.ok(p.w > 200, `the picture is shown (${p.src})`);
  const gaps = await page.evaluate(() => {
    const out = [];
    for (const id of ['talk', 'handoff', 'phone']) {
      const s = document.getElementById(id);
      const kids = [...s.querySelectorAll('.scene-words, .scene-nojs')];
      const content = kids.reduce((n, e) => n + e.getBoundingClientRect().height, 0);
      const cs = getComputedStyle(s);
      out.push({
        id,
        height: s.getBoundingClientRect().height,
        content,
        pad: Number.parseFloat(cs.paddingTop) + Number.parseFloat(cs.paddingBottom),
      });
    }
    return out;
  });
  for (const g of gaps)
    assert.ok(
      g.height - g.content - g.pad < 200,
      `the ${g.id} section has no blank stretch (${g.height} for ${g.content} and ${g.pad} of padding)`,
    );
});
