// The landing's scale, its header, its links and the docs' composition, at every size a visitor has, and the phone's
// defects that were fixed:
//   - the hero holds its call to action in the first screen; a scene's stage and bar fit in one viewport (1440x900,
//     1920x1080, 3840x2160); the type stops growing; nothing scrolls sideways at 3840 either
//   - the hero's two gaps around the orb match (measured from the ring), at 1440, 1920, 2560 and 3840
//   - the header stays, marks the block being read, and its anchors land under it; the phone's menu works
//   - the light/dark switch ends on the right theme (one click, a burst), keeps a playing scene's step, survives a
//     trip to the docs, and is instant under reduced motion
//   - no link of the landing is only underlined text
//   - the docs' sidebar, text and page index are one centred composition on a wide screen, with the app's own mark
//   - on a phone: the scene has a picture before its code loads, its hint says tap, the controls are 44px
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LOCALES, useSite } from './scene-kit.mjs';

const site = useSite();
const PATHS = { es: '/', en: '/en/' };

async function open(lang, viewport, options = {}) {
  const context = await site.newContext({
    viewport,
    locale: LOCALES[lang],
    colorScheme: 'dark',
    ...options,
  });
  const page = await context.newPage();
  await page.goto(site.server.url + (options.path ?? PATHS[lang]));
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape'); // skips the intro
  await page.waitForTimeout(500);
  return page;
}

const jump = (page, y) => page.evaluate((top) => scrollTo({ top, behavior: 'instant' }), y);

describe('scale', () => {
  for (const [w, h] of [
    [1280, 720],
    [1440, 900],
    [1920, 1080],
    [3840, 2160],
  ]) {
    test(`${w}x${h}: the hero holds its call to action, and a scene's stage and bar fit one screen`, async () => {
      const page = await open('es', { width: w, height: h });
      const hero = await page.evaluate(() => {
        const bar = document.querySelector('.bar').getBoundingClientRect().height;
        return {
          cta: document.querySelector('.cta').getBoundingClientRect().bottom,
          bar,
          vh: innerHeight,
        };
      });
      assert.ok(
        hero.cta <= hero.vh - 8,
        `the download button ends at ${hero.cta}px in a ${hero.vh}px screen`,
      );
      // the first demo is pinned under the bar and as tall as the screen leaves; the desk is at most 810 and 96 short of the
      // screen; the phone is at most 760 and 104 short of it (a 1280x720 screen is short: the desk and the phone keep a floor)
      const LIMIT = {
        talk: (vh, bar) => vh - bar,
        handoff: (vh) => Math.min(810, vh - 96),
        // (a tall screen gives the phone more: two thirds of the screen's height, when that is more than 760)
        phone: (vh) => Math.min(Math.max(760, 0.66 * vh), vh - 104),
      };
      for (const id of ['talk', 'handoff', 'phone']) {
        await page.evaluate(
          (i) =>
            document
              .querySelector(`#${i} [data-stage]`)
              .scrollIntoView({ block: 'center', behavior: 'instant' }),
          id,
        );
        await page.waitForTimeout(150);
        const box = await page.evaluate((i) => {
          const r = document.querySelector(`#${i} [data-stage]`).getBoundingClientRect();
          const bar = document.querySelector('.bar').getBoundingClientRect().height;
          return { top: r.top, bottom: r.bottom, h: r.height, bar, vh: innerHeight };
        }, id);
        const max = LIMIT[id](box.vh, box.bar);
        const floor = id === 'talk' ? 640 : id === 'handoff' ? 600 : 560;
        assert.ok(
          box.h <= Math.max(max, floor) + 1,
          `${id}: the stage (${Math.round(box.h)}px) fits a ${box.vh}px screen (at most ${Math.round(Math.max(max, floor))})`,
        );
        // the desk's words are a band above it, and band and desk stand in one screen under the bar, so a visitor who watches
        // the desk knows what it is (a screen under 800 tall keeps the desk at 600 and lets the page go on)
        if (id === 'handoff' && h >= 800) {
          const fit = await page.evaluate(() => {
            const bar = document.querySelector('.bar').getBoundingClientRect().height;
            const band = document.querySelector('#handoff .scene-words').getBoundingClientRect();
            scrollBy({ top: band.top - bar, behavior: 'instant' });
            const w = document.querySelector('#handoff .scene-words').getBoundingClientRect();
            const s = document.querySelector('#handoff [data-stage]').getBoundingClientRect();
            return {
              bar,
              wordsTop: w.top,
              wordsBottom: w.bottom,
              stageTop: s.top,
              stageBottom: s.bottom,
              vh: innerHeight,
            };
          });
          assert.ok(
            fit.wordsBottom <= fit.stageTop + 1,
            `the words are above the desk (${JSON.stringify(fit)})`,
          );
          assert.ok(
            fit.wordsTop >= fit.bar - 1 && fit.stageBottom <= fit.vh + 1,
            `the title, the words and the whole desk fit under the header (${JSON.stringify(fit)})`,
          );
        }
      }
    });
  }

  // From 1920 the whole composition grows together (type, spacing, lanes, the mark, the demos): the page takes 73 % of a
  // 1920 screen and 55 to 60 % of a 3840 one, never a strip with 64px headings lost in it, and never exaggerated.
  test('from 1920 the whole page grows together: at 3840 it takes 55 to 60 % of the width, type and lanes 1.5 times larger', async () => {
    const at = {};
    for (const w of [1440, 1920, 3840]) {
      const page = await open('es', { width: w, height: 900 });
      at[w] = await page.evaluate((screen) => {
        const zoom = Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
        const wrap = document.querySelector('main .wrap').getBoundingClientRect();
        const lanes = [...document.querySelectorAll('.sp-lines .ln')].map((l) =>
          Number.parseFloat(getComputedStyle(l).strokeWidth),
        );
        return {
          zoom,
          h1: Number.parseFloat(getComputedStyle(document.querySelector('.h1')).fontSize) * zoom,
          // the measure of the page (the widest block), as the screen draws it
          share: (Math.min(1400, wrap.width) * zoom) / screen,
          lane: lanes[0] * zoom,
        };
      }, w);
    }
    assert.equal(at[1920].zoom, 1, 'up to 1920 the page is as designed');
    assert.ok(at[1920].share >= 0.7 && at[1920].share <= 0.76, JSON.stringify(at));
    assert.ok(Math.abs(at[3840].zoom - 1.5) < 0.01, JSON.stringify(at));
    assert.ok(
      at[3840].share >= 0.53 && at[3840].share <= 0.62,
      `at 3840 the page takes ${at[3840].share}`,
    );
    assert.ok(at[3840].h1 >= 90 && at[3840].h1 <= 100, `the headline is ${at[3840].h1}px at 3840`);
    assert.ok(at[3840].lane >= at[1440].lane * 1.4, JSON.stringify(at));
  });

  for (const [w, h, dpr] of [
    [3840, 2160, 1],
    [2560, 1440, 1.5],
    [1920, 1080, 2],
  ]) {
    test(`no horizontal scroll at ${w}x${h} @${dpr}`, async () => {
      const page = await open('es', { width: w, height: h }, { deviceScaleFactor: dpr });
      for (let y = 0; y < 12000; y += 900) {
        await jump(page, y);
        await page.waitForTimeout(60);
      }
      const o = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(o <= 0, `${o}px of overflow`);
    });
  }
});

describe('the hero', () => {
  for (const w of [1440, 1920, 2560, 3840]) {
    test(`${w}: the gap from the text to the ring and from the ring to the first lane match`, async () => {
      const page = await open('es', { width: w, height: 1000 });
      await page.waitForTimeout(800);
      const g = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        const slot = r('#slot');
        const lane = r('.say .lane-head span');
        const cx = slot.left + slot.width / 2;
        // the ring spans 0.555 of the size it is drawn for (R = 0.27 size, orb-draw.ts): the slot's, times --orb-k
        const k =
          Number.parseFloat(
            getComputedStyle(document.querySelector('#stage')).getPropertyValue('--orb-k'),
          ) || 1;
        const half = 0.2775 * slot.width * k;
        // the widest line of text of the column (the headline's lines, the lede's lines) and the button row
        const right = (el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return Math.max(...[...range.getClientRects()].map((q) => q.right));
        };
        const row = [
          ...document.querySelectorAll('.install > .cta, .install > .chip:not([hidden])'),
        ].map((e) => e.getBoundingClientRect().right);
        const text = Math.max(
          ...[...document.querySelectorAll('.h1l'), document.querySelector('.lede')].map(right),
          ...row,
        );
        const head = r('.hero-head');
        const content = r('#content');
        return {
          ring: 2 * half,
          left: cx - half - text,
          right: lane.left + lane.width / 2 - (cx + half),
          textMid: (head.top + r('.sub').bottom) / 2,
          ringMid: slot.top + slot.height / 2,
          convMid: (content.top + content.bottom) / 2,
        };
      });
      assert.ok(
        Math.abs(g.left - g.right) <= 6,
        `${g.left.toFixed(1)}px left of the ring, ${g.right.toFixed(1)}px right of it`,
      );
      assert.ok(
        g.left >= 85 && g.right >= 85,
        `room around the ring (${g.left.toFixed(1)}, ${g.right.toFixed(1)})`,
      );
      assert.ok(g.ring >= 268, `the ring is ${g.ring.toFixed(0)}px across`);
      // text, ring and conversation share one optical centre
      assert.ok(
        Math.abs(g.textMid - g.ringMid) <= 8 && Math.abs(g.convMid - g.ringMid) <= 14,
        `centres ${g.textMid.toFixed(0)}, ${g.ringMid.toFixed(0)}, ${g.convMid.toFixed(0)}`,
      );
    });
  }
  test('the ring is larger on a wider screen, and the headline is three lines of 64px at 1440', async () => {
    const sizes = {};
    for (const w of [1440, 1920]) {
      const page = await open('es', { width: w, height: 1000 });
      sizes[w] = await page.evaluate(() => ({
        ring: document.querySelector('#slot').getBoundingClientRect().width,
        h1: Number.parseFloat(getComputedStyle(document.querySelector('.h1')).fontSize),
        lines: [...document.querySelectorAll('.h1l')].map((l) => l.textContent.trim()),
        tops: [...document.querySelectorAll('.h1l')].map((l) =>
          Math.round(l.getBoundingClientRect().top),
        ),
      }));
    }
    assert.equal(sizes[1440].h1, 64);
    assert.deepEqual(sizes[1440].lines, ['Tus agentes', 'entregan.', 'Tú decides.']);
    assert.equal(new Set(sizes[1440].tops).size, 3, 'each on its own line');
    assert.ok(sizes[1920].ring >= sizes[1440].ring, JSON.stringify(sizes));
  });
  for (const [w, h] of [
    [390, 844],
    [360, 740],
  ]) {
    test(`${w}x${h}: the ring comes first, in the middle with the same air on each side and as much above as below, and the headline and the button are in the first screen`, async () => {
      const page = await open('es', { width: w, height: h }, { hasTouch: true, isMobile: true });
      const m = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        const slot = r('#slot');
        return {
          slotRight: slot.right,
          slotLeft: slot.left,
          slotTop: slot.top,
          barBottom: r('.bar').bottom,
          slotBottom: slot.bottom,
          h1Top: r('.h1').top,
          h1Bottom: r('.h1').bottom,
          cta: r('.cta').bottom,
          w: innerWidth,
          wide: document.documentElement.scrollWidth - innerWidth,
        };
      });
      assert.ok(
        Math.abs(m.slotLeft - (m.w - m.slotRight)) <= 1,
        `the air left of the ring (${m.slotLeft}px) is the air right of it (${m.w - m.slotRight}px)`,
      );
      assert.ok(
        Math.abs(m.slotTop - m.barBottom - (m.h1Top - m.slotBottom)) <= 2,
        `the air above the ring (${m.slotTop - m.barBottom}px) is the air below it (${m.h1Top - m.slotBottom}px)`,
      );
      assert.ok(m.slotBottom <= m.h1Top, 'the ring is above the headline');
      assert.ok(m.cta <= h - 8, `the button ends at ${m.cta}px of ${h}`);
      assert.ok(m.wide <= 0, `no sideways scroll (${m.wide}px)`);
    });
  }
});

describe('the header', () => {
  test('stays on screen and marks the block read; each anchor lands under it', async () => {
    const page = await open('es', { width: 1440, height: 900 });
    for (const [id, block] of [
      ['what', 'what'],
      ['talk', 'how'],
      ['install', 'install'],
      ['not', 'not'],
    ]) {
      await page.click(`.links a[data-nav="${block}"]`);
      // (a block that holds lands with the pin that stands under the bar there, its content whole and centred: the section's own
      // top is above, under the bar with its air)
      await page.waitForFunction(
        (i) => {
          const s = document.getElementById(i);
          const t = (
            s.hasAttribute('data-held') ? s.querySelector(':scope > .hold-in') : s
          ).getBoundingClientRect().top;
          return t > 40 && t < 100 && !!document.querySelector('.links a[aria-current]');
        },
        id,
        { timeout: 6000 },
      );
      await page.waitForTimeout(700);
      const s = await page.evaluate(
        (i) => ({
          top: (() => {
            const e = document.getElementById(i);
            return (
              e.hasAttribute('data-held') ? e.querySelector(':scope > .hold-in') : e
            ).getBoundingClientRect().top;
          })(),
          bar: document.querySelector('.bar').getBoundingClientRect(),
          current: [...document.querySelectorAll('.links a[aria-current]')].map(
            (a) => a.dataset.nav,
          ),
          underlined: getComputedStyle(document.querySelector('.links a[aria-current]'))
            .textDecorationLine,
          label: (() => {
            const r = document.querySelector('.links a[aria-current]').getBoundingClientRect();
            return r.left + r.width / 2;
          })(),
          disc: (() => {
            const r = document.getElementById('here').getBoundingClientRect();
            return {
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
              w: r.width,
              on: document.getElementById('here').hasAttribute('data-on'),
            };
          })(),
        }),
        id,
      );
      assert.equal(s.bar.top, 0, 'the header is at the top of the window');
      assert.ok(
        s.top >= s.bar.height - 1,
        `#${id} starts at ${s.top}px, under the ${s.bar.height}px header`,
      );
      assert.deepEqual(s.current, [block], 'one block is marked');
      // not by colour alone: a 6px blue disc on the bar's hairline, under the label (and no underline)
      assert.equal(s.underlined, 'none');
      assert.ok(s.disc.on && s.disc.w === 6, 'the disc is there');
      assert.ok(
        Math.abs(s.disc.x - s.label) <= 1,
        `the disc is at ${s.disc.x}, its label's middle is ${s.label}`,
      );
      assert.ok(
        Math.abs(s.disc.y - (s.bar.bottom - 0.5)) <= 1,
        `the disc sits on the hairline (${s.disc.y} vs ${s.bar.bottom})`,
      );
    }
  });

  test('a link with a hash lands under the header, even though the page grows while it loads', async () => {
    const page = await open('en', { width: 1440, height: 900 }, { path: '/en/#install' });
    await page.waitForTimeout(2500);
    // (the install holds: it lands with its pin, the screen under the bar that its content is centred in, at the bar's edge)
    const top = await page.evaluate(() => {
      const s = document.getElementById('install');
      return (
        s.hasAttribute('data-held') ? s.querySelector(':scope > .hold-in') : s
      ).getBoundingClientRect().top;
    });
    assert.ok(top >= 55 && top <= 90, `#install starts at ${top}px`);
  });

  test('on a phone the links are a menu: 44px rows, Escape closes it, choosing closes it', async () => {
    const page = await open('es', { width: 390, height: 844 }, { isMobile: true, hasTouch: true });
    await page.tap('#menu-btn');
    assert.equal(await page.getAttribute('#menu-btn', 'aria-expanded'), 'true');
    const rows = await page.$$eval('.links a', (as) =>
      as.map((a) => a.getBoundingClientRect().height),
    );
    // the four blocks, the docs, and GitHub (and the releases when the package has a released version)
    assert.ok(rows.length >= 6, `${rows.length} rows`);
    assert.ok(
      rows.every((h) => h >= 44),
      `rows are ${rows.join(',')}px`,
    );
    await page.keyboard.press('Escape');
    assert.equal(await page.getAttribute('#menu-btn', 'aria-expanded'), 'false');
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      'menu-btn',
      'focus returns to the button',
    );
    await page.tap('#menu-btn');
    await page.tap('.links a[data-nav="install"]');
    assert.equal(await page.getAttribute('#menu-btn', 'aria-expanded'), 'false');
    await page.waitForTimeout(1500);
    const top = await page.evaluate(
      () => document.getElementById('install').getBoundingClientRect().top,
    );
    assert.ok(top >= 40 && top <= 100, `#install starts at ${top}px`);
  });

  test('the bar is short on a phone on its side', async () => {
    const page = await open('es', { width: 844, height: 390 }, { isMobile: true, hasTouch: true });
    assert.ok((await page.$eval('.bar', (b) => b.getBoundingClientRect().height)) <= 49);
  });
});

describe('light and dark', () => {
  test('one click ends on the other theme; a burst ends on the last click’s; it follows to the docs and back', async () => {
    const page = await open('es', { width: 1440, height: 900 });
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    assert.equal(await theme(), 'dark');
    await page.click('#theme');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, {
      timeout: 3000,
    });
    for (let i = 0; i < 5; i++) {
      await page.click('#theme', { force: true });
      await page.waitForTimeout(50);
    }
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, {
      timeout: 6000,
    });
    await page.waitForTimeout(1500);
    assert.equal(await theme(), 'dark', 'five clicks from light: dark, and nothing stuck');
    assert.equal(
      await page.evaluate(() => document.documentElement.classList.contains('theme-switching')),
      false,
    );
    await page.click('#theme');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, {
      timeout: 3000,
    });
    await page.waitForTimeout(1200);
    await page.goto(site.server.url + '/docs/');
    assert.equal(await theme(), 'light', 'the docs keep the choice');
    await page.click('.header .theme');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, {
      timeout: 3000,
    });
    await page.waitForTimeout(1200);
    await page.goto(site.server.url + '/');
    assert.equal(await theme(), 'dark', 'and the landing keeps the docs’');
  });

  test('under reduced motion it is instant', async () => {
    const page = await open('es', { width: 1440, height: 900 }, { reducedMotion: 'reduce' });
    await page.click('#theme');
    await page.waitForTimeout(60);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(
      await page.evaluate(() => document.documentElement.classList.contains('vt-mask')),
      false,
    );
  });

  test('a scene that is playing keeps its step and takes the new theme in its frame', async () => {
    const page = await open('es', { width: 1440, height: 900 });
    await page.evaluate(() =>
      document
        .querySelector('#talk [data-stage]')
        .scrollIntoView({ block: 'center', behavior: 'instant' }),
    );
    const frame = page.frameLocator('#talk iframe');
    await page.waitForFunction(
      () =>
        !!document.querySelector('#talk iframe')?.contentDocument?.documentElement?.dataset
          ?.sceneStep,
      null,
      { timeout: 15000 },
    );
    const before = await page.evaluate(
      () =>
        document.querySelector('#talk iframe').contentDocument.documentElement.dataset.sceneStep,
    );
    await page.click('#theme');
    await page.waitForTimeout(1400);
    const after = await page.evaluate(() => {
      const d = document.querySelector('#talk iframe').contentDocument.documentElement;
      return { step: d.dataset.sceneStep, theme: d.dataset.theme, state: d.dataset.sceneState };
    });
    assert.equal(after.theme, 'light', 'the frame wears the new theme');
    assert.notEqual(after.state, 'error');
    assert.ok(!!after.step, `the scene is still at a step (was ${before}, now ${after.step})`);
    void frame;
  });
});

describe('links', () => {
  for (const lang of ['es', 'en']) {
    test(`${lang}: every link of the page is a button, a plain link that fills on hover, an installer row, or part of the bar and the foot; none has an underline or an arrow`, async () => {
      const page = await open(lang, { width: 1440, height: 900 });
      const bad = await page.evaluate(() =>
        [...document.querySelectorAll('main a, .foot a')]
          .filter(
            (a) =>
              !a.classList.contains('btn') &&
              !a.classList.contains('cta') &&
              !a.classList.contains('plain') &&
              !a.classList.contains('sig') &&
              !a.closest('.installers'),
          )
          .map((a) => a.textContent.trim()),
      );
      assert.deepEqual(bad, [], 'links left as plain text');
      // the buttons are 44px tall at least, the plain links 36
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('main a.btn, main a.cta')]
          .filter((a) => a.getBoundingClientRect().height < 43)
          .map((a) => a.textContent.trim()),
      );
      assert.deepEqual(small, []);
      const plain = await page.evaluate(() =>
        [...document.querySelectorAll('.plain, .bar .links a')]
          .filter((a) => a.getClientRects().length)
          .map((a) => ({
            t: a.textContent.trim(),
            h: Math.round(a.getBoundingClientRect().height),
            r: getComputedStyle(a).borderRadius,
            u: getComputedStyle(a).textDecorationLine,
          })),
      );
      for (const a of plain) {
        assert.equal(a.h, 36, `${a.t} is ${a.h} tall`);
        assert.equal(a.r, '8px', `${a.t}: radius ${a.r}`);
        assert.equal(a.u, 'none', `${a.t} is underlined`);
      }
      // no arrow is drawn on a control: a mask or a path of the old arrow would be here
      assert.equal(await page.locator('.cta svg, a.btn svg, .plain svg').count(), 0, 'no arrows');
    });
  }
});

describe('the docs on a wide screen', () => {
  for (const w of [1440, 1920, 2560, 3840]) {
    test(`${w}: sidebar, text and page index are one centred composition, with the app's mark`, async () => {
      const context = await site.newContext({
        viewport: { width: w, height: 1000 },
        colorScheme: 'dark',
      });
      const p = await context.newPage();
      await p.goto(`${site.server.url}/docs/getting-started/`);
      await p.waitForTimeout(500);
      const g = await p.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        const side = r('.sidebar-pane');
        const toc = r('aside.right-sidebar-container');
        const text = r('.main-pane main, main');
        const logo = r('.header .brand');
        const group = r('.header .right-group');
        return {
          vw: document.documentElement.clientWidth,
          left: side.left,
          rightMargin: document.documentElement.clientWidth - toc.right,
          gapSide: text.left - side.right,
          gapToc: toc.left - text.right,
          logoLeft: logo.left - side.left,
          groupRight: toc.right - group.right,
          brandSvg: !!document.querySelector('.header .brand svg.brand-o'),
          href: document.querySelector('.header .brand').getAttribute('href'),
          sidebarWidth: side.width,
        };
      });
      assert.ok(Math.abs(g.left - g.rightMargin) <= 3, `margins ${g.left} / ${g.rightMargin}`);
      assert.ok(
        g.gapSide <= 140 && g.gapToc <= 200,
        `the columns are ${g.gapSide}px and ${g.gapToc}px apart`,
      );
      assert.ok(
        g.logoLeft >= 0 && g.logoLeft <= 60,
        `the logo sits at the sidebar's edge (${g.logoLeft}px in)`,
      );
      assert.ok(
        g.groupRight >= 0 && g.groupRight <= 60,
        `the header's last control ends at the page index's edge (${g.groupRight}px)`,
      );
      assert.ok(g.brandSvg, 'the title is the app’s mark');
      assert.equal(g.href, '/');
      if (w >= 3840)
        assert.ok(
          g.left > 500 && g.left < 1200,
          `the group is centred in ${g.vw}px (${g.left}px left of it)`,
        );
    });
  }

  test('the docs title is the landing’s mark: same drawing, same place', async () => {
    const landing = await open('en', { width: 1440, height: 900 });
    const a = await landing.$eval('.bar .brand', (b) => ({
      svg: b.querySelector('svg').innerHTML.replace(/\s+/g, ' '),
      href: b.getAttribute('href'),
      label: b.getAttribute('aria-label'),
    }));
    const context = await site.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
    });
    const docs = await context.newPage();
    await docs.goto(`${site.server.url}/en/docs/getting-started/`);
    const b = await docs.$eval('.header .brand', (n) => ({
      svg: n.querySelector('svg').innerHTML.replace(/\s+/g, ' '),
      href: n.getAttribute('href'),
      label: n.getAttribute('aria-label'),
    }));
    assert.equal(b.svg, a.svg);
    assert.equal(b.href, a.href);
    assert.equal(b.label, a.label);
  });

  test('a link in a sentence is not the accent colour and keeps its line', async () => {
    const context = await site.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
    });
    const p = await context.newPage();
    await p.goto(`${site.server.url}/docs/getting-started/`);
    const l = await p.$eval('.sl-markdown-content p a', (a) => {
      const s = getComputedStyle(a);
      return {
        color: s.color,
        ink: getComputedStyle(document.documentElement).getPropertyValue('--ink'),
        line: s.textDecorationLine,
        accent: getComputedStyle(document.documentElement).getPropertyValue('--you-ink'),
      };
    });
    assert.equal(l.line, 'underline');
    assert.notEqual(l.color, l.accent);
  });
});

describe('a phone', () => {
  const PHONE = { isMobile: true, hasTouch: true, deviceScaleFactor: 3 };
  for (const [w, h] of [
    [360, 740],
    [390, 844],
    [430, 932],
    [768, 1024],
    [844, 390],
  ]) {
    test(`${w}x${h}: nothing scrolls sideways and the controls are 44px`, async () => {
      const page = await open('es', { width: w, height: h }, PHONE);
      for (let y = 0; y < 14000; y += Math.max(300, h - 100)) {
        await jump(page, y);
        await page.waitForTimeout(40);
      }
      const o = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(o <= 0, `${o}px of overflow`);
      const small = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.bar button, .bar .langs a, .scene-ctl button, main a.btn, main a.cta, .foot-links a',
          ),
        ]
          .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
          .map((e) => ({
            t: (e.getAttribute('aria-label') ?? e.textContent).trim().slice(0, 24),
            w: Math.round(e.getBoundingClientRect().width),
            h: Math.round(e.getBoundingClientRect().height),
          }))
          .filter((x) => x.h < 43 || x.w < 40),
      );
      assert.deepEqual(small, [], 'taps smaller than 44px');
    });
  }

  test('a scene has its picture on the stage before its code loads, and says tap, not click', async () => {
    const context = await site.newContext({
      viewport: { width: 390, height: 844 },
      locale: LOCALES.es,
      colorScheme: 'dark',
      ...PHONE,
    });
    // the desk's code is slow: the frame comes late, when the test lets it (not after a time that a loaded machine can outrun)
    let letFrame;
    const frameHeld = new Promise((r) => {
      letFrame = r;
    });
    await context.route('**/scene/talk/**', async (route) => {
      await frameHeld;
      await route.continue();
    });
    const page = await context.newPage();
    await page.goto(`${site.server.url}/`);
    await page.waitForSelector('#stage');
    await page.keyboard.press('Escape');
    await page.evaluate(() =>
      document
        .querySelector('#talk [data-stage]')
        .scrollIntoView({ block: 'center', behavior: 'instant' }),
    );
    await page.waitForSelector('#talk .scene-poster', { timeout: 15000 });
    const loaded = await page.$eval('#talk .scene-poster', (i) => i.complete && i.naturalWidth > 0);
    await page.waitForTimeout(400);
    assert.equal(
      await page.$eval('#talk .scene-poster', (i) => i.complete && i.naturalWidth > 0),
      true,
      `the picture is there (${loaded})`,
    );
    const hint = await page.$eval('#talk [data-hint]', (h) => h.textContent);
    assert.match(hint, /Toca/);
    assert.doesNotMatch(hint, /clic|cursor/i);
    letFrame();
    await page.waitForSelector('#talk .scene-frame.on', { timeout: 30000 });
    await page.waitForSelector('#talk .scene-poster', { state: 'detached', timeout: 10000 });
  });
});
