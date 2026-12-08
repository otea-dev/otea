// What a visitor would notice, through the public page, in a real browser over the built site (npm run build first):
//   - the page loads in Spanish and English with no error, and never scrolls sideways
//   - the intro ends, can be skipped, shows its final state under reduced motion, and the page reads without scripts
//   - each demo reaches its end (on a desk, and on a phone), can be paused, and a click in it decides
//   - the menu and the header's links land on their section; the theme and the language switch
//   - the close ends in the wordmark; the docs load, have a sidebar and search
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openLanding, toStage, useSite, waitFrame } from './scene-kit.mjs';

const site = useSite();
const LANDING = { es: ['/', 'es-ES'], en: ['/en/', 'en-US'] };
const PHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};

// The landing with its intro skipped (a key does it, as it does for a visitor).
async function landing(lang, options = {}, { skip = true } = {}) {
  const [path, locale] = LANDING[lang];
  const { page, problems } = await openLanding(site, path, { locale, ...options });
  await page.waitForSelector('#stage');
  if (skip) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('#stage[data-intro="done"]', { timeout: 5000 });
  }
  return { page, problems };
}
const html = (page, name) => page.evaluate((n) => document.documentElement.dataset[n], name);
const sceneDone = (page, timeout = 90000) =>
  page.waitForFunction(() => document.documentElement.dataset.sceneState === 'done', null, {
    timeout,
  });

describe('the page loads', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: no console error, no failed request`, async () => {
      const [path, locale] = LANDING[lang];
      const context = await site.newContext({ viewport: { width: 1440, height: 900 }, locale });
      const page = await context.newPage();
      const problems = [];
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
      page.on('requestfailed', (r) => problems.push(`failed: ${r.url()}`));
      page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()}: ${r.url()}`));
      await page.goto(site.server.url + path);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
      assert.deepEqual(problems, []);
    });
  }

  test('it never scrolls sideways, at 360, 768, 1440 and 3840', async () => {
    for (const [width, height] of [
      [360, 740],
      [768, 1024],
      [1440, 900],
      [3840, 2160],
    ]) {
      const { page } = await landing('es', { viewport: { width, height } });
      await page.waitForTimeout(300);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(wide <= 0, `${width}: ${wide}px sideways`);
      await page.context().close();
    }
  });
});

describe('the intro', () => {
  const done = (page, timeout) => page.waitForSelector('#stage[data-intro="done"]', { timeout });

  test('it ends by itself', async () => {
    const { page, problems } = await landing('es', {}, { skip: false });
    assert.notEqual(await page.$eval('#stage', (s) => s.dataset.intro), 'done');
    await done(page, 20000);
    assert.equal(await page.locator('#content .hb-bluf').count(), 1);
    assert.deepEqual(problems, []);
  });

  test('a key skips it at once', async () => {
    const { page } = await landing('es', {}, { skip: false });
    await page.waitForTimeout(2800);
    assert.equal(await page.$eval('#stage', (s) => s.dataset.intro), 'playing');
    await page.keyboard.press('Space');
    await done(page, 1500);
    assert.equal(await page.locator('#content .hb-bluf').count(), 1);
  });

  test('with reduced motion it shows its final state at once', async () => {
    const { page } = await landing('es', { reducedMotion: 'reduce' }, { skip: false });
    await done(page, 3000);
    assert.equal(await page.$eval('#hero', (h) => h.dataset.head), 'done');
    assert.equal(await page.locator('#content .hb-bluf').count(), 1);
  });

  test('without scripts the page reads: the exchange and the headline are there', async () => {
    const context = await site.newContext({
      viewport: { width: 1440, height: 900 },
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(`${site.server.url}/`);
    assert.ok(await page.locator('#content .hb-bluf').first().isVisible());
    assert.ok(await page.locator('h1').first().isVisible());
    assert.ok(await page.locator('#download').isVisible());
  });
});

describe('the demos reach their end on a desk', () => {
  for (const frame of ['talk', 'handoff', 'phone']) {
    test(`${frame}`, async () => {
      // the frame on its own plays at once, on a fast clock
      const context = await site.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      const problems = [];
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
      await page.goto(`${site.server.url}/scene/${frame}/?speed=14`);
      await sceneDone(page);
      assert.deepEqual(problems, []);
    });
  }
});

describe('the demos reach their end on a phone', () => {
  for (const frame of ['talk', 'handoff']) {
    test(`${frame}`, async () => {
      const context = await site.newContext(PHONE);
      const page = await context.newPage();
      const problems = [];
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
      await page.goto(`${site.server.url}/scene/${frame}/phone/?speed=14`);
      await sceneDone(page);
      assert.deepEqual(problems, []);
    });
  }
});

describe('the demos answer the person', () => {
  test('a click on Devolver… decides, at once', async () => {
    const context = await site.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(`${site.server.url}/scene/handoff/`);
    await page.waitForFunction(
      () => document.documentElement.dataset.sceneStep === 'decide-1',
      null,
      {
        timeout: 30000,
      },
    );
    await page.locator('article.sheet .acts .actions .btn').nth(1).click();
    await page.waitForFunction(
      () => document.documentElement.dataset.sceneChoice === 'sendBack',
      null,
      {
        timeout: 3000,
      },
    );
    assert.equal(await html(page, 'sceneBy'), 'click');
  });

  test('a visible control pauses the scene and lets it go on', async () => {
    const { page } = await landing('es');
    await toStage(page, 'handoff');
    await waitFrame(page, 'handoff', 'sceneState', 'playing', 20000);
    const btn = page.locator('#handoff [data-pause]');
    await btn.click();
    await waitFrame(page, 'handoff', 'sceneState', 'paused', 3000);
    const step = () =>
      page.evaluate(
        () =>
          document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
            .sceneStep,
      );
    const at = await step();
    await page.waitForTimeout(2500);
    assert.equal(await step(), at, 'it did not move on while paused');
    await btn.click();
    await waitFrame(page, 'handoff', 'sceneState', 'playing', 3000);
  });
});

describe('the header', () => {
  test('its links land on their section, on a desk', async () => {
    const { page } = await landing('es');
    for (const [id, nav] of [
      ['install', 'install'],
      ['not', 'not'],
      ['what', 'what'],
    ]) {
      await page.click(`.links a[data-nav="${nav}"]`);
      await page.waitForFunction(
        (i) => {
          const s = document.getElementById(i);
          const top = (
            s.hasAttribute('data-held') ? s.querySelector(':scope > .hold-in') : s
          ).getBoundingClientRect().top;
          return top > 40 && top < 100;
        },
        id,
        { timeout: 8000 },
      );
    }
  });

  test('on a phone the links are a menu, and choosing one closes it and lands there', async () => {
    const { page } = await landing('es', PHONE);
    await page.tap('#menu-btn');
    assert.equal(await page.getAttribute('#menu-btn', 'aria-expanded'), 'true');
    await page.tap('.links a[data-nav="install"]');
    assert.equal(await page.getAttribute('#menu-btn', 'aria-expanded'), 'false');
    await page.waitForFunction(
      () => {
        const top = document.getElementById('install').getBoundingClientRect().top;
        return top >= 40 && top <= 100;
      },
      null,
      { timeout: 8000 },
    );
  });

  test('the theme switches, and the docs keep the choice', async () => {
    const { page } = await landing('es');
    const theme = () => html(page, 'theme');
    assert.equal(await theme(), 'dark');
    await page.click('#theme');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, {
      timeout: 3000,
    });
    await page.waitForTimeout(1200);
    await page.goto(`${site.server.url}/docs/`);
    assert.equal(await theme(), 'light');
  });

  test('the language switches to the same place in the other language', async () => {
    const { page } = await landing('es');
    await page.evaluate(() =>
      scrollTo({ top: document.getElementById('install').offsetTop, behavior: 'instant' }),
    );
    await page.waitForTimeout(500);
    await page.click('.bar .langs a:not([aria-current])');
    await page.waitForURL(/\/en\/#install$/);
    assert.equal(await page.getAttribute('.bar .langs a[aria-current]', 'hreflang'), 'en');
  });
});

describe('the download button', () => {
  const MAC =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  const AGENTS = [
    [
      'Windows',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
      'Descargar para Windows',
    ],
    ['macOS', MAC, 'Descargar para macOS'],
    [
      'Linux',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
      'Descargar para Linux',
    ],
    [
      'an unknown system',
      'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
      'Descargar la app',
    ],
  ];
  test('names the visitor’s system, and never guesses one', async () => {
    for (const [os, userAgent, label] of AGENTS) {
      const context = await site.newContext({
        userAgent,
        locale: 'es-ES',
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      await page.goto(`${site.server.url}/`);
      await page.waitForSelector('#os');
      assert.equal((await page.$eval('#download', (a) => a.textContent)).trim(), label, os);
      await context.close();
    }
  });
});

describe('the close', () => {
  test('it ends in the wordmark', async () => {
    const { page, problems } = await landing('es');
    await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    await page.mouse.move(400, 400);
    await page.mouse.wheel(0, 30);
    await page.waitForTimeout(150);
    await page.evaluate(() =>
      scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
    );
    await page.waitForFunction(
      () => document.querySelector('[data-close]').dataset.state === 'done',
      null,
      { timeout: 15000 },
    );
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.querySelector('.close svg[data-wordmark]')).visibility,
      ),
      'visible',
    );
    assert.deepEqual(problems, []);
  });
});

describe('the docs', () => {
  test('a page loads with its sidebar, and a link of the sidebar goes to another page', async () => {
    const context = await site.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${site.server.url}/docs/getting-started/`);
    assert.ok(await page.locator('h1').first().isVisible());
    const links = page.locator('nav.sidebar a, .sidebar-content a');
    assert.ok((await links.count()) > 5);
    const here = page.url();
    await links.nth(2).click();
    await page.waitForURL((url) => url.href !== here);
    assert.ok(await page.locator('h1').first().isVisible());
  });

  test('search finds a page', async () => {
    const context = await site.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${site.server.url}/docs/`);
    await page.click('site-search button');
    await page.fill('dialog input', 'asistente');
    await page.waitForSelector('dialog a[href*="/docs/"]', { timeout: 15000 });
  });
});
