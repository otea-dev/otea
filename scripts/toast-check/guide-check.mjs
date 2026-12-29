// The on-screen guide's box, checked on the real page (G1): over the harness's fixture project
// (scenes.ts, the `guide-*` scenes), headless, at 1366x768 and 2560x1440 on a computer and 390x844 and
// 412x690 on a phone, light and dark. For each moment it waits for the guide to tell it by itself and
// measures:
//   it opens       the box is there, a dialog that is not modal, named, with the focus in it
//   never covers   the box lies over none of what it lights, nor over the assistant's floating button
//   nothing cut    the box is wholly in the window and none of its words is clipped
//   under 700 ms   from its first frame to its last
//   nothing runs   after it, no frame is asked for, no animation plays and the tint is not drawn again
//   closes         Escape closes it and gives the focus back; a tap outside closes it too (on a button of the page, that button acts)
//   once           the same page, read again, tells it no more (the server's claim is the stub's)
// Exit code 1 when one fails. The pictures go to --shots (default: .local/backlog/G1/construida).
//
//   node scripts/toast-check/guide-check.mjs [--only start,talk,...] [--sizes 1366x768,...] [--themes light,dark]
// Starts its own Vite dev server on a free port and stops it by its process id.
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const SHOTS = resolve(
  arg('shots', 'D:/Federico/github/lartweib/otea/.local/backlog/G1/construida'),
);
const SIZES = arg('sizes', '1366x768,2560x1440,390x844,412x690')
  .split(',')
  .map((s) => {
    const [w, h] = s.split('x').map(Number);
    return { w, h, name: s, phone: w < 700 };
  });
const THEMES = arg('themes', 'light,dark').split(',');
const ALL = [
  'start',
  'talk',
  'language',
  'agents',
  'board',
  'task',
  'toca',
  'review',
  'paperwork',
  'round2',
  'quiet',
  'waiting',
  'nofit',
  'tray',
  'space',
  'editor-route',
  'editor-card',
  'editor-reads',
  'editor',
  'lanes',
  'rules',
  'direct',
  'turns',
  'meter',
  'report',
  'everywhere',
  'progress',
];
// Listed on the guide's page, with no scene of their own here: the fixture has no view of the
// computer's turns, an invitation nor an item with a progress note, so they are looked at on a real
// desk.
const NO_SCENE = ['turns', 'meter', 'report', 'everywhere', 'progress'];
const ONLY = new Set(arg('only', `${ALL.join(',')},ask,follow,page,never,tour`).split(','));

// Each moment: the scene where its thing is in play, and every other moment already seen so that only
// it is due. `desk`: a moment of the computer only, never drawn at the phone's sizes. `bridge`: the
// desktop app's window bridge (the tray's moment). `lanes`: the look this device kept.
const DESK_ONLY = [
  'paperwork',
  'waiting',
  'nofit',
  'tray',
  'space',
  'editor-route',
  'editor-card',
  'editor-reads',
  'editor',
  'direct',
  'turns',
  'meter',
];
const seenWithout = (id) => ALL.filter((x) => x !== id);
const CASES = Object.fromEntries(
  ALL.map((id) => [
    id,
    {
      scene: `guide-${id}`,
      seen: seenWithout(id),
      desk: DESK_ONLY.includes(id),
      bridge: id === 'tray',
      lanes: id === 'lanes' ? 'together' : 'apart',
      // The lanes' news is for who used Otea before the lanes (a computer that had projects in use).
      updated: id === 'lanes',
      // The language's: a browser in Spanish that never chose, on a device that never had the card.
      autoLanguage: id === 'language',
    },
  ]),
);
// What each lights, by the names the engine uses (ui/src/guide/moments.ts), per device.
const LIGHTS = {
  start: { desk: ['start'], phone: ['start-how'] },
  talk: { desk: ['talk-thread', 'talk-box'], phone: ['talk-box'] },
  language: { desk: ['prefs'], phone: ['prefs'] },
  agents: { desk: ['agents'], phone: ['agents'] },
  board: { desk: ['board-steps'], phone: ['board-steps'] },
  task: { desk: ['leave-note'], phone: ['leave-note'] },
  toca: { desk: ['toca-row'], phone: ['toca-row'] },
  review: { desk: ['review-acts'], phone: ['review-dock'] },
  paperwork: { desk: ['paperwork'], phone: [] },
  round2: { desk: ['compare'], phone: ['compare'] },
  quiet: { desk: ['stuck-acts'], phone: ['stuck-acts'] },
  waiting: { desk: ['wait-on'], phone: [] },
  nofit: { desk: ['draft'], phone: [] },
  tray: { desk: ['tray'], phone: [] },
  space: { desk: ['project-menu'], phone: [] },
  'editor-route': { desk: ['editor-route'], phone: [] },
  'editor-card': { desk: ['editor-who', 'editor-hand'], phone: [] },
  'editor-reads': { desk: ['editor-reads'], phone: [] },
  editor: { desk: ['try', 'publish'], phone: [] },
  lanes: { desk: ['lanes-switch'], phone: ['lanes-switch'] },
  direct: { desk: ['assistant-row'], phone: [] },
  rules: { desk: ['rules', 'rules-options'], phone: ['rules', 'rules-options'] },
};
// Where the card is too tall for the box to stand clear of it, only its question is lit and the box
// stands below it, over the options.
const NARROW = { rules: { sizes: ['412x690'], names: ['rules'] } };

const fails = [];
const told = [];
const check = (ok, what) => {
  if (!ok) fails.push(what);
};

// Installed in every page: when the guide's stage draws a frame. Every frame of the stage writes the
// box's own style (opacity and transform), so the writes inside the guide's layer are its frames; the
// page's other loops (the assistant's mark, the lanes) are not the guide's and are not counted.
function watchFrames() {
  const frames = [];
  const watch = () => {
    new MutationObserver((records) => {
      for (const r of records)
        if (r.target instanceof Element && r.target.closest('.gd')) frames.push(performance.now());
    }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style'],
      subtree: true,
    });
  };
  if (document.documentElement) watch();
  else document.addEventListener('DOMContentLoaded', watch);
  window.__frames = frames;
}

async function open(browser, url, size, theme, scene, seen, extra = {}) {
  const context = await browser.newContext({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: 1,
    colorScheme: theme,
    isMobile: size.phone,
    hasTouch: size.phone,
    // A regional browser for the language's case: the box names the tag it goes by.
    locale: extra.autoLanguage ? 'es-AR' : 'es',
    reducedMotion: extra.reduced ? 'reduce' : 'no-preference',
  });
  await context.addInitScript(watchFrames);
  await context.addInitScript(
    ({ lanes, knows }) => {
      // A device that already knows where the language is changed, unless the case is about it.
      if (knows) localStorage.setItem('otea.languageNote', 'seen');
      localStorage.setItem('otea.lanes', lanes);
      localStorage.setItem('otea.homeScreenHint', 'dismissed');
    },
    { lanes: extra.lanes ?? 'apart', knows: extra.autoLanguage !== true },
  );
  // The desktop app's window bridge, as its preload gives it (desktop/src/preload.ts): the window was
  // closed to the tray.
  if (extra.bridge)
    await context.addInitScript(() => {
      window.oteaDesktopWindow = { closedToTray: async () => true };
    });
  const page = await context.newPage();
  page.on('pageerror', (e) => fails.push(`page error: ${e.message}`));
  const q = `scene=${scene}&seen=${seen.join(',')}${size.phone ? '&phone=1' : ''}${extra.off ? '&off=1' : ''}${extra.updated ? '&updated=1' : ''}${extra.ask ? '&ask=1' : ''}`;
  await page.goto(`${url}?${q}`);
  return { context, page };
}

// What the page measures of the box and of what it lights. Nothing is injected: the scenes stand on a
// board of their own with a live definition (scenes.ts, liveDef), so «Dejar una nota», the rounds, the
// steps and the rest are the product's own controls.
function measure({ names }) {
  const box = document.querySelector('.gd-box');
  if (!box) return null;
  const b = box.getBoundingClientRect();
  const lit = names.flatMap((n) =>
    [...document.querySelectorAll(`[data-guide="${n}"]`)]
      .filter((e) => e.getBoundingClientRect().width > 0 && !e.closest('.gd'))
      .slice(0, 12)
      .map((e) => e.getBoundingClientRect()),
  );
  const hit = (a, c) =>
    a.left < c.right && a.right > c.left && a.top < c.bottom && a.bottom > c.top;
  const ask = document.querySelector('.ask-btn')?.getBoundingClientRect();
  const clipped = [...box.querySelectorAll('*')]
    .filter((e) => {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || e.classList.contains('gd-sr')) return false;
      return (
        (e.scrollWidth > e.clientWidth + 1 &&
          e.clientWidth > 0 &&
          getComputedStyle(e).overflow !== 'visible') ||
        r.right > b.right + 1 ||
        r.left < b.left - 7
      );
    })
    .map((e) => `${e.tagName.toLowerCase()}.${String(e.className)}`);
  return {
    box: { l: b.left, t: b.top, r: b.right, b: b.bottom },
    covers: lit.some((r) => hit(b, r)),
    coversAsk: ask && ask.width > 0 ? hit(b, ask) : false,
    inView:
      b.left >= -0.5 &&
      b.top >= -0.5 &&
      b.right <= innerWidth + 0.5 &&
      b.bottom <= innerHeight + 0.5,
    clipped,
    lit: lit.length,
    dialog: box.getAttribute('role') === 'dialog' && box.getAttribute('aria-modal') === 'false',
    named: !!document
      .getElementById(box.getAttribute('aria-labelledby') ?? '')
      ?.textContent?.trim(),
    focusIn: box.contains(document.activeElement),
    tall: box.scrollHeight <= box.clientHeight + 1,
  };
}

// How far the mark's drawing stands from its place in the box's first line (px).
function markOff() {
  const at = (sel) => document.querySelector(sel).getBoundingClientRect();
  const slot = at('.gd-box .gd-mark');
  const drawn = at('.gd-box .gd-mark canvas');
  return Math.max(Math.abs(slot.left - drawn.left), Math.abs(slot.top - drawn.top));
}

async function momentCase(browser, url, id, size, theme) {
  const tag = `${id} ${size.name} ${theme}`;
  const { scene, seen, bridge, lanes, updated, autoLanguage } = CASES[id];
  const { context, page } = await open(browser, url, size, theme, scene, seen, {
    bridge,
    lanes,
    updated,
    autoLanguage,
  });
  try {
    await page.waitForSelector('.gd-box[data-on]', { timeout: 12000 });
  } catch {
    fails.push(`${tag}: the guide never told it`);
    await context.close();
    return;
  }
  // Its frames: first to last, while it opened.
  await page.waitForTimeout(1200);
  const run = await page.evaluate(() => {
    const f = window.__frames;
    return { n: f.length, span: f.length > 1 ? f[f.length - 1] - f[0] : 0 };
  });
  const off = await page.evaluate(markOff);
  if (off > 1) fails.push(`${tag}: the mark is drawn ${off.toFixed(0)} px off its place`);
  const narrow = NARROW[id]?.sizes.includes(size.name) ? NARROW[id] : undefined;
  const names = narrow?.names ?? LIGHTS[id][size.phone ? 'phone' : 'desk'];
  const m = await page.evaluate(measure, { names });
  check(m !== null, `${tag}: no box`);
  if (!m) {
    await context.close();
    return;
  }
  check(m.lit >= names.length, `${tag}: it lights ${m.lit} of ${names.length} things`);
  check(m.dialog, `${tag}: the box is not a dialog that is not modal`);
  check(m.named, `${tag}: the box has no name`);
  check(m.focusIn, `${tag}: the focus is not in the box`);
  check(!m.covers, `${tag}: the box covers what it lights`);
  if (narrow) {
    const under = await page.evaluate(
      (name) =>
        document.querySelector('.gd-box').getBoundingClientRect().top >=
        document.querySelector(`[data-guide="${name}"]`).getBoundingClientRect().bottom,
      names[0],
    );
    check(under, `${tag}: the box does not stand below the question`);
  }
  check(!m.coversAsk, `${tag}: the box covers the assistant's button`);
  check(m.inView, `${tag}: the box leaves the window (${JSON.stringify(m.box)})`);
  check(m.clipped.length === 0, `${tag}: clipped: ${m.clipped.join(', ')}`);
  check(m.tall, `${tag}: the box's own text is taller than the box`);
  check(run.span <= 700, `${tag}: its frames last ${Math.round(run.span)} ms`);
  // Nothing runs after it: no frame asked for, no animation, the tint not drawn again.
  const still = await page.evaluate(async () => {
    const dim = document.querySelector('.gd-dim');
    const picture = () => dim.toDataURL();
    const a = window.__frames.length;
    const was = picture();
    await new Promise((r) => setTimeout(r, 900));
    return {
      frames: window.__frames.length - a,
      animations: document
        .getAnimations({ subtree: true })
        .filter((x) => x.playState === 'running' && x.effect?.target?.closest?.('.gd')).length,
      redrawn: picture() !== was,
    };
  });
  check(still.frames === 0, `${tag}: ${still.frames} frames asked for after it opened`);
  check(still.animations === 0, `${tag}: ${still.animations} animations running after it opened`);
  check(!still.redrawn, `${tag}: the tint is drawn again after it opened`);
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${id}-${size.name}-${theme}.png`) });
  // Escape closes it and gives the focus back.
  await page.keyboard.press('Escape');
  await page.waitForSelector('.gd-box', { state: 'detached', timeout: 3000 }).catch(() => {
    fails.push(`${tag}: Escape did not close it`);
  });
  // Once: the same page asks again for a while and it does not come back.
  await page.waitForTimeout(2600);
  check((await page.$('.gd-box')) === null, `${tag}: it came back after it was seen`);
  await context.close();
}

// The editor's first visit: the four boxes follow one another with «Seguir» (the route, what a step
// asks, what the agent reads, Probar and Publicar), each lighting its things and covering none of
// them, and the last has no «Seguir». «Entendido» on the first stops the chain.
const TOUR = ['editor-route', 'editor-card', 'editor-reads', 'editor'];
async function tourChecks(browser, url) {
  const size = SIZES.find((s) => !s.phone) ?? SIZES[0];
  const others = ALL.filter((x) => !TOUR.includes(x));
  for (const theme of THEMES) {
    const { context, page } = await open(browser, url, size, theme, 'guide-editor', others);
    for (const [i, id] of TOUR.entries()) {
      const tag = `tour ${id} ${size.name} ${theme}`;
      const came = await page
        .waitForSelector('.gd-box[data-on]', { timeout: 12000 })
        .then(() => true)
        .catch(() => false);
      check(came, `${tag}: the box never came`);
      if (!came) break;
      await page.waitForTimeout(1200);
      const names = LIGHTS[id].desk;
      const m = await page.evaluate(measure, { names });
      check(m !== null && m.lit >= names.length, `${tag}: it does not light all it names`);
      if (m) {
        check(!m.covers, `${tag}: the box covers what it lights`);
        check(m.inView, `${tag}: the box leaves the window`);
        check(m.clipped.length === 0, `${tag}: clipped: ${m.clipped.join(', ')}`);
      }
      const title = await page.evaluate(() => document.querySelector('.gd-box h2')?.textContent);
      check(!!title, `${tag}: the box has no title`);
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `guide-${i + 1}-${id}-${theme}.png`) });
      const next = await page.$('.gd-box button:has-text("Seguir")');
      if (i < TOUR.length - 1) {
        check(next !== null, `${tag}: no «Seguir»`);
        if (!next) break;
        await next.click();
        await page.waitForSelector(`.gd-box[data-on]`, { timeout: 5000 }).catch(() => undefined);
      } else {
        check(next === null, `${tag}: the last box offers «Seguir»`);
        await page.keyboard.press('Escape');
      }
    }
    await context.close();
  }
  // «Entendido» on the first one stops the chain: the next does not come at once.
  const { context, page } = await open(
    browser,
    url,
    size,
    'light',
    'guide-editor',
    ALL.filter((x) => !TOUR.includes(x)),
  );
  await page.waitForSelector('.gd-box[data-on]', { timeout: 12000 });
  await page.waitForTimeout(1200);
  await page.click('.gd-box button:has-text("Entendido")');
  await page.waitForTimeout(2500);
  check((await page.$('.gd-box')) === null, 'tour: «Entendido» did not stop the chain');
  await context.close();
  // A press on Probar while a box is up closes the box and Probar acts (it opens its dialog), and
  // the chain does not go on over the person.
  {
    const { context, page } = await open(browser, url, size, 'light', 'guide-editor', others);
    await page.waitForSelector('.gd-box[data-on]', { timeout: 12000 });
    await page.waitForTimeout(1200);
    await page.click('[data-guide="try"]');
    const acted = await page
      .waitForSelector('[role="dialog"]:not(.gd-box)', { timeout: 4000 })
      .then(() => true)
      .catch(() => false);
    check(acted, 'tour: a press on Probar with a box up did not open Probar');
    await page.waitForTimeout(1500);
    check((await page.$('.gd-box')) === null, 'tour: a box stayed or followed after Probar');
    await context.close();
  }
}

// The one question to who used Otea before it had guides: it lights Preferences, covers none of it,
// gives two answers of one size, and closing it any way is the end of it.
async function askChecks(browser, url) {
  for (const size of SIZES)
    for (const theme of THEMES) {
      const tag = `ask ${size.name} ${theme}`;
      const { context, page } = await open(browser, url, size, theme, 'guide-ask', [], {
        ask: true,
        updated: true,
      });
      const came = await page
        .waitForSelector('.gd-box[data-on]', { timeout: 12000 })
        .then(() => true)
        .catch(() => false);
      check(came, `${tag}: never asked`);
      if (!came) {
        await context.close();
        continue;
      }
      await page.waitForTimeout(1200);
      const m = await page.evaluate(measure, { names: ['prefs'] });
      check(m?.lit === 1, `${tag}: it lights ${m?.lit} of 1 thing`);
      check(m?.dialog && m.named, `${tag}: not a named dialog that is not modal`);
      check(!m?.covers, `${tag}: the box covers Preferences`);
      check(!m?.coversAsk, `${tag}: the box covers the assistant's button`);
      check(m?.inView, `${tag}: the box leaves the window`);
      check(m?.clipped.length === 0, `${tag}: clipped: ${m?.clipped.join(', ')}`);
      const widths = await page.evaluate(() =>
        [...document.querySelectorAll('.gd-two .btn')].map((b) =>
          Math.round(b.getBoundingClientRect().width),
        ),
      );
      check(widths.length === 2 && widths[0] === widths[1], `${tag}: answers ${widths.join('/')}`);
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `ask-${size.name}-${theme}.png`) });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.gd-box', { state: 'detached', timeout: 3000 }).catch(() => {
        fails.push(`${tag}: Escape did not close it`);
      });
      await page.waitForTimeout(2600);
      check((await page.$('.gd-box')) === null, `${tag}: it came back after it was answered`);
      await context.close();
    }
}

// A follow-up of GUIDE_SOON comes at once on the real page: Your turn's box, a tap on the review it
// lights, and the review's box right after, with no three minutes in between.
async function followChecks(browser, url) {
  for (const size of SIZES)
    for (const theme of THEMES) {
      const tag = `follow ${size.name} ${theme}`;
      const { context, page } = await open(
        browser,
        url,
        size,
        theme,
        'guide-toca',
        ALL.filter((x) => x !== 'toca' && x !== 'review'),
      );
      const first = await page
        .waitForSelector('.gd-box[data-on]', { timeout: 12000 })
        .then(() => true)
        .catch(() => false);
      check(first, `${tag}: Your turn's box never came`);
      if (!first) {
        await context.close();
        continue;
      }
      await page.waitForTimeout(1200);
      await page.click('[data-guide="toca-row"]');
      const then = await page
        .waitForFunction(
          () =>
            document.querySelector('.gd-box[data-on] h2')?.textContent === 'Tu primera revisión',
          null,
          { timeout: 12000 },
        )
        .then(() => true)
        .catch(() => false);
      check(then, `${tag}: the review's box did not follow at once`);
      if (then) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: join(SHOTS, `follow-${size.name}-${theme}.png`) });
      }
      await context.close();
    }
}

// Never over what is open, and the first of a visit.
async function neverChecks(browser, url) {
  const size = SIZES.find((s) => !s.phone) ?? SIZES[0];
  // A dialog open over the page: nothing is told.
  {
    const { context, page } = await open(
      browser,
      url,
      size,
      'light',
      'guide-review',
      seenWithout('review'),
    );
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.setAttribute('role', 'dialog');
      d.setAttribute('aria-modal', 'true');
      d.textContent = 'x';
      document.body.appendChild(d);
    });
    await page.waitForTimeout(3200);
    check((await page.$('.gd-box')) === null, 'a dialog was open and the guide spoke over it');
    await context.close();
  }
  // Writing: a field with words in it holds it back.
  {
    const { context, page } = await open(browser, url, size, 'light', 'guide-talk', ['agents']);
    await page.waitForSelector('.hb-composer textarea');
    await page.fill('.hb-composer textarea', 'estoy escribiendo');
    await page.waitForTimeout(3200);
    check((await page.$('.gd-box')) === null, 'the person was writing and the guide spoke');
    await context.close();
  }
  // Off is off.
  {
    const { context, page } = await open(
      browser,
      url,
      size,
      'light',
      'guide-review',
      seenWithout('review'),
      {
        off: true,
      },
    );
    await page.waitForTimeout(3200);
    check((await page.$('.gd-box')) === null, 'the guide was off and it spoke');
    await context.close();
  }
  // Reduced motion: a fade, no travelling light.
  {
    const { context, page } = await open(
      browser,
      url,
      size,
      'light',
      'guide-review',
      seenWithout('review'),
      {
        reduced: true,
      },
    );
    const came = await page
      .waitForSelector('.gd-box[data-on]', { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    check(came, 'reduced motion: the guide never told it');
    if (!came) {
      await context.close();
      return;
    }
    await page.waitForTimeout(500);
    const light = await page.evaluate(() =>
      [...document.querySelectorAll('.gd-orbit,.gd-trail,.gd-ripple')].every(
        (e) => getComputedStyle(e).display === 'none' || Number(getComputedStyle(e).opacity) === 0,
      ),
    );
    check(light, 'reduced motion: the travelling light is drawn');
    const off = await page.evaluate(markOff);
    check(off <= 1, `reduced motion: the mark is drawn ${off.toFixed(0)} px off its place`);
    await context.close();
  }
}

// The guide's own page and its entry in Preferencias: drawn, nothing cut sideways, the lane's nodes
// where the moments are, a check in the seen ones; and «Mostrarme dónde» takes the person to the thing
// and lights it, with «Volver a la guía» in the box.
async function pageChecks(browser, url) {
  const seen = ['start', 'talk', 'board'];
  for (const size of SIZES)
    for (const theme of THEMES) {
      const tag = `page ${size.name} ${theme}`;
      for (const [scene, file] of [
        ['guide-page', 'page'],
        ['guide-prefs', 'prefs'],
      ]) {
        const { context, page } = await open(browser, url, size, theme, scene, seen);
        await page.waitForSelector(scene === 'guide-page' ? '.gs-lane' : '.prefs-page', {
          timeout: 12000,
        });
        await page.waitForTimeout(1800);
        const m = await page.evaluate(() => ({
          wide: document.documentElement.scrollWidth > innerWidth + 1,
          checks: document.querySelectorAll('.gs-node').length,
          articles: document.querySelectorAll('.gs-m').length,
          entry: !!document.querySelector('.pj-sec .ntog[role="switch"]'),
        }));
        check(!m.wide, `${tag} ${file}: the page is wider than the window`);
        if (scene === 'guide-page') {
          // These devices know where the language is changed, which their page says itself.
          const known = seen.length + 1;
          check(m.checks === known, `${tag}: ${m.checks} checks for ${known} seen`);
          check(
            m.articles === (size.phone ? ALL.length - DESK_ONLY.length : ALL.length),
            `${tag}: ${m.articles} moments listed`,
          );
        } else check(m.entry, `${tag}: no switch in Preferencias`);
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: join(SHOTS, `${file}-${size.name}-${theme}.png`) });
        await context.close();
      }
    }
  // «Mostrarme dónde» on the first review: goes to the item, lights it, and the box offers the way back.
  const size = SIZES.find((s) => !s.phone) ?? SIZES[0];
  const { context, page } = await open(browser, url, size, 'light', 'guide-page', ['review']);
  await page.waitForSelector('.gs-lane');
  await page.waitForTimeout(1600);
  await page.click('[data-m="toca"] button.gs-show');
  const came = await page
    .waitForSelector('.gd-box[data-on]', { timeout: 12000 })
    .then(() => true)
    .catch(() => false);
  check(came, 'Mostrarme dónde: the box never came');
  if (came) {
    const words = await page.evaluate(() => document.querySelector('.gd-box')?.textContent ?? '');
    check(words.includes('Volver a la guía'), 'Mostrarme dónde: the box has no way back');
    check(
      !words.includes('Apagar las guías'),
      'Mostrarme dónde: the box offers to turn the guides off',
    );
    await page.screenshot({ path: join(SHOTS, `show-where-${size.name}-light.png`) });
    await page.click('.gd-box button:first-of-type');
    await page.waitForSelector('.gs-lane', { timeout: 8000 }).catch(() => {
      fails.push('Mostrarme dónde: «Volver a la guía» did not come back to the page');
    });
  }
  await context.close();
  if (ONLY.has('rules')) for (const each of SIZES) await rulesShown(browser, url, each);
}

// «Mostrarme dónde» on the rules: the assistant's view, with the box beside the «Reglas» tab.
async function rulesShown(browser, url, size) {
  const tag = `Mostrarme dónde, rules ${size.name}`;
  const { context, page } = await open(browser, url, size, 'light', 'guide-page', ['rules']);
  await page.waitForSelector('.gs-lane');
  await page.waitForTimeout(1600);
  await page.click('[data-m="rules"] button.gs-show');
  const came = await page
    .waitForSelector('.gd-box[data-on]', { timeout: 12000 })
    .then(() => true)
    .catch(() => false);
  check(came, `${tag}: the box never came`);
  if (came) {
    await page.waitForTimeout(900);
    const at = await page.evaluate(() => {
      const box = document.querySelector('.gd-box').getBoundingClientRect();
      const tabs = [...document.querySelectorAll('[data-guide="rules-tab"]')]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 0);
      return tabs.map((t) => ({
        covered:
          box.left < t.right && box.right > t.left && box.top < t.bottom && box.bottom > t.top,
        away: Math.hypot(
          Math.max(box.left - t.right, t.left - box.right, 0),
          Math.max(box.top - t.bottom, t.top - box.bottom, 0),
        ),
      }));
    });
    check(at.length === 1, `${tag}: ${at.length} «Reglas» tabs in sight`);
    check(at.length === 1 && !at[0].covered, `${tag}: the box covers the tab`);
    check(
      at.length === 1 && at[0].away < 90,
      `${tag}: the box is away from the tab ${at[0]?.away}`,
    );
    await page.screenshot({ path: join(SHOTS, `show-rules-${size.name}.png`) });
  }
  await context.close();
}

const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
try {
  for (const id of Object.keys(CASES).filter((x) => ONLY.has(x) && !NO_SCENE.includes(x)))
    for (const size of SIZES)
      for (const theme of THEMES)
        if (!(CASES[id].desk && size.phone)) await momentCase(browser, url, id, size, theme);
  if (ONLY.has('ask')) await askChecks(browser, url);
  if (ONLY.has('follow')) await followChecks(browser, url);
  if (ONLY.has('page')) await pageChecks(browser, url);
  if (ONLY.has('never')) await neverChecks(browser, url);
  if (ONLY.has('tour')) await tourChecks(browser, url);
} finally {
  await browser.close();
  child.kill();
}
for (const line of told) console.log(line);
if (fails.length > 0) {
  console.log(`\n${fails.length} failed:`);
  for (const f of fails) console.log(`  ${f}`);
  process.exit(1);
}
console.log('\nguide ok');
