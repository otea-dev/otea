// No text over text, in any moment of a demo: each demo is played whole on a phone (390 wide) and once on the desktop
// (1440), a sampler reads the frame every ~80 ms, and no two visible text blocks of different elements may lie over each other
// by more than a couple of px (e2e/text-kit.mjs says what «visible» is: seen, not clipped, not under a sheet that covers it).
// A failure names the pair, the step of the scene and the moment.
//
// To look further than the gate does: TEXT_VIEWPORTS=360x740,412x915,844x390,820x1180 TEXT_LANG=en TEXT_SCHEME=light
// TEXT_SCENES=talk,handoff,phone (touch and a mobile viewport for the ones under 900 wide).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openLanding, toStage, useSite, waitFrame } from './scene-kit.mjs';
import { describe, watchText } from './text-kit.mjs';
import { twice } from './twice.mjs';

const site = useSite();

const sizes = (process.env.TEXT_VIEWPORTS ?? '390x844,1440x900').split(',').map((s) => {
  const [width, height] = s.split('x').map(Number);
  return { width, height };
});
const only = process.env.TEXT_SCENES?.split(',');
const en = process.env.TEXT_LANG === 'en';

async function playWhole(page, id) {
  // the sampler is on before the demo comes into view: the frame plays from its first step to `done`
  const watch = await watchText(page, `#${id}`);
  await toStage(page, id);
  await waitFrame(page, id, 'sceneState', 'done', 90000);
  await page.waitForTimeout(400);
  const report = await watch.read();
  await watch.stop();
  return report;
}

for (const { width, height } of sizes) {
  const small = Math.min(width, height) < 900;
  for (const id of ['talk', 'handoff', 'phone']) {
    if (only && !only.includes(id)) continue;
    test(`no text over text while the ${id} demo plays (${width}x${height})`, (t) =>
      twice(t, async () => {
        const { page, problems } = await openLanding(site, en ? '/en/' : '/', {
          locale: en ? 'en-US' : 'es-ES',
          colorScheme: process.env.TEXT_SCHEME === 'light' ? 'light' : 'dark',
          viewport: { width, height },
          hasTouch: small,
          isMobile: small,
        });
        await page.waitForSelector('#stage');
        await page.keyboard.press('Escape');
        await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
        const report = await playWhole(page, id);
        assert.ok(report.samples > 60, `the sampler read the frame (${report.samples} samples)`);
        assert.equal(report.error, undefined, `the sampler did not fail: ${report.error}`);
        assert.deepEqual(
          report.found.map(describe),
          [],
          `text lies over text in the ${id} demo (${width}x${height}); steps seen: ${report.steps.join(' ')}`,
        );
        assert.deepEqual(problems, [], 'the page logged no errors');
      }));
  }
}
