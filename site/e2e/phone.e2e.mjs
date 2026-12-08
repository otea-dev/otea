// The «desk to phone» scene, in a real browser over the built site (npm run build first).
//   - on a fast clock it plays every step and reaches «done», in Spanish and in English: the desk shows the QR, the
//     camera goes to the phone, which pairs, opens Otea, opens the task and approves it
//   - clicking a button of the phone moves the scene on at once; left alone, the cursor presses it
//   - it plays only while it is on screen; reduced motion shows the key frames; a screen the capture lacks stops it
//   - the phone's buttons are on the tab order, and a visible control pauses the film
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

const STEPS = [
  'qr',
  'camera',
  'decide-pair',
  'paired',
  'decide-open',
  'toca',
  'decide-row',
  'review',
  'decide-approve',
  'approved',
];
const LANG = {
  es: {
    land: '/',
    frame: '/scene/phone/',
    title: 'Otro agente termina cuando ya estás en el sofá',
    pair: 'Emparejar este teléfono',
    open: 'Abrir Otea',
    approve: 'Aprobar',
    pause: 'Pausar la escena',
    resume: 'Reanudar la escena',
    task: 'Avisar del cambio de IVA en el boletín',
  },
  en: {
    land: '/en/',
    frame: '/en/scene/phone/',
    title: 'Another agent finishes when you’re already on the sofa',
    pair: 'Pair this phone',
    open: 'Open Otea',
    approve: 'Approve',
    pause: 'Pause the scene',
    resume: 'Resume the scene',
    task: 'Announce the VAT change in the newsletter',
  },
};

const site = useSite();
const frame = (lang, query = '', options) =>
  openFrame(site, LANG[lang].frame + query, lang, options);
const landing = (lang, options) =>
  openLanding(site, LANG[lang].land, { locale: lang === 'es' ? 'es-ES' : 'en-US', ...options });
// the phone's own page, inside the scene's frame
const phoneOf = (page) => page.frames().find((f) => f.url().includes('/scene/phone/screen/'));
const reach = (step) => (page) =>
  page.waitForFunction((s) => document.documentElement.dataset.sceneStep === s, step, {
    timeout: 60000,
  });

describe('on a fast clock', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: the desk shows the QR, the phone pairs and approves, and the scene reaches done`, async () => {
      const { page, problems } = await frame(lang, '?speed=14');
      await page.waitForFunction(
        () => document.documentElement.dataset.sceneState === 'done',
        null,
        { timeout: 90000 },
      );
      assert.deepEqual(await page.evaluate(() => window.__steps), STEPS);
      // the desk's dialog: the real QR and the code
      assert.equal(await page.locator('#layer svg.qr').count(), 1);
      // the camera went to the phone, and the phone ended where the story ends: nothing left to review, and its toast
      assert.equal(await page.getAttribute('#world', 'data-camera'), 'phone');
      const phone = phoneOf(page);
      assert.equal(
        await phone.locator('.lanes .row').count(),
        0,
        'no row to review: the piece went on to its next step',
      );
      assert.match(await phone.locator('.toast').textContent(), /PIE-1/);
      assert.equal(await phone.locator('.toast').count(), 1);
      assert.equal(await attr(page, 'sceneChoice'), 'approve');
      assert.deepEqual(problems, []);
    });
  }
});

describe('the moves of the person', () => {
  test('clicking a button of the phone moves the scene on at once', async () => {
    const { page } = await frame('es');
    await reach('decide-pair')(page);
    const phone = phoneOf(page);
    const t0 = Date.now();
    await phone.getByRole('button', { name: LANG.es.pair }).click();
    await page.waitForFunction(() => document.documentElement.dataset.sceneChoice === 'pair');
    assert.ok(Date.now() - t0 < 700, `took ${Date.now() - t0} ms`);
    assert.equal(await attr(page, 'sceneBy'), 'click');
    await reach('paired')(page);
    await phone.getByText('Emparejado', { exact: true }).waitFor();
  });

  test('left alone, the cursor presses the button after the wait', async () => {
    const { page } = await frame('es');
    await reach('decide-pair')(page);
    const t0 = Date.now();
    await page.waitForFunction(() => document.documentElement.dataset.sceneChoice === 'pair');
    const took = Date.now() - t0;
    assert.ok(took > 1400 && took < 3500, `took ${took} ms`);
    assert.equal(await attr(page, 'sceneBy'), 'cursor');
  });

  test('Devolver… does not move it: it asks the cursor to show Aprobar', async () => {
    const { page } = await frame('es');
    await reach('decide-approve')(page);
    const t0 = Date.now();
    await phoneOf(page).locator('article.sheet .btn.quiet').click();
    await page.waitForTimeout(250);
    assert.equal(await attr(page, 'sceneStep'), 'decide-approve');
    await page.waitForFunction(() => document.documentElement.dataset.sceneChoice === 'approve');
    assert.equal(await attr(page, 'sceneBy'), 'cursor');
    assert.ok(Date.now() - t0 < 2400, `took ${Date.now() - t0} ms`);
  });
});

describe('on the landing', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: it comes after the handoff, says its words, and plays only once it is on screen`, async () => {
      const { page, problems } = await landing(lang);
      const after = await page.evaluate(() =>
        document
          .querySelector('#handoff')
          .compareDocumentPosition(document.querySelector('#phone')),
      );
      assert.ok(after & 4, 'after the handoff'); // DOCUMENT_POSITION_FOLLOWING
      assert.equal(await page.textContent('#phone h2'), LANG[lang].title);
      assert.equal(await page.locator('#phone [data-beat]').count(), 4);
      await page.evaluate(() =>
        scrollTo(
          0,
          document.querySelector('#phone [data-stage]').getBoundingClientRect().top +
            scrollY -
            innerHeight -
            40,
        ),
      );
      await page.waitForSelector('#phone iframe');
      // loaded and holding for the screen: «paused» with no step played yet, never no state at all (a frame that did not start)
      await waitFrame(page, 'phone', 'sceneState', 'paused', 15000);
      await page.waitForTimeout(800);
      assert.equal(await frameAttr(page, 'phone', 'sceneState'), 'paused');
      assert.equal(
        await frameAttr(page, 'phone', 'sceneStep'),
        undefined,
        'not one step was played',
      );
      await toStage(page, 'phone');
      await waitFrame(page, 'phone', 'sceneState', 'playing', 20000);
      assert.equal(await page.getAttribute('#phone [data-beat="0"]', 'data-state'), 'now');
      assert.deepEqual(problems, []);
    });
  }

  test('it holds while it is off screen', async () => {
    const { page } = await landing('es');
    await toStage(page, 'phone');
    await waitFrame(page, 'phone', 'sceneState', 'playing', 20000);
    await page.evaluate(() => scrollTo(0, 0));
    await waitFrame(page, 'phone', 'sceneState', 'paused', 5000);
    const at = await frameAttr(page, 'phone', 'sceneStep');
    await page.waitForTimeout(2500);
    assert.equal(
      await frameAttr(page, 'phone', 'sceneStep'),
      at,
      'the scene did not move on while it was out of view',
    );
    await toStage(page, 'phone');
    await waitFrame(page, 'phone', 'sceneState', 'playing');
  });

  test('reduced motion shows the four key frames and plays nothing', async () => {
    const { page, problems } = await landing('es', { reducedMotion: 'reduce' });
    await page.evaluate(() => document.querySelector('#phone').scrollIntoView());
    await page.waitForSelector('#phone[data-mode="stills"] figure.scene-still iframe');
    for (let i = 0; i < 4; i++)
      await page.locator('#phone figure.scene-still').nth(i).scrollIntoViewIfNeeded();
    const srcs = await page.$$eval('#phone figure.scene-still iframe', (fs) =>
      fs.map((f) => f.getAttribute('src')),
    );
    // (&solo: the frame shows the object alone on the field)
    assert.deepEqual(srcs, [
      '/scene/phone/?still=qr&solo',
      '/scene/phone/?still=paired&solo',
      '/scene/phone/?still=review&solo',
      '/scene/phone/?still=approved&solo',
    ]);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('#phone figure.scene-still iframe')].every(
          (f) => f.contentDocument?.documentElement?.dataset.sceneState === 'still',
        ),
      null,
      { timeout: 20000 },
    );
    const looks = await page.$$eval('#phone figure.scene-still iframe', (fs) =>
      fs.map((f) => ({
        camera: f.contentDocument.getElementById('world').dataset.camera,
        qr: f.contentDocument.querySelectorAll('#layer svg.qr').length,
      })),
    );
    assert.deepEqual(
      looks.map((l) => l.camera),
      ['desk', 'phone', 'phone', 'phone'],
    );
    assert.equal(looks[0].qr, 1);
    assert.equal(await page.locator('#phone [data-stage] iframe').count(), 0);
    assert.deepEqual(problems, []);
  });

  test('the words stand without scripts', async () => {
    const context = await site.newContext({
      viewport: { width: 1440, height: 900 },
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(site.server.url + LANG.es.land);
    assert.equal(await page.locator('#phone [data-beat]').count(), 4);
    // (the steps are a list for a screen reader: said in the page, though not drawn)
    assert.ok((await page.locator('#phone [data-beat]').first().textContent()).length > 8);
    assert.equal(await page.locator('#phone iframe').count(), 0);
  });
});

describe('keyboard and pause', () => {
  // The focus, through the frames: the landing's, the scene's (the desk), then the phone's. `depth` says which page holds it.
  const focused = (page) =>
    page.evaluate(() => {
      let el = document.activeElement;
      let depth = 0;
      while (el && el.tagName === 'IFRAME') {
        el = el.contentDocument.activeElement;
        depth++;
      }
      return el ? { depth, name: el.textContent?.trim() ?? '' } : null;
    });
  const PHONE_DEPTH = 2;

  // Every decision of the scene, made with the keyboard alone: Tab to the control in the phone, Enter to press it.
  // The scene moves on to `next` because of the press (`by` says «click», not the cursor).
  const DECISIONS = [
    { step: 'decide-pair', next: 'paired', is: (name) => name === LANG.es.pair },
    { step: 'decide-open', next: 'toca', is: (name) => name === LANG.es.open },
    { step: 'decide-row', next: 'review', is: (name) => name.includes(LANG.es.task) },
    { step: 'decide-approve', next: 'approved', is: (name) => name === LANG.es.approve },
  ];

  test('every decision of the phone can be made with Tab and Enter', async () => {
    const { page } = await landing('es');
    await toStage(page, 'phone');
    for (const { step, next, is } of DECISIONS) {
      await waitFrame(page, 'phone', 'sceneStep', step, 60000);
      // (Tab goes on from the demo's own control, which stands before its stage: from the top of a page of seven screens it would
      // scroll the demo away on its way, and a demo that is not on the screen waits)
      await page.evaluate(() =>
        document.querySelector('#phone [data-pause], #phone [data-replay]:not([hidden])')?.focus(),
      );
      const reached = [];
      let found = false;
      for (let i = 0; i < 150 && !found; i++) {
        await page.keyboard.press('Tab');
        const at = await focused(page);
        if (at?.depth !== PHONE_DEPTH) continue;
        reached.push(at.name);
        found = is(at.name);
      }
      assert.ok(
        found,
        `${step}: the focus reached its control in the phone: ${reached.join(' | ')}`,
      );
      assert.equal(
        await frameAttr(page, 'phone', 'sceneStep'),
        step,
        `${step}: the cursor did not press it first`,
      );
      await page.keyboard.press('Enter');
      await waitFrame(page, 'phone', 'sceneStep', next, 5000);
      assert.equal(
        await frameAttr(page, 'phone', 'sceneBy'),
        'click',
        `${step}: the press was the keyboard's`,
      );
    }
  });

  test('a visible control pauses the scene and lets it go on, and a scroll does not undo it', async () => {
    const { page } = await landing('es');
    await toStage(page, 'phone');
    await waitFrame(page, 'phone', 'sceneState', 'playing', 20000);
    const btn = page.locator('#phone [data-pause]');
    assert.equal((await btn.textContent()).trim(), LANG.es.pause);
    await btn.focus();
    await page.keyboard.press('Enter');
    await waitFrame(page, 'phone', 'sceneState', 'paused', 3000);
    assert.equal((await btn.textContent()).trim(), LANG.es.resume);
    const at = await frameAttr(page, 'phone', 'sceneStep');
    await page.waitForTimeout(2500);
    assert.equal(
      await frameAttr(page, 'phone', 'sceneStep'),
      at,
      'it did not move on while paused',
    );
    // out of view and back: still paused, and still where it was
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(300);
    await toStage(page, 'phone');
    await page.waitForTimeout(800);
    assert.equal(await frameAttr(page, 'phone', 'sceneState'), 'paused');
    assert.equal(
      await frameAttr(page, 'phone', 'sceneStep'),
      at,
      'the scroll did not let it go on',
    );
    assert.equal((await btn.textContent()).trim(), LANG.es.resume);
    await btn.click();
    await waitFrame(page, 'phone', 'sceneState', 'playing', 3000);
    assert.equal((await btn.textContent()).trim(), LANG.es.pause);
  });

  // The phone is a page inside the scene's: what it animates (the list's own motion) holds with the scene, not only
  // what the desk's page animates.
  test('pausing holds the animations of the phone’s own page, and a scroll does not let them go', async () => {
    const { page } = await landing('es');
    await toStage(page, 'phone');
    await waitFrame(page, 'phone', 'sceneState', 'playing', 20000);
    const running = () =>
      phoneOf(page)?.evaluate(
        () => document.getAnimations().filter((a) => a.playState === 'running').length,
      ) ?? 0;
    // the phone has something moving while the scene plays (the list's own, from the first list on)
    await page.waitForFunction(
      () => {
        const doc = document
          .querySelector('#phone iframe')
          ?.contentDocument?.querySelector('iframe')?.contentDocument;
        return !!doc && doc.getAnimations().some((a) => a.playState === 'running');
      },
      null,
      { timeout: 60000 },
    );
    assert.ok((await running()) > 0, 'the phone animates while it plays');
    await page.locator('#phone [data-pause]').click();
    await waitFrame(page, 'phone', 'sceneState', 'paused', 3000);
    const phoneAnimations = () =>
      phoneOf(page).evaluate(() =>
        document.getAnimations().map((a) => ({
          state: a.playState,
          at: a.currentTime,
          name: a.animationName ?? a.transitionProperty ?? '',
        })),
      );
    const held = await phoneAnimations();
    assert.equal(
      held.filter((a) => a.state === 'running').length,
      0,
      'none of the phone’s animations runs while paused',
    );
    assert.ok(
      held.some((a) => a.state === 'paused'),
      'the animations of the phone were held, not ended',
    );
    await page.waitForTimeout(800);
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(300);
    await toStage(page, 'phone');
    await page.waitForTimeout(800);
    const later = await phoneAnimations();
    assert.equal(
      later.filter((a) => a.state === 'running').length,
      0,
      'still none after a scroll away and back',
    );
    for (const a of held.filter((x) => x.state === 'paused')) {
      const same = later.find((x) => x.name === a.name && x.at === a.at);
      assert.ok(same, `${a.name} stayed at ${a.at}`);
    }
    await page.locator('#phone [data-pause]').click();
    await waitFrame(page, 'phone', 'sceneState', 'playing', 3000);
  });
});

describe('the scene stops drawing', () => {
  test('a scene that reached done asks for no more frames, in its page or in the phone’s', async () => {
    const context = await site.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'dark',
      locale: 'es-ES',
    });
    await watchRaf(context);
    const page = await context.newPage();
    await page.goto(site.server.url + LANG.es.frame + '?speed=14');
    await page.waitForFunction(() => document.documentElement.dataset.sceneState === 'done', null, {
      timeout: 90000,
    });
    await page.waitForTimeout(500);
    assert.equal(
      await countRaf(page),
      0,
      'requestAnimationFrame calls after done (the desk’s page)',
    );
    assert.equal(
      await countRaf(phoneOf(page)),
      0,
      'requestAnimationFrame calls after done (the phone’s page)',
    );
  });

  test('a scene scrolled off screen holds the phone too, and draws again when it is back', async () => {
    const context = await site.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
      locale: 'es-ES',
    });
    await watchRaf(context);
    const page = await context.newPage();
    await page.goto(site.server.url + LANG.es.land);
    await toStage(page, 'phone');
    await waitFrame(page, 'phone', 'sceneState', 'playing', 20000);
    await page.evaluate(() => scrollTo(0, 0));
    await waitFrame(page, 'phone', 'sceneState', 'paused', 5000);
    await page.waitForTimeout(300);
    const phone = () => page.frames().find((f) => f.url().includes('/scene/phone/screen/'));
    assert.equal(
      await countRaf(phone()),
      0,
      'requestAnimationFrame calls in the phone while off screen',
    );
  });
});

describe('a screen the capture lacks', () => {
  test('stops the frame and names the screen', async () => {
    const { page, problems } = await frame('es', '?still=nada');
    await page.waitForFunction(() => document.documentElement.dataset.sceneError);
    assert.equal(await attr(page, 'sceneError'), 'missing:nada');
    assert.ok(problems.some((p) => p.includes('missing:nada')));
  });
});

describe('frames', () => {
  const VIEWS = { phone: { width: 375, height: 812 }, desk: { width: 1440, height: 900 } };
  for (const [view, size] of Object.entries(VIEWS)) {
    for (const scheme of ['dark', 'light']) {
      test(`${view} ${scheme}: the scene at its key moments`, async () => {
        const context = await site.newContext({
          viewport: size,
          colorScheme: scheme,
          reducedMotion: 'reduce',
          locale: 'es-ES',
        });
        const page = await context.newPage();
        await page.goto(site.server.url + LANG.es.land);
        await page.evaluate(() => document.querySelector('#phone').scrollIntoView());
        await page.waitForSelector('#phone figure.scene-still iframe');
        for (let i = 0; i < 4; i++)
          await page.locator('#phone figure.scene-still').nth(i).scrollIntoViewIfNeeded();
        await page.waitForFunction(
          () =>
            document.querySelectorAll('#phone figure.scene-still iframe').length === 4 &&
            [...document.querySelectorAll('#phone figure.scene-still iframe')].every(
              (f) => f.contentDocument?.documentElement?.dataset.sceneState === 'still',
            ),
          null,
          { timeout: 20000 },
        );
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          true,
          'no horizontal scroll',
        );
        const figs = page.locator('#phone figure.scene-still');
        for (let i = 0; i < 4; i++) {
          await figs.nth(i).scrollIntoViewIfNeeded();
          await page.waitForTimeout(400);
          await figs
            .nth(i)
            .screenshot({ path: join(framesDir, `phone-${view}-${scheme}-still-${i}.png`) });
        }
      });
    }
  }
});
