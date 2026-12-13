// The line that goes on from the logo: the page's line comes into the o from the left and, once the logo's animation has ended, goes on
// from the a's right side, the mirror of the left: level, the same corner, then down the right margin to the foot of the page. It is the
// same height, radius, stroke and colour, as far from the content's right edge as the lanes are from its left, and it draws itself
// after the logo at the pen's pace. It crosses neither the credit nor the footer links.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useSite } from './scene-kit.mjs';

const site = useSite();

const SIZES = [
  [2560, 1300],
  [1440, 900],
  [390, 844],
];

for (const [width, height] of SIZES) {
  test(`the line goes on from the a, the mirror of the one that comes in (${width} wide)`, async () => {
    const context = await site.newContext({
      viewport: { width, height },
      colorScheme: 'dark',
      locale: 'es-ES',
    });
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(e.message));
    // what is drawn of each line, at every frame
    await page.addInitScript(() => {
      window.__close = [];
      const loop = (now) => {
        const read = (sel) => {
          const p = document.querySelector(sel);
          if (!p) return -1;
          if (p.style.visibility === 'hidden') return 0;
          const d = p.style.strokeDasharray;
          return d === 'none' ? p.getTotalLength() : Number.parseFloat(d) || 0;
        };
        window.__close.push({
          t: now,
          state: document.querySelector('[data-close]')?.dataset.state ?? '',
          left: read('.sp-close .cl-rest'),
          right: read('.sp-close .cl-mirror'),
        });
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    });
    await page.goto(site.server.url);
    await page.waitForSelector('#stage');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    await page.waitForTimeout(2500);
    // a reader goes down to the foot, a screen at a time
    const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    for (let y = 0; y < max - 900; y += 300) {
      await page.evaluate((v) => scrollTo({ top: v, behavior: 'instant' }), y);
      await page.waitForTimeout(90);
    }
    // (the pen draws the line to the o as it reaches the last node; the close plays when the logo is in the screen)
    await page.evaluate((v) => scrollTo({ top: v, behavior: 'instant' }), max - 900);
    await page.waitForTimeout(500);
    for (let y = max - 900; y < max; y += 50) {
      await page.evaluate((v) => scrollTo({ top: v, behavior: 'instant' }), y);
      await page.waitForTimeout(100);
    }
    await page.evaluate(() =>
      scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
    );
    await page.waitForSelector('[data-close][data-state="done"]', { timeout: 25000 });
    await page.waitForFunction(
      () => {
        const p = document.querySelector('.sp-close .cl-mirror');
        return p && p.style.visibility !== 'hidden' && p.style.strokeDasharray === 'none';
      },
      null,
      { timeout: 8000 },
    );
    const log = await page.evaluate(() => window.__close);

    // ── it is drawn after the logo is done, at the pen's pace ──
    const playing = log.filter((r) => r.state === 'playing');
    assert.ok(playing.length > 20, 'the logo plays');
    assert.ok(
      playing.filter((r) => r.t - playing[0].t < 3500).every((r) => r.right <= 0),
      'the line that goes on is not drawn while the logo is still forming',
    );
    // how fast a line is drawn at the quickest (the pen's curve has a plateau): the most it grows in about a tenth of a second
    const peak = (key, from, to) => {
      const rows = log.filter((r) => r.t >= from && r.t <= to && r[key] > 0);
      let best = 0;
      let full = 0;
      for (let i = 0; i < rows.length; i++) {
        full = Math.max(full, rows[i][key]);
        const j = rows.findIndex((r) => r.t - rows[i].t >= 90);
        if (j > 0) best = Math.max(best, (rows[j][key] - rows[i][key]) / (rows[j].t - rows[i].t));
      }
      return { len: full, v: best };
    };
    // (it leaves the a 200 ms after the wordmark is whole, a little before the close is done)
    const leaves = (log.find((r) => r.right > 0) ?? log[0]).t;
    assert.ok(
      leaves - playing[0].t > 3500 && leaves - playing[0].t < 3800,
      `it leaves the a about 200 ms after the wordmark is whole, not a second (${(leaves - playing[0].t).toFixed(0)} ms into the close)`,
    );
    const right = peak('right', leaves - 50, Number.POSITIVE_INFINITY);
    assert.ok(right.len > 100, 'the line is drawn');
    // (the pace of the pen along the page's lines: 0.33 px/ms where the lanes leave the hero, 0.78 at its cruise, 0.65 on average for
    // the line that comes into the o when the pen draws it; the pen's curve is a little faster than its average at its quickest)
    assert.ok(
      right.v > 0.55 && right.v < 1.25,
      `it is drawn at the pen's pace (${right.v.toFixed(2)} px/ms at its quickest)`,
    );
    // the line that came out of the list is not whole in one frame either: it is the pen's, from where it was to the o
    const lefts = log.filter((r) => r.left > 0).map((r) => r.left);
    for (let i = 1; i < lefts.length; i++)
      assert.ok(
        lefts[i] - lefts[i - 1] < 90,
        `the line into the o draws itself (${lefts[i - 1].toFixed(0)} to ${lefts[i].toFixed(0)} in a frame)`,
      );
    // one gesture with the logo: the line goes on from the a as the letters have unfolded (a few tenths of a second after), not after a pause
    const playingAt = log.find((r) => r.state === 'playing').t;
    const rightAt = log.find((r) => r.right > 0).t;
    assert.ok(
      rightAt - playingAt > 3300 && rightAt - playingAt < 4300,
      `the line from the a begins ${(rightAt - playingAt).toFixed(0)} ms into the close, as the logo ends (3700 ms)`,
    );
    // never in a step
    const rights = log.filter((r) => r.right > 0).map((r) => r.right);
    for (let i = 1; i < rights.length; i++)
      assert.ok(rights[i] - rights[i - 1] < 90, 'it draws itself, never all at once');

    // ── the geometry ──
    const g = await page.evaluate(() => {
      const zoom =
        Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
      const pts = (p) => {
        const m = p.getScreenCTM();
        const L = p.getTotalLength();
        const at = (s) => {
          const q = p.getPointAtLength(s);
          return {
            x: (m.a * q.x + m.c * q.y + m.e) / zoom,
            y: (m.b * q.x + m.d * q.y + m.f) / zoom,
          };
        };
        return { L, at, d: p.getAttribute('d') };
      };
      const left = pts(document.querySelectorAll('.sp-close .cl-rest')[0]);
      const right = pts(document.querySelector('.sp-close .cl-mirror'));
      const style = (e) => {
        const c = getComputedStyle(e);
        return { w: Number.parseFloat(c.strokeWidth), stroke: c.stroke, cap: c.strokeLinecap };
      };
      const radius = (d) => Number.parseFloat(/A\s*([\d.]+)/.exec(d)?.[1] ?? 'NaN');
      const wm = document.querySelector('.close-mark').getBoundingClientRect();
      const col = document.querySelector('main .pg .wrap, main .how .wrap');
      const cb = col.getBoundingClientRect();
      const cs = getComputedStyle(col);
      const content = {
        l: cb.left + Number.parseFloat(cs.paddingLeft),
        r: cb.right - Number.parseFloat(cs.paddingRight),
      };
      // (the words and links themselves, not the boxes they stand in)
      const rects = (e) => {
        const r = document.createRange();
        r.selectNodeContents(e);
        return [...r.getClientRects()].map((b) => ({
          l: b.left,
          t: b.top + scrollY,
          r: b.right,
          b: b.bottom + scrollY,
        }));
      };
      const things = [
        ...document.querySelectorAll(
          'footer a, footer .foot-sig, footer .foot-lic, footer .foot-origin, footer .story-line',
        ),
      ].flatMap(rects);
      // where the left line ends and the right begins (the o's left edge, the a's right edge), the trunks, the heights
      const lEnd = left.at(left.L);
      const rStart = right.at(0);
      const rEnd = right.at(right.L);
      // (the vertical stretches: the left trunk is where the line goes down; the right one is the end of the right line)
      let lTrunk = 0;
      {
        // the trunk the line goes down: the x that most of its samples stand on
        const count = new Map();
        let prev = left.at(0);
        for (let s = 4; s < left.L; s += 4) {
          const q = left.at(s);
          // (only where it goes down: the level run is not the trunk)
          if (q.y - prev.y > 3.5) {
            const k = Math.round(q.x * 2) / 2;
            count.set(k, (count.get(k) ?? 0) + 1);
          }
          prev = q;
        }
        lTrunk = [...count].sort((p, q) => q[1] - p[1])[0][0];
      }
      return {
        lEnd,
        rStart,
        rEnd,
        rTrunk: rEnd.x,
        lTrunk,
        wm: { l: wm.left, r: wm.right },
        content,
        style: {
          l: style(document.querySelectorAll('.sp-close .cl-rest')[0]),
          r: style(document.querySelector('.sp-close .cl-mirror')),
        },
        radius: { l: radius(left.d), r: radius(right.d) },
        things,
        vw: innerWidth,
        scrollY,
        foot: document.documentElement.scrollHeight,
        yRun: { l: lEnd.y, r: rStart.y },
        rYtop: rStart.y,
      };
    });
    const near = (a, b, tol, what) =>
      assert.ok(Math.abs(a - b) <= tol, `${what}: ${a.toFixed(2)} against ${b.toFixed(2)}`);
    near(g.yRun.l, g.yRun.r, 1, 'the same height');
    assert.equal(g.radius.l, g.radius.r, 'the same radius');
    near(g.style.l.w, g.style.r.w, 0.01, 'the same stroke');
    assert.equal(g.style.l.stroke, g.style.r.stroke, 'the same colour');
    // the two ends are the mirror of each other about the wordmark's centre
    const centre = (g.wm.l + g.wm.r) / 2;
    near(
      g.lEnd.x + g.rStart.x,
      2 * centre,
      1,
      'the line starts at the mirror of where the other ends',
    );
    // as far from the content's right edge as the lanes are from its left one (on a phone, the screen's room, clear of the credit)
    if (width >= 600)
      near(
        g.rTrunk - g.content.r,
        g.content.l - g.lTrunk,
        1,
        'the same distance to the content edge',
      );
    // (and at every width: the mirror of the left trunk about the middle of the page, the same room from the screen's edge each side)
    near(g.rTrunk + g.lTrunk, g.vw, 1.5, 'the same room from the screen edge on both sides');
    assert.ok(g.rTrunk <= g.vw - 4, `the right line is on the screen (${g.rTrunk})`);
    // to the foot of the page
    assert.ok(
      g.foot - (g.rEnd.y + g.scrollY) <= 5,
      `it goes down to the foot of the page (${g.rEnd.y + g.scrollY} of ${g.foot})`,
    );
    // it crosses nothing of the foot: the credit, the licence, the links
    for (const t of g.things)
      assert.ok(
        t.r < g.rTrunk - 3 || t.l > g.rTrunk + 3 || t.b < g.rStart.y + g.scrollY || t.t > g.foot,
        `the line goes through a thing of the foot (${JSON.stringify(t)} at x ${g.rTrunk})`,
      );
    assert.deepEqual(problems, []);
  });
}
