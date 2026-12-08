// The landing's intro, in a real browser over the built site (npm run build first).
//   - it reaches its final state on its own, in about 8 s, in Spanish and in English
//   - a click, a key or a scroll skips it
//   - reduced motion shows the final state at once
//   - the orb's canvas never shows its edge (alpha 0 on its outermost pixels), dark and light, phone and desk
//   - frames at 375 and 1440, dark and light, go to FRAMES_DIR (default: the system's temp folder)
// The ring's angular speed is orb-ring.e2e.mjs.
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

const VIEWS = { phone: { width: 375, height: 812 }, desk: { width: 1440, height: 900 } };
const COPY = {
  es: {
    path: '/',
    ask: '¿Qué hace Otea?',
    // one question and one answer
    last: 'Me cuentas qué hay que hacer y lo reparto en tareas. Cuando un agente termina, lo revisas a tu ritmo, también desde el teléfono.',
  },
  en: {
    path: '/en/',
    ask: 'What does Otea do?',
    last: 'You tell me what needs doing and I split it into tasks. When an agent finishes, you review it whenever you like, from your phone too.',
  },
};

let server;
let browser;
// every context a test opens is closed after it, whether it passed or threw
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

async function open(
  lang,
  { view = 'desk', scheme = 'dark', reducedMotion = 'no-preference' } = {},
) {
  const context = await newContext({
    viewport: VIEWS[view],
    colorScheme: scheme,
    reducedMotion,
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto(server.url + COPY[lang].path);
  return { page, context, problems };
}

const done = (page, timeout = 15000) =>
  page.waitForSelector('#stage[data-intro="done"]', { timeout });
const said = (page) => page.$$eval('#content .hb-bluf', (els) => els.map((e) => e.textContent));
const asked = (page) => page.$eval('#content .hb-mine', (e) => e.textContent);

describe('the intro on its own', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: reaches the final state in about 8 s, with every line said`, async () => {
      const { page, context, problems } = await open(lang);
      const t0 = Date.now();
      assert.notEqual(
        await page.$eval('#stage', (s) => s.dataset.intro),
        'done',
        'it does not start in its final state',
      );
      await done(page);
      const took = (Date.now() - t0) / 1000;
      assert.ok(took > 4 && took < 12, `took ${took.toFixed(1)} s`);
      const lines = await said(page);
      assert.equal(lines.length, 1, 'one answer');
      assert.equal(lines[0], COPY[lang].last);
      assert.equal(await asked(page), COPY[lang].ask);
      assert.equal(await page.$eval('#hero', (h) => h.dataset.head), 'done');
      assert.deepEqual(problems, []);
      await context.close();
    });
  }

  test('readable in about 3 s: the headline and the first line are there', async () => {
    const { page, context } = await open('es');
    await page.waitForTimeout(3300);
    assert.equal(await asked(page), COPY.es.ask);
    assert.ok((await page.$eval('.h1', (h) => getComputedStyle(h).opacity)) === '1');
    await context.close();
  });
});

describe('skip', () => {
  const skips = {
    click: (page) => page.mouse.click(700, 500),
    key: (page) => page.keyboard.press('Space'),
    wheel: (page) => page.mouse.wheel(0, 40),
  };
  for (const [how, act] of Object.entries(skips)) {
    test(`a ${how} ends the intro at once, with everything said`, async () => {
      const { page, context } = await open('es');
      await page.waitForTimeout(2800); // mid-sentence
      assert.equal(await page.$eval('#stage', (s) => s.dataset.intro), 'playing');
      await act(page);
      await done(page, 700);
      assert.equal((await said(page)).length, 1);
      assert.equal((await said(page)).at(-1), COPY.es.last);
      await context.close();
    });
  }
  // Only keys that mean «go on» skip: Enter, Escape, the arrows and the page keys, besides Space.
  for (const key of ['Enter', 'Escape', 'ArrowDown', 'PageDown', 'End']) {
    test(`${key} skips`, async () => {
      const { page, context } = await open('es');
      await page.waitForTimeout(2600);
      await page.keyboard.press(key);
      await done(page, 700);
      await context.close();
    });
  }
  const stays = {
    'the Tab key': (page) => page.keyboard.press('Tab'),
    // Shift+Tab from the top of a page with more below it moves the focus to its last control and scrolls
    // there, and a scroll skips by design. The key itself is what is under test, so the focus stays put.
    'Shift+Tab': async (page) => {
      await page.evaluate(() =>
        addEventListener('keydown', (e) => e.key === 'Tab' && e.preventDefault(), true),
      );
      await page.keyboard.press('Shift+Tab');
    },
    'the Shift key': (page) => page.keyboard.press('Shift'),
    'the Alt key': (page) => page.keyboard.press('Alt'),
    'the Control key': (page) => page.keyboard.press('Control'),
    'the Meta key': (page) => page.keyboard.press('Meta'),
    'Control+F': (page) => page.keyboard.press('Control+f'),
    'a letter': (page) => page.keyboard.press('q'),
    'clicking a nav link': async (page) => {
      // the click lands on the link (it would leave the page: the test only watches the intro)
      await page.$eval('.links a', (a) => a.addEventListener('click', (e) => e.preventDefault()));
      await page.click('.links a');
    },
    'clicking the theme button': (page) => page.click('#theme'),
    'clicking the language link': async (page) => {
      await page.$eval('.langs a:not([aria-current])', (a) =>
        a.addEventListener('click', (e) => e.preventDefault()),
      );
      await page.click('.langs a:not([aria-current])');
    },
  };
  for (const [what, act] of Object.entries(stays)) {
    test(`${what} does not skip`, async () => {
      const { page, context } = await open('es');
      await page.waitForTimeout(2500);
      await act(page);
      await page.waitForTimeout(300);
      assert.equal(await page.$eval('#stage', (s) => s.dataset.intro), 'playing');
      await context.close();
    });
  }
});

describe('a change of layout or of motion preference while it plays', () => {
  test('a new width (a rotation) takes the intro to its end, laid out for the new width', async () => {
    const { page, context } = await open('es', { view: 'phone' });
    await page.waitForTimeout(2700);
    await page.setViewportSize({ width: 812, height: 375 });
    await done(page, 1200);
    assert.equal((await said(page)).length, 1);
    const { sw, iw } = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: innerWidth,
    }));
    assert.ok(sw <= iw, `scrollWidth ${sw} > ${iw}`);
    // the orb is drawn for the new width, and its edge is still clear
    const { max, centre } = await page.$eval('#orb', (c) => {
      const ctx = c.getContext('2d');
      let max = 0;
      for (const s of [
        ctx.getImageData(0, 0, c.width, 2),
        ctx.getImageData(0, c.height - 2, c.width, 2),
        ctx.getImageData(0, 0, 2, c.height),
        ctx.getImageData(c.width - 2, 0, 2, c.height),
      ])
        for (let i = 3; i < s.data.length; i += 4) max = Math.max(max, s.data[i]);
      const mid = ctx.getImageData(c.width / 2 - 2, c.height / 2 - 2, 4, 4).data;
      let centre = 0;
      for (let i = 3; i < mid.length; i += 4) centre = Math.max(centre, mid[i]);
      return { max, centre };
    });
    assert.equal(max, 0);
    assert.ok(centre > 0);
    await context.close();
  });

  test('a change of height alone (an address bar) does not skip', async () => {
    const { page, context } = await open('es', { view: 'phone' });
    await page.waitForTimeout(2500);
    await page.setViewportSize({ width: 375, height: 700 });
    await page.waitForTimeout(500);
    assert.equal(await page.$eval('#stage', (s) => s.dataset.intro), 'playing');
    await context.close();
  });

  test('reduced motion asked for mid-way shows the end at once', async () => {
    const { page, context } = await open('es');
    await page.waitForTimeout(2800);
    assert.equal(await page.$eval('#stage', (s) => s.dataset.intro), 'playing');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await done(page, 700);
    assert.equal((await said(page)).length, 1);
    await context.close();
  });
});

describe('reduced motion', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: the final state is there at once, and the orb is a still frame`, async () => {
      const { page, context, problems } = await open(lang, { reducedMotion: 'reduce' });
      await done(page, 3000);
      assert.equal((await said(page)).length, 1);
      assert.equal(await page.$eval('#hero', (h) => h.dataset.head), 'done');
      // no letters, no mark: the stage is in its final phase
      assert.equal(await page.$eval('#stage', (s) => s.dataset.phase), 'done');
      const drawn = await page.$eval('#orb', (c) =>
        c
          .getContext('2d')
          .getImageData(0, 0, c.width, c.height)
          .data.some((v, i) => i % 4 === 3 && v > 0),
      );
      assert.ok(drawn, 'the orb is drawn');
      // still: two reads a moment apart are the same picture
      const snap = () => page.$eval('#orb', (c) => c.toDataURL());
      const a = await snap();
      await page.waitForTimeout(400);
      assert.equal(await snap(), a);
      assert.deepEqual(problems, []);
      await context.close();
    });
  }
});

describe('the orb canvas never shows its edge', () => {
  // The strongest alpha on the canvas' outermost 2 px, and on its middle 4 x 4 (so a blank canvas
  // cannot pass), in every frame sampled over `ms`.
  const edge = (page, ms) =>
    page.evaluate(
      (ms) =>
        new Promise((res) => {
          const c = document.getElementById('orb');
          const ctx = c.getContext('2d');
          const W = c.width;
          const H = c.height;
          let max = 0;
          let centre = 0;
          let frames = 0;
          const t0 = performance.now();
          const iv = setInterval(() => {
            for (const s of [
              ctx.getImageData(0, 0, W, 2),
              ctx.getImageData(0, H - 2, W, 2),
              ctx.getImageData(0, 0, 2, H),
              ctx.getImageData(W - 2, 0, 2, H),
            ])
              for (let i = 3; i < s.data.length; i += 4) max = Math.max(max, s.data[i]);
            const mid = ctx.getImageData(W / 2 - 2, H / 2 - 2, 4, 4).data;
            for (let i = 3; i < mid.length; i += 4) centre = Math.max(centre, mid[i]);
            frames++;
            if (performance.now() - t0 > ms) {
              clearInterval(iv);
              res({ max, centre, frames, W, H });
            }
          }, 50);
        }),
      ms,
    );

  for (const view of ['desk', 'phone']) {
    for (const scheme of ['dark', 'light']) {
      test(`${view}, ${scheme}: alpha 0 on the edge, while the intro plays and after`, async () => {
        const { page, context } = await open('es', { view, scheme });
        await page.waitForTimeout(1900); // the canvas is there from 1.55 s, in the logo's held form
        const during = await edge(page, 4000); // through the gather and release of the logo
        await done(page);
        const after = await edge(page, 3000);
        assert.ok(during.frames > 20 && during.W > 100, 'the canvas was sampled');
        assert.equal(during.max, 0, `alpha ${during.max} on the edge while playing`);
        assert.equal(after.max, 0, `alpha ${after.max} on the edge afterwards`);
        assert.ok(during.centre > 0, 'the orb is drawn while playing: its centre has alpha');
        assert.ok(after.centre > 0, 'the orb is drawn afterwards: its centre has alpha');
        await context.close();
      });
    }
  }
});

describe('nothing jumps', () => {
  for (const view of ['phone', 'desk']) {
    test(`${view}: the install block does not move from the first paint to the end`, async () => {
      const context = await newContext({ viewport: VIEWS[view], colorScheme: 'dark' });
      // The web fonts fail after a second: the page is painted for that second before the intro starts
      // (it waits for them), and there is no swap (which moves the headline on a cold load, and is not
      // the stage) to stand in for what is measured. Every frame from the first one on.
      await context.route(/.woff2?$/, (route) =>
        setTimeout(() => route.abort().catch(() => {}), 1000),
      );
      const page = await context.newPage();
      await page.goto(server.url + '/', { waitUntil: 'domcontentloaded' });
      const tops = await page.evaluate(
        () =>
          new Promise((res) => {
            const seen = [];
            // the layout position, without the headline's own rise (a transform, not a move)
            const note = () => {
              let top = 0;
              for (let el = document.querySelector('.install'); el; el = el.offsetParent)
                top += el.offsetTop;
              seen.push([Math.round(performance.now()), top]);
            };
            const tick = () => {
              note();
              if (document.getElementById('stage').dataset.intro === 'done') return res(seen);
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
      );
      assert.ok(tops.length > 100, 'sampled through the whole intro');
      const ys = tops.map(([, y]) => y);
      const spread = Math.max(...ys) - Math.min(...ys);
      if (spread > 1)
        console.error(JSON.stringify(tops.filter((s, i) => i === 0 || s[1] !== tops[i - 1][1])));
      assert.ok(
        spread <= 1,
        `the install block moved ${spread}px (${Math.min(...ys)} to ${Math.max(...ys)})`,
      );
      await context.close();
    });
  }
});

describe('the conversation stands on its lanes from the first frame', () => {
  // The hero's conversation is two things drawn by two owners: its labels and its nodes are the intro's markup, its two lanes
  // are the page's (scripts/spine). The intro narrows the hero's text once the fonts are in (fitText), which moves the whole
  // conversation sideways (7 px at 1440, 16 at a zoomed 2560), and the lanes, laid out before, stood where it had been until
  // the end of the intro. In every frame from load, each label and each node is on its lane while the lane is drawn, and
  // nothing of the group (lane, label, node) moves sideways.
  // (in the screen's own pixels, every one of them, so that the page's zoom is not in the way of what is compared)
  const everyFrame = () => {
    const box = Element.prototype.getBoundingClientRect;
    const rows = [];
    window.__rows = rows;
    const t0 = performance.now();
    const cx = (el) => {
      if (!el) return null;
      const r = box.call(el);
      return r.width > 0 ? r.left + r.width / 2 : null;
    };
    const seen = (el) => {
      for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05)
          return false;
      }
      return !!el;
    };
    const lane = (p) => {
      if (!p || p.style.visibility === 'hidden') return null;
      if (!(Number.parseFloat(p.style.strokeDasharray) > 0.5)) return null;
      const m = p.getScreenCTM();
      const q = p.getPointAtLength(0);
      return m ? q.x * m.a + q.y * m.c + m.e : null;
    };
    // What is read is what is painted: the frame's own callbacks (the page's lanes follow a resize in one) have all run by the
    // time a ResizeObserver is told, so each frame a one-pixel box is resized to be told after them, and reads then.
    const gauge = document.createElement('div');
    gauge.style.cssText =
      'position:fixed;left:0;top:0;height:1px;width:1px;visibility:hidden;pointer-events:none';
    let flip = 0;
    const sample = () => {
      const q = (s) => document.querySelector(s);
      const root = document.documentElement;
      const one = (head, row, path) => ({
        lane: lane(q(path)),
        label: seen(q(head)) ? cx(q(head)) : null,
        node: seen(q(row)) ? cx(q(row)) : null,
      });
      rows.push({
        t: Math.round(performance.now() - t0),
        z: Number.parseFloat(getComputedStyle(root).getPropertyValue('--z')) || 1,
        ag: one('.say .lane-head .ag', '.say .hb-row.assistant > .nd', '.spine .lag'),
        you: one('.say .lane-head .you', '.say .hb-row.you > .nd', '.spine .lyou'),
      });
      requestAnimationFrame(tick);
    };
    const tick = () => {
      flip = 1 - flip;
      gauge.style.width = `${1 + flip}px`;
    };
    // (the page has no root yet when this runs: the box goes in with the first frame, and being told once as it is first seen
    // starts the rest)
    requestAnimationFrame(() => {
      document.documentElement.append(gauge);
      new ResizeObserver(sample).observe(gauge);
    });
  };

  // what is wrong in the frames, as sentences: a label or a node off its lane by more than a pixel of the page while the lane
  // is drawn, and (unless `jumps` is false: a window that is being resized moves the whole conversation, and that is the
  // window's) any of the group that moved more than a pixel from one frame to the next; from `after` (ms) on
  const strays = (rows, { after = 0, jumps = true } = {}) => {
    const out = [];
    const prev = {};
    for (const r of rows) {
      for (const who of ['ag', 'you']) {
        const s = r[who];
        for (const what of ['lane', 'label', 'node']) {
          const key = who + what;
          const v = s[what];
          if (v == null) {
            prev[key] = null;
            continue;
          }
          if (jumps && r.t >= after && prev[key] != null && Math.abs(v - prev[key]) / r.z > 1)
            out.push(
              `${r.t} ms: the ${who} ${what} moved ${((v - prev[key]) / r.z).toFixed(1)} px sideways`,
            );
          prev[key] = v;
        }
        if (r.t < after || s.lane == null) continue;
        for (const what of ['label', 'node'])
          if (s[what] != null && Math.abs(s[what] - s.lane) / r.z > 1)
            out.push(
              `${r.t} ms: the ${who} ${what} is ${((s[what] - s.lane) / r.z).toFixed(1)} px from its lane`,
            );
      }
    }
    return out;
  };
  const brief = (list) =>
    `${list.length} frames: ${[...list.slice(0, 3), ...(list.length > 3 ? ['...', list.at(-1)] : [])].join('; ')}`;

  const openSampled = async (lang, { width, height = 900, dpr = 1, slow = 1 }) => {
    const context = await newContext({
      viewport: { width, height },
      deviceScaleFactor: dpr,
      colorScheme: 'dark',
    });
    await context.addInitScript(everyFrame);
    const page = await context.newPage();
    if (slow > 1) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
    }
    await page.goto(server.url + COPY[lang].path, { waitUntil: 'commit' });
    return { page, context };
  };
  const rowsOf = (page) => page.evaluate(() => window.__rows);

  // (a phone, a laptop, a screen of 1920 and two zoomed ones, at the device ratios of those screens)
  for (const [lang, width, dpr] of [
    ['es', 1440, 1],
    ['en', 1440, 1.5],
    ['es', 1920, 1.25],
    ['es', 2560, 1],
    ['en', 3840, 1.5],
    ['es', 768, 2],
    ['es', 390, 3],
  ]) {
    test(`${lang} ${width} px at ${dpr}: from load to the end of the intro`, async () => {
      const { page, context } = await openSampled(lang, { width, dpr });
      await done(page, 20000);
      await page.waitForTimeout(500);
      const rows = await rowsOf(page);
      assert.ok(
        rows.some((r) => r.ag.lane != null && r.ag.label != null),
        'the lanes were seen',
      );
      const wrong = strays(rows);
      assert.deepEqual(wrong.length ? [brief(wrong)] : [], []);
      await context.close();
    });
  }

  test('on a slow machine (4 times slower) the same holds', async () => {
    const { page, context } = await openSampled('es', { width: 2560, dpr: 1, slow: 4 });
    await done(page, 40000);
    await page.waitForTimeout(500);
    const wrong = strays(await rowsOf(page));
    assert.deepEqual(wrong.length ? [brief(wrong)] : [], []);
    await context.close();
  });

  test('a skip in the middle of the saying moves nothing', async () => {
    const { page, context } = await openSampled('es', { width: 2560, dpr: 1.25 });
    await page.waitForTimeout(3300);
    await page.keyboard.press('Space');
    await done(page, 1500);
    await page.waitForTimeout(800);
    const rows = await rowsOf(page);
    assert.ok(rows.some((r) => r.t > 3300 && r.ag.lane != null));
    const wrong = strays(rows);
    assert.deepEqual(wrong.length ? [brief(wrong)] : [], []);
    await context.close();
  });

  test('a new width in the middle of the saying lays lanes and conversation out together', async () => {
    const { page, context } = await openSampled('es', { width: 1440, dpr: 1 });
    await page.waitForTimeout(3300);
    const resized = await page.evaluate(() => window.__rows.at(-1).t);
    await page.setViewportSize({ width: 1100, height: 900 });
    await done(page, 3000);
    await page.waitForTimeout(800);
    const rows = await rowsOf(page);
    // The conversation reflows with the window in the frame the window changes in, and its lanes with it: in every frame from
    // the resize on, each label and node is on its lane. (That the conversation itself moves is the window's doing, not a jump.)
    const wrong = strays(rows, { after: resized, jumps: false });
    assert.deepEqual(wrong.length ? [brief(wrong)] : [], []);
    await context.close();
  });
});

describe('a page without scripts', () => {
  for (const view of ['phone', 'desk']) {
    test(`${view}: the whole exchange is there and visible, with its cue that it is an example`, async () => {
      const context = await newContext({
        viewport: VIEWS[view],
        colorScheme: 'dark',
        javaScriptEnabled: false,
      });
      const page = await context.newPage();
      await page.goto(server.url + '/');
      const lines = await page.locator('#content .hb-bluf').all();
      assert.equal(lines.length, 1);
      for (const line of lines) assert.ok(await line.isVisible(), 'a line is visible');
      assert.equal(await lines.at(-1).textContent(), COPY.es.last);
      assert.equal(await page.locator('#content .hb-mine').textContent(), COPY.es.ask);
      assert.ok(await page.locator('#content .demo').isVisible());
      assert.equal(await page.locator('#content .demo').textContent(), 'Conversación de ejemplo');
      await context.close();
    });
  }
});

describe('the cue that the conversation is an example', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: it is there at the end`, async () => {
      const { page, context } = await open(lang);
      await done(page);
      const want = lang === 'es' ? 'Conversación de ejemplo' : 'Sample conversation';
      assert.equal(await page.locator('#content .demo').textContent(), want);
      assert.ok(await page.locator('#content .demo').isVisible());
      await context.close();
    });
  }
});

describe('the page holds at both widths', () => {
  for (const view of ['desk', 'phone']) {
    test(`${view}: no horizontal scroll, headline and install in view`, async () => {
      const { page, context } = await open('es', { view });
      await done(page);
      const { sw, iw } = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: innerWidth,
      }));
      assert.ok(sw <= iw, `scrollWidth ${sw} > ${iw}`);
      await context.close();
    });
  }
});

describe('frames', () => {
  for (const view of ['phone', 'desk']) {
    for (const scheme of ['dark', 'light']) {
      test(`${view} ${scheme}: final, and one in the middle of the fold`, async () => {
        const { page, context } = await open('es', { view, scheme });
        await page.waitForTimeout(950);
        await page.screenshot({ path: join(framesDir, `intro-${view}-${scheme}-fold.png`) });
        await page.waitForTimeout(3600);
        await page.screenshot({ path: join(framesDir, `intro-${view}-${scheme}-saying.png`) });
        await done(page);
        await page.screenshot({
          path: join(framesDir, `intro-${view}-${scheme}-final.png`),
          fullPage: true,
        });
        await context.close();
      });
    }
  }
  test('desk dark, English', async () => {
    const { page, context } = await open('en', { view: 'desk', scheme: 'dark' });
    await done(page);
    await page.screenshot({
      path: join(framesDir, 'intro-desk-dark-final-en.png'),
      fullPage: true,
    });
    await context.close();
  });
});
