// The handoff scene, in a real browser over the built site (npm run build first).
//   - on a fast clock it plays every step and reaches «done», in Spanish and in English
//   - clicking Devolver… moves it on at once; left alone, the cursor presses it after about 2.5 s; the
//     other button does not move it, it asks the cursor to show the right one
//   - it plays only while it is on screen: not before it is near, and it holds when it leaves
//   - reduced motion shows the key frames and plays nothing
//   - a screen the capture lacks stops the frame, by name
//   - frames at 375 and 1440, dark and light, go to FRAMES_DIR (default: the system's temp folder)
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

const STEPS = [
  'working',
  'handed',
  'review',
  'decide-1',
  'notes',
  'decide-send',
  'sent',
  'claimed',
  'handed2',
  'decide-2',
  'approved',
];
const LANG = {
  es: {
    land: '/',
    frame: '/scene/handoff/',
    locale: 'es-ES',
    approve: 'Aprobar',
    back: 'Devolver…',
    title: 'Al agente le faltó una palabra',
    task: 'Agregar el plazo de entrega a la página de envíos',
  },
  en: {
    land: '/en/',
    frame: '/en/scene/handoff/',
    locale: 'en-US',
    approve: 'Approve',
    back: 'Send back…',
    title: 'The agent left out a word',
    task: 'Add the delivery time to the shipping page',
  },
};

let server;
let browser;
const opened = [];
async function newContext(options) {
  const context = await browser.newContext(options);
  opened.push(context);
  return context;
}
afterEach(async () => {
  for (const context of opened.splice(0)) await context.close().catch(() => {});
});
before(async () => {
  server = await serve(dist);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

// The frame page on its own (a top-level page watches itself and plays at once), with every change of
// the scene's step written down as it happens.
async function openFrame(lang, query = '', options = {}) {
  const context = await newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
    locale: LANG[lang].locale,
    ...options,
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.addInitScript(() => {
    window.__steps = [];
    window.__log = [];
    const watch = () => {
      new MutationObserver(() => {
        const d = document.documentElement.dataset;
        if (d.sceneStep && window.__steps.at(-1) !== d.sceneStep) window.__steps.push(d.sceneStep);
        window.__log.push([performance.now(), d.sceneStep, d.sceneChoice, d.sceneBy]);
      }).observe(document.documentElement, { attributes: true });
    };
    if (document.documentElement) watch();
    else document.addEventListener('DOMContentLoaded', watch);
  });
  await page.goto(server.url + LANG[lang].frame + query);
  return { page, problems };
}

const attr = (page, name) => page.evaluate((n) => document.documentElement.dataset[n], name);

describe('on a fast clock', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: the scene plays every step and reaches done`, async () => {
      const { page, problems } = await openFrame(lang, '?speed=14');
      await page.waitForFunction(
        () => document.documentElement.dataset.sceneState === 'done',
        null,
        {
          timeout: 60000,
        },
      );
      assert.deepEqual(await page.evaluate(() => window.__steps), STEPS);
      // it ends where the story ends: the task closed, in the lane that is neither theirs nor yours, and the other two
      // items still with their agents
      const lanes = await page.$$eval(
        '.lanes > .row',
        (rows, title) => rows.map((r) => [r.dataset.h, r.textContent.includes(title)]),
        LANG[lang].task,
      );
      assert.deepEqual(lanes.map(([h]) => h).sort(), ['ag', 'ag', 'none']);
      assert.equal(lanes.find(([, isTask]) => isTask)?.[0], 'none');
      assert.equal(await attr(page, 'sceneChoice'), 'approve');
      assert.deepEqual(problems, []);
    });
  }
});

describe('the moves of the person', () => {
  test('clicking Devolver… moves the scene on at once, not after the cursor would have', async () => {
    const { page } = await openFrame('es');
    await page.waitForFunction(
      () => document.documentElement.dataset.sceneStep === 'decide-1',
      null,
      {
        timeout: 30000,
      },
    );
    const back = page.locator('article.sheet .acts .actions .btn').nth(1);
    assert.equal((await back.textContent()).trim(), LANG.es.back);
    const t0 = Date.now();
    await back.click();
    await page.waitForFunction(() => document.documentElement.dataset.sceneChoice === 'sendBack');
    assert.ok(Date.now() - t0 < 600, `took ${Date.now() - t0} ms`);
    assert.equal(await attr(page, 'sceneBy'), 'click');
    await page.waitForFunction(() => document.documentElement.dataset.sceneStep === 'notes', null, {
      timeout: 2000,
    });
    await page.waitForSelector('article.sheet textarea');
  });

  test('left alone, the cursor presses it after about 2.5 s', async () => {
    const { page } = await openFrame('es');
    await page.waitForFunction(
      () => document.documentElement.dataset.sceneStep === 'decide-1',
      null,
      {
        timeout: 30000,
      },
    );
    const t0 = Date.now();
    await page.waitForFunction(() => document.documentElement.dataset.sceneChoice === 'sendBack');
    const took = Date.now() - t0;
    assert.ok(took > 1800 && took < 3600, `took ${took} ms`);
    assert.equal(await attr(page, 'sceneBy'), 'cursor');
  });

  test('the other button does not move it: it asks the cursor to show the right one', async () => {
    const { page } = await openFrame('es');
    await page.waitForFunction(
      () => document.documentElement.dataset.sceneStep === 'decide-1',
      null,
      {
        timeout: 30000,
      },
    );
    const t0 = Date.now();
    const before = await attr(page, 'sceneChoice'); // what the last decision left (the one that opened the task)
    assert.notEqual(before, 'approve');
    await page.locator('article.sheet .acts .actions .btn').nth(0).click(); // Aprobar, too soon
    await page.waitForTimeout(250);
    assert.equal(await attr(page, 'sceneStep'), 'decide-1');
    assert.equal(await attr(page, 'sceneChoice'), before, 'the early Aprobar decided nothing');
    await page.waitForFunction(() => document.documentElement.dataset.sceneChoice === 'sendBack');
    assert.equal(await attr(page, 'sceneBy'), 'cursor');
    assert.ok(Date.now() - t0 < 2400, `took ${Date.now() - t0} ms`);
  });
});

describe('on the landing', () => {
  async function landing(lang, options = {}) {
    const context = await newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
      locale: LANG[lang].locale,
      ...options,
    });
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    await page.goto(server.url + LANG[lang].land);
    return { page, problems };
  }
  const frameState = (page) =>
    page.evaluate(
      () =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneState,
    );

  for (const lang of ['es', 'en']) {
    test(`${lang}: the scene sits below the intro, says its words, and plays only once it is on screen`, async () => {
      const { page, problems } = await landing(lang);
      const order = await page.evaluate(() =>
        document.querySelector('#hero').compareDocumentPosition(document.querySelector('#handoff')),
      );
      assert.ok(order & 4, 'after the hero'); // DOCUMENT_POSITION_FOLLOWING
      assert.equal(await page.textContent('#handoff h2'), LANG[lang].title);
      assert.equal(await page.locator('#handoff [data-beat]').count(), 5);
      // just below the screen, the frame may be loaded (it is near) but the scene does not play (the scene before
      // it pushes this one down: it is not near until the page has scrolled close)
      await page.evaluate(() =>
        scrollTo(
          0,
          document.querySelector('#handoff [data-stage]').getBoundingClientRect().top +
            scrollY -
            innerHeight -
            40,
        ),
      );
      await page.waitForSelector('#handoff iframe');
      // loaded and holding for the screen: «paused» with no step played yet, never no state at all (a frame that did not start)
      await page.waitForFunction(
        () =>
          document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
            .sceneState === 'paused',
        null,
        { timeout: 15000 },
      );
      await page.waitForTimeout(800);
      assert.equal(await frameState(page), 'paused');
      assert.equal(
        await page.evaluate(
          () =>
            document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
              .sceneStep,
        ),
        undefined,
        'not one step was played',
      );
      await page.evaluate(() =>
        document.querySelector('#handoff [data-stage]').scrollIntoView({ block: 'center' }),
      );
      await page.waitForFunction(
        () =>
          document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
            .sceneState === 'playing',
        null,
        { timeout: 15000 },
      );
      // the list beside it follows the scene: the first line is lit
      assert.equal(await page.getAttribute('#handoff [data-beat="0"]', 'data-state'), 'now');
      // the desk is the app's own: its row says the task
      const text = await page.evaluate(
        () => document.querySelector('#handoff iframe').contentDocument.body.textContent,
      );
      assert.ok(text.includes(LANG[lang].task));
      assert.deepEqual(problems, []);
    });
  }

  test('it holds while it is off screen', async () => {
    const { page } = await landing('es');
    await page.evaluate(() =>
      document.querySelector('#handoff [data-stage]').scrollIntoView({ block: 'center' }),
    );
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneState === 'playing',
      null,
      { timeout: 15000 },
    );
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneState === 'paused',
      null,
      { timeout: 5000 },
    );
    const at = await page.evaluate(
      () =>
        document.querySelector('#handoff iframe').contentDocument.documentElement.dataset.sceneStep,
    );
    await page.waitForTimeout(2500);
    assert.equal(
      await page.evaluate(
        () =>
          document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
            .sceneStep,
      ),
      at,
      'the scene did not move on while it was out of view',
    );
    await page.evaluate(() =>
      document.querySelector('#handoff [data-stage]').scrollIntoView({ block: 'center' }),
    );
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
          .sceneState === 'playing',
    );
  });

  test('reduced motion shows the key frames and plays nothing', async () => {
    const { page, problems } = await landing('es', { reducedMotion: 'reduce' });
    await page.evaluate(() => document.querySelector('#handoff').scrollIntoView());
    await page.waitForSelector('#handoff[data-mode="stills"] figure.scene-still iframe');
    // the stills of the scenes above are made as the page is scrolled, and the page grows: look again
    await page.waitForTimeout(600);
    await page.evaluate(() => document.querySelector('#handoff').scrollIntoView());
    // each still is built when it comes near the screen: the ones far below have no page yet
    await page.waitForFunction(
      () => document.querySelector('#handoff figure.scene-still iframe')?.getAttribute('src'),
      null,
      { timeout: 15000 },
    );
    const built = await page.$$eval(
      '#handoff figure.scene-still iframe',
      (fs) => fs.filter((f) => f.getAttribute('src')).length,
    );
    assert.ok(built < 3, `only the stills near the screen are built, ${built} of 3 were`);
    for (let i = 0; i < 3; i++)
      await page.locator('#handoff figure.scene-still').nth(i).scrollIntoViewIfNeeded();
    const srcs = await page.$$eval('#handoff figure.scene-still iframe', (fs) =>
      fs.map((f) => f.getAttribute('src')),
    );
    assert.deepEqual(srcs, [
      '/scene/handoff/?still=review',
      '/scene/handoff/?still=sent',
      '/scene/handoff/?still=approved',
    ]);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('#handoff figure.scene-still iframe')].every(
          (f) => f.contentDocument?.documentElement?.dataset.sceneState === 'still',
        ),
      null,
      { timeout: 15000 },
    );
    // the task of the scene, among the three items of the project
    const lanes = await page.$$eval(
      '#handoff figure.scene-still iframe',
      (fs, title) =>
        fs.map(
          (f) =>
            [...f.contentDocument.querySelectorAll('.lanes > .row')].find((r) =>
              r.textContent.includes(title),
            )?.dataset.h,
        ),
      LANG.es.task,
    );
    assert.deepEqual(lanes, ['you', 'ag', 'none']); // reviewing, sent back, closed
    const first = await page.evaluate(
      () =>
        document
          .querySelector('#handoff figure.scene-still iframe')
          .contentDocument.querySelector('article.sheet .acts .actions .btn.primary')?.textContent,
    );
    assert.equal(first, 'Aprobar');
    // no film: nothing plays and no cursor shows
    assert.equal(await page.locator('#handoff iframe[src*="speed"]').count(), 0);
    assert.equal(await page.locator('#handoff [data-stage] iframe').count(), 0);
    assert.deepEqual(problems, []);
  });

  test('on a phone the desk is not built while the intro still plays, and is once it is over', async () => {
    // a tall screen: the scene is near from the first paint, and nothing was scrolled (a scroll skips the intro)
    const { page } = await landing('es', { viewport: { width: 375, height: 5200 } });
    await page.waitForFunction(() => document.querySelector('#stage')?.dataset.intro === 'playing');
    await page.waitForTimeout(1500);
    assert.equal(
      await page.locator('#stage[data-intro="playing"]').count(),
      1,
      'the intro is still playing',
    );
    assert.equal(await page.locator('#handoff iframe').count(), 0, 'no desk while the intro plays');
    await page.waitForFunction(
      () => document.querySelector('#stage')?.dataset.intro === 'done',
      null,
      { timeout: 30000 },
    );
    await page.waitForSelector('#handoff iframe', { timeout: 5000 });
  });

  test('on a phone, skipping the intro lets the desk be built', async () => {
    const { page } = await landing('es', { viewport: { width: 375, height: 5200 } });
    await page.waitForFunction(() => document.querySelector('#stage')?.dataset.intro === 'playing');
    await page.waitForTimeout(600);
    assert.equal(await page.locator('#handoff iframe').count(), 0);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#handoff iframe', { timeout: 5000 });
  });

  test('the words stand without scripts', async () => {
    const context = await newContext({
      viewport: { width: 1440, height: 900 },
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(server.url + LANG.es.land);
    assert.equal(await page.locator('#handoff [data-beat]').count(), 5);
    // (the steps are a list for a screen reader: said in the page, though not drawn)
    assert.ok((await page.locator('#handoff [data-beat]').first().textContent()).length > 8);
    assert.equal(await page.locator('#handoff iframe').count(), 0);
  });
});

// The orb loop (the rail's assistant mark) asks for a frame every tick while a mark is added to it. A scene
// that is off screen, or finished, must not keep drawing: its canvas keeps the last frame and nothing asks
// the browser for more. The count is of requestAnimationFrame calls made inside the scene's own frame.
// Anyone can use the scene without a mouse and stop it (WCAG 2.1.1, 2.2.2): the buttons of the desk are on the
// tab order, a visible control pauses and resumes the film, and a hidden tab holds it.
describe('keyboard, pause and a hidden tab', () => {
  async function landing(options = {}) {
    const context = await newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
      locale: 'es-ES',
      ...options,
    });
    const page = await context.newPage();
    await page.goto(server.url + LANG.es.land);
    return page;
  }
  const frameOf = (page) => page.frames().find((f) => f.url().includes('/scene/handoff/'));
  const sceneAttr = (page, name) =>
    frameOf(page).evaluate((n) => document.documentElement.dataset[n], name);
  // the demo's screen: its words are a band above the desk, and both stand under the header (the pause control is in the band)
  const toStage = (page) =>
    page.evaluate(() => {
      const bar = document.querySelector('.bar').getBoundingClientRect().height;
      const band = document.querySelector('#handoff .scene-words').getBoundingClientRect();
      scrollBy({ top: band.top - bar - 4, behavior: 'instant' });
    });
  const atStep = (page, step) =>
    page.waitForFunction(
      (st) =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneStep === st,
      step,
      { timeout: 40000 },
    );

  test('Devolver… and Aprobar can be reached with the Tab key, and Enter presses them', async () => {
    const page = await landing();
    await toStage(page);
    await atStep(page, 'decide-1');
    // from the top of the page, Tab until the focus sits on Devolver… inside the frame
    await page.evaluate(() => document.activeElement?.blur?.());
    const reached = new Set();
    let found = false;
    for (let i = 0; i < 80 && !found; i++) {
      await page.keyboard.press('Tab');
      const name = await page.evaluate(() => {
        const f = document.querySelector('#handoff iframe');
        if (document.activeElement !== f) return null;
        return f.contentDocument.activeElement?.textContent?.trim() ?? null;
      });
      if (name) reached.add(name);
      found = name === LANG.es.back;
    }
    assert.ok(
      reached.has(LANG.es.approve) || found,
      'Aprobar and Devolver… are on the tab order: ' + [...reached].join(' | '),
    );
    assert.ok(found, 'the focus reached Devolver…');
    // Tab order puts Aprobar before Devolver…; both were met on the way
    assert.ok(reached.has(LANG.es.approve), 'Aprobar was on the way');
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
          .sceneChoice === 'sendBack',
      null,
      { timeout: 3000 },
    );
    assert.equal(await sceneAttr(page, 'sceneBy'), 'click');
  });

  test('a visible control pauses the scene and lets it go on, and a scroll does not undo it', async () => {
    const page = await landing();
    await toStage(page);
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneState === 'playing',
      null,
      { timeout: 15000 },
    );
    const btn = page.locator('#handoff [data-pause]');
    assert.equal(await btn.isVisible(), true);
    assert.equal((await btn.textContent()).trim(), 'Pausar la escena');
    await btn.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
          .sceneState === 'paused',
      null,
      { timeout: 3000 },
    );
    assert.equal((await btn.textContent()).trim(), 'Reanudar la escena');
    const at = await sceneAttr(page, 'sceneStep');
    await page.waitForTimeout(2500);
    assert.equal(await sceneAttr(page, 'sceneStep'), at, 'it did not move on while paused');
    // out of view and back: still paused
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(300);
    await toStage(page);
    await page.waitForTimeout(800);
    assert.equal(await sceneAttr(page, 'sceneState'), 'paused');
    await btn.click();
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
          .sceneState === 'playing',
      null,
      { timeout: 3000 },
    );
    assert.equal((await btn.textContent()).trim(), 'Pausar la escena');
  });

  test('reduced motion has no film to pause', async () => {
    const page = await landing({ reducedMotion: 'reduce' });
    await page.evaluate(() => document.querySelector('#handoff').scrollIntoView());
    await page.waitForSelector('#handoff[data-mode="stills"]');
    assert.equal(await page.locator('#handoff [data-pause]').isVisible(), false);
  });

  test('a hidden tab holds the scene, and it goes on when the tab is shown again', async () => {
    const page = await landing();
    await toStage(page);
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneState === 'playing',
      null,
      { timeout: 15000 },
    );
    // the tab is hidden: the document says so and fires visibilitychange, as the browser does
    const tab = (hidden) =>
      frameOf(page).evaluate((h) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    await tab(true);
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
          .sceneState === 'paused',
      null,
      { timeout: 3000 },
    );
    const at = await sceneAttr(page, 'sceneStep');
    await page.waitForTimeout(2500);
    assert.equal(
      await sceneAttr(page, 'sceneStep'),
      at,
      'it did not move on while the tab was hidden',
    );
    await tab(false);
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
          .sceneState === 'playing',
      null,
      { timeout: 3000 },
    );
  });
});

describe('the scene stops drawing', () => {
  const countRaf = (target) =>
    target.evaluate(
      () =>
        new Promise((done) => {
          window.__raf = 0;
          setTimeout(() => done(window.__raf), 1200);
        }),
    );
  const watchRaf = (context) =>
    context.addInitScript(() => {
      window.__raf = 0;
      const ask = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (fn) => {
        window.__raf++;
        return ask(fn);
      };
    });

  test('a scene that reached done asks for no more frames', async () => {
    const context = await newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'dark',
      locale: 'es-ES',
    });
    await watchRaf(context);
    const page = await context.newPage();
    await page.goto(server.url + LANG.es.frame + '?speed=14');
    await page.waitForFunction(() => document.documentElement.dataset.sceneState === 'done', null, {
      timeout: 60000,
    });
    await page.waitForTimeout(400);
    assert.equal(await countRaf(page), 0, 'requestAnimationFrame calls after done');
    // and the rail's mark is still there, holding its last frame
    assert.ok(await page.locator('.orb canvas').count());
  });

  test('a scene scrolled off screen asks for no more frames, and draws again when it is back', async () => {
    const context = await newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
      locale: 'es-ES',
    });
    await watchRaf(context);
    const page = await context.newPage();
    await page.goto(server.url + LANG.es.land);
    const frame = () => page.frames().find((f) => f.url().includes('/scene/handoff/'));
    await page.evaluate(() =>
      document.querySelector('#handoff [data-stage]').scrollIntoView({ block: 'center' }),
    );
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneState === 'playing',
      null,
      { timeout: 15000 },
    );
    assert.ok((await countRaf(frame())) > 10, 'it draws while it plays');
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneState === 'paused',
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(300);
    assert.equal(await countRaf(frame()), 0, 'requestAnimationFrame calls while off screen');
    await page.evaluate(() =>
      document.querySelector('#handoff [data-stage]').scrollIntoView({ block: 'center' }),
    );
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneState === 'playing',
      null,
      { timeout: 5000 },
    );
    assert.ok((await countRaf(frame())) > 10, 'it draws again once it is back');
  });
});

describe('a screen the capture lacks', () => {
  test('stops the frame and names the screen', async () => {
    const { page, problems } = await openFrame('es', '?still=nada');
    await page.waitForFunction(() => document.documentElement.dataset.sceneError);
    assert.equal(await attr(page, 'sceneError'), 'missing:nada');
    assert.equal(await page.locator('.lanes').count(), 0, 'it shows nothing of the desk');
    assert.ok(problems.some((p) => p.includes('missing:nada')));
  });
});

describe('frames', () => {
  const VIEWS = { phone: { width: 375, height: 812 }, desk: { width: 1440, height: 900 } };
  for (const [view, size] of Object.entries(VIEWS)) {
    for (const scheme of ['dark', 'light']) {
      test(`${view} ${scheme}: the scene at its three key moments`, async () => {
        const context = await newContext({
          viewport: size,
          colorScheme: scheme,
          reducedMotion: 'reduce',
          locale: 'es-ES',
        });
        const page = await context.newPage();
        await page.goto(server.url + LANG.es.land);
        await page.evaluate(() => document.querySelector('#handoff').scrollIntoView());
        await page.waitForSelector('#handoff figure.scene-still iframe');
        for (let i = 0; i < 3; i++)
          await page.locator('#handoff figure.scene-still').nth(i).scrollIntoViewIfNeeded();
        await page.waitForFunction(
          () =>
            document.querySelectorAll('#handoff figure.scene-still iframe').length === 3 &&
            [...document.querySelectorAll('#handoff figure.scene-still iframe')].every(
              (f) => f.contentDocument?.documentElement?.dataset.sceneState === 'still',
            ),
          null,
          { timeout: 15000 },
        );
        const noScroll = await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        );
        assert.equal(noScroll, true, 'no horizontal scroll');
        const figs = page.locator('#handoff figure.scene-still');
        for (let i = 0; i < 3; i++) {
          await figs.nth(i).scrollIntoViewIfNeeded();
          await page.waitForTimeout(250);
          await figs
            .nth(i)
            .screenshot({ path: join(framesDir, `handoff-${view}-${scheme}-still-${i}.png`) });
        }
      });
    }
  }
});
