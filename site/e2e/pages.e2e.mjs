// What a visitor would notice on the site's own pages, in a real browser over the built site (npm run build
// first):
//   - every page loads with no error and asks nothing of another host, and never scrolls sideways
//   - the addresses other pages link to still land; the header's links, the theme and the language switch
//   - under reduced motion nothing moves; without scripts the pages still read
//   - «Diagramas»' canvas walks a route, on the page and in the playground; the docs have a sidebar and search
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { DESK, PAGES, PHONE, stops, useSite } from './site-kit.mjs';
import { readText } from './text-kit.mjs';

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

// the headings, paragraphs and list items of the page that are laid out and not to be seen
const unseen = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main :is(h1, h2, h3, li, p)')]
      .filter((el) => el.getClientRects().length && el.textContent.trim())
      .filter((el) => {
        let opacity = 1;
        for (let n = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
        return opacity < 0.9 || getComputedStyle(el).visibility === 'hidden';
      })
      .map((el) => el.textContent.trim().slice(0, 50)),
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
      await page.tap('.site-menu summary');
      await page.tap('.site-menu a[href$="#instalar"]');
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

  test('the new theme opens as a circle from the button pressed, on every kind of page', async () => {
    for (const [path, button] of [
      ['/', '[data-theme-switch]'],
      ['/docs/', '[data-theme-switch]'],
      ['/diagramas/probar/', 'button:has(.pg-theme)'],
    ]) {
      const { page, problems } = await site.open(path, { ...DESK, colorScheme: 'light' });
      await page.waitForSelector(button);
      await page.waitForTimeout(500);
      const middle = await page.locator(button).evaluate((b) => {
        const r = b.getBoundingClientRect();
        return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
      });
      await page.click(button);
      const from = await page.waitForFunction(
        () =>
          document
            .getAnimations()
            .find((a) => a.effect?.pseudoElement === '::view-transition-new(root)')
            ?.effect.getKeyframes()[0].clipPath,
        null,
        { timeout: 3000 },
      );
      const [radius, ...at] = (await from.jsonValue()).match(/[\d.]+/g).map(Number);
      assert.deepEqual([radius, ...at.map(Math.round)], [0, ...middle], path);
      await page.waitForFunction(() => !document.querySelector('.theme-ring, .theme-switching'));
      assert.equal(await theme(page), 'dark', path);
      assert.deepEqual(problems, []);
    }
  });

  test('on a phone the header’s menu leads to the site’s other parts, and Escape closes it', async () => {
    const { page } = await site.open('/', PHONE);
    await page.click('.site-menu summary');
    const names = await page.locator('.site-menu a').allTextContents();
    assert.deepEqual(names, ['Diagramas', 'Documentación', 'GitHub', 'Instalar']);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.site-menu a').first().isVisible(), false);
    await page.click('.site-menu summary');
    await page.click('.site-menu a[href="/diagramas/"]');
    await page.waitForURL(/\/diagramas\/$/);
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
      await page.click('.site-head a[data-lang-link]:not([aria-current])');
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

// What the keyboard can reach and is not seen. The comparison's slider is an unseen input over the split:
// it is seen where the split is.
const unseenControls = (page) =>
  page.evaluate(() => {
    const seen = (el) => {
      let opacity = 1;
      for (let n = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
      return opacity >= 0.5 && getComputedStyle(el).visibility !== 'hidden';
    };
    return [...document.querySelectorAll('main :is(a[href], button, input, [tabindex="0"])')]
      .filter((el) => !el.closest('[inert]') && el.getClientRects().length)
      .filter((el) => getComputedStyle(el).visibility !== 'hidden')
      .filter((el) => {
        const shown = el.matches('.k-range')
          ? el.closest('.board').querySelector('.k-split i')
          : el;
        return !seen(shown);
      })
      .map((el) => {
        const scene = el.closest('[data-scene]');
        return `${scene?.dataset.scene}: ${el.getAttribute('class') ?? el.textContent.trim()}`;
      });
  });
// Where the keyboard stands shows no ring.
const noRing = (page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    const shown = at.matches('.k-range')
      ? at.closest('.board').querySelector('.k-split i')
      : at.matches('.w-ring')
        ? at.querySelector('.w-item.facing .w-shot')
        : at;
    const style = shown && getComputedStyle(shown);
    if (style && style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0)
      return null;
    return `${at.tagName} ${at.getAttribute('class') ?? ''} ${at.textContent.trim().slice(0, 30)}`;
  });

describe('the keyboard on the home', () => {
  for (const [name, options] of [
    ['on a desk', DESK],
    ['on a phone', PHONE],
    ['on a desk with reduced motion', { ...DESK, reducedMotion: 'reduce' }],
    ['on a phone with reduced motion', { ...PHONE, reducedMotion: 'reduce' }],
  ]) {
    test(`${name}: reaches nothing that is not seen`, async () => {
      const { page } = await site.open('/', options);
      for await (const stop of stops(page)) assert.deepEqual(await unseenControls(page), [], stop);
    });

    test(`${name}: shows where it stands at every Tab`, async () => {
      const { page } = await site.open('/', options);
      await page.waitForTimeout(500);
      const without = [];
      for (let i = 0; i < 90; i++) {
        await page.keyboard.press('Tab');
        await page.waitForTimeout(150);
        if (await page.evaluate(() => document.activeElement === document.body)) break;
        const missing = await noRing(page);
        if (missing) without.push(missing);
      }
      assert.deepEqual(without, []);
      assert.deepEqual(await unseenControls(page), []);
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

    test(`${lang}: on a desk too, everything there is to read is seen and nothing stands over it`, async () => {
      for (const path of [PAGES[lang].home, PAGES[lang].section, PAGES[lang].guide]) {
        for (const viewport of [DESK.viewport, { width: 1100, height: 620 }]) {
          const { page } = await site.open(path, { viewport, javaScriptEnabled: false });
          assert.deepEqual(await unseen(page), [], `${path} at ${viewport.width}: not seen`);
          // what only a script can do is not offered, and what it would bring into sight stands there
          assert.equal(
            await page.locator('[data-copy]:visible, [data-copy-guide]:visible').count(),
            0,
            `${path}: a button that does nothing`,
          );
          const shown = await page.locator('.more-pics figure').evaluateAll((all) =>
            all.map((f) => {
              const s = getComputedStyle(f);
              return (
                s.visibility === 'visible' && s.opacity === '1' && f.querySelector('img').height > 0
              );
            }),
          );
          if (path === PAGES[lang].home) assert.deepEqual(shown, Array(8).fill(true), path);
          assert.deepEqual(
            (await readText(page)).over,
            [],
            `${path} at ${viewport.width}: text on text`,
          );
          await page.context().close();
        }
      }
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

  test('in the playground the arrow keys move the chosen box, further with Shift, and each move is undone', async () => {
    const { page, problems } = await site.open('/diagramas/probar/');
    await page.waitForSelector('.dl-box');
    await page.waitForTimeout(500);
    const box = page.locator('.dl-box[data-id="web"]');
    const place = () =>
      box.evaluate((e) => (e.style.transform.match(/-?[\d.]+(?=px)/g) ?? []).map(Number));
    const [x, y] = await place();
    await box.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    assert.deepEqual(await place(), [x + 8, y]);
    await page.keyboard.press('Shift+ArrowDown');
    await page.waitForTimeout(300);
    assert.deepEqual(await place(), [x + 8, y + 40]);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(600);
    assert.deepEqual(await place(), [x + 8, y]);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(600);
    assert.deepEqual(await place(), [x, y]);
    assert.deepEqual(problems, []);
  });

  test('in the playground an arrow’s end is taken to another box, and a panel is made room for', async () => {
    const { page, problems } = await site.open('/diagramas/probar/');
    await page.waitForSelector('.dl-box');
    await page.waitForTimeout(500);
    const arrow = page.locator('.dl-edge[role="button"][data-id="cliente_web"]');
    await arrow.focus();
    await page.keyboard.press('Enter');
    // choosing it opens a panel and the drawing slides to make it room: its end is taken once it stands still
    await page.waitForFunction(() => {
      const at = document.querySelector('[data-grip="end:to"]')?.getBoundingClientRect();
      const now = at && `${at.x.toFixed(1)} ${at.y.toFixed(1)}`;
      if (!now || now !== window.stoodAt) {
        window.stoodAt = now;
        window.stoodSince = performance.now();
      }
      return performance.now() - window.stoodSince > 250;
    });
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

// The file a button of the playground hands over, as it lands on the disk.
const downloaded = async (page, button) => {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button }).click(),
  ]);
  return readFile(await file.path());
};

// How many pixels of two pictures differ, each drawn at the first one's size, with nothing to fetch.
const differing = (page, a, b) =>
  page.evaluate(
    async ([one, two]) => {
      const load = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        // a font inside an SVG drawn as a picture is read a moment after the picture is
        await new Promise((r) => setTimeout(r, 300));
        return img;
      };
      const first = await load(one);
      const second = await load(two);
      const read = (img) => {
        const canvas = document.createElement('canvas');
        canvas.width = first.naturalWidth;
        canvas.height = first.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const [x, y] = [read(first), read(second)];
      let count = 0;
      for (let i = 0; i < x.length; i += 4)
        if ([0, 1, 2].some((c) => Math.abs(x[i + c] - y[i + c]) > 48)) count++;
      return count;
    },
    [a, b],
  );

// Where each box of the playground stands on the drawing.
const places = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.pg .dl-box')].map((b) => [b.dataset.id, b.style.transform]),
    ),
  );
const openIn = async (page, name, bytes) => {
  await page.getByRole('button', { name: 'Abrir', exact: true }).click();
  await page.locator('.pg-open input[type="file"]').setInputFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: bytes,
  });
  await page.locator('.pg-open').waitFor({ state: 'detached' });
  await page.waitForTimeout(500);
};

describe('what the playground gives away', () => {
  test('a file opened, changed and downloaded opens again with every box in its place', async () => {
    const { page, problems } = await site.open('/diagramas/probar/');
    await page.waitForSelector('.dl-box');
    const file = {
      format: 'otea-diagram',
      version: 2,
      title: 'Prueba',
      nodes: [
        { id: 'uno', label: 'Uno' },
        { id: 'dos', label: 'Dos' },
      ],
      edges: [{ id: 'e', from: 'uno', to: 'dos' }],
      positions: { uno: { x: 40, y: 60 }, dos: { x: 480, y: 200 } },
    };
    await openIn(page, 'prueba.diagram.json', Buffer.from(JSON.stringify(file)));
    await page.locator('.dl-box[data-id="dos"]').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(600);
    const changed = await places(page);
    assert.deepEqual(changed, {
      uno: 'translate(40px, 60px)',
      dos: 'translate(488px, 240px)',
    });

    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Descargar' }).click();
    const given = [
      ['json', await downloaded(page, 'Archivo completo (JSON)')],
      ['svg', await downloaded(page, 'SVG')],
      ['png', await downloaded(page, 'PNG 1x')],
    ];
    for (const [kind, bytes] of given) {
      const other = await site.open('/diagramas/probar/');
      await other.page.waitForSelector('.dl-box');
      await openIn(other.page, `prueba.${kind}`, bytes);
      assert.deepEqual(await places(other.page), changed, kind);
      assert.deepEqual(other.problems, [], kind);
    }
    assert.deepEqual(problems, []);
  });

  test('on a phone the film’s size is not worked out again when the page says something', async () => {
    const { page } = await site.open('/diagramas/probar/', PHONE);
    await page.getByRole('button', { name: 'Descargar', exact: true }).click();
    const film = page.locator('[data-film="gif"]');
    await film.filter({ hasText: 'cerca de' }).waitFor({ timeout: 30_000 });
    const size = await film.textContent();
    await downloaded(page, 'SVG');
    await page.waitForTimeout(100);
    assert.equal(await film.textContent(), size);
  });

  test('the SVG carries its fonts inside, and the PNG is drawn with them', async () => {
    const { page } = await site.open('/diagramas/probar/');
    await page.waitForSelector('.dl-box');
    await page.getByRole('button', { name: 'Descargar' }).click();
    const svg = (await downloaded(page, 'SVG')).toString('utf8');
    const png = await downloaded(page, 'PNG 1x');

    const addresses = [...svg.matchAll(/url\(\s*["']?([^)"']*)/g)].map((m) => m[1]);
    assert.deepEqual(
      addresses.filter((u) => !u.startsWith('data:') && !u.startsWith('#')),
      [],
      'an address outside the file',
    );
    assert.match(svg, /@font-face/);

    // opened alone, with nothing to fetch: every word is drawn with a font of the file's own
    const context = await site.newContext(DESK);
    await context.route('**/*', (route) => route.abort());
    const alone = await context.newPage();
    const url = (type, bytes) => `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
    await alone.goto(url('image/svg+xml', svg));
    await alone.evaluate(() => document.fonts.ready);
    await alone.waitForTimeout(300);
    const cdp = await context.newCDPSession(alone);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector: 'text',
    });
    assert.ok(nodeIds.length > 5);
    for (const nodeId of nodeIds) {
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      for (const font of fonts)
        assert.ok(
          font.isCustomFont && /Newsreader|Schibsted|DM Mono/.test(font.familyName),
          `${font.familyName} draws a word of the file`,
        );
    }

    // and the PNG is closer to it than to the same drawing with no fonts of its own
    const blank = await context.newPage();
    const bare = svg.replace(/<style>[\s\S]*?<\/style>/, '');
    const picture = url('image/png', png);
    const same = await differing(blank, picture, url('image/svg+xml', svg));
    const other = await differing(blank, picture, url('image/svg+xml', bare));
    assert.ok(same < other / 2, `${same} pixels differ with the fonts, ${other} without`);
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
