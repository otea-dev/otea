// Captures the handoff scene's screens from the real desk.
//
//   npm --prefix site run capture:handoff            both languages, the desk and the phone
//   npm --prefix site run capture:handoff -- --lang es
//   npm --prefix site run capture:handoff -- --form phone      only the phone's form (the app's own phone layout, 390 px)
//
// It starts a real Otea server over a throwaway home (scripts/throwaway-desk.mjs: its own OTEA_HOME and port,
// 4996 unless --port, never your own ~/.otea), with the project's three boards and the assistant that listens,
// starts the day where the talk scene leaves it (scripts/capture-lib.mjs: the three items, each carried by the
// agent of its board) with the real `otea` commands as the fictional agents run them, and walks the real desk
// (needs a built UI: npm run build:ui at the repo's root) the way the person does with the task of the tasks
// board, while the other two stay in progress: the agent hands the task over, the person opens it, sends it
// back with a note, the agent takes it again and hands it over, the person approves it. After each settled step it
// writes down what the desk shows: the markup of the parts that change and the blocks of the list (what
// LaneList is given), into src/scenes/handoff/frames/<lang>.json. The scene plays those screens; nothing on
// them is drawn by hand. Run it again whenever the desk changes, and commit what it writes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../e2e/browser.mjs';
import { missingStates, PHONE_HANDOFF_STATES } from '../src/scenes/handoff/manifest.mjs';
import {
  argsOf,
  assistantListens,
  BOARDS,
  LOCALES,
  phoneContext,
  portFree,
  readDesk,
  seedStory,
  setCardsAside,
  settle,
  sleep,
  startStory,
  startTheDay,
  TASK,
  untilListening,
  untilPhoneListening,
  WORKERS,
  walkTask,
  walkTaskPhone,
} from './capture-lib.mjs';
import { uiSourceHash } from './ui-source-hash.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..', 'src', 'scenes', 'handoff', 'frames');
const { port, langs, forms } = argsOf();

// What the desk calls its buttons, per language.
const WORDS = {
  es: { ok: 'Entendido', later: 'Ahora no', send: 'Enviar' },
  en: { ok: 'Got it', later: 'Not now', send: 'Send' },
};

// The same day on the phone: the app's own phone layout (a touch screen of 390 px), the same three items and agents,
// the same task through the same two rounds. After each settled step it writes down what the phone shows (the markup of
// the list, the item's page, the bar and the layer of sheets and toasts) into frames/phone-<lang>.json.
async function capturePhone(lang) {
  const s = { ...WORDS[lang], ...TASK[lang] };
  const board = BOARDS[lang].tasks;
  const worker = WORKERS.tasks;
  const story = await startStory(lang, { port });
  const browser = await launch();
  const states = {};
  let desk;
  let listens;
  try {
    await seedStory(story, lang);
    desk = await story.serve();
    listens = await assistantListens(story);
    await startTheDay(story, lang);

    const ctx = await phoneContext(browser, lang);
    const page = await ctx.newPage();
    await page.goto(desk.link);
    await page.locator('.app').waitFor();
    await page.waitForFunction(
      () =>
        /3 (trabajando|working)/.test(
          document.querySelector('header.topbar .apill')?.textContent ?? '',
        ),
      null,
      { timeout: 20000 },
    );
    await setCardsAside(page, s);
    const shots = process.env.CAPTURE_SHOTS;
    const grab = async (name) => {
      await settle(page);
      await untilPhoneListening(page);
      states[name] = await page.evaluate(readDesk);
      if (shots) await page.screenshot({ path: join(shots, `handoff-phone-${lang}-${name}.png`) });
      console.log(`  ${lang}: phone ${name}`);
    };
    await page.mouse.move(0, 0);
    await grab('working');
    const skeleton = await page.evaluate(() => {
      const root = document.getElementById('root').cloneNode(true);
      root.querySelector('.lanes[data-list="toca"]')?.replaceChildren();
      return root.innerHTML;
    });
    await walkTaskPhone({
      story,
      page,
      s,
      board,
      worker,
      on: { grab, typed: (text) => (states.notes.typed = text) },
    });
    await ctx.close();
    return {
      lang,
      form: 'phone',
      source: 'otea on a throwaway home',
      uiSource: uiSourceHash(),
      id: s.id,
      skeleton,
      states,
    };
  } finally {
    listens?.stop();
    story.stopAgents();
    await browser.close();
    desk?.stop();
    await sleep(500);
    await story.clean();
  }
}

async function capture(lang) {
  const s = { ...WORDS[lang], ...TASK[lang] };
  const board = BOARDS[lang].tasks;
  const worker = WORKERS.tasks;
  const story = await startStory(lang, { port });
  const browser = await launch();
  const states = {};
  let desk;
  let listens;
  try {
    await seedStory(story, lang);
    desk = await story.serve();
    // the assistant listens; the day starts where the talk scene leaves it: three items, each carried by the agent
    // of its board (the one this scene follows is the task of the tasks board)
    listens = await assistantListens(story);
    await startTheDay(story, lang);

    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: LOCALES[lang].locale,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(desk.link);
    await page.locator('.app').waitFor();
    await page
      .getByRole('button', { name: s.ok })
      .click({ timeout: 2500 })
      .catch(() => {});
    const shots = process.env.CAPTURE_SHOTS;
    // the desk as it starts: the frame of the scene is this, with its list and its sheet taken out
    const grab = async (name) => {
      await settle(page);
      await untilListening(page);
      states[name] = await page.evaluate(readDesk);
      if (shots) await page.screenshot({ path: join(shots, `handoff-${lang}-${name}.png`) });
      console.log(`  ${lang}: ${name}`);
    };
    // all three are on the way, with their agents
    await page.locator('.lanes[data-list="toca"] .row[data-look="working"]').nth(2).waitFor();
    await page.mouse.move(1000, 700);
    await grab('working');
    // the frame of the scene: the desk with a task on it, its list taken out
    const skeleton = await page.evaluate(() => {
      const app = document.querySelector('.app').cloneNode(true);
      app.querySelector('.lanes[data-list="toca"]')?.replaceChildren();
      return app.outerHTML;
    });

    // the task of the tasks board goes through its two rounds while the other two stay with their agents
    await walkTask({
      story,
      page,
      s,
      board,
      worker,
      on: { grab, typed: (text) => (states.notes.typed = text) },
    });

    await ctx.close();
    // uiSource: the UI these screens were taken from (scripts/ui-source-hash.mjs); npm test compares it
    return {
      lang,
      source: 'otea on a throwaway home',
      uiSource: uiSourceHash(),
      id: s.id,
      skeleton,
      states,
    };
  } finally {
    // whatever the capture got to, no `otea wait --assistant` is left running over the folder
    listens?.stop();
    story.stopAgents();
    await browser.close();
    desk?.stop();
    await sleep(500);
    await story.clean();
  }
}

if (!(await portFree(port)))
  throw new Error(`port ${port} is in use: stop whatever holds it first`);
mkdirSync(out, { recursive: true });
for (const lang of langs) {
  for (const form of forms) {
    console.log(`capturing ${lang} (${form})`);
    const fx = await (form === 'phone' ? capturePhone(lang) : capture(lang));
    const missing = missingStates(fx.states, form === 'phone' ? PHONE_HANDOFF_STATES : undefined);
    if (missing.length)
      throw new Error(`${lang} ${form}: states not captured: ${missing.join(', ')}`);
    writeFileSync(
      join(out, `${form === 'phone' ? 'phone-' : ''}${lang}.json`),
      `${JSON.stringify(fx)}\n`,
    );
  }
}
