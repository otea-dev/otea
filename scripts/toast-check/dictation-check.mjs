// The whole tap of dictation in a real browser, on a narrow phone and on the desk: one tap starts
// it and it goes on listening, a second box rises over the message box, which does not change (same
// place, same size, drawn over the new one; a thread at its foot stays there), the words land in it,
// and a second tap ends it and leaves nothing behind. Chrome's fake microphone speaks; the model is a
// stand-in (`ear=fake`, main.tsx). Exit code 1 on the first thing that does not hold.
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
  const strip = document.querySelector('.vc-strip:not([data-leaving])');
  const box = document.querySelector('.hb-composer');
  const mic = box?.querySelector('.vc-mic');
  const field = box?.querySelector('textarea');
  const chat = document.querySelector('.hb-chat');
  const row = rect(strip?.querySelector('.vc-strip-in'));
  const around = rect(box);
  // Just under the box's top edge, where the second box's sides still go down.
  const top = document.elementFromPoint(around.left + 2, around.top + around.height / 4);
  return {
    state: mic?.getAttribute('data-state') ?? null,
    strip: strip?.getAttribute('data-kind') ?? null,
    left: document.querySelectorAll('.vc-strip').length,
    // Over the box's top border, its whole width: the line between them is the box's own.
    joined:
      !!row && Math.abs(row.bottom - around.top) < 2 && Math.abs(row.width - around.width) < 1,
    under: !!top && box.contains(top),
    mic: Math.round(rect(mic)?.top ?? 0),
    box: [around.left, around.top, around.width, around.height].map(Math.round).join(),
    boxBottom: Math.round(around?.bottom ?? 0),
    foot: chat ? chat.scrollHeight - chat.scrollTop - chat.clientHeight : 0,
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
    const before = await page.evaluate(measure);
    await page.click('.hb-composer .vc-mic');
    await page.waitForTimeout(4000);
    const during = await page.evaluate(measure);
    // The person writes on until the box grows a line or two: it goes on listening.
    await page.locator('.hb-composer textarea').focus();
    await page.keyboard.type(' y algo que escribo yo mismo'.repeat(4));
    await page.waitForTimeout(800);
    const grown = await page.evaluate(measure);
    await page.click('.hb-composer .vc-mic');
    await page.waitForTimeout(1500);
    const after = await page.evaluate(measure);
    const wrong = [
      grown.state !== 'listening' && `not listening once the box grew (${grown.state})`,
      !grown.joined && 'the second box left the box as it grew',
      during.state !== 'listening' && `not listening (${during.state})`,
      !['listening', 'loading'].includes(during.strip) && `no second box (${during.strip})`,
      !during.joined && 'the second box is not on the box',
      !during.under && 'the box is not drawn over the second one',
      during.box !== before.box && `the box changed (${before.box} to ${during.box})`,
      before.foot < 2 && during.foot >= 2 && `the thread left its foot (${during.foot})`,
      !during.value.includes('mundo entero.') && `no words in the box (${during.value})`,
      after.state !== null && `still ${after.state} after the second tap`,
      after.left !== 0 && 'the strip stayed',
      after.boxBottom !== before.boxBottom && 'the box stayed moved',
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
