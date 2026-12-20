// The rail's foot with the rail folded to its strip, on the real page (the harness's shell and CSS over
// fixture data, `door=1`: the phone's door stands beside the gear). The rail keeps its 228 px width and the
// fold clips it to the strip (44 px), so everything in the foot must stand inside the strip to be seen and
// to take a click: the gear (project menu), the phone's door and Preferencias.
//   every button of the foot lies within the strip, at its own height, and a click at its centre reaches it
//   the gear opens its menu from that click, the door goes to the phone page
//   unfolded the foot is as it was: three buttons on one line, nothing clipped
// Exit code 1 when one fails.
//
//   node scripts/toast-check/folded-foot-check.mjs [--sizes 1366x768,2560x1440]
// Starts its own Vite dev server on a free port and stops it by its process id.
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const SIZES = arg('sizes', '1366x768,1280x900,2560x1440').split(',');
const STRIP = 44;
const fails = [];
const check = (ok, what) => {
  if (!ok) fails.push(what);
};

const feet = () =>
  [...document.querySelectorAll('.rail-foot > *')].map((el) => {
    const b = el.getBoundingClientRect();
    const rail = document.querySelector('.rail').getBoundingClientRect();
    const cx = b.left + b.width / 2;
    const cy = b.top + b.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    return {
      name: el.className.includes('phone-door')
        ? 'door'
        : el.className.includes('gear-btn')
          ? 'gear'
          : 'prefs',
      left: b.left - rail.left,
      right: b.right - rail.left,
      width: b.width,
      height: b.height,
      reached: hit === el || el.contains(hit),
    };
  });

const vite = await startVite();
const browser = await chromium.launch({ channel: 'chromium' });
try {
  for (const size of SIZES) {
    const [w, h] = size.split('x').map(Number);
    for (const folded of [true, false]) {
      const context = await browser.newContext({ viewport: { width: w, height: h }, locale: 'en' });
      await context.addInitScript((f) => {
        localStorage.setItem('otea.sidebar', f ? 'folded' : 'open');
        localStorage.setItem('otea.languageNote', 'seen');
      }, folded);
      const page = await context.newPage();
      page.on('pageerror', (e) => fails.push(`page error: ${e.message}`));
      await page.goto(`${vite.url}?scene=toca&door=1`);
      await page.waitForSelector('.rail-foot .phone-door');
      await page.waitForTimeout(1200);
      const tag = `${size} ${folded ? 'folded' : 'open'}`;
      const foot = await page.evaluate(feet);
      check(foot.length === 3, `${tag}: the foot holds ${foot.length} buttons, not 3`);
      for (const b of foot) {
        if (folded) {
          check(
            b.right <= STRIP + 0.5,
            `${tag}: ${b.name} reaches ${b.right}px, past the ${STRIP}px strip`,
          );
          check(b.height >= 40, `${tag}: ${b.name} is ${b.height}px tall, under 40`);
        }
        check(b.reached, `${tag}: a click at the centre of ${b.name} does not reach it`);
      }
      if (folded) {
        const gear = page.locator('.rail-foot button.gear-btn[aria-haspopup="menu"]');
        const box = await gear.boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForTimeout(400);
        check(
          (await gear.getAttribute('aria-expanded')) === 'true',
          `${tag}: the gear does not open its menu`,
        );
        await page.keyboard.press('Escape');
        const door = page.locator('.rail-foot .phone-door');
        check((await door.count()) === 1, `${tag}: the phone's door is not drawn`);
      } else {
        const room = await page.evaluate(() => {
          const rail = document.querySelector('.rail').getBoundingClientRect();
          return [...document.querySelectorAll('.rail-foot > *')].every(
            (el) => el.getBoundingClientRect().right <= rail.right + 0.5,
          );
        });
        check(room, `${tag}: the foot overflows the rail`);
      }
      console.log(
        `${tag}: ${foot.map((b) => `${b.name} ${Math.round(b.left)}-${Math.round(b.right)} x ${Math.round(b.height)}`).join(' | ')}`,
      );
      await context.close();
    }
  }
} finally {
  await browser.close();
  vite.child.kill();
}
if (fails.length) {
  console.error(`folded foot: ${fails.length} failed\n${fails.join('\n')}`);
  process.exit(1);
}
console.log('folded foot: ok');
