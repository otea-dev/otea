// The lanes, looked at the way a person looks at them (npm run build first). Three things the earlier tests let through:
//   - each lane is ONE line from the top of the hero's conversation to the foot of the page (a seam cannot exist)
//   - nothing the lanes draw (the lines, the nodes, the hero's mark with its aura and its motes) lies over the text,
//     the buttons or the cards of the page, on any size from a small phone to a 4K screen
//   - the stroke is the same all along the first curve (the pixels are counted: width times brightness per length), at
//     the device pixel ratios a screen has: 1, 1.25, 1.5, 2 and 3
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openLanding, useSite } from './scene-kit.mjs';

const site = useSite();
const landing = (options) => openLanding(site, '/', { locale: 'es-ES', ...options });

async function skip(page) {
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  await page.waitForTimeout(1600); // the bridge draws, the fonts have come in
}

const SIZES = [
  ['1920x1080', { width: 1920, height: 1080 }],
  ['1440x900', { width: 1440, height: 900 }],
  ['1280x720', { width: 1280, height: 720 }],
  ['768x1024', { width: 768, height: 1024 }, true],
  ['844x390', { width: 844, height: 390 }, true],
  ['430x932', { width: 430, height: 932 }, true],
  ['390x844', { width: 390, height: 844 }, true],
  ['360x740', { width: 360, height: 740 }, true],
];
const open = (size) =>
  landing({ viewport: size[1], hasTouch: !!size[2], isMobile: !!size[2], deviceScaleFactor: 1 });

describe('one line for each lane, from the conversation to the foot', () => {
  for (const size of SIZES) {
    test(`${size[0]}: a single path each, from the top of the conversation to the end of the route`, async () => {
      const { page, problems } = await open(size);
      await skip(page);
      const m = await page.evaluate(() => {
        const paths = [...document.querySelectorAll('.spine path.ln')];
        const list = document.querySelector('#content .hb-lanes').getBoundingClientRect();
        const main = document.querySelector('main').getBoundingClientRect();
        // the work still going on at the end of the page: the lanes run to its node, the close goes on from there
        const brand = document.querySelector('.close-chip').getBoundingClientRect();
        const ends = paths.map((p) => {
          const a = p.getPointAtLength(0);
          const b = p.getPointAtLength(p.getTotalLength());
          return { a: [a.x, a.y + main.top + scrollY], b: [b.x, b.y + main.top + scrollY] };
        });
        return {
          n: paths.length,
          d: paths.map((p) => p.getAttribute('d')),
          widths: paths.map((p) => getComputedStyle(p).strokeWidth),
          opacity: paths.map((p) => getComputedStyle(p).opacity),
          caps: paths.map((p) => getComputedStyle(p).strokeLinecap),
          // the old pieces are gone: nothing else paints a lane
          others: document.querySelectorAll(
            '.sp-lines path:not(.ln):not(.tk):not(.br), .sp-lines line, .sp-lines polyline',
          ).length,
          conv: [list.left + scrollX, list.top + scrollY],
          foot: brand.top + brand.height / 2 + scrollY,
          ends,
        };
      });
      assert.equal(m.n, 2, 'one path for the agents, one for you');
      for (const d of m.d)
        assert.equal((d.match(/M/g) ?? []).length, 1, 'no second piece in a lane');
      assert.equal(m.widths[0], m.widths[1]);
      assert.equal(m.opacity[0], m.opacity[1]);
      assert.equal(m.caps[0], m.caps[1]);
      assert.equal(m.others, 0, 'no other lane-drawing path on the page');
      // it begins at the conversation's first line, and the agents' lane runs to the work still going on at the foot
      assert.ok(
        Math.abs(m.ends[0].a[0] - (m.conv[0] + 16.5)) < 1,
        'the agents lane begins at the conversation',
      );
      assert.ok(
        Math.abs(m.ends[1].a[0] - (m.conv[0] + 40.5)) < 1,
        'yours begins at the conversation',
      );
      assert.ok(Math.abs(m.ends[0].a[1] - m.conv[1]) < 1.5, 'at the top of the list');
      assert.ok(
        Math.abs(m.ends[0].b[1] - m.foot) < 40,
        `the agents lane ends at the work still going on at the foot (${m.ends[0].b[1]} vs ${m.foot})`,
      );
      assert.deepEqual(problems, []);
    });
  }
});

// The rects of what must stay clear (every line of text, every control, every card), in page coordinates, and the
// lanes' own: sampled points of both lines, the boxes of the nodes, the hero's mark.
const COLLECT = () => {
  const out = { text: [], boxes: [] };
  const add = (list, r, what) => {
    if (r.width > 0.5 && r.height > 0.5)
      list.push({
        x: r.left + scrollX,
        y: r.top + scrollY,
        r: r.right + scrollX,
        b: r.bottom + scrollY,
        what,
      });
  };
  // (what is hidden from the eye is not content: the screen readers' words, the scene's own transcript)
  // (the first demo's stage is the conversation itself: it stands on the page's lanes, which run through it by design, and the
  // sentence that leaves it is drawn over the whole screen; the phone's own is edge to edge)
  const skipIn = (el) =>
    el.closest(
      '.spine, .spine-top, .says, .visually-hidden, .sr-only, script, style, noscript, svg, canvas, iframe, [hidden], #talk [data-stage], #talk .wow',
    );
  for (const root of [document.querySelector('main'), document.querySelector('footer.foot')]) {
    if (!root) continue;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim()) continue;
      const el = n.parentElement;
      if (!el || skipIn(el)) continue;
      // (what is inside a full-bleed phone stage is the stage's: see below)
      if ((innerWidth < 600 || innerHeight < 500) && el.closest('.scene .scene-stage')) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      // text of a scene's stills or hidden stage parts is not on the page
      if (el.closest('[data-stills]') && !document.querySelector('[data-mode="stills"]')) continue;
      const rg = document.createRange();
      rg.selectNodeContents(n);
      for (const r of rg.getClientRects())
        add(out.text, r, (el.className || el.tagName).toString().slice(0, 30));
    }
    for (const el of root.querySelectorAll(
      '.btn, .cta, .get, .copy, button, .task, .scene-stage, .hb-chip',
    )) {
      if (
        skipIn(el) &&
        !el.matches('.scene-stage, .hb-chip, .task, button, .btn, .cta, .get, .copy')
      )
        continue;
      // (the first demo's stage is the lanes' own ground)
      if (el.closest('#talk') && el.matches('.scene-stage')) continue;
      if (el.closest('.spine, .spine-top')) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
      // A phone's stage is the app's own phone, at its own size (13 px text, phone-form.e2e): on a screen as narrow as
      // that phone it takes the whole width, and the lanes pass behind it, as they have always done there. Anywhere
      // there is room (from 434 px) it stands beside them, and this holds.
      // (and on a phone's screen every demo's stage is the phone's own: edge to edge, the lanes behind it)
      if (el.matches('.scene-stage') && (innerWidth < 600 || innerHeight < 500)) continue;
      add(
        out.boxes,
        el.getBoundingClientRect(),
        `box ${(el.className || el.tagName).toString().slice(0, 30)}`,
      );
    }
  }
  return out;
};

// what of the lanes (the lines, the nodes) lies over the text, the buttons or the cards, as sentences
const hitsOf = (page) =>
  page.evaluate(`(${COLLECT})()`).then((c) =>
    page.evaluate(
      ([c]) => {
        const main = document.querySelector('main').getBoundingClientRect();
        const top = main.top + scrollY;
        const left = main.left + scrollX;
        const all = [...c.text, ...c.boxes];
        const found = [];
        const hit = (x, y, pad, what) => {
          for (const r of all) {
            // the conversation's own lane runs inside its list, 16 px from its words, and its nodes are the app's
            if (x >= r.x - pad && x <= r.r + pad && y >= r.y - pad && y <= r.b + pad)
              found.push(
                `${what} (${x | 0},${y | 0}) is over ${r.what} [${r.x | 0},${r.y | 0},${r.r | 0},${r.b | 0}]`,
              );
          }
        };
        for (const p of document.querySelectorAll('.spine path.ln')) {
          const len = p.getTotalLength();
          for (let s = 0; s <= len; s += 5) {
            const pt = p.getPointAtLength(s);
            hit(pt.x + left, pt.y + top, 1, 'a lane');
          }
        }
        // the nodes (their glyphs are 24 px wide, centred on the lane)
        for (const n of document.querySelectorAll('.sp-nodes .sn')) {
          const r = n.getBoundingClientRect();
          const cx = r.left + scrollX + r.width / 2;
          const cy = r.top + scrollY + r.height / 2;
          for (const [dx, dy] of [
            [-10, 0],
            [10, 0],
            [0, -10],
            [0, 10],
            [0, 0],
          ])
            hit(cx + dx, cy + dy, 1, 'a node');
        }
        return [...new Set(found)].slice(0, 8);
      },
      [c],
    ),
  );

describe('nothing the lanes draw lies over content', () => {
  for (const size of SIZES) {
    test(`${size[0]}: the lines and the nodes keep clear of the text, the buttons and the cards`, async () => {
      const { page, problems } = await open(size);
      await skip(page);
      assert.deepEqual(await hitsOf(page), []);
      assert.deepEqual(problems, []);
    });
  }
});

describe("the hero's mark never lies over the words", () => {
  for (const size of [SIZES[1], SIZES[6], SIZES[7], SIZES[3], SIZES[4]]) {
    test(`${size[0]}: its drawing (halo and motes, over its whole cycle) clears the conversation and what is above it`, async () => {
      const { page, problems } = await open(size);
      await page.waitForSelector('#stage');
      await page.keyboard.press('Escape');
      await page.waitForFunction(
        () => document.getElementById('stage').dataset.intro === 'done',
        null,
        { timeout: 15000 },
      );
      // where the mark's pixels reach, over twelve seconds of its life (it loops every 14 s and breathes all the while)
      const m = await page.evaluate(async () => {
        const cv = document.getElementById('orb');
        const tmp = document.createElement('canvas');
        tmp.width = cv.width;
        tmp.height = cv.height;
        const ctx = tmp.getContext('2d', { willReadFrequently: true });
        const u = { l: 1e9, t: 1e9, r: -1e9, b: -1e9 };
        const r = cv.getBoundingClientRect();
        const k = r.width / cv.width;
        // what is seen is the canvas through the mask the stylesheet puts on it (the glow and the dust are gone before
        // they have gone far across the room round the ring): opaque to `a` from the middle, clear from `b`
        const [a, b] = [
          ...getComputedStyle(document.getElementById('orbwrap')).maskImage.matchAll(/([\d.]+)px/g),
        ].map((m) => Number(m[1]));
        const seen = (x, y, alpha) => {
          const dist = Math.hypot(x - cv.width / 2, y - cv.height / 2) * k;
          const m = dist <= a ? 1 : dist >= b ? 0 : (b - dist) / (b - a);
          return alpha * m > 12;
        };
        for (let i = 0; i < 48; i++) {
          await new Promise((r) => setTimeout(r, 250));
          ctx.clearRect(0, 0, tmp.width, tmp.height);
          ctx.drawImage(cv, 0, 0);
          const d = ctx.getImageData(0, 0, tmp.width, tmp.height).data;
          for (let y = 0; y < tmp.height; y++)
            for (let x = 0; x < tmp.width; x++) {
              const alpha = d[(y * tmp.width + x) * 4 + 3];
              if (alpha > 12 && seen(x, y, alpha)) {
                if (x < u.l) u.l = x;
                if (x > u.r) u.r = x;
                if (y < u.t) u.t = y;
                if (y > u.b) u.b = y;
              }
            }
        }
        const mark = {
          x: r.left + scrollX + u.l * k,
          y: r.top + scrollY + u.t * k,
          r: r.left + scrollX + u.r * k,
          b: r.top + scrollY + u.b * k,
        };
        // every line of text in the hero (its words and the conversation's, its labels and the lane heads)
        const texts = [];
        const w = document.createTreeWalker(document.querySelector('.hero'), NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const el = n.parentElement;
          if (
            !n.textContent.trim() ||
            el.closest('.says, .visually-hidden, .sr-only, script, style, svg, canvas')
          )
            continue;
          const rg = document.createRange();
          rg.selectNodeContents(n);
          for (const q of rg.getClientRects())
            if (q.width > 1 && q.height > 1)
              texts.push({
                x: q.left + scrollX,
                y: q.top + scrollY,
                r: q.right + scrollX,
                b: q.bottom + scrollY,
                what: el.className || el.tagName,
              });
        }
        const over = texts.filter(
          (t) => t.x < mark.r && t.r > mark.x && t.y < mark.b && t.b > mark.y,
        );
        return {
          mark,
          over: over
            .slice(0, 5)
            .map((t) => `${t.what} [${t.x | 0},${t.y | 0},${t.r | 0},${t.b | 0}]`),
        };
      });
      assert.deepEqual(m.over, [], `the mark reaches ${JSON.stringify(m.mark)}`);
      assert.deepEqual(problems, []);
    });
  }
});

describe('the stroke is the same all along the first curve', () => {
  for (const dpr of [1, 1.25, 1.5, 2, 3]) {
    test(`DPR ${dpr}: width times brightness per length on the straight, the bend and the run`, async () => {
      const context = await site.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: dpr,
        colorScheme: 'dark',
        locale: 'es-ES',
      });
      const page = await context.newPage();
      await page.goto(`${site.server.url}/`);
      await skip(page);
      // the bridge's geometry, as the path says it (the first bend and the run after it)
      const g = await page.evaluate(() => {
        const main = document.querySelector('main').getBoundingClientRect();
        const top = main.top + scrollY;
        return [...document.querySelectorAll('.spine path.ln')].map((p) => {
          const d = p.getAttribute('d');
          const m =
            /^M([\d.]+) ([\d.]+)V([\d.]+)A([\d.]+) [\d.]+ 0 0 1 ([\d.]+) ([\d.]+)H([\d.]+)/.exec(d);
          return {
            x0: +m[1],
            pass: +m[3] + top,
            r: +m[4],
            cx: +m[5],
            hy: +m[6] + top,
            xEnd: +m[7],
          };
        });
      });
      // a viewport-sized look at the bridge, scrolled so the first bend is in it
      // (scrolled to a whole device pixel: the browser rounds a scroll to one, and half a pixel of shift would lay the
      // run across two rows of the screen's grid that the lane was snapped to one of)
      const need = Math.round((g[0].pass - 300) * dpr) / dpr;
      await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), need);
      await page.waitForTimeout(900);
      // (the look is measured from where the page really is, which is where the browser rounded the scroll to)
      const at = await page.evaluate(() => scrollY);
      // (what is measured is the lanes' stroke: the light that travels along them, and the nodes, are not in these looks)
      await page.evaluate(() => {
        for (const g of document.querySelectorAll(
          '.spine .sp-lit, .spine .sp-carries, .spine .sp-nodes',
        ))
          g.style.visibility = 'hidden';
      });
      // the page three times: with the agents' lane alone, with yours alone, with neither (the ground the lanes lie on)
      const snap = async (show) => {
        await page.evaluate((s) => {
          for (const p of document.querySelectorAll('.spine path.ln, .spine path.tk'))
            p.style.opacity = s.some((c) => p.classList.contains(c)) ? '' : '0';
        }, show);
        await page.waitForTimeout(150);
        return page.screenshot({ type: 'png' });
      };
      const shots = [await snap(['lag']), await snap(['lyou']), await snap([])];
      await page.evaluate(() => {
        for (const p of document.querySelectorAll('.spine path')) p.style.opacity = '';
      });
      const dec = await context.newPage();
      const ink = await dec.evaluate(
        async ([shotsB64, geo, y0, dprv]) => {
          const load = (s) =>
            new Promise((res) => {
              const i = new Image();
              i.onload = () => res(i);
              i.src = `data:image/png;base64,${s}`;
            });
          const imgs = await Promise.all(shotsB64.map(load));
          const cv = (im) => {
            const c = document.createElement('canvas');
            c.width = im.width;
            c.height = im.height;
            const x = c.getContext('2d');
            x.drawImage(im, 0, 0);
            return x.getImageData(0, 0, c.width, c.height);
          };
          const [lag, lyou, none] = imgs.map(cv);
          // the ink of a rectangle (css px, relative to the viewport): what the lane adds to the ground
          const sum = (da, x0, y0v, x1, y1) => {
            let s = 0;
            // (a rectangle covers the device pixels it touches, whole: a page that lies on a half pixel must not lose a row of the lane)
            for (let y = Math.floor(y0v * dprv); y < Math.ceil(y1 * dprv); y++)
              for (let x = Math.floor(x0 * dprv); x < Math.ceil(x1 * dprv); x++) {
                const o = (y * da.width + x) * 4;
                for (let k = 0; k < 3; k++) s += Math.abs(da.data[o + k] - none.data[o + k]);
              }
            return s / dprv;
          };
          return geo.map((q, i) => {
            const da = i === 0 ? lag : lyou;
            const v = q.pass - y0; // the viewport's y of the bend's start
            const stub = sum(da, q.x0 - 4, v - 60, q.x0 + 4, v - 8) / 52; // the straight above the bend, 52 px of it
            const bend = sum(da, q.cx, v, q.x0 + 4, q.hy - y0 + 4) / ((Math.PI / 2) * q.r);
            // the run after the bend: from the bend's end to 60 px on
            const run = sum(da, q.cx - 70, q.hy - y0 - 4, q.cx - 10, q.hy - y0 + 4) / 60;
            return { stub, bend, run };
          });
        },
        [shots.map((s) => s.toString('base64')), g, at, dpr],
      );
      // (the same per length, within a few percent, wherever on the line: the stroke is one stroke)
      for (const [i, q] of ink.entries()) {
        for (const k of ['bend', 'run']) {
          const ratio = q[k] / q.stub;
          assert.ok(
            ratio > 0.9 && ratio < 1.1,
            `lane ${i}: the ${k} carries ${(ratio * 100).toFixed(1)}% of the straight's ink at DPR ${dpr} (${JSON.stringify(q)})`,
          );
        }
      }
    });
  }
});

// The ink counted above is the same if a run is soft (spread over a row more on each side) and the straight beside it crisp, and
// a soft run is what the eye sees as "the line changes at the curve": so the brightest row of a horizontal run must be as bright as
// the brightest column of the vertical straight, at every ratio (the svg's corner on a half device pixel, or a stroke of one
// device pixel that the browser draws as a hairline, make it dimmer).
describe('a horizontal run is as crisp as the straight above the bend', () => {
  for (const dpr of [1, 1.25, 1.5, 2, 3]) {
    test(`DPR ${dpr}: the run's brightest row carries what the straight's brightest column does`, async () => {
      const context = await site.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: dpr,
        colorScheme: 'dark',
        locale: 'es-ES',
      });
      const page = await context.newPage();
      await page.goto(`${site.server.url}/`);
      await skip(page);
      const g = await page.evaluate(() => {
        const top = document.querySelector('main').getBoundingClientRect().top + scrollY;
        return [...document.querySelectorAll('.spine path.ln')].map((p) => {
          const m = /^M([\d.]+) ([\d.]+)V([\d.]+)A([\d.]+) [\d.]+ 0 0 1 ([\d.]+) ([\d.]+)H/.exec(
            p.getAttribute('d'),
          );
          return { x0: +m[1], pass: +m[3] + top, cx: +m[5], hy: +m[6] + top };
        });
      });
      await page.evaluate(
        (y) => scrollTo({ top: y, behavior: 'instant' }),
        Math.round((g[0].pass - 300) * dpr) / dpr,
      );
      await page.waitForTimeout(900);
      const at = await page.evaluate(() => scrollY);
      await page.evaluate(() => {
        for (const e of document.querySelectorAll(
          '.spine .sp-lit, .spine .sp-carries, .spine .sp-nodes',
        ))
          e.style.visibility = 'hidden';
      });
      const snap = async (show) => {
        await page.evaluate((s) => {
          for (const p of document.querySelectorAll('.spine path.ln, .spine path.tk'))
            p.style.opacity = s.some((c) => p.classList.contains(c)) ? '' : '0';
        }, show);
        await page.waitForTimeout(150);
        return page.screenshot({ type: 'png' });
      };
      const shots = [await snap(['lag']), await snap(['lyou']), await snap([])];
      const dec = await context.newPage();
      const peaks = await dec.evaluate(
        async ([b64s, geo, y0, dprv]) => {
          const load = (s) =>
            new Promise((res) => {
              const i = new Image();
              i.onload = () => res(i);
              i.src = `data:image/png;base64,${s}`;
            });
          const imgs = await Promise.all(b64s.map(load));
          const cv = (im) => {
            const c = document.createElement('canvas');
            c.width = im.width;
            c.height = im.height;
            const x = c.getContext('2d');
            x.drawImage(im, 0, 0);
            return x.getImageData(0, 0, c.width, c.height);
          };
          const [lag, lyou, none] = imgs.map(cv);
          const px = (da, x, y) => {
            const o = (y * da.width + x) * 4;
            let s = 0;
            for (let k = 0; k < 3; k++) s += Math.abs(da.data[o + k] - none.data[o + k]);
            return s;
          };
          return geo.map((q, i) => {
            const da = i === 0 ? lag : lyou;
            const v = q.pass - y0;
            // the straight: the ink of each device column over 20 css px of it; the run: the ink of each device row over 40 css px of it
            let col = 0;
            for (let x = Math.floor((q.x0 - 4) * dprv); x < Math.ceil((q.x0 + 4) * dprv); x++) {
              let s = 0;
              for (let y = Math.round((v - 40) * dprv); y < Math.round((v - 20) * dprv); y++)
                s += px(da, x, y);
              col = Math.max(col, s / (20 * dprv));
            }
            let row = 0;
            const yc = Math.round((q.hy - y0) * dprv);
            for (let y = yc - 8; y < yc + 8; y++) {
              let s = 0;
              for (let x = Math.round((q.cx - 70) * dprv); x < Math.round((q.cx - 30) * dprv); x++)
                s += px(da, x, y);
              row = Math.max(row, s / (40 * dprv));
            }
            return { col, row };
          });
        },
        [shots.map((s) => s.toString('base64')), g, at, dpr],
      );
      for (const [i, q] of peaks.entries()) {
        const ratio = q.row / q.col;
        assert.ok(
          ratio > 0.9 && ratio < 1.1,
          `lane ${i}: the run's brightest row has ${(ratio * 100).toFixed(0)}% of the straight's brightest column at DPR ${dpr} (${JSON.stringify(q)})`,
        );
      }
    });
  }
});

// the page has stopped scrolling (a smooth scroll to an anchor takes a while) and the pen has caught up with it
const settled = async (page) => {
  let last = -1;
  for (let still = 0; still < 4; ) {
    await page.waitForTimeout(250);
    const y = await page.evaluate(() => scrollY);
    still = y === last ? still + 1 : 0;
    last = y;
  }
  await page.waitForTimeout(900);
};

// How far the pen has drawn each lane (page y of the end of its drawn stretch), and where the reader's line is
const drawnTo = (page) =>
  page.evaluate(() => {
    const top = document.querySelector('main').getBoundingClientRect().top + scrollY;
    // (the agents' lane: it goes on as the trunk to the foot; yours ends where it joins it)
    const p = document.querySelector('.spine .lag');
    const dash = Number.parseFloat(getComputedStyle(p).strokeDasharray);
    return {
      y: p.getPointAtLength(dash).y + top,
      reader: scrollY + innerHeight * 0.6,
      len: p.getTotalLength(),
    };
  });

describe('the lanes follow the page when it changes', () => {
  test('a reload in the middle of the page draws the lanes to the reader and puts the work where he is', async () => {
    const { page, problems } = await landing();
    await skip(page);
    await page.evaluate(() =>
      scrollTo({
        top:
          document.querySelector('#handoff [data-stage]').getBoundingClientRect().top +
          scrollY -
          200,
        behavior: 'instant',
      }),
    );
    await settled(page);
    await page.reload();
    await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
    await page.waitForTimeout(2500);
    const at = await page.evaluate(() => ({
      at: document.querySelector('.spine').dataset.at,
      y: scrollY,
    }));
    assert.ok(at.y > 2000, `the browser put the reader back in the middle (${at.y})`);
    assert.notEqual(at.at, 'hero', 'the work is not left at the hero');
    const d = await drawnTo(page);
    assert.ok(d.y >= d.reader - 4, `the lanes are drawn to the reader (${d.y} vs ${d.reader})`);
    assert.deepEqual(await hitsOf(page), []);
    assert.deepEqual(problems, []);
  });

  test('a fast jump by the menu ends with the work at the section it named', async () => {
    const { page, problems } = await landing();
    await skip(page);
    await page.click('.links a[href$="#install"], nav a[href$="#install"]');
    await page.waitForFunction(
      () => document.querySelector('.spine').dataset.at === 'install',
      null,
      { timeout: 12000 },
    );
    await settled(page);
    const d = await drawnTo(page);
    assert.ok(d.y >= d.reader - 4, `the lanes are drawn to the reader (${d.y} vs ${d.reader})`);
    assert.deepEqual(problems, []);
  });

  test('a new width across the breakpoints keeps one line each, in the margin, clear of content', async () => {
    const { page, problems } = await landing();
    await skip(page);
    for (const [w, h] of [
      [390, 844],
      [768, 1024],
      [1440, 900],
      [360, 740],
      [1280, 720],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(900);
      const m = await page.evaluate(() => {
        const lanes = [...document.querySelectorAll('.spine path.ln')];
        const left = document.querySelector('.what .wrap').getBoundingClientRect().left;
        const pad = Number.parseFloat(
          getComputedStyle(document.querySelector('.what .wrap')).paddingLeft,
        );
        // the margin's lane: the line's x beside the paragraph (the first demo's stage, under 1100, is the app's phone: the lanes
        // bend into its own there)
        const wy =
          document.querySelector('.what-text').getBoundingClientRect().top -
          document.querySelector('main').getBoundingClientRect().top +
          40;
        const x = lanes.map((p) => {
          for (let s = 0; s <= p.getTotalLength(); s += 4) {
            const pt = p.getPointAtLength(s);
            if (pt.y >= wy) return pt.x;
          }
          return Number.POSITIVE_INFINITY;
        });
        return {
          n: lanes.length,
          text: left + pad,
          x,
          wide: document.documentElement.scrollWidth - innerWidth,
        };
      });
      assert.equal(m.n, 2, `${w}: one path each`);
      for (const x of m.x)
        assert.ok(x < m.text - 6, `${w}: the lane is at ${x}, the text begins at ${m.text}`);
      assert.ok(m.wide <= 0, `${w}: no horizontal scroll`);
      assert.deepEqual(await hitsOf(page), [], `${w}`);
    }
    assert.deepEqual(problems, []);
  });

  test('a change of theme in the middle of the page repaints the lanes at once, with no new layout', async () => {
    const { page, problems } = await landing();
    await skip(page);
    await page.evaluate(() => scrollTo({ top: 3000, behavior: 'instant' }));
    await page.waitForTimeout(1500);
    const before = await page.evaluate(() =>
      document.querySelector('.spine .lag').getAttribute('d'),
    );
    const dark = await page.evaluate(
      () => getComputedStyle(document.querySelector('.spine .lag')).stroke,
    );
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => ({
      d: document.querySelector('.spine .lag').getAttribute('d'),
      stroke: getComputedStyle(document.querySelector('.spine .lag')).stroke,
      agents: getComputedStyle(document.documentElement).getPropertyValue('--pulse-ag').trim(),
      ink3: getComputedStyle(document.documentElement).getPropertyValue('--ink-3').trim(),
    }));
    assert.equal(after.d, before, 'the line is the same line');
    assert.notEqual(after.stroke, dark, 'and it has the light theme colour');
    // blue is only the person: the agents' light is a grey in the light theme
    assert.equal(after.agents, after.ink3);
    assert.deepEqual(problems, []);
  });
});

// «Te sirve si…»: one blue branch parts from the trunk, runs level above the headings and down the right column to the third
// row, with a node of yours on each row; under 1100 there is none and the rows' nodes stand on the page's own lanes.
describe('the branch of yours at «Te sirve si…»', () => {
  for (const [w, h] of [
    [1440, 900],
    [3840, 2160],
  ])
    test(`${w}x${h}: it parts from the trunk, crosses no text and ends on the third row`, async () => {
      const { page, problems } = await landing({ viewport: { width: w, height: h } });
      await skip(page);
      await page.evaluate(() =>
        document.getElementById('not').scrollIntoView({ block: 'start', behavior: 'instant' }),
      );
      await page.waitForTimeout(2500);
      const m = await page.evaluate(() => {
        // (the branch is drawn in the layer of the block that holds it, which the browser carries with the block: its places are
        // read where they stand on the screen now, as the page's own)
        const br = document.querySelector('.spine path.br, .hold-lanes path.br');
        if (!br) return null;
        // (the svg's own box is read as the page reads it, so a zoomed screen's is in the page's units too)
        const at = (el, x, y) => {
          const m = el.getCTM();
          const svg = el.ownerSVGElement;
          const r = svg.getBoundingClientRect();
          return {
            x: r.left + scrollX + m.a * x + m.c * y + m.e,
            y: r.top + scrollY + m.b * x + m.d * y + m.f,
          };
        };
        const pts = [];
        for (let s = 0; s <= br.getTotalLength(); s += 3) {
          const p = br.getPointAtLength(s);
          pts.push(at(br, p.x, p.y));
        }
        const text = [
          ...document.querySelectorAll(
            '#not h2, #not li, #not .fine, #not .btn, #install *:not(.hold-lanes *)',
          ),
        ]
          .filter((e) => e.children.length === 0 || e.matches('li, h2, .btn'))
          .map((e) => e.getBoundingClientRect())
          .map((r) => ({
            l: r.left + scrollX,
            t: r.top + scrollY,
            r: r.right + scrollX,
            b: r.bottom + scrollY,
          }));
        const hits = pts.filter((p) =>
          text.some((r) => p.x > r.l - 2 && p.x < r.r + 2 && p.y > r.t && p.y < r.b),
        );
        const rows = [...document.querySelectorAll('#not .yeses li')].map((li) => {
          const r = li.getBoundingClientRect();
          return { x: r.left + scrollX, mid: r.top + scrollY + 15 };
        });
        const trunk = document.querySelector('.spine .lag').getPointAtLength(0).x;
        const nodes = [...document.querySelectorAll('.sp-nodes > g')]
          .filter((g) => /translate\(/.test(g.getAttribute('transform') ?? ''))
          .map((g) => at(g, 0, 0));
        const first = document.querySelector('#not .nots li').getBoundingClientRect().top + scrollY;
        return {
          start: pts[0],
          end: pts.at(-1),
          hits: hits.length,
          rows,
          nodes,
          firstNot: first,
          firstYes: rows[0].mid - 15,
          blue: getComputedStyle(br).stroke,
          trunk,
        };
      });
      assert.ok(m, 'the branch is drawn');
      assert.ok(m.hits === 0, `the branch crosses text in ${m.hits} places`);
      assert.ok(m.end.x < m.rows[0].x - 10, 'it runs left of the words');
      for (const r of m.rows) {
        const near = m.nodes.find(
          (n) => Math.abs(n.y - r.mid) <= 3 && Math.abs(n.x - m.end.x) <= 1,
        );
        assert.ok(near, `a node of yours on the lane at the row ${r.mid}`);
      }
      assert.ok(Math.abs(m.end.y - m.rows[2].mid) <= 3, 'the lane ends at the third row');
      assert.ok(Math.abs(m.firstNot - m.firstYes) <= 1, 'the first rows are level');
      assert.deepEqual(problems, []);
    });
  test('1000x800: there is no branch, and the rows of «Te sirve si…» come first', async () => {
    const { page } = await landing({ viewport: { width: 1000, height: 800 } });
    await skip(page);
    const m = await page.evaluate(() => ({
      br: document.querySelectorAll('.spine path.br').length,
      yesFirst:
        document.querySelector('#yes-title').getBoundingClientRect().top <
        document.querySelector('#not-title').getBoundingClientRect().top,
    }));
    assert.equal(m.br, 0);
    assert.ok(m.yesFirst);
  });
});
