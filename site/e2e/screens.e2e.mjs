// Each demo has the screen to itself, in a real browser over the built site (npm run build first).
//   - a demo plays only once most of it is in the screen: not when a corner of it shows
//   - on a phone the first demo stands alone: when its thread is in the middle of the screen no part of the second is in it
//   - the first demo's thread shows what you said and what came of it together, on a phone, down to a narrow one
//   - the desk opens from its line of light as it comes into the screen, at the pace a page is read, not before it can be seen
//   - the first demo is one block on the middle of the screen: the words and the thread share a middle line
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openLanding, useSite, waitFrame } from './scene-kit.mjs';

const site = useSite();
const landing = (options) => openLanding(site, '/', { locale: 'es-ES', ...options });
const PHONE = { hasTouch: true, isMobile: true };

async function skip(page) {
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
}
const stepOf = (page, id) =>
  page.evaluate(
    (i) =>
      document.querySelector(`#${i} iframe`)?.contentDocument?.documentElement?.dataset.sceneStep,
    id,
  );
// scrolls so that the top of the stage is at `at` of the screen's height
const stageAt = (page, id, at) =>
  page.evaluate(
    ([i, f]) => {
      const r = document.querySelector(`#${i} [data-stage]`).getBoundingClientRect();
      scrollBy({ top: r.top - innerHeight * f, behavior: 'instant' });
    },
    [id, at],
  );

describe('a demo plays when most of it is in the screen', () => {
  test('the desk waits while a corner of it shows, and plays when most of it does', async () => {
    const { page, problems } = await landing({ viewport: { width: 1440, height: 900 } });
    await skip(page);
    // (the page is taken near the desk first, so its frame is built and waiting)
    await stageAt(page, 'handoff', 0.5);
    await page.waitForFunction(
      () =>
        document.querySelector('#handoff iframe')?.contentDocument?.documentElement?.dataset
          .sceneState === 'playing',
      null,
      { timeout: 30000 },
    );
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(600);
    // a quarter of the desk in the screen, at its foot: it holds at the step it was at
    await stageAt(page, 'handoff', 0.8);
    await page.waitForTimeout(500);
    const held = await stepOf(page, 'handoff');
    await page.waitForTimeout(3500);
    assert.equal(
      await stepOf(page, 'handoff'),
      held,
      'with a quarter of it in the screen the desk did not play on',
    );
    // the whole of it: it goes on
    await stageAt(page, 'handoff', 0.1);
    await page.waitForFunction(
      (h) =>
        document.querySelector('#handoff iframe').contentDocument.documentElement.dataset
          .sceneStep !== h,
      held,
      { timeout: 15000 },
    );
    assert.deepEqual(problems, []);
  });
});

describe('on a phone each demo has the screen to itself', () => {
  for (const [w, h] of [
    [390, 844],
    [360, 740],
  ]) {
    test(`${w}x${h}: with the thread in the middle of the screen no part of the desk is in it`, async () => {
      const { page } = await landing({ viewport: { width: w, height: h }, ...PHONE });
      await skip(page);
      const m = await page.evaluate(() => {
        const bar = document.querySelector('.bar').getBoundingClientRect().height;
        const talk = document.querySelector('#talk [data-stage]').getBoundingClientRect();
        scrollBy({
          top: talk.top - bar - Math.max(0, (innerHeight - bar - talk.height) / 2),
          behavior: 'instant',
        });
        const t = document.querySelector('#talk [data-stage]').getBoundingClientRect();
        const d = document.querySelector('#handoff [data-stage]').getBoundingClientRect();
        return { talkTop: t.top, talkBottom: t.bottom, deskTop: d.top, vh: innerHeight, bar };
      });
      assert.ok(
        m.talkTop >= m.bar - 1 && m.talkBottom <= m.vh + 1,
        `the thread is in the screen (${JSON.stringify(m)})`,
      );
      assert.ok(m.deskTop >= m.vh, `the desk is out of the screen (${JSON.stringify(m)})`);
    });

    test(`${w}x${h}: the thread shows what you said and the answer together`, async () => {
      const { page } = await landing({ viewport: { width: w, height: h }, ...PHONE });
      await skip(page);
      await stageAt(page, 'talk', 0.12);
      await waitFrame(page, 'talk', 'sceneStep', 'taken', 90000);
      await page.waitForTimeout(1800);
      const m = await page.evaluate(() => {
        const d = document.querySelector('#talk iframe').contentDocument;
        const chat = d.querySelector('.hb-chat').getBoundingClientRect();
        const said = d.querySelector('.hb-turn').getBoundingClientRect();
        const chips = [...d.querySelectorAll('.hb-branch .hb-chip')].map((c) =>
          c.getBoundingClientRect(),
        );
        return {
          chatTop: chat.top,
          chatBottom: chat.bottom,
          saidTop: said.top,
          chipsBottom: Math.max(...chips.map((c) => c.bottom)),
          chipCount: chips.length,
          // each chip keeps its whole title: on a phone it goes under the id and the state, on one line or two
          chipHeights: chips.map((c) => Math.round(c.height)),
        };
      });
      assert.equal(m.chipCount, 3);
      assert.ok(
        m.saidTop >= m.chatTop - 1,
        `what you said is not cut above the thread (${JSON.stringify(m)})`,
      );
      assert.ok(
        m.chipsBottom <= m.chatBottom + 1,
        `and its three tasks are under it (${JSON.stringify(m)})`,
      );
      assert.ok(
        m.chipHeights.every((x) => x <= 84),
        `a task is its id and state over its title, which takes two lines at most (${m.chipHeights})`,
      );
    });
  }
});

describe('the desk opens from its line of light, and it is seen', () => {
  test('(a desk too tall for the screen does not hold) it stands folded below the screen and opens, in more than one step, as it comes into it', async () => {
    const { page, problems } = await landing({ viewport: { width: 1280, height: 720 } });
    await skip(page);
    await stageAt(page, 'handoff', 1.6);
    await page.waitForTimeout(700);
    const stage = () =>
      page.evaluate(() => document.querySelector('#handoff [data-stage]').style.clipPath);
    assert.match(await stage(), /^inset\(/, 'below the screen the desk stands folded');
    // it is brought up the screen by the reader: it begins to open when a third of it can be seen
    await page.evaluate(() => {
      window.__clips = [];
      const tick = () => {
        window.__clips.push(document.querySelector('#handoff [data-stage]').style.clipPath);
        requestAnimationFrame(tick);
      };
      tick();
    });
    for (let f = 1.6; f > 0.5; f -= 0.04) {
      await stageAt(page, 'handoff', f);
      await page.waitForTimeout(24);
    }
    await page.waitForTimeout(900);
    const clips = await page.evaluate(() => window.__clips);
    const steps = new Set(clips.filter((c) => c));
    assert.ok(steps.size >= 4, `the desk opened in ${steps.size} steps`);
    assert.equal(await stage(), '', 'and it ends whole');
    assert.deepEqual(problems, []);
  });
});

describe('the first demo is one block on the middle of the screen', () => {
  test('the thread and the words share a middle line, and the words are close to the thread', async () => {
    const { page } = await landing({ viewport: { width: 1440, height: 900 } });
    await skip(page);
    await stageAt(page, 'talk', 0.07);
    const g = await page.evaluate(() => {
      const bar = document.querySelector('.bar').getBoundingClientRect().height;
      const talk = document.querySelector('#talk [data-stage]').getBoundingClientRect();
      scrollBy({
        top: talk.top - bar - Math.max(0, (innerHeight - bar - talk.height) / 2),
        behavior: 'instant',
      });
      const s = document.querySelector('#talk [data-stage]').getBoundingClientRect();
      const w = document.querySelector('#talk .scene-words-in').getBoundingClientRect();
      return {
        stageMid: (s.top + s.bottom) / 2,
        wordsMid: (w.top + w.bottom) / 2,
        gap: w.left - s.right,
        screenMid: (bar + innerHeight) / 2,
      };
    });
    assert.ok(
      Math.abs(g.stageMid - g.wordsMid) <= 24,
      `the middles are ${g.stageMid} and ${g.wordsMid}`,
    );
    assert.ok(Math.abs(g.stageMid - g.screenMid) <= 12, 'on the middle of the screen');
    assert.ok(g.gap >= 24 && g.gap <= 120, `the words stand ${g.gap}px from the thread`);
  });
});

describe("the desk's band fits the page", () => {
  test('1440x900: the band runs the page measure, the desk is whole in the screen, and the hint is one line that moves nothing', async () => {
    const { page } = await landing({ viewport: { width: 1440, height: 900 } });
    await skip(page);
    const g = await page.evaluate(() => {
      const bar = document.querySelector('.bar').getBoundingClientRect().height;
      const band = document.querySelector('#handoff .scene-words').getBoundingClientRect();
      // the band stands 28 under the bar, as a reader brings it
      scrollBy({ top: band.top - bar - 28, behavior: 'instant' });
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const wrap = document.querySelector('#handoff .scene-words').getBoundingClientRect();
      const title = r('#handoff .scene-title');
      const stage = r('#handoff [data-stage]');
      const pause = document.querySelector('#handoff [data-pause]');
      pause.hidden = false;
      const hint = document.querySelector('#handoff [data-hint]');
      hint.hidden = true;
      const before = pause.getBoundingClientRect().top;
      hint.hidden = false;
      document.querySelector('#handoff [data-hint-text]').textContent = 'Haz clic en Devolver…';
      const after = pause.getBoundingClientRect().top;
      const h = hint.getBoundingClientRect();
      const edge = pause.getBoundingClientRect().right;
      return {
        bar,
        titleTop: title.top,
        stageBottom: stage.bottom,
        stageLeft: stage.left,
        vh: innerHeight,
        before,
        after,
        hintH: h.height,
        edge,
        wrapRight: wrap.right,
        titleLeft: title.left,
      };
    });
    assert.ok(g.titleTop >= g.bar + 20, `the title is ${g.titleTop - g.bar}px under the bar`);
    assert.ok(
      g.stageBottom <= g.vh - 8,
      `the whole desk is in the screen (${g.stageBottom} of ${g.vh})`,
    );
    assert.ok(
      Math.abs(g.titleLeft - g.stageLeft) <= 1,
      'the title and the desk share the text edge',
    );
    assert.ok(Math.abs(g.edge - 1368) <= 2, `the control is at the page's right edge (${g.edge})`);
    assert.equal(g.after, g.before, 'the hint does not move the pause');
    assert.ok(g.hintH <= 24, `the hint is one line (${g.hintH}px tall)`);
  });
});

describe('the fine print has its gap', () => {
  test('1440x900: the first and the third demo set their note a line under their words', async () => {
    const { page } = await landing({ viewport: { width: 1440, height: 900 } });
    await skip(page);
    const gaps = await page.evaluate(() =>
      ['talk', 'handoff', 'phone'].map((id) => {
        const lede = document.querySelector(`#${id} .scene-lede`).getBoundingClientRect();
        const note = document.querySelector(`#${id} .scene-note`).getBoundingClientRect();
        return [id, Math.round(note.top - lede.bottom)];
      }),
    );
    for (const [id, gap] of gaps)
      assert.ok(gap >= 8, `${id}: the note stands ${gap}px under the words`);
  });
});

describe('the marks of what is dropped, and the close', () => {
  test('1440x900: each dropped mark is level with the middle of its first line', async () => {
    const { page } = await landing({ viewport: { width: 1440, height: 900 } });
    await skip(page);
    await page.evaluate(() =>
      document.getElementById('not').scrollIntoView({ block: 'start', behavior: 'instant' }),
    );
    await page.waitForTimeout(2500);
    const d = await page.evaluate(() => {
      const main = document.querySelector('main').getBoundingClientRect();
      const nodes = [...document.querySelectorAll('.sp-nodes > g')]
        .map((g) => /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(g.getAttribute('transform') ?? ''))
        .filter(Boolean)
        .map((m) => Number(m[2]) + main.top);
      return [...document.querySelectorAll('#not .nots li')].map((li) => {
        const r = li.getBoundingClientRect();
        const mid = r.top + 15;
        const near = nodes.reduce((a, y) => (Math.abs(y - mid) < Math.abs(a - mid) ? y : a), 1e9);
        return Math.round((near - mid) * 10) / 10;
      });
    });
    for (const off of d)
      assert.ok(Math.abs(off) <= 3, `a mark is ${off}px from the middle of its line (${d})`);
  });

  test("1440x900: the agent's badge in the close's chip is centred in itself", async () => {
    const { page } = await landing({ viewport: { width: 1440, height: 900 } });
    await skip(page);
    await page.evaluate(() =>
      scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
    );
    const m = await page.evaluate(() => {
      const mk = document.querySelector('.close-chip .mk');
      const range = document.createRange();
      range.selectNodeContents(mk);
      const t = range.getBoundingClientRect();
      const b = mk.getBoundingClientRect();
      return {
        dx: t.left + t.width / 2 - (b.left + b.width / 2),
        dy: t.top + t.height / 2 - (b.top + b.height / 2),
      };
    });
    assert.ok(
      Math.abs(m.dx) <= 1 && Math.abs(m.dy) <= 1.5,
      `the badge's letters are off by ${m.dx}, ${m.dy}`,
    );
  });

  test('the nav marks no block once the foot is reached', async () => {
    const { page } = await landing({ viewport: { width: 1440, height: 900 } });
    await skip(page);
    await page.evaluate(() =>
      scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
    );
    await page.waitForTimeout(600);
    assert.equal(await page.locator('.links a[aria-current]').count(), 0);
    await page.evaluate(() =>
      document.getElementById('not').scrollIntoView({ block: 'start', behavior: 'instant' }),
    );
    await page.waitForTimeout(600);
    assert.equal(
      await page.locator('.links a[aria-current]').count(),
      1,
      'and it does while the block is read',
    );
  });
});

describe('the lanes never end in a step', () => {
  test("1440x900: the road ahead is each lane's own colour and fades over a long distance", async () => {
    const { page } = await landing({ viewport: { width: 1440, height: 900 } });
    await skip(page);
    await page.evaluate(() => scrollTo({ top: 1500, behavior: 'instant' }));
    await page.waitForTimeout(1500);
    const m = await page.evaluate(() => {
      const c = (s) => getComputedStyle(document.querySelector(s)).stroke;
      // the road ahead is a gradient of the lane's own colour, from full at the pen's tip to nothing
      const stops = (id) =>
        [...document.querySelectorAll(`#${id} stop`)].map((s) => [
          getComputedStyle(s).stopColor,
          getComputedStyle(s).stopOpacity,
        ]);
      const g = document.getElementById('sp-ahead-you');
      const a = stops('sp-ahead-ag');
      const y = stops('sp-ahead-you');
      return {
        ag: [c('.spine .lag'), a[0][0]],
        you: [c('.spine .lyou'), y[0][0]],
        ends: [a[0][1], a[1][1], y[0][1], y[1][1]],
        fade: Number(g.getAttribute('y2')) - Number(g.getAttribute('y1')),
        opacity: getComputedStyle(document.querySelector('.spine .tyou')).opacity,
      };
    });
    assert.equal(m.ag[0], m.ag[1], "the agents' lane ahead is the colour it is behind");
    assert.equal(m.you[0], m.you[1], 'and yours is blue ahead as it is behind');
    assert.deepEqual(m.ends, ['1', '0', '1', '0'], 'full at the tip, nothing a long way on');
    assert.equal(m.opacity, '1');
    assert.ok(m.fade >= 600, `it fades over ${m.fade}px`);
  });
});
