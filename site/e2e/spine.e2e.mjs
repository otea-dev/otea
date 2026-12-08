// The page's lanes and the work that runs on them, in a real browser over the built site (npm run build first).
//   - the lanes of the hero's conversation leave it, bend into the margin and run beside what the page says, at 1440
//     and at 390 (a phone has its own, narrower margin), and nothing of them touches the text
//   - the work follows the reading: it is at the hero's conversation, then at each statement
//   - the first demo is the conversation itself: its thread stands on the page's own lanes, it begins on a message that is
//     not sent, and the press of Enviar lifts the sentence over the whole screen, which becomes three rows that fly, each,
//     to its chip in the thread
//   - reduced motion draws the lanes and the work at rest, and nothing travels; without scripts the margin keeps lines
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { frameAttr, openLanding, toStage, useSite, waitFrame } from './scene-kit.mjs';

const site = useSite();
const landing = (options) => openLanding(site, '/', { locale: 'es-ES', ...options });

async function skip(page) {
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
}
const at = (page) => page.evaluate(() => document.querySelector('.spine').dataset.at);

describe('the lanes', () => {
  for (const [name, viewport, phone] of [
    ['desktop', { width: 1440, height: 900 }, false],
    ['phone', { width: 390, height: 844 }, true],
  ]) {
    test(`${name}: they leave the conversation and run in the margin, clear of the text`, async () => {
      const { page, problems } = await landing({ viewport, hasTouch: phone, isMobile: phone });
      await skip(page);
      const m = await page.evaluate(() => {
        const left = (s) => document.querySelector(s).getBoundingClientRect().left + scrollX;
        const text = left('.what-text');
        const nodes = [...document.querySelectorAll('.sp-nodes .sn:not([data-branch])')].map(
          (n) => n.getBoundingClientRect().right + scrollX,
        );
        // each lane is one path: how far right it ever is below the hero (the margin), and where it begins
        const conv = document.querySelector('#content .hb-lanes').getBoundingClientRect();
        const below =
          conv.bottom +
          scrollY +
          400 -
          document.querySelector('main').getBoundingClientRect().top -
          scrollY;
        const lanes = [...document.querySelectorAll('.spine path.ln')];
        // (under 1100 the first demo is the app's phone, edge to edge, and the lanes bend into its own, 30.5 and 54.5 from the
        // screen's edge, over 48 px before it and out again after it: that stretch is the picture's, not the text's margin)
        const stage = document.querySelector('#talk [data-stage]').getBoundingClientRect();
        const main = document.querySelector('main').getBoundingClientRect();
        const inPhone = (y) =>
          innerWidth < 1100 && y >= stage.top - main.top - 2 && y <= stage.bottom - main.top + 52;
        const lines = lanes.map((p) => {
          let right = 0;
          for (let s = 0; s <= p.getTotalLength(); s += 6) {
            const pt = p.getPointAtLength(s);
            if (pt.y > below && !inPhone(pt.y)) right = Math.max(right, pt.x);
          }
          return right;
        });
        const begins = lanes.map((p) => p.getPointAtLength(0).x);
        return {
          text,
          nodes,
          lines,
          lanes: lanes.length,
          begins,
          convRight: conv.left + 16.5,
          wide: document.documentElement.scrollWidth - innerWidth,
        };
      });
      assert.equal(m.lanes, 2, 'one line for each lane, from the conversation to the foot');
      assert.ok(
        m.nodes.length >= 5,
        `a node for the paragraph's two, the passage and the demos' (${m.nodes.length})`,
      );
      for (const r of m.nodes)
        assert.ok(r <= m.text - 3, `a node reaches ${r}px, the text begins at ${m.text}px`);
      for (const r of m.lines)
        assert.ok(r <= m.text - 6, `a lane reaches ${r}px, the text begins at ${m.text}px`);
      assert.ok(
        Math.abs(m.begins[0] - m.convRight) < 1.5,
        "the agents' lane begins at the conversation's lane",
      );
      assert.ok(m.wide <= 0, `no horizontal scroll (${m.wide}px)`);
      assert.deepEqual(problems, []);
    });
  }

  test('the work follows the reading: the conversation, then the paragraph: an agent has it, then you', async () => {
    const { page, problems } = await landing();
    await skip(page);
    assert.equal(await at(page), 'hero');
    // the paragraph's two nodes are a few lines apart: with the first in the middle of the screen the work may already
    // have reached the second; with the second there, it is surely there
    for (const [id, reached] of [
      ['what-1', ['what-1', 'what-2']],
      ['what-2', ['what-2']],
    ]) {
      await page.evaluate((i) => {
        const e = document.querySelector(`[data-spine="${i}"]`);
        scrollTo({
          top: e.getBoundingClientRect().top + scrollY - innerHeight * 0.45,
          behavior: 'instant',
        });
      }, id);
      await page.waitForFunction(
        (ok) => ok.includes(document.querySelector('.spine').dataset.at),
        reached,
        { timeout: 6000 },
      );
    }
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForFunction(() => document.querySelector('.spine').dataset.at === 'hero', null, {
      timeout: 6000,
    });
    assert.deepEqual(problems, []);
  });

  test('a fast scroll to the first demo ends at the demo, whatever it passed', async () => {
    const { page } = await landing();
    await skip(page);
    await page.evaluate(() =>
      scrollTo({
        top:
          document.querySelector('#talk .scene-world').getBoundingClientRect().top + scrollY - 80,
        behavior: 'instant',
      }),
    );
    await page.waitForFunction(() => document.querySelector('.spine').dataset.at === 'talk', null, {
      timeout: 8000,
    });
    // it is the conversation itself: nothing of the page is lit in it (its own nodes and light are the app's)
    assert.equal(await page.locator('.sp-light[data-on]').count(), 0);
  });

  test("the first demo stands on the page's lanes: the thread's lanes are at the page's x", async () => {
    const { page } = await landing();
    await skip(page);
    const m = await page.evaluate(() => {
      const lanes = [...document.querySelectorAll('.spine path.ln')];
      const stage = document.querySelector('#talk [data-stage]').getBoundingClientRect();
      const main = document.querySelector('main').getBoundingClientRect();
      // the page's lane, read at the height of the stage
      const mid = stage.top - main.top + stage.height / 2;
      const at = (p) => {
        for (let s = 0; s <= p.getTotalLength(); s += 2) {
          const pt = p.getPointAtLength(s);
          if (pt.y >= mid) return pt.x;
        }
        return null;
      };
      return { lanes: lanes.map(at), stage: stage.left };
    });
    // the app's lanes are 16.5 and 40.5 from the thread's left edge: the stage's edge is where the page's lane minus 16.5 is
    assert.ok(
      Math.abs(m.lanes[0] - 16.5 - m.stage) <= 0.75,
      `the agents' lane ${m.lanes[0]}, the stage ${m.stage}`,
    );
    assert.ok(
      Math.abs(m.lanes[1] - 40.5 - m.stage) <= 0.75,
      `your lane ${m.lanes[1]}, the stage ${m.stage}`,
    );
  });
});

describe('the message leaves the thread', () => {
  test('it begins on a message not sent; the sentence lifts over the whole screen, becomes three rows, and each flies to its chip', async () => {
    const { page, problems } = await landing();
    await skip(page);
    await toStage(page, 'talk');
    // it begins unsent: the box holds the first words, the thread is empty
    const first = await page
      .frameLocator('#talk iframe')
      .locator('.hb-composer textarea')
      .inputValue();
    assert.ok(first.length > 0 && first.length < 40, `the box holds the first words (${first})`);
    assert.equal(await page.frameLocator('#talk iframe').locator('.hb-branch .hb-chip').count(), 0);
    await waitFrame(page, 'talk', 'sceneStep', 'decide-send', 40000);
    await page.evaluate(() => {
      window.__w = {
        said: false,
        rows: false,
        held: 0,
        flew: false,
        ground: [],
        shrunk: 1,
        travelled: 0,
        exposed: 0,
      };
      const tick = () => {
        const w = window.__w;
        const el = document.querySelector('.wow');
        if (el?.hasAttribute('data-on')) {
          const says = el.querySelector('.wow-says');
          if (Number(says.style.opacity || 0) > 0.9) w.said = true;
          const dim = el.querySelector('.wow-dim');
          w.ground.push(Number(dim.style.opacity || 0));
          const rows = [...el.querySelectorAll('.wow-rows .hb-chip')];
          if (
            rows.length === 3 &&
            rows.every((c) => !c.style.clipPath && c.parentElement.style.opacity === '1')
          )
            w.rows = true;
          const fr = document.querySelector('#talk iframe').contentDocument;
          w.held = Math.max(w.held, fr.querySelectorAll('.hb-branch > li[data-held]').length);
          // each row itself travels (a translation) and shrinks (a scale) on its way to its chip
          // the explanation beside the thread stays under the page's ground while a card is still over it
          const words = document.querySelector('#talk .scene-words-in').getBoundingClientRect();
          for (const c of rows) {
            const r = c.getBoundingClientRect();
            const over =
              r.right > words.left &&
              r.left < words.right &&
              r.bottom > words.top &&
              r.top < words.bottom;
            if (
              over &&
              r.width > 20 &&
              Number(dim.style.opacity || 0) < 0.9 &&
              c.parentElement.style.transform &&
              c.parentElement.style.opacity !== '0'
            )
              w.exposed++;
          }
          for (const c of rows) {
            const t = c.parentElement.style.transform;
            const s = /scale\(([\d.]+)\)/.exec(t);
            const d = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(t);
            if (s && d && w.rows) {
              w.flew = true;
              w.shrunk = Math.min(w.shrunk, Number(s[1]));
              w.travelled = Math.max(w.travelled, Math.hypot(Number(d[1]), Number(d[2])));
            }
          }
        }
        requestAnimationFrame(tick);
      };
      tick();
    });
    await page.frameLocator('#talk iframe').getByRole('button', { name: 'Enviar' }).click();
    await page.waitForSelector('.wow[data-on]', { timeout: 4000 });
    assert.equal(await page.locator('.wow .wow-says .wc').count(), 3);
    const geo = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const wow = r('.wow');
      const pin = r('#talk .scene-pin');
      const col = document.querySelector('.what .wrap');
      const textLeft =
        col.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(col).paddingLeft);
      return {
        font: Number.parseFloat(getComputedStyle(document.querySelector('.wow-says')).fontSize),
        over: [wow.left, wow.top, wow.width, wow.height],
        pin: [pin.left, pin.width],
        textLeft,
      };
    });
    assert.ok(geo.font >= 40, `the sentence is set large (${geo.font}px)`);
    assert.ok(
      Math.abs(geo.over[2] - geo.pin[1]) <= 1,
      'it covers the whole pinned screen, edge to edge',
    );
    // it ends as three rows, held, then each goes to its chip: the done step finds the three in the thread, with their agents
    await waitFrame(page, 'talk', 'sceneState', 'done', 90000);
    const w = await page.evaluate(() => window.__w);
    assert.ok(w.said, 'the sentence was seen whole');
    assert.ok(w.rows, 'the three rows stood whole');
    assert.ok(w.flew, 'and then each row travelled to its chip');
    assert.ok(
      w.shrunk <= 0.75,
      `a row shrinks into its chip, not just a light (smallest scale ${w.shrunk})`,
    );
    assert.ok(w.travelled >= 30, `and moves to it (${w.travelled | 0}px)`);
    assert.equal(
      w.exposed,
      0,
      `${w.exposed} frames showed the explanation at strength with a card still over it`,
    );
    assert.ok(w.held === 3, `the chips of the thread waited for them (${w.held})`);
    assert.ok(Math.max(...w.ground) >= 0.99, "the page's ground came over the thread");
    await page.waitForSelector('.wow:not([data-on])', { state: 'attached', timeout: 8000 });
    const chips = await page
      .frameLocator('#talk iframe')
      .locator('.hb-branch > li')
      .evaluateAll((els) =>
        els.map((e) => ({ held: e.hasAttribute('data-held'), mk: !!e.querySelector('.mk') })),
      );
    assert.deepEqual(chips, [
      { held: false, mk: true },
      { held: false, mk: true },
      { held: false, mk: true },
    ]);
    assert.deepEqual(problems, []);
  });

  test('watching again puts the demo back on its unsent message', async () => {
    const { page } = await landing();
    await skip(page);
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneState', 'done', 90000);
    await page.click('#talk [data-replay]');
    await page.waitForFunction(() => window.__wow.vis === 0, null, { timeout: 8000 });
    assert.equal(await page.locator('.wow[data-on]').count(), 0);
    // (the box holds the first words and the thread is empty)
    await page.waitForFunction(
      () => {
        const d = document.querySelector('#talk iframe').contentDocument;
        return (
          d.querySelectorAll('.hb-branch .hb-chip').length === 0 &&
          d.querySelector('.hb-composer textarea').value.endsWith(':')
        );
      },
      null,
      { timeout: 8000 },
    );
    assert.equal((await frameAttr(page, 'talk', 'sceneState')) !== undefined, true);
  });
});

describe('reduced motion and no scripts', () => {
  test('the lanes and the work are drawn at rest, and nothing travels or folds', async () => {
    const { page, problems } = await landing({ reducedMotion: 'reduce' });
    await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    const m = await page.evaluate(() => ({
      nodes: document.querySelectorAll('.sp-nodes .sn[data-on]').length,
      lit: document.querySelectorAll('.sp-light[data-on]').length,
      travelling: [...document.querySelectorAll('.spine-top i')].filter(
        (i) => i.style.visibility === 'visible',
      ).length,
      // the pen has drawn the whole of yours: its dash is as long as the line
      drawn:
        Number.parseFloat(
          getComputedStyle(document.querySelector('.sp-lines .lyou')).strokeDasharray,
        ) / document.querySelector('.sp-lines .lyou').getTotalLength(),
    }));
    assert.ok(m.drawn >= 0.99, `the lanes are drawn to their end (${m.drawn})`);
    assert.ok(m.nodes >= 5, `every node stands (${m.nodes})`);
    assert.equal(m.lit, 1, 'the work is somewhere');
    assert.equal(m.travelling, 0);
    assert.deepEqual(problems, []);
  });

  test('without scripts the margin keeps its two lines', async () => {
    const context = await site.newContext({
      viewport: { width: 1440, height: 900 },
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(`${site.server.url}/`);
    const lines = await page.evaluate(() => [
      getComputedStyle(document.querySelector('.what .wrap'), '::before').content,
      getComputedStyle(document.querySelector('.what .wrap'), '::after').content,
    ]);
    assert.deepEqual(lines, ['""', '""']);
  });
});

// The sentence that becomes the tasks, on every form of the demo: the desk's thread, and the phone's own layout (a phone's
// screen: 390 by 844, and a wider one that is still a phone, 520 by 900).
describe('the sentence becomes the tasks on the form the screen gets', () => {
  const FORMS = [
    ['desk', { viewport: { width: 1440, height: 900 } }, 'desk'],
    [
      'phone 390',
      { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
      'phone',
    ],
    [
      'phone 520',
      { viewport: { width: 520, height: 900 }, hasTouch: true, isMobile: true },
      'phone',
    ],
  ];
  // writes down, on every frame of the page, where the sentence is and how its clauses and the words between them stand
  const watch = (page) =>
    page.evaluate(() => {
      window.__moment = { first: null, late: 0, out: 0, seen: 0 };
      const m = window.__moment;
      const tick = () => {
        const wow = document.querySelector('.wow');
        if (wow?.hasAttribute('data-on')) {
          const says = wow.querySelector('.wow-says');
          const box = says.getBoundingClientRect();
          const over = wow.getBoundingClientRect();
          const o = Number(says.style.opacity || 0);
          if (!m.first) {
            const fr = document.querySelector('#talk iframe.scene-frame');
            const f = fr.getBoundingClientRect();
            const b = fr.contentDocument
              .querySelector('.hb-composer textarea')
              .getBoundingClientRect();
            m.first = {
              from: [box.left + box.width / 2, box.top + box.height / 2],
              box: [f.left + b.left + b.width / 2, f.top + b.top + b.height / 2],
            };
          }
          if (o > 0.5) {
            m.seen++;
            // the sentence stays inside the screen it is drawn on
            if (
              box.left < over.left - 1 ||
              box.right > over.right + 1 ||
              box.top < over.top - 1 ||
              box.bottom > over.bottom + 1
            )
              m.out++;
          }
          // the words between the clauses are gone before the first clause starts to fold
          const clauses = [...wow.querySelectorAll('.wc')];
          const glue = [...wow.querySelectorAll('.wg')];
          if (clauses[0]?.style.clipPath && glue.some((g) => Number(g.style.opacity || 1) > 0.1))
            m.late++;
        }
        requestAnimationFrame(tick);
      };
      tick();
    });

  for (const [name, options, form] of FORMS) {
    test(`${name}: it starts at the box, fits, goes before the first fold, and ends in the chips the demo shows`, async () => {
      const { page, problems } = await landing(options);
      await skip(page);
      await toStage(page, 'talk');
      await waitFrame(page, 'talk', 'sceneStep', 'decide-send', 40000);
      // the demo's own words: the stage is the phone's own form on a phone (the frame is a page of its own)
      const src = await page.getAttribute('#talk iframe.scene-frame', 'src');
      // (under 600 it is laid on the page's own lanes: `flush`, scripts/scene.ts)
      assert.equal(/\/phone\/\?bare(&flush)?$/.test(src), form === 'phone');
      assert.equal(/&flush$/.test(src), form === 'phone' && options.viewport.width < 600);
      const typed = await page
        .frameLocator('#talk iframe')
        .locator('.hb-composer textarea')
        .inputValue();
      await watch(page);
      await page.frameLocator('#talk iframe').locator('.hb-composer .hb-send').click();
      await page.waitForSelector('.wow[data-on]', { timeout: 4000 });
      // it reads the same words the person typed, and none of them is lost to the clauses' markup
      assert.equal(await page.locator('.wow .wow-says').textContent(), typed);
      // three clauses, and the lead («Tres cosas para la tienda:») as a piece of its own; the «y» that opens the last clause and
      // the full stop that closes it go with it, so neither can stand alone on a line
      assert.equal(await page.locator('.wow .wow-says .wc').count(), 3);
      assert.ok(
        (await page.locator('.wow .wow-says .wg').count()) >= 1,
        "the words that are no task's are told apart",
      );
      const clauses = await page.locator('.wow .wow-says .wc').allTextContents();
      assert.match(
        clauses[2].trim(),
        /^(y|and) .*\.$/,
        `the last clause carries its «y» and its full stop (${clauses[2]})`,
      );
      // it is broken as a person would say it: the lead on a line, each clause on a line (or two, balanced), no connective or
      // full stop alone on one, and, where the screen is wide, exactly one line for each clause
      await page.waitForFunction(
        () => window.__wow.vis >= 1 && document.querySelector('.wow-says').style.transform === '',
        null,
        { timeout: 8000 },
      );
      const lines = await page.evaluate(() => {
        const range = document.createRange();
        const out = [];
        let cur = null;
        const walk = document.createTreeWalker(
          document.querySelector('.wow-says'),
          NodeFilter.SHOW_TEXT,
        );
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          for (let i = 0; i < n.length; i++) {
            range.setStart(n, i);
            range.setEnd(n, i + 1);
            const q = range.getClientRects()[0];
            if (!q) continue;
            const top = Math.round(q.top / 6);
            if (!cur || cur.top !== top) {
              cur = { top, text: '' };
              out.push(cur);
            }
            cur.text += n.data[i];
          }
        }
        return out.map((l) => l.text.trim()).filter(Boolean);
      });
      for (const l of lines) {
        assert.ok(
          !/^(y|and|[.,;:]+)$/i.test(l),
          `a line of the sentence is only «${l}» (${lines.join(' / ')})`,
        );
        assert.ok(l.length >= 8, `a line of the sentence is a stub, «${l}» (${lines.join(' / ')})`);
      }
      assert.ok(
        /\.$/.test(lines.at(-1)),
        `the sentence ends on its last line (${lines.join(' / ')})`,
      );
      if (form === 'desk')
        assert.equal(lines.length, 4, `on a desk each clause is one line (${lines.join(' / ')})`);
      await page.waitForFunction(() => window.__wow.vis === 4, null, { timeout: 40000 });
      await page.waitForSelector('.wow:not([data-on])', { state: 'attached', timeout: 10000 });
      const m = await page.evaluate(() => window.__moment);
      // it begins on the box of the thread (where the words were), not somewhere in the middle of the page
      const [fx, fy] = m.first.from;
      const [bx, by] = m.first.box;
      assert.ok(
        Math.hypot(fx - bx, fy - by) < 220,
        `the sentence starts at ${fx | 0},${fy | 0}, the box is at ${bx | 0},${by | 0}`,
      );
      assert.ok(m.seen > 10, 'it was seen whole for a while');
      assert.equal(m.out, 0, `${m.out} frames had the sentence outside the screen`);
      assert.equal(
        m.late,
        0,
        `${m.late} frames kept the lead, a comma or a «y» after the first clause began to fold`,
      );
      // the chips of the thread are the rows it brought, whole
      assert.equal(
        await page.frameLocator('#talk iframe').locator('.hb-branch > li[data-held]').count(),
        0,
      );
      assert.deepEqual(problems, []);
    });
  }

  test('phone: the rows are the chips the phone shows, and the demo shows the same three', async () => {
    const { page, problems } = await landing(FORMS[1][1]);
    await skip(page);
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneStep', 'replied', 60000);
    const titles = await page
      .frameLocator('#talk iframe')
      .locator('.hb-chip .hb-ttl')
      .allTextContents();
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.wow-rows .hb-ttl')].map((e) => e.textContent),
    );
    assert.equal(rows.length, 3);
    for (const t of rows)
      assert.ok(
        titles.includes(t),
        `«${t}» is a chip of the phone's thread (${titles.join(' | ')})`,
      );
    assert.deepEqual(problems, []);
  });

  test('phone: pause holds the moment, replay puts it away', async () => {
    const { page, problems } = await landing(FORMS[1][1]);
    await skip(page);
    await toStage(page, 'talk');
    await waitFrame(page, 'talk', 'sceneStep', 'decide-send', 40000);
    // the pause is a finger's size, and in reach on the screen with the stage (it stands under the thread: both are in one
    // screen under the bar)
    await page.evaluate(() =>
      document
        .querySelector('#talk [data-pause]')
        .scrollIntoView({ block: 'end', behavior: 'instant' }),
    );
    const pause = await page.evaluate(() => {
      const p = document.querySelector('#talk [data-pause]').getBoundingClientRect();
      return { w: p.width, h: p.height, bottom: p.bottom, inView: p.bottom <= innerHeight };
    });
    assert.ok(pause.w >= 44 && pause.h >= 44, `the pause is ${pause.w} by ${pause.h}`);
    assert.ok(pause.inView, 'the pause is on the screen');
    await page.frameLocator('#talk iframe').locator('.hb-composer .hb-send').click();
    await page.waitForSelector('.wow[data-on]', { timeout: 4000 });
    await page.waitForFunction(() => window.__wow.vis >= 1, null, { timeout: 15000 });
    await page.click('#talk [data-pause]');
    const state = () =>
      page.evaluate(() => ({
        says: getComputedStyle(document.querySelector('.wow-says')).opacity,
        step: document.querySelector('#talk iframe').contentDocument.documentElement.dataset
          .sceneStep,
        vis: window.__wow.vis,
      }));
    const held = await state();
    await page.waitForTimeout(1800);
    assert.deepEqual(await state(), held, 'nothing moves while it is paused');
    await page.click('#talk [data-pause]');
    // it goes on, and at the end replay starts it again from the first step, with the sentence away
    await waitFrame(page, 'talk', 'sceneState', 'done', 60000);
    await page.click('#talk [data-replay]');
    await page.waitForFunction(() => window.__wow.vis === 0, null, { timeout: 8000 });
    assert.equal(await page.locator('.wow[data-on]').count(), 0);
    assert.equal(
      await page.evaluate(() =>
        [...document.querySelectorAll('.wow .wc')].every((c) => !c.style.clipPath),
      ),
      true,
    );
    assert.deepEqual(problems, []);
  });

  test('phone: with reduced motion the stills stand and the sentence never lifts', async () => {
    const { page, problems } = await landing({ ...FORMS[1][1], reducedMotion: 'reduce' });
    await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    await toStage(page, 'talk');
    await page.waitForSelector('#talk .scene-still', { timeout: 10000 });
    assert.equal(await page.locator('#talk .scene-still').count(), 3);
    assert.equal(await page.locator('.wow[data-on]').count(), 0);
    assert.deepEqual(problems, []);
  });
});
