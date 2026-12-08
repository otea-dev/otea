// The landing as a page, in a real browser over the built site (npm run build first).
//   - no horizontal scroll at 375, 768, 1440 and 2560, in light and dark, in Spanish and in English
//   - the page has its sections, in order: intro, what it is, the scenes, install, when not, the foot
//   - the install offers the desktop download (the Releases page, no invented address) and the npm command
//   - the foot links to the docs, GitHub and the license, and names lartweib
//   - frames of each width, scheme and language go to FRAMES_DIR (default: the system's temp folder)
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';
import { serve } from './static-server.mjs';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const framesDir = process.env.FRAMES_DIR ?? join(tmpdir(), 'otea-site-frames');
mkdirSync(framesDir, { recursive: true });

const WIDTHS = [375, 768, 1440, 2560];
const PATHS = { es: '/', en: '/en/' };
const LOCALES = { es: 'es-ES', en: 'en-US' };

let server;
let browser;
const opened = [];
before(async () => {
  server = await serve(dist);
  browser = await launch();
});
afterEach(async () => {
  for (const context of opened.splice(0)) await context.close().catch(() => {});
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function open(lang, { width = 1440, scheme = 'dark', reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({
    viewport: { width, height: width < 700 ? 812 : 900 },
    colorScheme: scheme,
    locale: LOCALES[lang],
    reducedMotion,
  });
  opened.push(context);
  const page = await context.newPage();
  await page.goto(server.url + PATHS[lang]);
  await page.waitForSelector('#stage');
  // a key skips the intro; the page then has its settled height
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  return page;
}

// walks the page so that the lazy scenes load, then comes back to the top
async function walk(page) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 600) {
    await page.evaluate((top) => scrollTo(0, top), y);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(800);
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(300);
}

describe('no horizontal scroll', () => {
  for (const lang of ['es', 'en']) {
    for (const scheme of ['dark', 'light']) {
      for (const width of WIDTHS) {
        test(`${lang} ${scheme} ${width}`, async () => {
          const page = await open(lang, { width, scheme });
          await walk(page);
          const { doc, body, win } = await page.evaluate(() => ({
            doc: document.documentElement.scrollWidth,
            body: document.body.scrollWidth,
            win: innerWidth,
          }));
          assert.ok(doc <= win, `the page is ${doc}px wide in a ${win}px window`);
          assert.ok(body <= win, `the body is ${body}px wide in a ${win}px window`);
          await page.screenshot({
            path: join(framesDir, `landing-${lang}-${scheme}-${width}.png`),
            fullPage: true,
          });
        });
      }
    }
  }
  // reduced motion swaps each film for its stills: the same rule holds
  for (const width of WIDTHS) {
    test(`reduced motion ${width}`, async () => {
      const page = await open('es', { width, reducedMotion: 'reduce' });
      await walk(page);
      const { doc, win } = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth,
        win: innerWidth,
      }));
      assert.ok(doc <= win, `the page is ${doc}px wide in a ${win}px window`);
    });
  }
});

describe('the page', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: its sections, in order, each with a headline`, async () => {
      const page = await open(lang);
      const ids = await page.evaluate(() =>
        [...document.querySelectorAll('main > section[id]')].map((s) => s.id),
      );
      assert.deepEqual(ids, ['hero', 'what', 'talk', 'handoff', 'phone', 'install', 'not']);
      for (const id of ids.slice(1)) {
        const heading = await page.locator(`#${id} h2`).first().textContent();
        assert.ok(heading?.trim().length > 8, `#${id} has a headline`);
      }
      assert.equal(await page.locator('main h1').count(), 1, 'one h1');
    });

    test(`${lang}: the install names the downloads page and the npm command`, async () => {
      const page = await open(lang);
      // the three installers, each a link to the Releases page (no invented address)
      const rows = page.locator('#install .installers li');
      assert.deepEqual(await rows.evaluateAll((lis) => lis.map((li) => li.dataset.os)), [
        'Windows',
        'macOS',
        'Linux',
      ]);
      assert.deepEqual(
        await rows.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href'))),
        Array(3).fill('https://github.com/otea-dev/otea/releases/latest'),
      );
      assert.equal(
        await page.locator('#install .copy').getAttribute('data-copy'),
        [
          'npm i -g @otea/cli',
          `cd ${lang === 'es' ? '/ruta/a/tu/proyecto' : '/path/to/your/project'}`,
          'otea start',
        ].join('\n'),
      );
      assert.ok(
        (await page.locator('#install .cmd-block code').textContent()).includes(
          'npm i -g @otea/cli',
        ),
      );
      assert.equal(await page.locator('#install ol.then li').count(), 3);
    });

    // the npm command of the first screen is a chip that copies it, and its icon says so for a moment
    test(`${lang}: the chip of the first screen copies the npm command`, async () => {
      const page = await open(lang);
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      const chip = page.locator('#npm');
      assert.equal(await chip.getAttribute('data-copy'), 'npm i -g @otea/cli');
      const box = await chip.boundingBox();
      assert.equal(Math.round(box.height), 52, 'as tall as the download button');
      await chip.click();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'npm i -g @otea/cli');
      assert.equal(await chip.getAttribute('data-copied'), '', 'the icon is a check');
      await page.waitForFunction(
        () => !document.getElementById('npm').hasAttribute('data-copied'),
        null,
        { timeout: 4000 },
      );
      assert.equal(await page.locator('#npm-say').textContent(), '', 'the notice is gone with it');
    });

    // README «Start in 2 minutes»: the desktop path is download, open Otea and publish a board, and on macOS the
    // otea command (without it the assistant cannot run `otea`); the shared steps carry the permissions.
    test(`${lang}: the install has the desktop steps the README gives, macOS command included`, async () => {
      const page = await open(lang);
      // download (the installers, named for a screen reader as the download step), open and publish, the macOS command
      assert.ok(
        (await page.locator('#install ul[data-steps="desktop"]').getAttribute('aria-label'))
          .length > 8,
      );
      assert.deepEqual(
        await page
          .locator('#install [data-step]')
          .evaluateAll((els) => els.map((e) => e.dataset.step)),
        ['open', 'command', 'unsigned'],
      );
      const menu = lang === 'es' ? 'Instalar el comando otea' : 'Install the otea command';
      const mac = (await page.locator('#install [data-step="command"]').textContent()) ?? '';
      assert.ok(mac.includes(menu), `the macOS step names «${menu}»`);
      assert.match(mac, /macOS/);
      const open_ = (await page.locator('#install [data-step="open"]').textContent()) ?? '';
      assert.match(open_, lang === 'es' ? /publíca/ : /publish/);
      const then = (await page.locator('#install ol.then').textContent()) ?? '';
      assert.ok(
        then.includes('git worktree add') && then.includes('git push'),
        'the permissions to allow',
      );
    });

    test(`${lang}: the foot links to the docs, GitHub, the changelog and the license, and names lartweib`, async () => {
      const page = await open(lang);
      const hrefs = await page
        .locator('.foot-links a')
        .evaluateAll((as) => as.map((a) => a.getAttribute('href')));
      const docs = lang === 'es' ? '/docs/' : '/en/docs/';
      assert.deepEqual(hrefs, [
        docs,
        'https://github.com/otea-dev/otea',
        'https://github.com/otea-dev/otea/blob/main/CHANGELOG.md',
      ]);
      // the last row: the licence on the left, the signature on the right, and the foot holds one wordmark
      assert.equal(
        await page.locator('.foot-bar a.foot-lic').getAttribute('href'),
        'https://github.com/otea-dev/otea/blob/main/LICENSE',
      );
      assert.ok((await page.locator('.foot-bar').textContent()).includes('AGPL-3.0'));
      assert.ok((await page.locator('.foot').textContent()).includes('Lartweib'));
      assert.equal(await page.locator('.foot [data-wordmark]').count(), 1);
      assert.equal(
        await page.evaluate(
          () =>
            document
              .querySelector('.foot')
              .lastElementChild.lastElementChild.querySelector('a.sig') !== null,
        ),
        true,
        'the signature is last',
      );
    });

    // the last row: the licence's words on the measure's left edge, the signature's on its right, one baseline
    for (const [width, left, right] of [
      [1440, 72, 1368],
      [390, 44, 374],
      [360, 44, 344],
    ]) {
      test(`${lang}: the last row stands on the page's measure, one baseline, at ${width}`, async () => {
        const page = await open(lang, { width });
        const m = await page.evaluate(() => {
          const rng = (el) => {
            const r = document.createRange();
            r.selectNodeContents(el);
            return r.getBoundingClientRect();
          };
          const lic = rng(document.querySelector('.foot-lic'));
          const by = rng(document.querySelector('.foot-bar .by'));
          const sig = document.querySelector('.foot-bar .sig').getBoundingClientRect();
          return {
            licLeft: lic.left,
            sigRight: sig.right,
            licBottom: lic.bottom,
            byBottom: by.bottom,
            sigH: sig.height,
            licH: document.querySelector('.foot-lic').getBoundingClientRect().height,
            row: document.querySelector('.foot-bar').getBoundingClientRect().width,
          };
        });
        assert.ok(
          Math.abs(m.licLeft - left) <= 1,
          `the licence starts at ${m.licLeft}, not ${left}`,
        );
        assert.ok(
          Math.abs(m.sigRight - right) <= 1,
          `the signature ends at ${m.sigRight}, not ${right}`,
        );
        assert.ok(Math.abs(m.licBottom - m.byBottom) <= 0.5, 'one baseline');
        assert.ok(m.sigH >= 36 && m.licH >= 36, 'targets of 36px at least');
      });
    }

    // everything in the foot stands on one axis, the page's own middle
    for (const width of [1440, 390]) {
      test(`${lang}: the foot is centred on one axis at ${width}`, async () => {
        const page = await open(lang, { width });
        const centres = await page.evaluate(() => {
          const mid = (e) => {
            const r = e.getBoundingClientRect();
            return r.left + r.width / 2;
          };
          const row = [...document.querySelectorAll('.foot-links a')];
          const lines = new Map();
          for (const a of row) lines.set(Math.round(a.getBoundingClientRect().top), []);
          for (const a of row) lines.get(Math.round(a.getBoundingClientRect().top)).push(a);
          return {
            page: innerWidth / 2,
            wordmark: mid(document.querySelector('.foot [data-wordmark]')),
            origin: mid(document.querySelector('.foot-origin')),
            // each line of links, from its first box to its last
            links: [...lines.values()].map(
              (as) =>
                (as[0].getBoundingClientRect().left + as.at(-1).getBoundingClientRect().right) / 2,
            ),
            lines: lines.size,
          };
        });
        assert.equal(centres.lines, 1, 'the three links are one row');
        for (const [name, x] of [
          ['wordmark', centres.wordmark],
          ['origin', centres.origin],
          ...centres.links.map((x, i) => [`links ${i}`, x]),
        ]) {
          assert.ok(
            Math.abs(x - centres.page) <= 2,
            `${name} is at ${x}, the page's middle is ${centres.page}`,
          );
        }
        const mark = await page.locator('.foot [data-wordmark]').boundingBox();
        assert.ok(
          Math.abs(mark.width - (width < 600 ? 200 : 320)) <= 1,
          `the wordmark is ${mark.width} wide`,
        );
      });
    }
  }
});
