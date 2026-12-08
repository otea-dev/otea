// The header's three groups: the brand at the left, the section links centred on the page whatever the sides' widths,
// and the tools at the right (the version when the package has a released one, GitHub as an icon, the language pill, the
// theme). Under 1100px the links are the menu and the sides stay; on a phone GitHub and the version are in the menu. The
// docs' header has the same right group. The edges stand on the page's measure.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LOCALES, useSite } from './scene-kit.mjs';

const site = useSite();
const PATHS = { es: '/', en: '/en/' };
const DOCS = { es: '/docs/getting-started/', en: '/en/docs/getting-started/' };

async function open(path, lang, viewport, options = {}) {
  const context = await site.newContext({
    viewport,
    locale: LOCALES[lang],
    colorScheme: 'dark',
    ...options,
  });
  const page = await context.newPage();
  await page.goto(site.server.url + path);
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape'); // skips the intro
  await page.waitForTimeout(400);
  return page;
}

const boxes = (page) =>
  page.evaluate(() => {
    const box = (e) => {
      if (!e?.getClientRects().length || getComputedStyle(e).display === 'none') return null;
      const r = e.getBoundingClientRect();
      return { l: r.left, r: r.right, w: r.width, h: r.height };
    };
    const links = [...document.querySelectorAll('.bar .links a:not(.menu-only)')].filter(
      (a) => a.getClientRects().length,
    );
    return {
      page: document.documentElement.clientWidth,
      brand: box(document.querySelector('.bar .brand')),
      links: links.length
        ? {
            l: links[0].getBoundingClientRect().left,
            r: links.at(-1).getBoundingClientRect().right,
            n: links.length,
          }
        : null,
      tools: box(document.querySelector('.bar .tools')),
      gh: box(document.querySelector('.bar .gh')),
      pill: box(document.querySelector('.bar .langs')),
      theme: box(document.querySelector('.bar .theme')),
      menu: box(document.getElementById('menu-btn')),
      h1: box(document.querySelector('main h1')),
      toolsOrder: [...document.querySelectorAll('.bar .tools > *')].map(
        (e) => e.className.split(' ')[0],
      ),
    };
  });

describe('the landing header, wide', () => {
  for (const lang of ['es', 'en'])
    for (const w of [1100, 1280, 1440, 1920, 3840]) {
      test(`${lang} ${w}: the links are centred on the page; brand left, tools right, on the page's edges`, async () => {
        const page = await open(PATHS[lang], lang, { width: w, height: 900 });
        const b = await boxes(page);
        assert.ok(b.links, 'the links are in the bar');
        assert.equal(b.links.n, 5, 'what it is, example, install, limits, docs');
        const centre = (b.links.l + b.links.r) / 2;
        assert.ok(
          Math.abs(centre - b.page / 2) <= 1,
          `the links' centre is ${centre}, the page's ${b.page / 2}`,
        );
        assert.ok(
          b.brand.r < b.links.l && b.links.r < b.tools.l,
          'brand, links, tools: in that order',
        );
        assert.ok(
          b.links.l - b.brand.r >= 24 && b.tools.l - b.links.r >= 24,
          'no group touches another',
        );
        // the brand's word and the last control's fill stand on the text's edges (the boxes are 4px larger)
        assert.ok(
          Math.abs(b.brand.l + 4 - b.h1.l) <= 1,
          `brand at ${b.brand.l + 4}, text at ${b.h1.l}`,
        );
        assert.ok(
          Math.abs(b.page - b.h1.l - (b.tools.r - 4)) <= 1,
          `tools end at ${b.tools.r - 4}, the page's measure at ${b.page - b.h1.l}`,
        );
        assert.equal(b.menu, null, 'no menu button');
        // the tools: (version,) GitHub, the language pill, the theme
        assert.deepEqual(
          b.toolsOrder.filter((c) => c !== 'ver'),
          ['ibtn', 'langs', 'ibtn'],
        );
        assert.ok(b.gh.w >= 44 && b.gh.h >= 44, `GitHub is ${b.gh.w}x${b.gh.h}`);
        assert.equal(await page.getAttribute('.bar .gh', 'aria-label'), 'GitHub');
        assert.ok(b.theme.w >= 44 && b.theme.h >= 44);
      });
    }
});

describe('the landing header, narrow', () => {
  test('1099: the links are the menu and the tools and brand stay', async () => {
    const page = await open('/', 'es', { width: 1099, height: 900 });
    const b = await boxes(page);
    assert.equal(b.links, null, 'the links are not in the bar');
    assert.ok(b.menu && b.gh && b.pill && b.theme, 'menu, GitHub, pill and theme');
    assert.ok(b.tools.r <= b.menu.l + 1, 'the tools are before the menu button');
  });

  for (const [w, h] of [
    [360, 740],
    [390, 844],
    [768, 1024],
  ]) {
    test(`${w}x${h}: the bar fits and holds the brand, the pill, the theme and the menu on a phone`, async () => {
      const page = await open(
        '/',
        'es',
        { width: w, height: h },
        { isMobile: true, hasTouch: true },
      );
      const b = await boxes(page);
      assert.ok(b.brand && b.pill && b.theme && b.menu);
      assert.ok(b.menu.r <= b.page, 'nothing past the edge');
      assert.ok(b.brand.r < b.pill.l, 'the brand does not meet the pill');
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      if (w < 600) {
        assert.equal(b.gh, null, 'GitHub is not in the bar on a phone');
        await page.tap('#menu-btn');
        const rows = await page.$$eval('.links a', (as) =>
          as
            .filter((a) => a.getClientRects().length)
            .map((a) => a.textContent.trim().split('\n')[0]),
        );
        assert.ok(rows.includes('GitHub'), `the menu has GitHub (${rows.join(', ')})`);
      } else {
        assert.ok(b.gh, 'GitHub stays in the bar from 600px');
      }
    });
  }
});

describe('the language pill', () => {
  test('is a real link to the other language, the current one marked, and keeps the block read', async () => {
    const page = await open('/', 'es', { width: 1440, height: 900 });
    const pill = await page.$$eval('.bar .langs a', (as) =>
      as.map((a) => ({
        t: a.textContent.trim(),
        href: a.getAttribute('href'),
        current: a.getAttribute('aria-current'),
        lang: a.getAttribute('hreflang'),
      })),
    );
    assert.deepEqual(
      pill.map((a) => [a.t, a.href, a.current, a.lang]),
      [
        ['ES', '/', 'true', 'es'],
        ['EN', '/en/', null, 'en'],
      ],
    );
    // the raised part is under the current language, and moves under the other in English
    const raised = (p) =>
      p.evaluate(() => {
        const pl = document.querySelector('.bar .langs');
        const cur = pl.querySelector('[aria-current]').getBoundingClientRect();
        const t = getComputedStyle(pl, '::before').transform;
        const dx = t === 'none' ? 0 : new DOMMatrix(t).m41;
        const l = pl.getBoundingClientRect().left + 3 + dx;
        return Math.abs(l + 20 - (cur.left + cur.width / 2));
      });
    assert.ok((await raised(page)) <= 1.5, 'under ES');
    await page.evaluate(() =>
      scrollTo({ top: document.getElementById('install').offsetTop, behavior: 'instant' }),
    );
    await page.waitForTimeout(500);
    await page.click('.bar .langs a:not([aria-current])');
    await page.waitForURL(/\/en\/#install$/);
    await page.waitForTimeout(800);
    assert.equal(await page.getAttribute('.bar .langs a[aria-current]', 'hreflang'), 'en');
    assert.ok((await raised(page)) <= 1.5, 'under EN');
  });
});

describe('the docs header', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: the same right group, the pill goes to the same page, the same mark`, async () => {
      const page = await open(DOCS[lang], lang, { width: 1440, height: 900 });
      const g = await page.evaluate(() => {
        const t = document.querySelector('.header .tools');
        return {
          order: [...t.children].map((e) => e.className.split(' ')[0]),
          gh: t.querySelector('.gh').getAttribute('aria-label'),
          ghBox: t.querySelector('.gh').getBoundingClientRect().width,
          pill: [...t.querySelectorAll('.langs a')].map((a) => [
            a.getAttribute('href'),
            a.getAttribute('aria-current'),
          ]),
          brand: !!document.querySelector('.header .brand svg.brand-o'),
          bar: document.querySelector('.header').getBoundingClientRect().height,
        };
      });
      assert.deepEqual(
        g.order.filter((c) => c !== 'ver'),
        ['ibtn', 'langs', 'ibtn'],
      );
      assert.equal(g.gh, 'GitHub');
      assert.ok(g.ghBox >= 44);
      assert.deepEqual(g.pill, [
        [DOCS.es, lang === 'es' ? 'true' : null],
        [DOCS.en, lang === 'en' ? 'true' : null],
      ]);
      assert.ok(g.brand);
      assert.ok(g.bar >= 55 && g.bar <= 57, `the docs' bar is ${g.bar}px`);
    });
  }

  test('on a phone the header keeps the pill and the theme, and the menu has GitHub', async () => {
    const page = await open(
      DOCS.es,
      'es',
      { width: 390, height: 844 },
      { isMobile: true, hasTouch: true },
    );
    const m = await page.evaluate(() => {
      const vis = (s) => {
        const e = document.querySelector(s);
        return !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none';
      };
      return {
        pill: vis('.header .langs'),
        theme: vis('.header .theme'),
        gh: vis('.header .gh'),
        over: document.documentElement.scrollWidth - innerWidth,
      };
    });
    assert.deepEqual([m.pill, m.theme, m.gh], [true, true, false]);
    assert.ok(m.over <= 0);
  });
});
