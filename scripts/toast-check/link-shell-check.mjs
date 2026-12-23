// What the shell and Settings of the assistant's connection must keep, on the desk's real page over
// the `link-*` scenes (link-shell-scenes.ts), at 320 to 3840 px, light and dark:
//   pills    the two buttons of the top bar are alike on the desk: size, line and margin
//   notes    what is said of each agent stands in one column
//   foot     the plan's quota and the update's row are both whole, one above the other
//   fits     nothing scrolls sideways and the agents' menu is on the screen
//   taps     on the phone what is tapped is 44 px
//   node scripts/toast-check/link-shell-check.mjs [--out <dir>]
// Pictures of the desk (1366) and the phone (390) go to --out. Exit code 1 when a check fails.
// Starts its own Vite dev server and stops it by its process id.
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const out = resolve(opt('out', join(tmpdir(), 'otea-link-shell-check')));
mkdirSync(out, { recursive: true });

const WIDTHS = [320, 390, 768, 1366, 2560, 3840];
const HEIGHTS = { 320: 640, 390: 844, 768: 1024, 1366: 768, 2560: 1440, 3840: 2160 };
const SCENES = [
  'link-work',
  'link-low',
  'link-set-ok',
  'link-set-changed',
  'link-set-broken',
  'link-set-out',
  'link-set-custom',
  'link-set-hand',
  'link-set-elsewhere',
  'link-set-workers',
  'link-none',
];
// The other widths look at one of each kind.
const FEW = ['link-work', 'link-low', 'link-set-changed', 'link-none'];

const failures = [];
let checked = 0;
const expect = (ok, what) => {
  checked++;
  if (!ok) failures.push(what);
};

// An update ready to apply, as the app's main process says it (ui/src/update).
function updateReady() {
  const view = {
    phase: 'ready',
    current: '0.12.0',
    next: '0.13.0',
    releaseUrl: 'https://example.invalid/release',
    told: true,
  };
  window.oteaDesktopUpdate = {
    state: async () => view,
    onChange: () => () => {},
    told: async () => view,
    confirmed: async () => view,
    stopped: async () => [],
    terminalVersion: async () => null,
  };
}

const measure = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    };
    const sideways = [...document.querySelectorAll('html, body, *')]
      .filter((el) => {
        const x = getComputedStyle(el).overflowX;
        return (
          el.scrollWidth > el.clientWidth + 1 &&
          (el === document.documentElement || x === 'auto' || x === 'scroll')
        );
      })
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
    const shown = (selector) =>
      [...document.querySelectorAll(selector)].map(box).filter((b) => b.width > 0 && b.height > 0);
    return {
      width: document.documentElement.clientWidth,
      sideways,
      pill: box(document.querySelector('.tb-start .pill')),
      apill: box(document.querySelector('.tb-end .apill')),
      notes: shown('.link-row .link-note'),
      quota: box(document.querySelector('.rail .quota')),
      more: box(document.querySelector('.rail .quota-more')),
      foot: box(document.querySelector('.rail .rail-foot')),
      rail: box(document.querySelector('.rail')),
      update: box(document.querySelector('.rail .ru-btn')),
      menu: box(document.querySelector('.amenu')),
      taps: shown(
        '.link-row:not([data-missing]), .link-way > button, .link-step button, .link-more, .link-state .btn, .macts button, .nsheet .quota',
      ),
    };
  });

const near = (a, b) => Math.abs(a - b) <= 1;

function judge(m, at, phone) {
  expect(m.sideways.length === 0, `${at} scrolls sideways: ${m.sideways.join(', ')}`);
  if (!phone && m.pill && m.apill) {
    // A narrow desk gives the agents' pill less, never more.
    const alike =
      m.width >= 1000
        ? near(m.pill.width, m.apill.width) && near(m.pill.left, m.width - m.apill.right)
        : m.apill.width <= m.pill.width + 1;
    expect(
      alike && near(m.pill.height, m.apill.height) && near(m.pill.top, m.apill.top),
      `${at} pills differ: ${JSON.stringify([m.pill, m.apill])}`,
    );
  }
  if (m.notes.length > 1) {
    expect(
      m.notes.every((n) => near(n.left, m.notes[0].left)),
      `${at} notes not in one column: ${m.notes.map((n) => Math.round(n.left)).join(' ')}`,
    );
  }
  if (m.menu) {
    expect(m.menu.left >= 0 && m.menu.right <= m.width + 1, `${at} menu off the screen`);
  }
  if (phone) {
    const small = m.taps.filter((b) => b.height < 43.5);
    expect(small.length === 0, `${at} taps under 44 px: ${small.map((b) => b.height).join(' ')}`);
  }
}

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const started = Date.now();
let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const width of WIDTHS) {
    for (const theme of ['light', 'dark']) {
      const phone = width <= 720;
      const shoots = width === 1366 || width === 390;
      const context = await browser.newContext({
        viewport: { width, height: HEIGHTS[width] },
        colorScheme: theme,
        locale: 'es',
        reducedMotion: 'reduce',
        hasTouch: phone,
        isMobile: phone,
      });
      await context.addInitScript(() => localStorage.setItem('otea.languageNote', 'seen'));
      // Settings are of the computer: the phone has none.
      const scenes = (shoots ? SCENES : FEW).filter(
        (scene) => !(phone && scene.startsWith('link-set-')),
      );
      for (const scene of scenes) {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        // The scenes' own day (scenes.ts NOW): what reads the clock agrees with their data.
        await page.clock.setFixedTime(new Date('2026-12-02T10:00:00Z'));
        if (scene === 'link-low') await page.addInitScript(updateReady);
        await page.goto(`${url}?scene=${scene}${phone ? '&phone=1' : ''}`);
        const ready = scene.startsWith('link-set-')
          ? '.link-section'
          : scene === 'link-none'
            ? '.link-first, .link-list, .link-how'
            : '.apill';
        const at = `${scene} ${width} ${theme}`;
        // The whole of Settings' first section in one picture.
        if (shoots && scene.startsWith('link-set-'))
          await page.setViewportSize({ width, height: 1100 });
        await page.waitForSelector(ready, { timeout: 15000 }).catch(() => {
          failures.push(`${at} never showed ${ready}`);
        });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(250);
        judge(await measure(page), at, phone);
        const shoot = (name) =>
          shoots ? page.screenshot({ path: join(out, `${name}-${width}-${theme}.png`) }) : null;
        await shoot(scene);
        if (scene === 'link-work') {
          await page.click('.apill');
          await page.waitForSelector('.amenu .macts', { timeout: 5000 });
          await page.waitForTimeout(250);
          judge(await measure(page), `${at} menu`, phone);
          await shoot(`${scene}-menu`);
        }
        if (scene === 'link-low') {
          if (phone) {
            await page.click('.tabbar .tab:has-text("Panel")');
            await page.waitForSelector('.nsheet .quota', { timeout: 5000 });
            await page.waitForTimeout(250);
            judge(await measure(page), `${at} panel`, phone);
            await shoot(`${scene}-panel`);
          } else {
            const m = await measure(page);
            expect(
              !!m.quota &&
                !!m.update &&
                m.quota.height > 0 &&
                m.update.height > 0 &&
                (m.update.top + m.update.height <= m.quota.top + 0.5 ||
                  m.quota.top + m.quota.height <= m.update.top + 0.5),
              `${at} quota and update row: ${JSON.stringify([m.update, m.quota])}`,
            );
            // It opens in its place: the foot makes the room, and nothing is laid over the page.
            await page.click('.rail .quota');
            await page.waitForSelector('.rail .quota-more', { timeout: 5000 });
            await page.waitForTimeout(1500);
            const open = await measure(page);
            judge(open, `${at} quota open`, phone);
            expect(
              open.quota.bottom <= open.more.top + 0.5 &&
                open.more.bottom <= open.foot.top + 0.5 &&
                open.foot.top === m.foot.top &&
                // Inside the rail and its 16 px of margin, where the light has room to fade.
                open.more.left >= open.rail.left - 16 &&
                open.more.right <= open.rail.right + 16,
              `${at} quota open: ${JSON.stringify([open.quota, open.more, open.foot, m.foot, open.rail])}`,
            );
            await shoot(`${scene}-quota`);
            await page.keyboard.press('Escape');
            await page.waitForSelector('.rail .quota-more', { state: 'detached', timeout: 5000 });
            const shut = await measure(page);
            expect(
              near(shut.quota.top, m.quota.top),
              `${at} quota closed: ${JSON.stringify([m.quota, shut.quota])}`,
            );
          }
        }
        if (scene === 'link-set-workers') {
          await page.click('.link-way [role=radio] >> nth=1');
          await page.waitForSelector('.link-state[data-step="ready"]', { timeout: 5000 });
          judge(await measure(page), `${at} asked`, phone);
          await shoot(`${scene}-asked`);
        }
        // Another one picked: tried where it stands. Nothing below moves, but for the one line more
        // that a reason or a warning (OpenCode's own permissions) takes.
        if (scene === 'link-set-ok') {
          const below = () =>
            page.evaluate(() => document.querySelector('.link-next').getBoundingClientRect().top);
          const before = await below();
          for (const [harness, step, more] of [
            ['agy', 'ready', 0],
            ['opencode', 'ready', 1],
            ['codex', 'failed', 1],
          ]) {
            await page.click(`[data-harness="${harness}"]`);
            await page.waitForSelector(`.link-state[data-step="${step}"]`, { timeout: 5000 });
            await page.waitForTimeout(150);
            judge(await measure(page), `${at} ${step}`, phone);
            const moved = (await below()) - before;
            expect(
              more ? moved >= 0 && moved < 24 : Math.abs(moved) < 1,
              `${at} ${harness} ${step}: what follows moved ${moved} px`,
            );
            const line = await page.evaluate(() => {
              const middle = (el) => {
                const box = el.getBoundingClientRect();
                return box.top + box.height / 2;
              };
              const run = document.querySelector('.link-run').getBoundingClientRect();
              return {
                from: run.top - middle(document.querySelector('[data-now] .link-node')),
                to: run.bottom - middle(document.querySelector('[data-draft] .link-node')),
                height: run.height,
              };
            });
            expect(
              step === 'failed'
                ? line.height < 1
                : Math.abs(line.from) < 1 && Math.abs(line.to) < 1 && line.height > 40,
              `${at} ${step} line: ${JSON.stringify(line)}`,
            );
            await shoot(`${scene}-${harness}`);
          }
        }
        if (scene === 'link-set-changed') {
          const said = await page
            .click('.link-state .link-more', { timeout: 5000 })
            .then(() => true)
            .catch(() => false);
          expect(said, `${at} «Qué se probó» is not there`);
          if (said) {
            await page.locator('.link-tested').scrollIntoViewIfNeeded();
            judge(await measure(page), `${at} tested`, phone);
            await shoot(`${scene}-tested`);
          } else await page.screenshot({ path: join(out, `failed-${width}-${theme}.png`) });
        }
        expect(errors.length === 0, `${at} page errors: ${errors.join(' | ')}`);
        await page.close();
      }
      await context.close();
    }
  }
} finally {
  await browser?.close();
  child.kill();
}

for (const what of failures) console.log('FAIL', what);
console.log(
  `${failures.length ? 'FAIL' : 'ok'}: ${checked - failures.length} of ${checked} held in ${Math.round((Date.now() - started) / 1000)} s; pictures in ${out}`,
);
process.exit(failures.length ? 1 : 0);
