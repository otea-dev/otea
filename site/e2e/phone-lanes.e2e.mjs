// The page's two lanes on a phone (under 600 px wide), in a real browser over the built site (npm run build first): from the bend
// under the hero to the close they run straight, at the same x all the way (14 and 28 from the page's edge, the text's edge 44),
// they never change spacing, and nothing covers, cuts or crosses them: no text, no button, no panel, no sheet of a demo and no
// part of the first demo's thread (which stands on them, with only its nodes) lies over the corridor they run in.
//   - at 390, 360 and 430 wide, touch, at DPR 3, dark and light, in both languages for the sizes that decide it
//   - and a phone on its side (844 by 390) keeps two lanes and no sideways scroll
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openLanding, useSite } from './scene-kit.mjs';

const site = useSite();

const SIZES = [
  [390, 844],
  [360, 740],
  [430, 932],
];
const open = (w, h, { scheme = 'dark', lang = 'es', dpr = 3 } = {}) =>
  openLanding(site, lang === 'es' ? '/' : '/en/', {
    viewport: { width: w, height: h },
    deviceScaleFactor: dpr,
    hasTouch: true,
    isMobile: true,
    colorScheme: scheme,
    locale: lang === 'es' ? 'es-ES' : 'en-US',
  });

async function skip(page) {
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  await page.waitForTimeout(1500);
}

// where the lanes run, read from their own paths: from where they are straight in the margin to where the route ends
const lanesOf = (page) =>
  page.evaluate(() => {
    const main = document.querySelector('main').getBoundingClientRect();
    const left = main.left + scrollX;
    const top = main.top + scrollY;
    const edge =
      document.querySelector('.what .wrap').getBoundingClientRect().left +
      Number.parseFloat(getComputedStyle(document.querySelector('.what .wrap')).paddingLeft);
    const out = { edge: edge - left, lanes: [] };
    for (const p of document.querySelectorAll('.spine path.ln')) {
      const len = p.getTotalLength();
      const pts = [];
      for (let s = 0; s <= len; s += 6) {
        const q = p.getPointAtLength(s);
        pts.push([q.x, q.y + top]);
      }
      const end = p.getPointAtLength(len);
      pts.push([end.x, end.y + top]);
      out.lanes.push(pts);
    }
    // the foot of the route: the work still going on, where the close goes on from
    const err = document.querySelector('.close-chip, [data-spine-end]');
    out.end = err ? err.getBoundingClientRect().top + scrollY : null;
    out.dpr = devicePixelRatio;
    return out;
  });

// the corridor the lanes run in is clear: everything the page paints that is not the lanes' own (text, controls, panels, the
// frames' text and boxes) stays to the right of it, in page coordinates
const COLLECT = () => {
  const found = [];
  const add = (r, what, dx = 0, dy = 0) => {
    if (r.width > 0.5 && r.height > 0.5)
      found.push({ x: r.left + dx, y: r.top + dy, r: r.right + dx, b: r.bottom + dy, what });
  };
  const skipEl = (el) =>
    el.closest(
      '.spine, .spine-top, .visually-hidden, .sr-only, script, style, noscript, svg, canvas, [hidden], .says',
    );
  const walk = (doc, dx, dy, tag) => {
    const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (!n.textContent.trim()) continue;
      const el = n.parentElement;
      if (!el || skipEl(el)) continue;
      const cs = doc.defaultView.getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
      const rg = doc.createRange();
      rg.selectNodeContents(n);
      for (const r of rg.getClientRects())
        add(r, `${tag} text "${n.textContent.trim().slice(0, 18)}"`, dx, dy);
    }
    for (const el of doc.querySelectorAll(
      'button, a.btn, .cta, .chip, .hb-chip, .hb-mine, .hb-composer, .hb-head, .scene-btn',
    )) {
      if (skipEl(el)) continue;
      const cs = doc.defaultView.getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
      add(
        el.getBoundingClientRect(),
        `${tag} ${el.className.toString().slice(0, 20) || el.tagName}`,
        dx,
        dy,
      );
    }
  };
  walk(document, scrollX, scrollY, 'page');
  // the demos' stages: the panels are boxes of the page (the first demo's thread is its own frame, read from inside)
  for (const el of document.querySelectorAll('.scene-stage')) {
    if (el.closest('#talk') || el.closest('[data-stills]')) continue;
    if (getComputedStyle(el).display === 'none') continue;
    add(el.getBoundingClientRect(), `panel ${el.closest('section').id}`, scrollX, scrollY);
  }
  const fr = document.querySelector('#talk iframe.scene-frame');
  if (fr?.contentDocument) {
    const b = fr.getBoundingClientRect();
    walk(fr.contentDocument, b.left + scrollX, b.top + scrollY, 'thread');
  }
  const wow = document.querySelector('#talk .wow');
  if (wow) add(wow.getBoundingClientRect(), 'the sentence', scrollX, scrollY);
  return found;
};

describe('the lanes run straight and clear on a phone', () => {
  for (const [w, h] of SIZES) {
    for (const scheme of ['dark', 'light']) {
      test(`${w}x${h} (${scheme}): two lanes at x 14 and 28, the same all the way, with nothing over them`, async () => {
        const { page, problems } = await open(w, h, {
          scheme,
          lang: scheme === 'dark' ? 'es' : 'en',
        });
        await skip(page);
        // the page is read to its foot (the pen draws the lanes as the reader comes), then the lanes are measured
        const total = await page.evaluate(() => document.documentElement.scrollHeight);
        for (let y = 0; y < total; y += Math.round(h * 0.7)) {
          await page.evaluate((t) => scrollTo({ top: t, behavior: 'instant' }), y);
          await page.waitForTimeout(60);
        }
        await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        await page.waitForTimeout(600);
        const m = await lanesOf(page);
        assert.equal(m.lanes.length, 2, 'two lanes');
        assert.ok(Math.abs(m.edge - 44) < 0.5, `the text's edge is 44 (${m.edge})`);
        const tol = 1 / m.dpr + 0.2;
        const [ag, you] = m.lanes;
        // the straight part: from the bridge's end (the first point at the final x) to the route's end
        const xa = ag.at(-1)[0];
        const xb = you.at(-1)[0];
        assert.ok(Math.abs(xa - 14) <= tol, `the agents' lane ends at x 14 (${xa})`);
        assert.ok(Math.abs(xb - 28) <= tol, `yours ends at x 28 (${xb})`);
        for (const [name, pts, x] of [
          ['agents', ag, xa],
          ['yours', you, xb],
        ]) {
          // from the last bend (the bridge) on, every point stands at the lane's x
          let i = pts.length - 1;
          while (i > 0 && Math.abs(pts[i - 1][0] - x) < 0.01) i--;
          const from = pts[i][1];
          const straight = pts.slice(i);
          assert.ok(
            straight.length > 60,
            `${name}: the straight run is long (${straight.length} samples)`,
          );
          for (const [px] of straight)
            assert.ok(Math.abs(px - x) < 0.01, `${name}: constant x (${px} vs ${x})`);
          assert.ok(
            from < (m.end ?? Number.POSITIVE_INFINITY) * 0.2,
            `${name}: it is straight from the hero's bend (y ${from}), not from a bend lower down`,
          );
          assert.ok(
            pts.at(-1)[1] >= (m.end ?? 0) - 40,
            `${name}: it runs to the work still going on at the foot`,
          );
        }
        assert.ok(
          Math.abs(xb - xa - 14) <= tol,
          `14 apart, from the bend to the foot (${xb - xa})`,
        );
        // nothing covers them: the corridor x 0..38 (lane at 28 and a node's half width of 10) holds nothing the page paints
        const boxes = await page.evaluate(`(${COLLECT})()`);
        const corridor = boxes.filter(
          (r) => r.x < 38 && r.r > 0 && r.y > 600 && !/footer/.test(r.what),
        );
        assert.deepEqual(
          corridor
            .slice(0, 5)
            .map((r) => `${r.what} [${r.x | 0},${r.y | 0},${r.r | 0},${r.b | 0}]`),
          [],
          'nothing painted lies over the lanes',
        );
        assert.deepEqual(problems, []);
      });
    }
  }
});

describe("the first demo's thread stands on the lanes, the others are framed beside them", () => {
  test('390x844: the thread from x 44, its frame covers only its nodes; the panels run from x 44 to the right gutter', async () => {
    const { page, problems } = await open(390, 844);
    await skip(page);
    await page.evaluate(() =>
      document.querySelector('#talk [data-stage]').scrollIntoView({ block: 'center' }),
    );
    await page.waitForFunction(
      () =>
        document.querySelector('#talk iframe.scene-frame')?.contentDocument?.documentElement
          ?.dataset?.flush !== undefined,
      null,
      { timeout: 15000 },
    );
    const m = await page.evaluate(() => {
      const r = (s) => {
        const b = document.querySelector(s).getBoundingClientRect();
        return [b.left, b.right, b.width];
      };
      const cs = (s) => getComputedStyle(document.querySelector(s));
      return {
        talk: r('#talk [data-stage]'),
        d2: r('#handoff [data-stage]'),
        d3: r('#phone [data-stage]'),
        radius: [
          cs('#handoff [data-stage]').borderTopLeftRadius,
          cs('#phone [data-stage]').borderTopLeftRadius,
        ],
        sw: document.documentElement.scrollWidth - innerWidth,
      };
    });
    assert.ok(
      m.talk[2] >= 374,
      'the thread is laid from the screen edge so its nodes are on the lanes',
    );
    for (const d of [m.d2, m.d3]) {
      assert.ok(Math.abs(d[0] - 44) < 0.5, `a panel begins at x 44 (${d[0]})`);
      assert.ok(Math.abs(390 - d[1] - 16) < 0.5, `and ends 16 from the edge (${d[1]})`);
    }
    for (const r of m.radius) assert.ok(Number.parseFloat(r) >= 10, `rounded corners (${r})`);
    assert.ok(m.sw <= 0, 'no sideways scroll');
    assert.deepEqual(problems, []);
  });
});

describe('a phone on its side keeps its two lanes', () => {
  test('844x390: two lanes, no sideways scroll', async () => {
    const { page, problems } = await open(844, 390, { dpr: 2 });
    await skip(page);
    const m = await page.evaluate(() => ({
      n: document.querySelectorAll('.spine path.ln').length,
      sw: document.documentElement.scrollWidth - innerWidth,
    }));
    assert.equal(m.n, 2);
    assert.ok(m.sw <= 0, 'no sideways scroll');
    assert.deepEqual(problems, []);
  });
});
