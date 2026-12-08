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
