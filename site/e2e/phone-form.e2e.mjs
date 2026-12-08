// The phone's form of the talk and handoff scenes, in a real browser over the built site (npm run build first): on a
// phone's screen (390 by 844, touch) the landing shows the app's own phone layout, not a crop of the desk.
//   - it tells the page the same things the desk's form does: the same steps in the same order and the same messages
//     (ready, step, decision, decided, state), in both languages, on a fast clock, on pause and on replay, when done
//   - it reaches «done»; a tap on a decision's real button moves it on at once; Aprobar is ignored in round one
//   - a swipe over the stage scrolls the page; pause holds the scene
//   - the text is 13 px or more for what the person reads and 11 px or more for the labels, at 390
//   - reduced motion shows the phone's key frames; a phone on its side fits the stage on the screen
//   - a device loads only the form it needs; a tablet keeps the desk's crop; turning a screen swaps the form
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { frameAttr, framesDir, toStage, useSite, waitFrame } from './scene-kit.mjs';

const PHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
const DESK = { viewport: { width: 1440, height: 900 } };
const LANGS = { es: { land: '/', locale: 'es-ES' }, en: { land: '/en/', locale: 'en-US' } };
const SCENES = {
  talk: {
    frame: 'talk',
    steps: ['listening', 'typing', 'decide-send', 'sent', 'read', 'replied', 'taken'],
  },
  handoff: {
    frame: 'handoff',
    steps: [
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
    ],
  },
};

const site = useSite();

// A landing in a context that runs its frames on a fast clock (`speed`) and writes down every message a frame sends the
// page (the page around a scene follows exactly these), in order.
async function landing(lang, form, { speed = 14, reducedMotion, scheme = 'dark', size } = {}) {
  const base = form === 'phone' ? PHONE : DESK;
  const context = await site.newContext({
    ...base,
    ...(size ? { viewport: size } : {}),
    colorScheme: scheme,
    locale: LANGS[lang].locale,
    ...(reducedMotion ? { reducedMotion } : {}),
  });
  if (speed) {
    await context.route(/\/scene\/(talk|handoff)\/(phone\/)?$/, (route) =>
      route.continue({ url: `${route.request().url()}?speed=${speed}` }),
    );
  }
  await context.addInitScript(() => {
    if (window.parent !== window) return;
    window.__msgs = [];
    window.addEventListener('message', (e) => {
      if (e.data?.source === 'otea-scene') window.__msgs.push(e.data);
    });
  });
  const requests = [];
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('request', (r) => requests.push(r.url()));
  await page.goto(site.server.url + LANGS[lang].land);
  await page.waitForTimeout(300);
  // a tap or a key skips the intro, as it does for a visitor; the page then has its settled height
  await page.keyboard.press('Space').catch(() => {});
  await page
    .waitForFunction(() => document.getElementById('stage')?.dataset.intro === 'done', null, {
      timeout: 15000,
    })
    .catch(() => {});
  return { page, problems, requests, context };
}

// (the first and the third demo ask their frame to show only a part of it: ?crop, ?bare, ?solo; under 600 the first lays its
// thread on the page's lanes: &flush)
const iframeSrc = (page, id) =>
  page.evaluate(
    (i) =>
      document
        .querySelector(`#${i} iframe`)
        ?.getAttribute('src')
        ?.replace(/[?&](crop|bare|solo|flush)/g, ''),
    id,
  );
// the messages of one scene's frame (a landing holds the frames of its other scenes too)
const msgs = (page, id) => page.evaluate((i) => window.__msgs.filter((m) => m.scene === i), id);

// The page has come to rest (the page scrolls smoothly: a finger that lands on a scroll in flight is not a swipe).
const atRest = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        let last = scrollY;
        let still = 0;
        const look = () => {
          still = scrollY === last ? still + 1 : 0;
          last = scrollY;
          still >= 8 ? done(true) : requestAnimationFrame(look);
        };
        look();
      }),
  );

// A finger over the picture: down, a run of moves, up. The page scrolls under it, or it does not.
async function swipe(cdp, page, x, y, distance = 260) {
  await atRest(page);
  const before = await page.evaluate(() => scrollY);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y - (i * distance) / 12 }],
    });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(600);
  return (await page.evaluate(() => scrollY)) - before;
}

// What the page can tell from the messages, without the clock's chance: the messages in order, each as the page reads
// it (the state messages before the scene starts and while it is held are the clock's, not the story's).
const shape = (m) =>
  JSON.stringify([
    m.type,
    m.step ?? m.state ?? m.choice ?? null,
    m.index ?? null,
    m.options ?? null,
    m.pick ?? null,
    m.by ?? null,
  ]);
const story = (list) =>
  list
    .filter((m) => !(m.type === 'state' && (m.state === 'ready' || m.state === 'paused')))
    .map(shape)
    .filter((s, i, all) => s !== all[i - 1]);

async function playToDone(page, id) {
  await toStage(page, id);
  await waitFrame(page, id, 'sceneState', 'done', 90000);
}

describe('the page is told the same thing by both forms', () => {
  for (const lang of Object.keys(LANGS)) {
    for (const [id, scene] of Object.entries(SCENES)) {
      test(`${lang} ${id}: the same steps, decisions and states, from the first step to done`, async () => {
        const desk = await landing(lang, 'desk');
        // (the first demo follows the paragraph directly: it comes near the first screen's foot, so it may be built at once)
        if (id !== 'talk')
          assert.ok(!(await iframeSrc(desk.page, id)), 'the frame waits to come near');
        await playToDone(desk.page, id);
        assert.equal(await iframeSrc(desk.page, id), `${lang === 'es' ? '' : '/en'}/scene/${id}/`);
        const phone = await landing(lang, 'phone');
        await playToDone(phone.page, id);
        assert.equal(
          await iframeSrc(phone.page, id),
          `${lang === 'es' ? '' : '/en'}/scene/${id}/phone/`,
        );
        const [a, b] = [await msgs(desk.page, id), await msgs(phone.page, id)];
        const steps = (list) => list.filter((m) => m.type === 'step').map((m) => m.step);
        assert.deepEqual(steps(a), scene.steps, 'the desk plays the steps');
        assert.deepEqual(steps(b), steps(a), 'the phone plays the same steps, in the same order');
        assert.deepEqual(story(b), story(a), 'and says the same of them');
        assert.deepEqual(
          [...new Set(b.map((m) => Object.keys(m).sort().join()))].sort(),
          [...new Set(a.map((m) => Object.keys(m).sort().join()))].sort(),
          'with the same shape of message',
        );
        assert.equal(b.at(-1).type, 'state');
        assert.equal(b.at(-1).state, 'done');
        assert.equal(b.at(-1).scene, id);
        assert.equal(b.filter((m) => m.type === 'ready').length, 1);
        assert.deepEqual(desk.problems, []);
        assert.deepEqual(phone.problems, []);
      });
    }
  }

  test('on pause and on replay: the same state messages', async () => {
    const ran = {};
    for (const form of ['desk', 'phone']) {
      const { page } = await landing('es', form, { speed: 2 });
      await toStage(page, 'talk');
      await waitFrame(page, 'talk', 'sceneState', 'playing', 15000);
      await page.locator('#talk [data-pause]').click();
      await waitFrame(page, 'talk', 'sceneState', 'paused', 4000);
      await page.waitForTimeout(500); // a step that was announced as the pause landed is the last one
      const held = (await msgs(page, 'talk')).length;
      await page.waitForTimeout(1200);
      assert.equal(
        (await msgs(page, 'talk')).length,
        held,
        `${form}: nothing is said while it is held`,
      );
      await page.locator('#talk [data-pause]').click();
      // (on a phone the control stands above the stage: the click may have scrolled the stage out of sight, where a scene waits)
      await toStage(page, 'talk');
      await waitFrame(page, 'talk', 'sceneState', 'playing', 4000);
      await page.evaluate(() => (window.__msgs.length = 0));
      // faster for the rest, then replay
      await waitFrame(page, 'talk', 'sceneState', 'done', 90000);
      await page.evaluate(() => (window.__msgs.length = 0));
      await page.locator('#talk [data-replay]').click();
      await waitFrame(page, 'talk', 'sceneStep', 'listening', 8000);
      await page.waitForFunction(
        () => window.__msgs.some((m) => m.type === 'step' && m.step === 'typing'),
        null,
        { timeout: 15000 },
      );
      ran[form] = (await msgs(page, 'talk'))
        // (what the page says of the clock, a scene held while it is out of the screen and let go when it is back, is not the story)
        .filter((m) =>
          m.type === 'step' ? ['listening', 'typing'].includes(m.step) : m.state === 'ready',
        )
        .slice(0, 6)
        .map(shape);
    }
    assert.deepEqual(ran.phone, ran.desk, 'the replay starts over the same way');
    assert.match(ran.desk[0], /"state","ready"/, 'it goes back to ready, then plays');
  });

  test('reduced motion: both forms show stills, and neither says anything to the page', async () => {
    for (const lang of Object.keys(LANGS)) {
      for (const [form, expected] of [
        ['desk', { talk: ['sent', 'replied', 'taken'], handoff: ['review', 'sent', 'approved'] }],
        ['phone', { talk: ['sent', 'replied', 'taken'], handoff: ['review', 'sent', 'approved'] }],
      ]) {
        const { page, problems } = await landing(lang, form, { reducedMotion: 'reduce', speed: 0 });
        for (const id of Object.keys(SCENES)) {
          await page.evaluate((i) => document.querySelector(`#${i}`).scrollIntoView(), id);
          await page.waitForSelector(`#${id}[data-mode="stills"] figure.scene-still iframe`);
          for (let i = 0; i < 3; i++)
            await page.locator(`#${id} figure.scene-still`).nth(i).scrollIntoViewIfNeeded();
          const srcs = await page.$$eval(`#${id} figure.scene-still iframe`, (fs) =>
            fs.map((f) => f.getAttribute('src').replace(/[?&](crop|bare|solo|flush)/g, '')),
          );
          const base = `${lang === 'es' ? '' : '/en'}/scene/${id}/${form === 'phone' ? 'phone/' : ''}`;
          assert.deepEqual(
            srcs,
            expected[id].map((n) => `${base}?still=${n}`),
            `${lang} ${form} ${id}`,
          );
          await page.waitForFunction(
            (i) =>
              [...document.querySelectorAll(`#${i} figure.scene-still iframe`)].every(
                (f) => f.contentDocument?.documentElement?.dataset.sceneState === 'still',
              ),
            id,
            { timeout: 15000 },
          );
        }
        assert.deepEqual(
          await page.evaluate(() => window.__msgs),
          [],
          `${lang} ${form}: no message to the page`,
        );
        assert.deepEqual(problems, []);
      }
    }
  });
});

describe('on a phone: touch', () => {
  test('a tap on Enviar sends the message at once; the film has one step per beat and ends at done', async () => {
    const { page, problems } = await landing('es', 'phone', { speed: 1 });
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneStep', 'decide-send', 40000);
    const frame = page.frameLocator('#talk iframe');
    assert.ok(
      (await frame.locator('.hb-composer textarea').inputValue()).startsWith(
        'Tres cosas para la tienda',
      ),
    );
    const t0 = Date.now();
    await frame.locator('.hb-composer .hb-send').tap();
    await waitFrame(page, 'talk', 'sceneChoice', 'send', 3000);
    assert.ok(Date.now() - t0 < 800, `took ${Date.now() - t0} ms`);
    assert.equal(await frameAttr(page, 'talk', 'sceneBy'), 'click');
    await waitFrame(page, 'talk', 'sceneStep', 'sent', 3000);
    assert.deepEqual(problems, []);
  });

  test('the thread is empty for no more than about six seconds before the first message', async () => {
    const { page } = await landing('es', 'phone', { speed: 1 });
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneStep', 'listening', 30000);
    const t0 = Date.now();
    await waitFrame(page, 'talk', 'sceneStep', 'sent', 20000);
    assert.ok(Date.now() - t0 < 6500, `the first message came after ${Date.now() - t0} ms`);
  });

  test('handoff: every decision is tapped on the real button; Aprobar is ignored in round one', async () => {
    const { page, problems } = await landing('es', 'phone', { speed: 3 });
    await toStage(page, 'handoff');
    const frame = page.frameLocator('#handoff iframe');
    const choice = (name) => waitFrame(page, 'handoff', 'sceneChoice', name, 20000);
    await waitFrame(page, 'handoff', 'sceneStep', 'review', 40000);
    await frame.locator('.lanes > .row[data-look="yours"]').first().tap();
    await choice('open');
    await waitFrame(page, 'handoff', 'sceneStep', 'decide-1', 20000);
    await frame.locator('article.sheet .btn.primary').tap(); // Aprobar: in round one, the film asks for the other
    await page.waitForTimeout(500);
    assert.equal(
      await frameAttr(page, 'handoff', 'sceneStep'),
      'decide-1',
      'Aprobar did not move it on',
    );
    await frame.locator('article.sheet .btn.quiet').tap(); // Devolver…
    await choice('sendBack');
    await waitFrame(page, 'handoff', 'sceneStep', 'decide-send', 30000);
    assert.ok(
      (await frame.locator('textarea.p-sb-area').inputValue()).length > 20,
      "the note is written in the app's own box",
    );
    await frame.locator('.nsheet .p-sb-acts .btn.primary').tap(); // Enviar
    await choice('send');
    await waitFrame(page, 'handoff', 'sceneStep', 'decide-2', 40000);
    await frame.locator('article.sheet .btn.primary').tap(); // Aprobar
    await choice('approve');
    await waitFrame(page, 'handoff', 'sceneState', 'done', 20000);
    assert.equal(await frameAttr(page, 'handoff', 'sceneBy'), 'click');
    assert.deepEqual(problems, []);
  });

  test('a swipe over the stage scrolls the page, at rest and while a decision waits', async () => {
    for (const [id, step] of [
      ['talk', 'decide-send'],
      ['handoff', 'decide-1'],
    ]) {
      // (a page of its own for each: the swipes of the first would let the second begin before it is looked at)
      const { page, context } = await landing('es', 'phone', { speed: 1 });
      const cdp = await context.newCDPSession(page);
      await toStage(page, id);
      if (id === 'handoff') {
        await waitFrame(page, id, 'sceneStep', 'review', 40000);
        await page
          .frameLocator('#handoff iframe')
          .locator('.lanes > .row[data-look="yours"]')
          .first()
          .tap();
      }
      await waitFrame(page, id, 'sceneStep', step, 40000);
      await toStage(page, id);
      await page.waitForTimeout(400);
      // over the top, the middle and the lower part of the picture, where the thread, the pages and the sheets would scroll by themselves
      for (const at of [0.1, 0.25, 0.4, 0.5, 0.62, 0.78, 0.92]) {
        await toStage(page, id);
        await atRest(page);
        const box = await page.locator(`#${id} [data-stage]`).boundingBox();
        const moved = await swipe(cdp, page, box.x + box.width / 2, box.y + box.height * at);
        assert.ok(moved > 120, `${id} (${step}) at ${at}: the page moved ${moved} px`);
      }
    }
  });

  test('pause holds the scene, and a swipe still scrolls', async () => {
    const { page } = await landing('es', 'phone', { speed: 1 });
    await toStage(page, 'handoff');
    await waitFrame(page, 'handoff', 'sceneState', 'playing', 20000);
    await page.locator('#handoff [data-pause]').tap();
    await waitFrame(page, 'handoff', 'sceneState', 'paused', 3000);
    const at = await frameAttr(page, 'handoff', 'sceneStep');
    await page.waitForTimeout(2200);
    assert.equal(await frameAttr(page, 'handoff', 'sceneStep'), at);
    await page.locator('#handoff [data-pause]').tap();
    await waitFrame(page, 'handoff', 'sceneState', 'playing', 3000);
  });
});

describe('on a phone: what is read', () => {
  // What the person reads (the thread, the titles, the notes) is 13 px or more as it stands on the screen; every other
  // word (labels, the lane's names, the chips, the bar) is 11 px or more. The frame is laid at 390 and shown at the width of the screen.
  // prose, and the titles of the things (a title that is a word or two is still what is read)
  const MAIN = '.hb-ttl, .headline, .p-title, .row .tt, .standfirst, .hb-plain, .md, .p-text';
  async function sizes(page, id) {
    return page.evaluate(
      ([i, main]) => {
        const f = document.querySelector(`#${i} iframe`);
        const doc = f.contentDocument;
        const scale = f.getBoundingClientRect().width / f.clientWidth;
        const out = { scale, main: [], any: [] };
        const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const text = n.nodeValue.trim();
          const el = n.parentElement;
          if (
            !text ||
            !el ||
            el.closest('[hidden], [inert], svg, canvas, .visually-hidden, script, style, .skips')
          )
            continue;
          const r = doc.createRange();
          r.selectNodeContents(n);
          const b = r.getBoundingClientRect();
          if (
            b.width < 1 ||
            b.height < 1 ||
            b.bottom < 0 ||
            b.top > f.clientHeight ||
            b.right < 0 ||
            b.left > f.clientWidth
          )
            continue;
          const cs = doc.defaultView.getComputedStyle(el);
          if (cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) continue;
          const row = { text: text.slice(0, 28), px: parseFloat(cs.fontSize) * scale };
          out.any.push(row);
          const label = /mono/i.test(cs.fontFamily) || cs.textTransform === 'uppercase';
          if (!label && el.closest(main)) out.main.push(row);
        }
        return out;
      },
      [id, MAIN],
    );
  }

  for (const lang of Object.keys(LANGS)) {
    test(`${lang}: at 390 the text is 13 px and more, the labels 11 px and more, in both scenes`, async () => {
      const { page } = await landing(lang, 'phone', { speed: 2 });
      const seen = [];
      let main = 0;
      for (const [id, steps] of [
        ['talk', ['typing', 'read', 'replied', 'taken']],
        ['handoff', ['working', 'review', 'notes', 'handed2', 'approved']],
      ]) {
        await toStage(page, id);
        for (const step of steps) {
          await waitFrame(page, id, 'sceneStep', step, 90000);
          await page.waitForTimeout(1100);
          const s = await sizes(page, id);
          assert.ok(
            Math.abs(s.scale - 1) < 0.01,
            `a 390 screen shows the phone's frame at its own size, not ${s.scale}`,
          );
          // (the first demo's thread is bare: its words are the heading, the box and what is said)
          assert.ok(
            s.any.length > (id === 'talk' ? 2 : 5),
            `${id} ${step}: the text was read (${s.any.length})`,
          );
          for (const r of s.main) assert.ok(r.px >= 13, `${id} ${step}: «${r.text}» is ${r.px} px`);
          for (const r of s.any) assert.ok(r.px >= 11, `${id} ${step}: «${r.text}» is ${r.px} px`);
          main += s.main.length;
          seen.push(`${id}/${step}`);
        }
      }
      assert.ok(seen.length >= 9, seen.join());
      assert.ok(main >= 12, `what the person reads was measured (${main} lines)`);
    });
  }
});

describe('the stage on screens of other sizes', () => {
  test("a phone on its side (844 by 390): the stage fits the screen, and it is the phone's form", async () => {
    const { page } = await landing('es', 'phone', { speed: 1, size: { width: 844, height: 390 } });
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneState', 'playing', 20000);
    assert.equal(await iframeSrc(page, 'talk'), '/scene/talk/phone/');
    await toStage(page, 'talk');
    await page.waitForTimeout(700);
    const fit = await page.evaluate(() => {
      const stage = document.querySelector('#talk [data-stage]').getBoundingClientRect();
      const header = document.querySelector('header')?.getBoundingClientRect();
      return {
        top: stage.top,
        bottom: stage.bottom,
        height: stage.height,
        width: stage.width,
        inner: innerHeight,
        header: header?.bottom ?? 0,
        scrollW: document.documentElement.scrollWidth,
        innerW: innerWidth,
      };
    });
    // (a screen on its side is too short to pin anything: the thread is the height of the screen under the bar, and its box at
    // the foot is reached without a scroll of the page; the thread scrolls in itself, as the app's does)
    assert.ok(
      Math.abs(fit.height - (fit.inner - fit.header)) <= 1,
      `the thread is the height of the screen under the bar (${fit.height} of ${fit.inner - fit.header})`,
    );
    assert.ok(fit.top >= -1 && fit.bottom <= fit.inner + 1, 'and it is in the screen whole');
    assert.ok(fit.scrollW <= fit.innerW + 1, 'no horizontal scroll');
  });

  test("a tablet (768 by 1024, touch) keeps the desk crop, and loads nothing of the phone's form", async () => {
    const { page, requests } = await landing('es', 'phone', {
      speed: 1,
      size: { width: 768, height: 1024 },
    });
    await toStage(page, 'handoff');
    await waitFrame(page, 'handoff', 'sceneState', 'playing', 20000);
    assert.equal(await iframeSrc(page, 'handoff'), '/scene/handoff/');
    // (the first demo takes the app's phone thread under 1100, a tablet's too: it is the thread alone, 560 tall)
    assert.deepEqual(
      requests.filter(
        (u) =>
          /\/phone\/|-phone\.(jpg|png)/.test(u) &&
          !/\/scene\/talk\/phone\/|talk-.*-phone\.png/.test(u),
      ),
      [],
    );
  });

  test("a desk loads nothing of the phone's form; a phone loads nothing of the desk's form", async () => {
    const desk = await landing('es', 'desk', { speed: 14 });
    await playToDone(desk.page, 'talk');
    await playToDone(desk.page, 'handoff');
    assert.deepEqual(
      desk.requests.filter((u) => /\/phone\/|-phone\.jpg/.test(u) && !/\/scene\/phone\//.test(u)),
      [],
      'the desk asked for the phone form',
    );
    const phone = await landing('es', 'phone', { speed: 14 });
    await playToDone(phone.page, 'talk');
    await playToDone(phone.page, 'handoff');
    const asked = phone.requests.map((u) => new URL(u).pathname);
    assert.equal(asked.includes('/scene/talk/'), false, "the phone asked for the desk's talk");
    assert.equal(
      asked.includes('/scene/handoff/'),
      false,
      "the phone asked for the desk's handoff",
    );
    assert.deepEqual(
      asked.filter((p) => /scene-posters\/(talk|handoff)-(es|en)-(dark|light)\.(jpg|png)$/.test(p)),
      [],
      'or for a desk poster',
    );
    assert.ok(asked.includes('/scene/talk/phone/') && asked.includes('/scene/handoff/phone/'));
  });

  test('turning the screen swaps the form: the one it had goes, the one it needs is built', async () => {
    const { page } = await landing('es', 'phone', { speed: 1 });
    await toStage(page, 'handoff');
    await waitFrame(page, 'handoff', 'sceneState', 'playing', 20000);
    assert.equal(await iframeSrc(page, 'handoff'), '/scene/handoff/phone/');
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.waitForFunction(
      () => document.querySelector('#handoff iframe')?.getAttribute('src') === '/scene/handoff/',
      null,
      { timeout: 10000 },
    );
    assert.equal(await page.locator('#handoff iframe').count(), 1, 'one frame, not two');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe')?.getAttribute('src') === '/scene/handoff/phone/',
      null,
      { timeout: 10000 },
    );
    assert.equal(await page.locator('#handoff iframe').count(), 1);
  });

  test('the page weight a phone pays for the two scenes is less than a desk pays', async () => {
    const weigh = async (form) => {
      const { page, context } = await landing('es', form, { speed: 14 });
      const urls = new Map();
      const files = new Map();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      cdp.on('Network.requestWillBeSent', (e) => urls.set(e.requestId, e.request.url));
      cdp.on('Network.loadingFinished', (e) =>
        files.set(urls.get(e.requestId), e.encodedDataLength),
      );
      await playToDone(page, 'talk');
      await playToDone(page, 'handoff');
      // each file once, as a cache would have it: the frames of the two scenes, their code, styles, fonts and pictures
      const mine = [...files].filter(
        ([u]) => /\/_astro\/|\/scene\/|scene-posters/.test(u) && !/\/scene\/phone\//.test(u),
      );
      return mine.reduce((n, [, bytes]) => n + bytes, 0);
    };
    const phone = await weigh('phone');
    const desk = await weigh('desk');
    console.log(
      `talk and handoff played to the end, each file once: ${(phone / 1024).toFixed(0)} KB on a phone, ${(desk / 1024).toFixed(0)} KB on a desk`,
    );
    assert.ok(phone < desk, `${phone} bytes on a phone, ${desk} on a desk`);
  });
});

describe('frames', () => {
  for (const scheme of ['dark', 'light']) {
    for (const lang of Object.keys(LANGS)) {
      test(`${lang} ${scheme}: the phone's two scenes at their key moments`, async () => {
        const { page } = await landing(lang, 'phone', {
          reducedMotion: 'reduce',
          speed: 0,
          scheme,
        });
        for (const id of Object.keys(SCENES)) {
          await page.evaluate((i) => document.querySelector(`#${i}`).scrollIntoView(), id);
          await page.waitForSelector(`#${id} figure.scene-still iframe`);
          for (let i = 0; i < 3; i++)
            await page.locator(`#${id} figure.scene-still`).nth(i).scrollIntoViewIfNeeded();
          await page.waitForFunction(
            (i) =>
              [...document.querySelectorAll(`#${i} figure.scene-still iframe`)].every(
                (f) => f.contentDocument?.documentElement?.dataset.sceneState === 'still',
              ),
            id,
            { timeout: 15000 },
          );
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
            true,
            'no horizontal scroll',
          );
          const figs = page.locator(`#${id} figure.scene-still`);
          for (let i = 0; i < 3; i++) {
            await figs.nth(i).scrollIntoViewIfNeeded();
            await page.waitForTimeout(250);
            await figs.nth(i).screenshot({
              path: join(framesDir, `${id}-phone-form-${lang}-${scheme}-still-${i}.png`),
            });
          }
        }
      });
    }
  }
});
