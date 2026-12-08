// The lanes' nodes: a node is in once the pen's line has reached it and stays; a reader who is taken down the page finds the
// road behind them drawn, and one who goes back up finds it as it was (nothing blinks out, nothing is drawn again).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openLanding, useSite } from './scene-kit.mjs';

const site = useSite();

test('the nodes the pen has passed are there after a jump, and stay when the reader goes back up', async () => {
  const { page, problems } = await openLanding(site, '/', {
    locale: 'es-ES',
    viewport: { width: 1440, height: 900 },
  });
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  const inNow = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.sn[data-on]')].map((n) => n.dataset.node).sort(),
    );
  const scrollToSection = (id) =>
    page.evaluate((i) => {
      const y = document.getElementById(i).getBoundingClientRect().top + scrollY;
      scrollTo({ top: y + 300, behavior: 'instant' });
    }, id);
  await scrollToSection('install');
  await page.waitForTimeout(1200);
  const down = await inNow();
  // the nodes of the paragraph above the demos and the demos' own are in (the route is drawn behind the reader), and Install's
  for (const id of ['what-1', 'what-2', 'handoff', 'phone', 'install'])
    assert.ok(down.includes(id), `${id} is in after a jump to Install`);
  // none of the page's below it, which the pen has not reached
  assert.ok(!down.includes('story-yours'), 'the last node waits for the pen');
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(1200);
  assert.deepEqual(await inNow(), down, 'going back up takes nothing away');
  assert.deepEqual(problems, []);
});

test('the lanes end in one grey line that runs into the o and stays', async () => {
  const { page, problems } = await openLanding(site, '/', {
    locale: 'es-ES',
    viewport: { width: 1440, height: 900 },
  });
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  await page.evaluate(() =>
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
  );
  await page.waitForSelector('[data-close][data-state="done"]', { timeout: 20000 });
  const read = () =>
    page.evaluate(() => {
      const lines = [...document.querySelectorAll('.sp-close .cl-rest')];
      const el = document.querySelector('[data-close] .wm-ring');
      const box = el.getBoundingClientRect();
      // (the box is the ring's geometry; the stroke stands half outside it, in the wordmark's own units)
      const px = box.width / (2 * Number(el.getAttribute('r')));
      const ring = {
        left: box.left - (parseFloat(getComputedStyle(el).strokeWidth) * px) / 2,
        top: box.top,
        height: box.height,
      };
      const ends = lines.map((p) => {
        const b = p.getBoundingClientRect();
        return { right: b.right, visible: getComputedStyle(p).visibility, y: b.bottom };
      });
      return { n: lines.length, ends, ringLeft: ring.left, ringMid: ring.top + ring.height / 2 };
    });
  const at = await read();
  assert.equal(at.n, 2, 'the two lanes are two paths of one line');
  for (const e of at.ends) {
    assert.equal(e.visible, 'visible');
    assert.ok(
      Math.abs(e.right - at.ringLeft) < 2,
      `the line ends at the o's left edge (${e.right} vs ${at.ringLeft})`,
    );
  }
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(300);
  const back = await read();
  assert.equal(back.ends[0].visible, 'visible', 'it stays when the reader goes back up');
  assert.deepEqual(problems, []);
});

test('a reload at the foot of the page comes back to the foot, at once', async () => {
  const { page, problems } = await openLanding(site, '/', {
    locale: 'es-ES',
    viewport: { width: 1440, height: 900 },
  });
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  await page.evaluate(() =>
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
  );
  await page.waitForTimeout(800);
  await page.reload();
  const foot = () =>
    page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY);
  // (not a ride through the page: the position is back within the first second, and it stays)
  await page.waitForFunction(
    () => document.documentElement.scrollHeight - innerHeight - scrollY < 4,
    null,
    { timeout: 2500 },
  );
  await page.waitForTimeout(1500);
  assert.ok((await foot()) < 4, 'it is still at the foot');
  assert.deepEqual(problems, []);
});
