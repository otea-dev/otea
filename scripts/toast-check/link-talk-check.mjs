// The conversation where Otea holds the assistant, on the desk's real page (link-scene.ts):
//   title    the ring's centre is on the assistant's lane and on the middle of the title's capitals,
//            and who is there stands on the title's baseline
//   width    nothing is wider than the page, from 320 px to 3840 px
//   swap     when the words being written become the recorded message, its first line does not move,
//            and they are never both on the page
//   follow   growing words are followed at the foot, and leave alone who reads above
//   box      the box's menus open with what the harness has
//   states   a picture of each state, desk and phone, light and dark; only when asked (a minute more)
//   node scripts/toast-check/link-talk-check.mjs [--only title,swap,states] [--out <dir>]
// Exit code 1 when a check fails. Starts its own Vite dev server and stops it by its process id.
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
const only = opt('only', '').split(',').filter(Boolean);
const out = resolve(opt('out', join(tmpdir(), 'otea-link-check')));
mkdirSync(out, { recursive: true });
const wants = (name) => only.length === 0 || only.includes(name);

let failed = 0;
const say = (ok, what, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? ` ${extra}` : ''}`);
};

// A stand-in for a picture of the project.
const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="180"><rect width="420" height="180" fill="#8a93a8"/><rect x="24" y="24" width="180" height="18" fill="#fff"/><rect x="24" y="60" width="372" height="96" fill="#d7dbe6"/></svg>';

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });

const WORDS_DOING = 'Read: D:/p/src/cola.ts';

// Says what the live stream would, for the state.
const speak = (page, state) =>
  page.evaluate(
    async ({ state, doing }) => {
      const { WORDS } = await import('/link-scene.ts');
      if (state !== 'write' && state !== 'ask') return;
      const since = new Date().toISOString();
      const turn = { id: 't1', answers: [4], since, text: '' };
      window.liveSay({ type: 'begun', turn });
      const text =
        state === 'ask' ? 'Para borrar los logs viejos necesito correr esto. ¿Lo hago?' : WORDS;
      window.liveSay({ type: 'text', turn: 't1', text });
      if (state === 'write') window.liveSay({ type: 'doing', turn: 't1', doing });
    },
    { state, doing: WORDS_DOING },
  );

// `state` null is the conversation as it is with the assistant connected by hand.
async function open({ state, scene = 'hablar', phone = false, theme = 'light', lanes = 'apart' }) {
  const context = await browser.newContext({
    viewport: { width: phone ? 390 : 1366, height: phone ? 844 : 860 },
    colorScheme: theme,
    locale: 'es',
    hasTouch: phone,
    isMobile: phone,
  });
  await context.addInitScript((look) => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', look);
  }, lanes);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/assistant/picture*', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }),
  );
  const link = state ? `&link=${state}` : '';
  // the on-screen guide is off: it dims the page under the pictures
  await page.goto(`${url}?scene=${scene}&off=1${link}${phone ? '&phone=1' : ''}`);
  await page.waitForSelector(scene === 'hablar' ? '.hb-turn' : '.hb-nosec', { timeout: 15000 });
  await speak(page, state);
  await page.waitForTimeout(state === 'md' ? 2500 : 1300);
  return { context, page, errors };
}

const title = (page) =>
  page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const orb = box(document.querySelector('.hb-title .orb'));
    const node = box(document.querySelector('.hb-lanes .hb-row.assistant > .nd'));
    const h1 = document.querySelector('.hb-title h1');
    const baseline = (el) => {
      const mark = el.appendChild(document.createElement('i'));
      mark.style.cssText = 'display:inline-block;width:0;height:0';
      const at = box(mark).bottom;
      mark.remove();
      return at;
    };
    const style = getComputedStyle(h1);
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const cap = pen.measureText('A').actualBoundingBoxAscent;
    const words = box(document.querySelector('.hb-lanes .hb-row.assistant .hb-body'));
    const status = document.querySelector('.hb-status > span');
    return {
      lane: orb.left + orb.width / 2 - (node.left + node.width / 2),
      middle: orb.top + orb.height / 2 - (baseline(h1) - cap / 2),
      text: box(h1).left - words.left,
      status: status ? baseline(status) - baseline(h1) : null,
    };
  });

if (wants('title')) {
  for (const phone of [false, true]) {
    const { context, page, errors } = await open({ state: 'rest', phone });
    const at = await title(page);
    const name = phone ? 'phone' : 'desk';
    say(Math.abs(at.lane) <= 1, `title ${name}: ring on the lane`, `off ${at.lane.toFixed(1)}px`);
    say(
      Math.abs(at.middle) <= 1.5,
      `title ${name}: ring on the middle of the capitals`,
      `off ${at.middle.toFixed(1)}px`,
    );
    say(Math.abs(at.text) <= 1, `title ${name}: the name starts with the words`, `off ${at.text}`);
    say(
      at.status !== null && Math.abs(at.status) <= 1,
      `title ${name}: who is there on the baseline`,
      `off ${at.status}`,
    );
    say(errors.length === 0, `title ${name}: no page error`, errors.join(' | '));
    await page.screenshot({ path: join(out, `${name}-light-title.png`) });
    await context.close();
  }
  // connected by hand: the same title; with no assistant yet the ring starts where the card does
  for (const phone of [false, true]) {
    const name = phone ? 'phone' : 'desk';
    const near = await open({ state: 'rest', phone, lanes: 'together' });
    const beside = await title(near.page);
    say(
      Math.abs(beside.lane) <= 1 && Math.abs(beside.text) <= 1,
      `title ${name}, lanes together: ring and name in place`,
      JSON.stringify(beside),
    );
    await near.page.screenshot({ path: join(out, `${name}-light-together.png`) });
    await near.context.close();
    const manual = await open({ state: null, phone });
    const at = await title(manual.page);
    say(
      Math.abs(at.lane) <= 1 && Math.abs(at.middle) <= 1.5 && Math.abs(at.text) <= 1,
      `title ${name} by hand: ring and name in place`,
      JSON.stringify(at),
    );
    await manual.page.screenshot({ path: join(out, `${name}-light-manual.png`) });
    await manual.context.close();
    const first = await open({ state: null, scene: 'hablar-none', phone });
    const left = await first.page.evaluate(
      () =>
        document.querySelector('.hb-title .orb').getBoundingClientRect().left -
        document.querySelector('.hb-nosec').getBoundingClientRect().left,
    );
    say(Math.abs(left) <= 1, `title ${name} first time: ring at the card's edge`, `off ${left}`);
    await first.page.screenshot({ path: join(out, `${name}-light-first.png`) });
    await first.context.close();
  }
}

if (wants('width')) {
  for (const [phone, widths] of [
    [true, [320, 390]],
    [false, [768, 1366, 2560, 3840]],
  ]) {
    const { context, page } = await open({ state: 'md', phone });
    for (const width of widths) {
      await page.setViewportSize({ width, height: phone ? 844 : 860 });
      await page.waitForTimeout(500);
      const wide = await page.evaluate(() => {
        const seen = window.innerWidth;
        const past = [...document.querySelectorAll('.hb-composer, .hb-turn, .hb-title > *')].filter(
          (el) => el.getBoundingClientRect().right > seen + 0.5,
        );
        const chat = document.querySelector('.hb-chat');
        return {
          page: document.documentElement.scrollWidth - seen,
          chat: chat.scrollWidth - chat.clientWidth,
          past: past.map((el) => el.className).slice(0, 3),
        };
      });
      say(
        wide.page <= 0 && wide.chat <= 0 && wide.past.length === 0,
        `width ${width}: nothing past the page`,
        JSON.stringify(wide),
      );
    }
    await context.close();
  }
}

if (wants('swap')) {
  for (const phone of [false, true]) {
    const name = phone ? 'phone' : 'desk';
    const { context, page, errors } = await open({ state: 'write', phone });
    // the tool ends before the turn does: its line is gone by then, so only the swap is measured
    await page.evaluate(() => window.liveSay({ type: 'doing', turn: 't1', doing: null }));
    await page.waitForTimeout(800);
    const top = () =>
      page.evaluate(() => {
        const rows = [...document.querySelectorAll('.hb-lanes .hb-answer')];
        const first = rows.at(-1).querySelector('p').getBoundingClientRect();
        return {
          top: first.top,
          answers: rows.filter((r) => /Ya miré/.test(r.textContent)).length,
        };
      });
    const before = await top();
    // every frame from the end of the turn until it settled: never two, never a move
    await page.evaluate(async () => {
      const { WORDS } = await import('/link-scene.ts');
      window.seen = [];
      const look = () => {
        const rows = [...document.querySelectorAll('.hb-lanes .hb-answer')].filter((r) =>
          /Ya miré/.test(r.textContent),
        );
        window.seen.push({
          n: rows.length,
          top: rows[0]?.querySelector('p').getBoundingClientRect().top,
        });
        if (window.seen.length < 40) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      window.liveSay({ type: 'done', turn: 't1', message: 5 });
      setTimeout(() => window.record(5, WORDS), 80);
    });
    await page.waitForTimeout(1200);
    const after = await top();
    const seen = await page.evaluate(() => window.seen);
    const moved = Math.max(...seen.map((s) => Math.abs(s.top - before.top)));
    say(moved < 1, `swap ${name}: the first line stays`, `moved ${moved.toFixed(2)}px`);
    say(
      seen.every((s) => s.n === 1) && after.answers === 1,
      `swap ${name}: one answer on every frame`,
      `${seen.length} frames`,
    );
    say(
      await page.evaluate(() => !document.querySelector('[data-k="live"]')),
      `swap ${name}: the live row is gone`,
    );
    say(errors.length === 0, `swap ${name}: no page error`, errors.join(' | '));
    await context.close();
  }
}

if (wants('follow')) {
  const { context, page } = await open({ state: 'write' });
  const more = (words) =>
    page.evaluate((text) => window.liveSay({ type: 'text', turn: 't1', text }), words);
  const paragraph = '\n\nUna línea más de lo que va escribiendo, para que la fila crezca.';
  // how far the foot of the thread is below what is in sight
  const under = () =>
    page.evaluate(() => {
      const chat = document.querySelector('.hb-chat');
      return chat.scrollHeight - chat.scrollTop - chat.clientHeight;
    });
  await more(paragraph.repeat(4));
  await page.waitForTimeout(2500);
  const followed = await under();
  say(followed < 4, 'follow: at the foot it goes with the words', `under ${followed}`);
  await page.locator('.hb-chat').hover();
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(600);
  const read = await page.evaluate(() => document.querySelector('.hb-chat').scrollTop);
  await more(paragraph.repeat(4));
  await page.waitForTimeout(2500);
  const stayed = await page.evaluate(() => document.querySelector('.hb-chat').scrollTop);
  say(Math.abs(stayed - read) < 2, 'follow: read above, it stays', `moved ${stayed - read}`);
  await context.close();
}

// Where a menu of the box stands from its button, and its icons from their words.
const stands = (page, button) =>
  page.evaluate((pressed) => {
    const box = (el) => el.getBoundingClientRect();
    const [pop, from, whole] = ['.pop.s-stem', pressed, '.hb-composer'].map((each) =>
      box(document.querySelector(each)),
    );
    const off = [...document.querySelectorAll('.hb-menu .hb-mi:has(.ic) > span')].map((row) => {
      const range = document.createRange();
      const words = [...row.childNodes].find((each) => each.nodeType === 3);
      if (words) range.selectNode(words);
      const [icon, text] = [box(row.querySelector('.ic')), words ? box(range) : null];
      return text
        ? {
            middle: icon.top + icon.height / 2 - text.top - text.height / 2,
            room: text.left - icon.right,
          }
        : { middle: 0, room: 11 };
    });
    return {
      gap: from.top - pop.bottom,
      inside: pop.left >= whole.left - 0.5 && pop.right <= whole.right + 0.5,
      over: pop.left <= from.left + from.width / 2 && pop.right >= from.left + from.width / 2,
      icons: off.every((each) => Math.abs(each.middle) <= 1 && each.room >= 8),
      left: document.querySelectorAll('.o-stem, [data-growing]').length,
    };
  }, button);
const near = (at) => at.gap >= 6 && at.gap <= 10 && at.inside && at.over && at.icons && !at.left;

if (wants('box')) {
  for (const where of ['desk', 'phone']) {
    const { context, page } = await open({ state: 'rest', phone: where === 'phone' });
    const button = where === 'phone' ? '.hb-plus' : '.bx-plus';
    await page.click(button);
    await page.waitForTimeout(1400);
    const at = await stands(page, button);
    say(
      near(at),
      `box ${where}: the «+» menu stands over the «+», icons on their words`,
      JSON.stringify(at),
    );
    // Pressed again half way through closing it stays; closed, nothing of it is left.
    await page.click(button);
    await page.waitForTimeout(90);
    await page.click(button);
    await page.waitForTimeout(1400);
    say(near(await stands(page, button)), `box ${where}: pressed again as it closes, it is whole`);
    await page.click(button);
    await page.waitForTimeout(700);
    say(
      (await page.locator('.pop, .o-stem').count()) === 0,
      `box ${where}: closed, nothing is left`,
    );
    await context.close();
  }
  const { context, page } = await open({ state: 'rest' });
  await page.click('.bx-b[aria-haspopup="dialog"]');
  await page.waitForTimeout(700);
  say((await page.locator('.bx-pop [role="radio"]').count()) === 7, 'box: 3 models and 4 efforts');
  await page.screenshot({ path: join(out, 'desk-light-model.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await page.click('.bx-b[aria-haspopup="menu"]');
  await page.waitForTimeout(700);
  say(
    (await page.locator('.bx-pop [role="menuitemradio"]').count()) === 4,
    'box: its 4 permissions',
  );
  await page.screenshot({ path: join(out, 'desk-light-permission.png') });
  await context.close();
  const phone = await open({ state: 'rest', phone: true, theme: 'dark' });
  await phone.page.click('.hb-composer .hb-plus');
  await phone.page.waitForTimeout(700);
  await phone.page.screenshot({ path: join(out, 'phone-dark-plus.png') });
  await phone.page.locator('.hb-menu .hb-mi', { hasText: 'Sonnet 5.6' }).click();
  await phone.page.waitForTimeout(800);
  say((await phone.page.locator('.bx-pop [role="radio"]').count()) === 7, 'box phone: the models');
  await phone.page.screenshot({ path: join(out, 'phone-dark-model.png') });
  await phone.context.close();
}

if (only.includes('states')) {
  const states = ['rest', 'write', 'ask', 'stop', 'fail', 'refused', 'md', 'none'];
  for (const state of [...states, 'later', 'elsewhere', 'workers']) {
    for (const phone of [false, true]) {
      for (const theme of ['light', 'dark']) {
        const { context, page, errors } = await open({ state, phone, theme });
        // the question stands where the strip was; a phone has no way by hand
        if (state === 'workers' && !phone) {
          await page.click('.bx-fail button:has-text("Conectar a mano")');
          await page.waitForTimeout(300);
        }
        const name = `${phone ? 'phone' : 'desk'}-${theme}-${state}`;
        await page.screenshot({ path: join(out, `${name}.png`) });
        if (errors.length) say(false, `states ${name}`, errors.join(' | '));
        await context.close();
      }
    }
  }
  say(true, 'states: pictures in', out);
}

await browser.close();
child.kill();
process.exit(failed ? 1 : 0);
