// The hero's download button names the visitor's system, and never a wrong one.
//   - a computer says its system (Windows, macOS, Linux) and links to the releases
//   - a phone or tablet cannot run the desktop app: an iPhone says «Mac» and an Android says «Linux»
//     in their user agents, and an iPad in desktop mode says «Mac» too (told apart by its touch points).
//     They get the generic button, which links to the install section, and the line that says Otea
//     installs on the computer and the phone pairs with it later (and no npm command, which a phone cannot use).
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';
import { serve } from './static-server.mjs';

const dist = fileURLToPath(new URL('../dist', import.meta.url));

const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const AGENTS = {
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  mac: MAC,
  linux:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  // iPadOS asks for desktop sites by default: the user agent is a Mac's, only the touch points differ
  ipadDesktop: MAC,
  chromeos:
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
};
const TOUCH = { iphone: 5, ipad: 5, ipadDesktop: 5, android: 5 };

const LANGS = {
  es: {
    path: '/',
    locale: 'es-ES',
    generic: 'Descargar la app',
    system: (os) => `Descargar para ${os}`,
    alsoAll: 'Windows, macOS y Linux',
    also: (os) => `También para ${os}`,
    note: 'Otea se instala en la computadora; el teléfono se empareja después.',
  },
  en: {
    path: '/en/',
    locale: 'en-US',
    generic: 'Download the app',
    system: (os) => `Download for ${os}`,
    alsoAll: 'Windows, macOS and Linux',
    also: (os) => `Also for ${os}`,
    note: 'Otea installs on your computer; your phone pairs with it later.',
  },
};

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

async function open(lang, agent) {
  const context = await browser.newContext({
    userAgent: AGENTS[agent],
    locale: LANGS[lang].locale,
    viewport: TOUCH[agent] ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  opened.push(context);
  if (TOUCH[agent]) {
    await context.addInitScript((points) => {
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => points });
    }, TOUCH[agent]);
  }
  const page = await context.newPage();
  await page.goto(server.url + LANGS[lang].path);
  await page.waitForSelector('#os');
  return page;
}

const button = (page) =>
  page.$eval('#download', (a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') }));
const noteShown = (page) =>
  page.$eval('#phone-note', (p) => ({
    shown: !p.hidden && p.getClientRects().length > 0,
    text: p.textContent,
  }));

for (const lang of Object.keys(LANGS)) {
  const copy = LANGS[lang];
  describe(`the download button, ${lang}`, () => {
    for (const [agent, os] of [
      ['windows', 'Windows'],
      ['mac', 'macOS'],
      ['linux', 'Linux'],
    ]) {
      test(`a ${agent} computer names ${os}, links to the releases and has no phone line`, async () => {
        const page = await open(lang, agent);
        const b = await button(page);
        assert.equal(b.text, copy.system(os));
        assert.notEqual(b.href, '#install');
        assert.equal((await noteShown(page)).shown, false);
      });
    }

    // under the button, a quiet line says the other systems (README «Start in 2 minutes»: Windows, macOS, Linux),
    // and links to the install section where every format is listed
    for (const [agent, os] of [
      ['windows', 'Windows'],
      ['mac', 'macOS'],
      ['linux', 'Linux'],
    ]) {
      test(`a ${agent} computer is told the other two systems`, async () => {
        const page = await open(lang, agent);
        const others = ['Windows', 'macOS', 'Linux'].filter((x) => x !== os);
        const join = lang === 'es' ? 'y' : 'and';
        const also = await page.$eval('#also', (a) => ({
          text: a.textContent.trim(),
          href: a.getAttribute('href'),
        }));
        assert.equal(also.text, copy.also(`${others[0]} ${join} ${others[1]}`));
        assert.equal(also.href, '#install');
      });
    }

    test('an unknown system gets the generic button and all three systems, never a guess', async () => {
      const page = await open(lang, 'chromeos');
      assert.equal((await button(page)).text, copy.generic);
      assert.equal(await page.$eval('#also', (a) => a.textContent.trim()), copy.alsoAll);
    });

    test('without scripts the button is generic and names the three systems', async () => {
      const context = await browser.newContext({
        javaScriptEnabled: false,
        locale: copy.locale,
        userAgent: AGENTS.windows,
      });
      opened.push(context);
      const page = await context.newPage();
      await page.goto(server.url + copy.path);
      assert.equal(await page.$eval('#download', (a) => a.textContent.trim()), copy.generic);
      assert.equal(await page.$eval('#also', (a) => a.textContent.trim()), copy.alsoAll);
    });

    test('learning the system moves nothing: the line keeps its height', async () => {
      const page = await open(lang, 'windows');
      const h = await page.$eval('.also', (p) => p.getBoundingClientRect().height);
      const generic = await open(lang, 'chromeos');
      assert.equal(await generic.$eval('.also', (p) => p.getBoundingClientRect().height), h);
    });

    for (const agent of ['iphone', 'ipad', 'ipadDesktop', 'android']) {
      test(`${agent} names no system, links to the install section and says the phone pairs`, async () => {
        const page = await open(lang, agent);
        const b = await button(page);
        assert.equal(b.text, copy.generic);
        assert.equal(b.href, '#install');
        const note = await noteShown(page);
        assert.equal(note.shown, true);
        assert.equal(note.text, copy.note);
        assert.equal(
          await page.$eval('#npm', (c) => c.getClientRects().length),
          0,
          'a phone has no npm command to copy',
        );
      });
    }
  });
}
