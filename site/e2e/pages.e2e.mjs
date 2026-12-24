// What a visitor would notice on the site's own pages, in a real browser over the built site (npm run build
// first):
//   - every page loads with no error and asks nothing of another host, and never scrolls sideways
//   - the addresses other pages link to still land; the header's links, the theme and the language switch
//   - under reduced motion nothing moves; without scripts the pages still read
//   - «Diagramas»' canvas walks a route, on the page and in the playground; the docs have a sidebar and search
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DESK, PAGES, PHONE, useSite } from './site-kit.mjs';

const site = useSite();
const EVERY = Object.values(PAGES).flatMap((p) => Object.values(p));
const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme);
const ran = (page) =>
  page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
// the element's top is under the header, in the upper part of the screen
const landed = (page, id) =>
  page.waitForFunction(
    (i) => {
      const top = document.getElementById(i)?.getBoundingClientRect().top;
      return top !== undefined && top > -8 && top < innerHeight * 0.4;
    },
    id,
    { timeout: 8000 },
  );

describe('every page loads', () => {
  for (const path of EVERY) {
    test(`${path}: no error, no failed request, nothing from another host`, async () => {
      const { page, problems, outside } = await site.open(path);
      await page.waitForTimeout(1200);
      assert.deepEqual(problems, []);
      assert.deepEqual(outside, []);
    });
  }

  test('the home does not move under a reader as it settles, on the desk or on a phone', async () => {
    for (const options of [DESK, PHONE]) {
      const { page } = await site.open('/', options);
      // long enough for the scenes to be drawn beforehand, which is done after loading
      await page.waitForTimeout(3500);
      const moved = await page.evaluate(
        () =>
          new Promise((resolve) => {
            new PerformanceObserver((list) =>
              resolve(list.getEntries().reduce((sum, e) => sum + e.value, 0)),
            ).observe({ type: 'layout-shift', buffered: true });
            setTimeout(() => resolve(0), 500);
          }),
      );
      assert.ok(moved < 0.1, `${options.viewport.width}px: layout shift ${moved}`);
      await page.context().close();
    }
  });

  test('the pages are written with the cut fonts alone, and the footer leads to «Diagramas»', async () => {
    for (const lang of ['es', 'en']) {
      for (const path of [PAGES[lang].home, PAGES[lang].section, PAGES[lang].guide]) {
        const context = await site.newContext(PHONE);
        const page = await context.newPage();
        const whole = [];
        // a character the cut fonts lack (scripts/cut-fonts.mjs) brings the whole file beside them
        page.on('request', (r) => {
          if (/(newsreader|schibsted-grotesk)-latin-(?!ext)/.test(r.url())) whole.push(r.url());
        });
        await page.goto(`${site.server.url}${path}`);
        await page.waitForTimeout(700);
        assert.deepEqual(whole, [], path);
        const first = page.locator('.site-foot a').first();
        assert.equal(await first.getAttribute('href'), PAGES[lang].section, path);
        await context.close();
      }
    }
  });

  test('none scrolls sideways, at 320, 360, 768, 1440 and 3840', async () => {
    for (const path of EVERY) {
      for (const [width, height] of [
        [320, 640],
        [360, 740],
        [768, 1024],
        [1440, 900],
        [3840, 2160],
      ]) {
        const { page } = await site.open(path, { viewport: { width, height } });
        await page.waitForTimeout(200);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(wide <= 0, `${path} at ${width}: ${wide}px sideways`);
        await page.context().close();
      }
    }
  });
});

describe('addresses and the header', () => {
  // what the site linked to before, and where each now lands (README, the docs and other sites use them)
  const OLD = {
    what: 'what',
    talk: 'talk',
    'como-funciona': 'como-funciona',
    handoff: 'handoff',
    phone: 'phone',
    install: 'install',
    instalar: 'instalar',
    not: 'not',
  };
  for (const [hash, id] of Object.entries(OLD)) {
    test(`/#${hash} lands on its part of the home`, async () => {
      const { page } = await site.open(`/#${hash}`);
      await landed(page, id);
    });
  }

  test('«Instalar» goes to the install block, from the home and from «Diagramas»', async () => {
    for (const path of ['/', '/diagramas/']) {
      const { page } = await site.open(path, PHONE);
      await page.tap('.site-head a[href$="#instalar"]');
      await page.waitForURL(/\/#instalar$/);
      await landed(page, 'instalar');
      await page.context().close();
    }
  });

  test('the theme switches, and the other pages and the docs keep the choice', async () => {
    const { page } = await site.open('/', { ...DESK, colorScheme: 'dark' });
    assert.equal(await theme(page), 'dark');
    await page.click('[data-theme-switch]');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, {
      timeout: 3000,
    });
    for (const path of ['/diagramas/', '/diagramas/probar/', '/docs/']) {
      await page.goto(site.server.url + path);
      await page.waitForTimeout(300);
      assert.equal(await theme(page), 'light', path);
    }
  });

  test('the language switches to the same page and place in the other language', async () => {
    for (const [from, to] of [
      ['/#instalar', /\/en\/#instalar$/],
      ['/diagramas/', /\/en\/diagrams\/$/],
      ['/diagramas/guia/', /\/en\/diagrams\/guide\/$/],
      ['/en/privacy/', /\/privacidad\/$/],
    ]) {
      const { page } = await site.open(from);
      await page.waitForTimeout(500);
      await page.click('.site-head a[data-lang-link]');
      await page.waitForURL(to);
      await page.context().close();
    }
  });
});

describe('with reduced motion', () => {
  for (const path of ['/', '/en/', '/diagramas/', '/diagramas/guia/']) {
    test(`${path}: nothing moves by itself`, async () => {
      const { page } = await site.open(path, { ...DESK, reducedMotion: 'reduce' });
      await page.waitForTimeout(1500);
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      for (const y of [0, height / 3, (2 * height) / 3]) {
        await page.evaluate((v) => scrollTo({ top: v, behavior: 'instant' }), y);
        await page.waitForTimeout(900);
        assert.equal(await ran(page), 0, `an animation runs at ${Math.round(y)}`);
        const before = await page.screenshot();
        await page.waitForTimeout(900);
        assert.ok(before.equals(await page.screenshot()), `the screen changes at ${Math.round(y)}`);
      }
    });
  }
});

describe('without scripts', () => {
  const still = { viewport: { width: 390, height: 844 }, javaScriptEnabled: false };
  for (const lang of ['es', 'en']) {
    test(`${lang}: the home says what it is, how to install and where to go`, async () => {
      const { page, outside } = await site.open(PAGES[lang].home, still);
      assert.ok(await page.locator('h1:visible').first().isVisible());
      assert.ok(await page.locator('#instalar').isVisible());
      assert.ok(await page.locator('#instalar a[href*="releases"]').first().isVisible());
      assert.ok(await page.locator('main img:visible').count());
      assert.deepEqual(outside, []);
    });

    test(`${lang}: «Diagramas», its guide and the playground still say what they are`, async () => {
      for (const path of [PAGES[lang].section, PAGES[lang].guide]) {
        const { page } = await site.open(path, still);
        assert.ok(await page.locator('h1').first().isVisible(), path);
        assert.equal(await page.locator('[data-copy-guide]:visible').count(), 0, path);
        await page.context().close();
      }
      const { page } = await site.open(PAGES[lang].play, still);
      assert.ok((await page.locator('body').innerText()).length > 40);
    });
  }
});

describe('the canvas of «Diagramas»', () => {
  test('its example walks its route', async () => {
    const { page, problems } = await site.open('/diagramas/');
    await page.click('[data-walk]');
    await page.waitForSelector('.fig-root .dl-world .pg-travel', {
      state: 'attached',
      timeout: 8000,
    });
    assert.deepEqual(problems, []);
  });

  test('the playground draws its example, walks its route and keeps what is moved', async () => {
    const { page, problems } = await site.open('/diagramas/probar/');
    await page.waitForSelector('.dl-box');
    const box = page.locator('.dl-box').first();
    const id = await box.getAttribute('data-id');
    const place = () => page.locator(`.dl-box[data-id="${id}"]`).evaluate((e) => e.style.transform);
    const was = await place();
    const at = await box.boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2 + 90, at.y + at.height / 2 + 60, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(500);
    const moved = await place();
    assert.notEqual(moved, was);
    await page.reload();
    await page.waitForSelector('.dl-box');
    await page.waitForTimeout(500);
    assert.equal(await place(), moved, 'the move is kept in the browser');
    await page.getByRole('button', { name: 'Recorrido' }).click();
    await page.locator('.pg-play .pg-go').click();
    await page.waitForSelector('.pg .dl-world .pg-travel', { state: 'attached', timeout: 8000 });
    assert.deepEqual(problems, []);
  });

  test('in the playground an arrow’s end is taken to another box, and a panel is made room for', async () => {
    const { page, problems } = await site.open('/diagramas/probar/');
    await page.waitForSelector('.dl-box');
    await page.waitForTimeout(500);
    const arrow = page.locator('.dl-edge[role="button"][data-id="cliente_web"]');
    await arrow.focus();
    await page.keyboard.press('Enter');
    const end = await page.locator('[data-grip="end:to"]').boundingBox();
    const bank = await page.locator('.dl-box', { hasText: 'Banco' }).boundingBox();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
    await page.mouse.down();
    await page.mouse.move(bank.x + bank.width / 2, bank.y + bank.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.waitForSelector('.dl-edge[aria-label="Quien compra hacia Banco, compra"]', {
      state: 'attached',
      timeout: 5000,
    });

    // the code's panel comes over the left of the drawing: what is drawn moves clear of it
    await page.getByRole('button', { name: 'Código', exact: true }).click();
    await page.waitForTimeout(900);
    const covered = await page.evaluate(() => {
      const panel = document.querySelector('.pg-code').getBoundingClientRect();
      return [...document.querySelectorAll('.pg .dl-box')].filter(
        (box) => box.getBoundingClientRect().left < panel.right - 1,
      ).length;
    });
    assert.equal(covered, 0, 'boxes left under the panel');
    assert.deepEqual(problems, []);
  });
});

describe('the docs', () => {
  test('a page loads with its sidebar, and a link of the sidebar goes to another page', async () => {
    const { page } = await site.open('/docs/getting-started/');
    assert.ok(await page.locator('h1').first().isVisible());
    const links = page.locator('nav.sidebar a, .sidebar-content a');
    assert.ok((await links.count()) > 5);
    const here = page.url();
    await links.nth(2).click();
    await page.waitForURL((url) => url.href !== here);
    assert.ok(await page.locator('h1').first().isVisible());
  });

  test('search finds a page', async () => {
    const { page } = await site.open('/docs/');
    await page.click('site-search button');
    await page.fill('dialog input', 'asistente');
    await page.waitForSelector('dialog a[href*="/docs/"]', { timeout: 15000 });
  });
});
