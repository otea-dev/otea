// The «one message, several tasks» scene, in a real browser over the built site (npm run build first).
//   - on a fast clock it plays every step and reaches «done», in Spanish and in English: one message goes in, and
//     three items stand on three boards, each taken by an agent
//   - clicking Enviar sends the message at once; left alone, the cursor presses it after about 2.5 s
//   - it plays only while it is on screen: not before it is near, and it holds when it leaves
//   - reduced motion shows the key frames and plays nothing; a screen the capture lacks stops the frame
//   - the box and Enviar are on the tab order, and a visible control pauses the film
//   - frames at 375 and 1440, dark and light, go to FRAMES_DIR (default: the system's temp folder)
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import {
  attr,
  countRaf,
  frameAttr,
  framesDir,
  openFrame,
  openLanding,
  toStage,
  useSite,
  waitFrame,
  watchRaf,
} from './scene-kit.mjs';

const STEPS = ['listening', 'typing', 'decide-send', 'sent', 'read', 'replied', 'taken'];
const LANG = {
  es: {
    land: '/',
    frame: '/scene/talk/',
    title: 'Le pides tres cosas al asistente',
    send: 'Enviar',
    message: 'Tres cosas para la tienda',
    ids: ['ERR-1', 'TAR-1', 'PIE-1'],
    queued: 'en cola',
    pause: 'Pausar la escena',
    resume: 'Reanudar la escena',
  },
  en: {
    land: '/en/',
    frame: '/en/scene/talk/',
    title: 'You ask the assistant for three things',
    send: 'Send',
    message: 'Three things for the shop',
    ids: ['BUG-1', 'TAS-1', 'PIE-1'],
    queued: 'queued',
    pause: 'Pause the scene',
    resume: 'Resume the scene',
  },
};

const site = useSite();
const frame = (lang, query = '', options) =>
  openFrame(site, LANG[lang].frame + query, lang, options);
const landing = (lang, options) =>
  openLanding(site, LANG[lang].land, { locale: lang === 'es' ? 'es-ES' : 'en-US', ...options });

describe('on a fast clock', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: one message becomes three items on three boards, each taken, and the scene reaches done`, async () => {
      const { page, problems } = await frame(lang, '?speed=14');
      await page.waitForFunction(
        () => document.documentElement.dataset.sceneState === 'done',
        null,
        { timeout: 60000 },
      );
      assert.deepEqual(await page.evaluate(() => window.__steps), STEPS);
      // the thread: the message, and the assistant's reply with the branch of what it made
      const chips = await page.$$eval('.hb-branch .hb-chip .hb-id', (els) =>
        els.map((e) => e.textContent),
      );
      assert.deepEqual(chips, LANG[lang].ids);
      // three boards: each id begins with its own board's prefix
      assert.equal(new Set(chips.map((id) => id.split('-')[0])).size, 3, 'three different boards');
      // and an agent took each one: its mark stands on the chip
      assert.equal(await page.locator('.hb-branch .hb-chip .mk').count(), 3);
      // the message left the box
      assert.equal(await page.inputValue('.hb-composer textarea'), '');
      assert.ok((await page.textContent('.hb-flow')).includes(LANG[lang].message));
      assert.equal(await attr(page, 'sceneChoice'), 'send');
      assert.deepEqual(problems, []);
    });
  }
});

describe('the moves of the person', () => {
  test('clicking Enviar sends the message at once, not after the cursor would have', async () => {
    const { page } = await frame('es');
    await page.waitForFunction(
      () => document.documentElement.dataset.sceneStep === 'decide-send',
      null,
      { timeout: 40000 },
    );
    // the message has been written, in the app's own box
    assert.ok(
      (await page.inputValue('.hb-composer textarea')).startsWith('Tres cosas para la tienda'),
    );
    const t0 = Date.now();
    await page.locator('.hb-composer .hb-send').click();
    await page.waitForFunction(() => document.documentElement.dataset.sceneChoice === 'send');
    assert.ok(Date.now() - t0 < 600, `took ${Date.now() - t0} ms`);
    assert.equal(await attr(page, 'sceneBy'), 'click');
    await page.waitForFunction(() => document.documentElement.dataset.sceneStep === 'sent', null, {
      timeout: 2000,
    });
    assert.equal(await page.inputValue('.hb-composer textarea'), '');
  });

  test('left alone, the cursor presses Enviar after about 2.5 s', async () => {
    const { page } = await frame('es');
    await page.waitForFunction(
      () => document.documentElement.dataset.sceneStep === 'decide-send',
      null,
      { timeout: 40000 },
    );
    const t0 = Date.now();
    await page.waitForFunction(() => document.documentElement.dataset.sceneChoice === 'send');
    const took = Date.now() - t0;
    assert.ok(took > 1800 && took < 3600, `took ${took} ms`);
    assert.equal(await attr(page, 'sceneBy'), 'cursor');
  });
});

describe('on the landing', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: it sits below the intro and before the handoff, says its words, and plays only once it is on screen`, async () => {
      const { page, problems } = await landing(lang);
      const order = await page.evaluate(() => {
        const at = (s) => document.querySelector(s);
        return [
          at('#hero').compareDocumentPosition(at('#talk')),
          at('#talk').compareDocumentPosition(at('#handoff')),
        ];
      });
      assert.ok(order[0] & 4, 'after the hero'); // DOCUMENT_POSITION_FOLLOWING
      assert.ok(order[1] & 4, 'before the handoff');
      assert.equal(await page.textContent('#talk h2'), LANG[lang].title);
      assert.equal(await page.locator('#talk [data-beat]').count(), 4);
      // the scene is far below the intro now (the page has its own sections first): bring its stage near, not onto the screen
      await page.evaluate(() => {
        const top = document.querySelector('#talk [data-stage]').getBoundingClientRect().top;
        scrollTo(0, scrollY + top - innerHeight - 100);
      });
      await page.waitForSelector('#talk iframe');
      // loaded and holding for the screen: «paused» with no step played yet, never no state at all (a frame that did not start)
      await waitFrame(page, 'talk', 'sceneState', 'paused', 15000);
      await page.waitForTimeout(800);
      assert.equal(await frameAttr(page, 'talk', 'sceneState'), 'paused');
      assert.equal(
        await frameAttr(page, 'talk', 'sceneStep'),
        undefined,
        'not one step was played',
      );
      await toStage(page, 'talk');
      await waitFrame(page, 'talk', 'sceneState', 'playing', 15000);
      assert.equal(await page.getAttribute('#talk [data-beat="0"]', 'data-state'), 'now');
      const text = await page.evaluate(
        () => document.querySelector('#talk iframe').contentDocument.body.textContent,
      );
      assert.ok(text.includes(LANG[lang].send));
      assert.deepEqual(problems, []);
    });
  }

  test('it holds while it is off screen', async () => {
    const { page } = await landing('es');
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneState', 'playing', 15000);
    await page.evaluate(() => scrollTo(0, 0));
    await waitFrame(page, 'talk', 'sceneState', 'paused', 5000);
    const at = await frameAttr(page, 'talk', 'sceneStep');
    await page.waitForTimeout(2500);
    assert.equal(
      await frameAttr(page, 'talk', 'sceneStep'),
      at,
      'the scene did not move on while it was out of view',
    );
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneState', 'playing');
  });

  test('reduced motion shows the key frames and plays nothing', async () => {
    const { page, problems } = await landing('es', { reducedMotion: 'reduce' });
    await page.evaluate(() => document.querySelector('#talk').scrollIntoView());
    await page.waitForSelector('#talk[data-mode="stills"] figure.scene-still iframe');
    for (let i = 0; i < 3; i++)
      await page.locator('#talk figure.scene-still').nth(i).scrollIntoViewIfNeeded();
    const srcs = await page.$$eval('#talk figure.scene-still iframe', (fs) =>
      fs.map((f) => f.getAttribute('src')),
    );
    assert.deepEqual(srcs, [
      '/scene/talk/?still=sent&crop',
      '/scene/talk/?still=replied&crop',
      '/scene/talk/?still=taken&crop',
    ]);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('#talk figure.scene-still iframe')].every(
          (f) => f.contentDocument?.documentElement?.dataset.sceneState === 'still',
        ),
      null,
      { timeout: 15000 },
    );
    const branch = await page.$$eval('#talk figure.scene-still iframe', (fs) =>
      fs.map((f) => ({
        chips: f.contentDocument.querySelectorAll('.hb-branch .hb-chip').length,
        taken: f.contentDocument.querySelectorAll('.hb-branch .hb-chip .mk').length,
      })),
    );
    assert.deepEqual(branch, [
      { chips: 0, taken: 0 }, // the message is sent
      { chips: 3, taken: 0 }, // the branch hangs from the reply: queued
      { chips: 3, taken: 3 }, // an agent took each one
    ]);
    assert.equal(await page.locator('#talk [data-stage] iframe').count(), 0);
    assert.deepEqual(problems, []);
  });

  test('the words stand without scripts', async () => {
    const context = await site.newContext({
      viewport: { width: 1440, height: 900 },
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(site.server.url + LANG.es.land);
    assert.equal(await page.locator('#talk [data-beat]').count(), 4);
    // (the steps are a list for a screen reader: they are in the page, said, though not drawn)
    assert.ok((await page.locator('#talk [data-beat]').first().textContent()).length > 8);
    assert.equal(await page.locator('#talk iframe').count(), 0);
  });
});

describe('keyboard, pause and a hidden tab', () => {
  test('the box and Enviar are on the tab order, and Enter presses Enviar', async () => {
    const { page } = await landing('es');
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneStep', 'decide-send', 40000);
    await page.evaluate(() => document.activeElement?.blur?.());
    const reached = new Set();
    let found = false;
    for (let i = 0; i < 80 && !found; i++) {
      await page.keyboard.press('Tab');
      const name = await page.evaluate(() => {
        const f = document.querySelector('#talk iframe');
        if (document.activeElement !== f) return null;
        const el = f.contentDocument.activeElement;
        return el?.getAttribute('aria-label') || el?.textContent?.trim() || null;
      });
      if (name) reached.add(name);
      found = name === LANG.es.send;
    }
    assert.ok(found, `the focus reached Enviar: ${[...reached].join(' | ')}`);
    await page.keyboard.press('Enter');
    await waitFrame(page, 'talk', 'sceneChoice', 'send', 3000);
    assert.equal(await frameAttr(page, 'talk', 'sceneBy'), 'click');
  });

  test('a visible control pauses the scene and lets it go on, and a scroll does not undo it', async () => {
    const { page } = await landing('es');
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneState', 'playing', 15000);
    const btn = page.locator('#talk [data-pause]');
    assert.equal((await btn.textContent()).trim(), LANG.es.pause);
    await btn.focus();
    await page.keyboard.press('Enter');
    await waitFrame(page, 'talk', 'sceneState', 'paused', 3000);
    assert.equal((await btn.textContent()).trim(), LANG.es.resume);
    const at = await frameAttr(page, 'talk', 'sceneStep');
    await page.waitForTimeout(2500);
    assert.equal(await frameAttr(page, 'talk', 'sceneStep'), at, 'it did not move on while paused');
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(300);
    await toStage(page, 'talk');
    await page.waitForTimeout(800);
    assert.equal(await frameAttr(page, 'talk', 'sceneState'), 'paused');
    await btn.click();
    await waitFrame(page, 'talk', 'sceneState', 'playing', 3000);
  });

  test('reduced motion has no film to pause', async () => {
    const { page } = await landing('es', { reducedMotion: 'reduce' });
    await page.evaluate(() => document.querySelector('#talk').scrollIntoView());
    await page.waitForSelector('#talk[data-mode="stills"]');
    assert.equal(await page.locator('#talk [data-pause]').isVisible(), false);
  });
});

describe('the scene stops drawing', () => {
  test('a scene that reached done asks for no more frames', async () => {
    const context = await site.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'dark',
      locale: 'es-ES',
    });
    await watchRaf(context);
    const page = await context.newPage();
    await page.goto(site.server.url + LANG.es.frame + '?speed=14');
    await page.waitForFunction(() => document.documentElement.dataset.sceneState === 'done', null, {
      timeout: 60000,
    });
    await page.waitForTimeout(400);
    assert.equal(await countRaf(page), 0, 'requestAnimationFrame calls after done');
    assert.ok(
      await page.locator('.orb canvas').count(),
      'the marks are still there, holding their last frame',
    );
  });

  test('a scene scrolled off screen asks for no more frames, and draws again when it is back', async () => {
    const context = await site.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
      locale: 'es-ES',
    });
    await watchRaf(context);
    const page = await context.newPage();
    await page.goto(site.server.url + LANG.es.land);
    const frame = () => page.frames().find((f) => f.url().includes('/scene/talk/'));
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneState', 'playing', 15000);
    assert.ok((await countRaf(frame())) > 10, 'it draws while it plays');
    await page.evaluate(() => scrollTo(0, 0));
    await waitFrame(page, 'talk', 'sceneState', 'paused', 5000);
    await page.waitForTimeout(300);
    assert.equal(await countRaf(frame()), 0, 'requestAnimationFrame calls while off screen');
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneState', 'playing', 5000);
    assert.ok((await countRaf(frame())) > 10, 'it draws again once it is back');
  });
});

describe('a screen the capture lacks', () => {
  test('stops the frame and names the screen', async () => {
    const { page, problems } = await frame('es', '?still=nada');
    await page.waitForFunction(() => document.documentElement.dataset.sceneError);
    assert.equal(await attr(page, 'sceneError'), 'missing:nada');
    assert.equal(await page.locator('.hb').count(), 0, 'it shows nothing of the desk');
    assert.ok(problems.some((p) => p.includes('missing:nada')));
  });
});

describe('frames', () => {
  const VIEWS = { phone: { width: 375, height: 812 }, desk: { width: 1440, height: 900 } };
  for (const [view, size] of Object.entries(VIEWS)) {
    for (const scheme of ['dark', 'light']) {
      test(`${view} ${scheme}: the scene at its three key moments`, async () => {
        const context = await site.newContext({
          viewport: size,
          colorScheme: scheme,
          reducedMotion: 'reduce',
          locale: 'es-ES',
        });
        const page = await context.newPage();
        await page.goto(site.server.url + LANG.es.land);
        await page.evaluate(() => document.querySelector('#talk').scrollIntoView());
        await page.waitForSelector('#talk figure.scene-still iframe');
        for (let i = 0; i < 3; i++)
          await page.locator('#talk figure.scene-still').nth(i).scrollIntoViewIfNeeded();
        await page.waitForFunction(
          () =>
            document.querySelectorAll('#talk figure.scene-still iframe').length === 3 &&
            [...document.querySelectorAll('#talk figure.scene-still iframe')].every(
              (f) => f.contentDocument?.documentElement?.dataset.sceneState === 'still',
            ),
          null,
          { timeout: 15000 },
        );
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          true,
          'no horizontal scroll',
        );
        const figs = page.locator('#talk figure.scene-still');
        for (let i = 0; i < 3; i++) {
          await figs.nth(i).scrollIntoViewIfNeeded();
          await page.waitForTimeout(250);
          await figs
            .nth(i)
            .screenshot({ path: join(framesDir, `talk-${view}-${scheme}-still-${i}.png`) });
        }
      });
    }
  }
});
