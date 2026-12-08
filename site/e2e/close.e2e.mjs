// The close of the page (scripts/spine/close.ts), in a real browser over the built site (npm run build first):
//   - it plays once, when it is reached: idle, then playing, then done, and never again (scrolling away and back leaves
//     it done); while it plays the wordmark's own parts are not on screen twice, and the lanes' layer holds its pieces
//   - it ends in the finished state, the wordmark of the footer, however it is reached: by a fast scroll, by a reload at
//     the foot, with reduced motion, with no script (no `playing` state is ever seen where it is not played)
//   - it leaves no lane behind: the page's two lanes are what they were, the close's pieces are gone, the work still going
//     on keeps its node on the agents' lane and the signature has been written, once
//   - at 1440 and at 390, in both languages, with no sideways scroll
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LOCALES, useSite } from './scene-kit.mjs';

const site = useSite();
const PATHS = { es: '/', en: '/en/' };
const LINE = { es: 'Un agente sigue con el IVA.', en: 'One agent is still on the VAT.' };

async function open(lang, options = {}) {
  const context = await site.newContext({
    viewport: { width: 1440, height: 900 },
    locale: LOCALES[lang],
    colorScheme: 'dark',
    ...options,
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  // every state the close is in, and every frame in which its pieces and the finished wordmark are both there
  await page.addInitScript(() => {
    window.__states = [];
    window.__twice = 0;
    // how many times the signature's hand has been told to write
    window.__signs = 0;
    document.addEventListener('DOMContentLoaded', () => {
      const sig = document.querySelector('[data-sig]');
      let was = false;
      if (sig)
        new MutationObserver(() => {
          const now = sig.hasAttribute('data-signing');
          if (now && !was) window.__signs++;
          was = now;
        }).observe(sig, { attributes: true, attributeFilter: ['data-signing'] });
    });
    const watch = () => {
      const el = document.querySelector('[data-close]');
      if (!el) return requestAnimationFrame(watch);
      const note = () => {
        const s = el.dataset.state;
        if (s && window.__states.at(-1) !== s) window.__states.push(s);
      };
      new MutationObserver(note).observe(el, { attributes: true, attributeFilter: ['data-state'] });
      note();
      const frame = () => {
        const mark = el.querySelector('svg[data-wordmark]');
        const shown = mark && getComputedStyle(mark).visibility !== 'hidden';
        const pieces =
          document.querySelectorAll('.sp-close *').length > 0 ||
          !!el.querySelector('.close-letters');
        if (shown && pieces) window.__twice++;
        requestAnimationFrame(frame);
      };
      frame();
    };
    document.addEventListener('DOMContentLoaded', watch);
  });
  await page.goto(site.server.url + PATHS[lang]);
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape'); // skips the intro
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  return { page, problems };
}

const states = (page) => page.evaluate(() => window.__states);
const state = (page) => page.evaluate(() => document.querySelector('[data-close]').dataset.state);
const toFoot = (page) =>
  page.evaluate(() =>
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
  );
// the reader has moved the page himself (a wheel), so that arriving at the foot is not taken for the browser's restoring it
const moved = async (page) => {
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 30);
  await page.waitForTimeout(150);
};

// what the two lanes of the route are: their shapes, and the number of pieces of the close in the layer
const lanes = (page) =>
  page.evaluate(() => ({
    d: [...document.querySelectorAll('.spine path.ln')].map((p) => p.getAttribute('d')),
    pieces: document.querySelectorAll('.sp-close *').length,
    letters: document.querySelectorAll('.close-letters').length,
  }));

for (const [name, viewport, touch] of [
  ['desktop', { width: 1440, height: 900 }, false],
  ['phone', { width: 390, height: 844 }, true],
]) {
  describe(`the close, ${name}`, () => {
    test('plays once, when it is reached, and ends as the finished wordmark', async () => {
      const { page, problems } = await open('es', { viewport, hasTouch: touch, isMobile: touch });
      await page.waitForTimeout(2200);
      assert.equal(await state(page), 'idle', 'waiting, before it is reached');
      assert.deepEqual(await states(page), ['idle']);
      const before = await lanes(page);
      assert.equal(before.pieces, 0);
      await moved(page);
      await toFoot(page);
      await page.waitForFunction(
        () => document.querySelector('[data-close]').dataset.state === 'playing',
        null,
        { timeout: 5000 },
      );
      // while it plays the layer holds its pieces and the letters stand over the wordmark
      const during = await lanes(page);
      assert.ok(
        during.pieces > 5,
        `the ring, the lanes and the light are in the layer (${during.pieces})`,
      );
      assert.equal(during.letters, 1);
      assert.equal(
        await page.evaluate(
          () => getComputedStyle(document.querySelector('.close svg[data-wordmark]')).visibility,
        ),
        'hidden',
        'the wordmark of the footer is what it plays towards, not on screen yet',
      );
      await page.waitForFunction(
        () => document.querySelector('[data-close]').dataset.state === 'done',
        null,
        { timeout: 8000 },
      );
      assert.deepEqual(await states(page), ['idle', 'playing', 'done']);
      const after = await lanes(page);
      assert.equal(after.pieces, 0, 'no piece of it is left in the lanes layer');
      assert.equal(after.letters, 0, 'nor the letters over the wordmark');
      assert.equal(
        await page.evaluate(
          () => getComputedStyle(document.querySelector('.close svg[data-wordmark]')).visibility,
        ),
        'visible',
      );
      assert.equal(
        await page.evaluate(() => window.__twice),
        0,
        'the wordmark and its pieces were never on screen together',
      );
      // the lanes have left the work: no light lies along them under its node
      await page.waitForTimeout(900);
      const glow = await page.evaluate(() => ({
        lights: document.querySelectorAll('.sp-lit [data-on], .sp-carries [data-on]').length,
        // the ground between the work still going on (the line under its chip) and the wordmark is a stretch of a pen, not a screen
        gap:
          document.querySelector('.close svg[data-wordmark]').getBoundingClientRect().top -
          document.querySelector('.close-line').getBoundingClientRect().bottom,
      }));
      assert.equal(glow.lights, 0, 'no light is left under the work still going on');
      assert.ok(glow.gap <= 230, `${glow.gap}px of empty ground between the chip and the wordmark`);
      // the line about the name has resolved and the hand has written the signature once, then gave way to the type
      await page.waitForTimeout(1800);
      const end = await page.evaluate(() => ({
        origin: getComputedStyle(document.querySelector('.foot-origin')).opacity,
        signs: window.__signs,
        wide: document.documentElement.scrollWidth - innerWidth,
      }));
      assert.equal(end.origin, '1');
      assert.equal(end.signs, 1, 'the signature is written once, after the close');
      await page.waitForFunction(
        () => !document.querySelector('[data-sig]').hasAttribute('data-signing'),
        null,
        {
          timeout: 5000,
        },
      );
      await page.waitForTimeout(900);
      const rest = await page.evaluate(() => ({
        name: getComputedStyle(document.querySelector('[data-sig] .name')).opacity,
        ink: getComputedStyle(document.querySelector('[data-sig] .ink')).opacity,
        offset: getComputedStyle(document.querySelector('[data-sig] .stroke')).strokeDashoffset,
      }));
      assert.equal(rest.name, '1', 'the type is back');
      assert.equal(rest.ink, '0', 'the hand is gone');
      assert.ok(Number.parseFloat(rest.offset) > 100, 'the stroke is ready for the next time');
      assert.ok(end.wide <= 0, `no sideways scroll (${end.wide}px)`);
      // it is not played again: away, and back
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(600);
      await toFoot(page);
      await page.waitForTimeout(900);
      assert.deepEqual(await states(page), ['idle', 'playing', 'done'], 'it plays once');
      assert.deepEqual(problems, []);
    });

    test('leaves the lanes where they were: two lines, the same, with the work still going on at the end of them', async () => {
      const { page, problems } = await open('es', { viewport, hasTouch: touch, isMobile: touch });
      await page.waitForTimeout(2200);
      await moved(page);
      await toFoot(page);
      await page.waitForFunction(
        () => document.querySelector('[data-close]').dataset.state === 'done',
        null,
        { timeout: 12000 },
      );
      await page.waitForTimeout(1500);
      const foot = await page.evaluate(() => {
        const lag = document.querySelector('.spine path.lag');
        const end = lag.getPointAtLength(Number.parseFloat(getComputedStyle(lag).strokeDasharray));
        const chip = document.querySelector('.close-chip').getBoundingClientRect();
        const main = document.querySelector('main').getBoundingClientRect();
        const chipMid = chip.top + chip.height / 2;
        const nodes = [...document.querySelectorAll('.sp-nodes .sn')].map((n) =>
          n.getBoundingClientRect(),
        );
        // the node beside the chip
        const last = nodes.sort(
          (a, b) =>
            Math.abs(a.top + a.height / 2 - chipMid) - Math.abs(b.top + b.height / 2 - chipMid),
        )[0];
        return {
          lanes: document.querySelectorAll('.spine path.ln').length,
          endY: end.y + main.top,
          chipMid,
          lastMid: last.top + last.height / 2,
          lastX: last.left + last.width / 2,
          text: document.querySelector('.close-line').textContent,
        };
      });
      assert.equal(foot.lanes, 2, 'one line each');
      assert.ok(
        Math.abs(foot.endY - foot.chipMid) < 24,
        `the agents' lane ends at the work still going on (${foot.endY} vs ${foot.chipMid})`,
      );
      assert.ok(Math.abs(foot.lastMid - foot.chipMid) < 24, 'its node is beside its chip');
      assert.ok(foot.lastX < 60, `on the agents' lane, in the margin (${foot.lastX})`);
      assert.equal(foot.text, LINE.es);
      // away and back: the lanes draw as they did, and the close adds nothing to them
      const d0 = (await lanes(page)).d;
      await page.evaluate(() => scrollTo({ top: 3000, behavior: 'instant' }));
      await page.waitForTimeout(800);
      await toFoot(page);
      await page.waitForTimeout(1500);
      const again = await lanes(page);
      assert.deepEqual(again.d, d0, 'the lanes are the same lines');
      assert.equal(again.pieces, 0);
      assert.deepEqual(problems, []);
    });
  });
}

for (const lang of ['es', 'en']) {
  describe(`the close in its other ways, ${lang}`, () => {
    test('a reload at the foot ends in the finished state, never played', async () => {
      const { page, problems } = await open(lang);
      await page.waitForTimeout(800);
      await toFoot(page);
      await page.waitForTimeout(800);
      await page.reload();
      await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
      await page.waitForTimeout(2200);
      assert.ok(
        (await page.evaluate(() => scrollY)) > 3000,
        'the browser put the reader back at the foot',
      );
      assert.equal(await state(page), 'done');
      assert.ok(
        !(await states(page)).includes('playing'),
        `it was not played: ${await states(page)}`,
      );
      assert.equal(await page.evaluate(() => window.__twice), 0);
      assert.equal((await lanes(page)).pieces, 0);
      assert.equal(
        await page.evaluate(
          () => getComputedStyle(document.querySelector('.close svg[data-wordmark]')).visibility,
        ),
        'visible',
      );
      // the foot was not reached through the close: the hand writes once when the signature is seen
      await page.waitForFunction(() => window.__signs === 1, null, { timeout: 5000 });
      assert.equal(
        await page.evaluate(() => document.querySelector('.close-line').textContent),
        LINE[lang],
      );
      assert.deepEqual(problems, []);
    });

    test('reduced motion: the finished state at once, with the signature in type only', async () => {
      const { page, problems } = await open(lang, { reducedMotion: 'reduce' });
      await page.waitForTimeout(1500);
      assert.equal(await state(page), 'done', 'done before it is even reached');
      await moved(page);
      await toFoot(page);
      await page.waitForTimeout(500);
      assert.deepEqual(await states(page), ['done']);
      const s = await page.evaluate(() => ({
        mark: getComputedStyle(document.querySelector('.close svg[data-wordmark]')).visibility,
        origin: getComputedStyle(document.querySelector('.foot-origin')).opacity,
        signs: window.__signs,
        hand: getComputedStyle(document.querySelector('[data-sig] .ink')).display,
        pieces: document.querySelectorAll('.sp-close *').length,
      }));
      assert.deepEqual(s, { mark: 'visible', origin: '1', signs: 0, hand: 'none', pieces: 0 });
      assert.deepEqual(problems, []);
    });

    test('with no script the finished wordmark, the line, and the signature in type are there', async () => {
      const context = await site.newContext({
        viewport: { width: 1440, height: 900 },
        locale: LOCALES[lang],
        javaScriptEnabled: false,
      });
      const page = await context.newPage();
      await page.goto(site.server.url + PATHS[lang]);
      const s = await page.evaluate(() => ({
        mark: getComputedStyle(document.querySelector('.close svg[data-wordmark]')).visibility,
        parts: document.querySelectorAll(
          '.close svg[data-wordmark] .wm-ring, .close svg[data-wordmark] .wm-dot, .close svg[data-wordmark] .wm-l',
        ).length,
        origin: getComputedStyle(document.querySelector('.foot-origin')).opacity,
        name: getComputedStyle(document.querySelector('[data-sig] .name')).opacity,
        line: document.querySelector('.close-line').textContent,
        state: document.querySelector('[data-close]').dataset.state ?? null,
      }));
      assert.deepEqual(s, {
        mark: 'visible',
        parts: 5,
        origin: '1',
        name: '1',
        line: LINE[lang],
        state: null,
      });
    });
  });
}

describe('the close waits for the reader', () => {
  test('long after the page has loaded the wordmark and the line are still waiting, and the signature has not written', async () => {
    const { page, problems } = await open('es');
    await page.waitForTimeout(8500);
    assert.equal(await state(page), 'idle');
    const s = await page.evaluate(() => ({
      mark: getComputedStyle(document.querySelector('.close svg[data-wordmark]')).visibility,
      origin: getComputedStyle(document.querySelector('.foot-origin')).opacity,
      signs: window.__signs,
      name: getComputedStyle(document.querySelector('[data-sig] .name')).opacity,
    }));
    assert.equal(s.mark, 'hidden');
    assert.equal(s.origin, '0');
    assert.equal(s.signs, 0, 'the hand has not written');
    assert.equal(s.name, '1', 'the signature rests in type');
    assert.deepEqual(problems, []);
  });

  test('a tall screen reaches the foot before the middle of the close is at 62%: it plays there', async () => {
    const { page, problems } = await open('es', { viewport: { width: 1920, height: 2200 } });
    await page.waitForTimeout(2600);
    await moved(page);
    await toFoot(page);
    await page.waitForFunction(
      () => document.querySelector('[data-close]').dataset.state === 'done',
      null,
      { timeout: 12000 },
    );
    assert.deepEqual(await states(page), ['idle', 'playing', 'done']);
    assert.deepEqual(problems, []);
  });
});

describe('the close, in the light', () => {
  test('it draws and ends in the light theme too, with the ring and the dot in their own colours', async () => {
    const { page, problems } = await open('es', { colorScheme: 'light' });
    await page.waitForTimeout(2200);
    await moved(page);
    await toFoot(page);
    await page.waitForFunction(
      () => document.querySelector('[data-close]').dataset.state === 'done',
      null,
      { timeout: 12000 },
    );
    const c = await page.evaluate(() => ({
      ring: getComputedStyle(document.querySelector('.wm-ring')).stroke,
      dot: getComputedStyle(document.querySelector('.wm-dot')).fill,
      ink: getComputedStyle(document.querySelector('.wm-l')).fill,
    }));
    assert.equal(c.ring, c.ink, 'the ring is the ink of the letters');
    assert.notEqual(c.dot, c.ink, 'the dot is the mark’s own');
    assert.deepEqual(problems, []);
  });
});
