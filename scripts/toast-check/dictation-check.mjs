// The whole tap of dictation in a real browser, on a narrow phone and on the desk: one tap starts
// it and it goes on listening (nothing of its own counts as covering the box), the bubble stands
// clear of the text box and the microphone, the words land in the box, and a second tap ends it.
// Chrome's fake microphone speaks; the model is a stand-in (`ear=fake`, main.tsx). Exit code 1 on
// the first thing that does not hold.
//
//   node scripts/toast-check/dictation-check.mjs
//
// Starts its own Vite dev server (serve.mjs) on a free port and stops it.
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const SIZES = [
  { name: 'phone 390', width: 390, height: 844, phone: true },
  { name: 'phone 360', width: 360, height: 640, phone: true },
  { name: 'desk', width: 1280, height: 860, phone: false },
];

function measure() {
  const rect = (el) => el?.getBoundingClientRect();
  const bubble = document.querySelector('.vc-bubble:not([data-leaving])');
  const mic = document.querySelector('.hb-composer .vc-mic');
  const field = document.querySelector('.hb-composer textarea');
  const over = (a, b) =>
    !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  return {
    state: mic?.getAttribute('data-state') ?? null,
    bubble: bubble?.getAttribute('data-kind') ?? null,
    overMic: over(rect(bubble), rect(mic)),
    overField: over(rect(bubble), rect(field)),
    value: field?.value ?? '',
  };
}

const server = await startVite();
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
let failed = 0;
try {
  for (const size of SIZES) {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      hasTouch: size.phone,
      isMobile: size.phone,
      permissions: ['microphone'],
    });
    const page = await context.newPage();
    await page.goto(`${server.url}?scene=hablar&ear=fake${size.phone ? '&phone=1' : ''}`);
    await page.waitForSelector('.hb-composer .vc-mic');
    // The first visit's note about the language stands over the foot of the page.
    const note = page.locator('.language-note-host button').first();
    if (await note.isVisible({ timeout: 2000 }).catch(() => false)) await note.click();
    await page.waitForTimeout(800);
    await page.click('.hb-composer .vc-mic');
    await page.waitForTimeout(4000);
    const during = await page.evaluate(measure);
    await page.click('.hb-composer .vc-mic');
    await page.waitForTimeout(1500);
    const after = await page.evaluate(measure);
    const wrong = [
      during.state !== 'listening' && `not listening (${during.state})`,
      !['listening', 'loading'].includes(during.bubble) && `no bubble (${during.bubble})`,
      during.overMic && 'the bubble is over the microphone',
      during.overField && 'the bubble is over the text box',
      !during.value.includes('mundo entero.') && `no words in the box (${during.value})`,
      after.state !== null && `still ${after.state} after the second tap`,
      after.bubble !== null && 'the bubble stayed',
      !after.value.includes('mundo entero.') && `the words were lost (${after.value})`,
    ].filter(Boolean);
    console.log(`${size.name}: ${wrong.length === 0 ? 'ok' : wrong.join('; ')}`);
    failed += wrong.length;
    await context.close();
  }
} finally {
  await browser.close();
  server.child.kill();
}
process.exit(failed === 0 ? 0 : 1);
