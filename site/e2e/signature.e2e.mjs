// The footer's signature, the owner's own format (as in dotai, astrabestiary and pokerhabits):
//   - one link to the owner's GitHub that opens a new tab safely, with a label that says it opens GitHub
//   - it rests in type ("Site by Lartweib", small, in the page's last row); the hand-drawn stroke is written by the close
//     of the page, once, after the line about Otea's name has resolved, held, and gives way to the type; hover and focus
//     write it too, with no shift
//   - with no script, it is in type; under reduced motion it is only type
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LOCALES, useSite } from './scene-kit.mjs';

const site = useSite();
const PATHS = { es: '/', en: '/en/' };
const LABELS = {
  es: { by: 'Sitio por', label: 'Sitio creado por Lartweib (abre GitHub)' },
  en: { by: 'Site by', label: 'Site built by Lartweib (opens GitHub)' },
};

async function open(lang, options = {}) {
  const context = await site.newContext({
    viewport: { width: 1440, height: 900 },
    locale: LOCALES[lang],
    ...options,
  });
  const page = await context.newPage();
  await page.goto(site.server.url + PATHS[lang]);
  await page.waitForSelector('[data-sig]');
  return page;
}

const toFoot = (page) =>
  page.evaluate(() =>
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
  );
const moved = async (page) => {
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 30);
  await page.waitForTimeout(150);
};

const state = (page) =>
  page.$eval('[data-sig]', (s) => ({
    signing: s.hasAttribute('data-signing'),
    instant: s.hasAttribute('data-instant'),
    name: getComputedStyle(s.querySelector('.name')).opacity,
    ink: getComputedStyle(s.querySelector('.ink')).opacity,
    offset: getComputedStyle(s.querySelector('.stroke')).strokeDashoffset,
    len: s.style.getPropertyValue('--len'),
  }));

for (const lang of ['es', 'en']) {
  describe(`the signature, ${lang}`, () => {
    test('is one safe link to the owner’s GitHub with its own label, and the hand is there', async () => {
      const page = await open(lang);
      const a = await page.$eval('[data-sig]', (s) => ({
        href: s.getAttribute('href'),
        target: s.getAttribute('target'),
        rel: s.getAttribute('rel'),
        label: s.getAttribute('aria-label'),
        by: s.querySelector('.by').textContent,
        name: s.querySelector('.name').textContent,
        word: s.querySelector('.stroke').getAttribute('d').slice(0, 24),
        dot: !!s.querySelector('.dot'),
      }));
      assert.equal(a.href, 'https://github.com/Lartweib');
      assert.equal(a.target, '_blank');
      assert.equal(a.rel, 'noopener noreferrer');
      assert.equal(a.label, LABELS[lang].label);
      assert.equal(a.by, LABELS[lang].by);
      assert.equal(a.name, 'Lartweib');
      assert.equal(a.word, 'M4.8 13.6c1.4-1.7 2.9-3.');
      assert.ok(a.dot, 'the dot of the i is Otea’s dot');
      assert.equal(
        await page.locator('.foot a[href="https://github.com/Lartweib"]').count(),
        1,
        'one link',
      );
    });
  });
}

describe('the signature rests in type and writes itself', () => {
  test('after the close, once: the hand writes, holds, and gives way to the type', async () => {
    const page = await open('es', {
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    await page.waitForTimeout(2300);
    const before = await state(page);
    assert.equal(before.signing, false, 'not before the close');
    assert.equal(before.name, '1', 'the name rests in type');
    assert.equal(before.ink, '0');
    await moved(page);
    await toFoot(page);
    await page.waitForFunction(
      () => document.querySelector('[data-sig]').hasAttribute('data-signing'),
      null,
      { timeout: 9000 },
    );
    // the line about the name has resolved by then
    assert.equal(
      await page.$eval('.foot-origin', (o) => getComputedStyle(o).opacity !== '0'),
      true,
    );
    await page.waitForTimeout(500);
    const mid = await state(page);
    assert.equal(mid.ink, '1', 'the hand is there');
    assert.equal(mid.name, '0', 'the type has given way');
    assert.ok(
      Number.parseFloat(mid.offset) > 0 &&
        Number.parseFloat(mid.offset) < Number.parseFloat(mid.len),
      'mid-stroke',
    );
    await page.waitForFunction(
      () => !document.querySelector('[data-sig]').hasAttribute('data-signing'),
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(900);
    const after = await state(page);
    assert.equal(after.name, '1', 'the type is back');
    assert.equal(after.ink, '0');
    // and it writes once: away and back, it stays in type
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(300);
    await toFoot(page);
    await page.waitForTimeout(800);
    assert.equal((await state(page)).signing, false, 'it writes once');
  });

  test('on hover and on focus the hand writes, and the box does not move', async () => {
    const page = await open('en', { reducedMotion: 'no-preference' });
    await page.waitForTimeout(500);
    const box = () =>
      page.$eval('[data-sig]', (s) =>
        JSON.stringify([s.getBoundingClientRect().width, s.getBoundingClientRect().height]),
      );
    const slot = () =>
      page.$eval('[data-sig] .hand', (s) =>
        JSON.stringify([s.getBoundingClientRect().width, s.getBoundingClientRect().height]),
      );
    const [b0, s0] = [await box(), await slot()];
    await page.hover('[data-sig]');
    await page.waitForTimeout(500);
    assert.equal((await state(page)).ink, '1');
    assert.deepEqual([await box(), await slot()], [b0, s0], 'no layout shift');
    await page.mouse.move(10, 10);
    // (reaching the foot may have started the one-time draw as well: it ends on its own)
    await page.waitForFunction(
      () => !document.querySelector('[data-sig]').hasAttribute('data-signing'),
      null,
      { timeout: 6000 },
    );
    await page.waitForTimeout(1200);
    assert.equal((await state(page)).name, '1', 'the type is back');
  });

  test('is small and quiet: the type of the row, the hand no wider than its name and ring', async () => {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const page = await open('en', { viewport, reducedMotion: 'reduce' });
      const m = await page.$eval('[data-sig]', (s) => ({
        slot: s.querySelector('.hand').getBoundingClientRect().width,
        size: getComputedStyle(s.querySelector('.by')).fontSize,
        name: getComputedStyle(s.querySelector('.name')).fontSize,
      }));
      assert.ok(m.slot > 50 && m.slot < 90, `${m.slot}px at ${viewport.width}`);
      assert.equal(m.size, '14px');
      assert.equal(m.name, '16px');
    }
  });

  test('under reduced motion it is only type: no hand, not even on hover', async () => {
    const page = await open('es', { reducedMotion: 'reduce' });
    await page.waitForTimeout(600);
    const s = await state(page);
    assert.equal(s.instant, true);
    assert.equal(s.signing, false);
    await page.hover('[data-sig]');
    await page.waitForTimeout(400);
    const h = await page.$eval('[data-sig]', (e) => ({
      ink: getComputedStyle(e.querySelector('.ink')).display,
      name: getComputedStyle(e.querySelector('.name')).opacity,
    }));
    assert.deepEqual(h, { ink: 'none', name: '1' });
  });

  test('with no script it is in type', async () => {
    const context = await site.newContext({
      viewport: { width: 1440, height: 900 },
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(site.server.url + '/');
    const s = await page.$eval('[data-sig]', (e) => [
      getComputedStyle(e.querySelector('.name')).opacity,
      getComputedStyle(e.querySelector('.ink')).opacity,
    ]);
    assert.deepEqual(s, ['1', '0']);
  });
});
