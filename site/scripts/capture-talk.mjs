// Captures the screens of the «one message, several tasks» scene from the real desk.
//
//   npm --prefix site run capture:talk            both languages, the desk and the phone
//   npm --prefix site run capture:talk -- --lang es
//   npm --prefix site run capture:talk -- --form phone      only the phone's form (the app's own phone layout, 390 px)
//
// It starts a real Otea server over a throwaway home (scripts/throwaway-desk.mjs: its own OTEA_HOME and port,
// 4996 unless --port, never your own ~/.otea), with three boards and an assistant that listens as a harness
// runs it (`otea wait --assistant`), and walks the real desk (needs a built UI: npm run build:ui at the
// repo's root): the person writes one message in Talk and sends it; the assistant reads it, makes one item on
// each board with `otea create --from-message`, answers with `otea say --request --links`; an agent per board
// takes its item. After each settled step it writes down what the desk shows (the markup of the regions the
// scene plays) into src/scenes/talk/frames/<lang>.json. Nothing on those screens is drawn by hand. Run it
// again whenever the desk changes, and commit what it writes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../e2e/browser.mjs';
import { missingStates } from '../src/scenes/talk/manifest.mjs';
import {
  ASSISTANT,
  argsOf,
  BOARDS,
  declareWorker,
  ITEMS,
  LOCALES,
  phoneContext,
  portFree,
  readRegions,
  setCardsAside,
  settle,
  sleep,
  startStory,
  TEMPLATE,
  untilPhoneListening,
  WORKERS,
} from './capture-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..', 'src', 'scenes', 'talk', 'frames');
const { port, langs, forms } = argsOf();

// What the scene plays: the desk's regions, by the selector that finds each one in the page. The phone has the same
// page and a bar of its own (Te toca · Asistente · Panel) where the assistant's mark lives; its rail is out of sight
// but holds the counts of the boards, which the tests read.
const REGIONS = {
  topbar: 'header.topbar .tb-end',
  navs: '.rail .navs',
  view: 'main.main > .view',
};
const PHONE_REGIONS = { ...REGIONS, tabbar: 'nav.tabbar' };

// What the fictional project says, per language: its boards, the message and what the assistant makes of it.
const STORY = {
  es: {
    boards: BOARDS.es,
    ok: 'Entendido',
    later: 'Ahora no',
    message:
      'Tres cosas para la tienda: el IVA sale con tres decimales en el carrito, falta el plazo de entrega en la página de envíos y hay que avisar del cambio en el boletín.',
    reply: 'Listo: dejé tres tareas en cola, una por tablero.\nUn agente toma cada una ahora.',
    topic: 'Tres arreglos de la tienda',
    items: ITEMS.es,
    workers: [WORKERS.bugs, WORKERS.tasks, WORKERS.content],
  },
  en: {
    boards: BOARDS.en,
    ok: 'Got it',
    later: 'Not now',
    message:
      'Three things for the shop: the VAT shows three decimals in the cart, the shipping page lacks the delivery time, and the newsletter has to announce the change.',
    reply: 'Done: three tasks are queued, one per board.\nAn agent takes each one now.',
    topic: 'Three shop fixes',
    items: ITEMS.en,
    workers: [WORKERS.bugs, WORKERS.tasks, WORKERS.content],
  },
};

// `form` is where the desk is seen: «desk» (1280 by 800 with a mouse) or «phone» (the app's own phone layout, a touch
// screen of 390 px). The story, the items, the agents and the words are the same; the phone taps where the desk clicks.
async function capture(lang, form = 'desk') {
  const phone = form === 'phone';
  const regions = phone ? PHONE_REGIONS : REGIONS;
  const s = STORY[lang];
  const assistant = ASSISTANT[lang];
  const story = await startStory(lang, { port });
  const { otea } = story;
  const browser = await launch();
  const states = {};
  let desk;
  try {
    for (const [key, name] of Object.entries(s.boards)) {
      await otea(['board', 'add', name, '--template', TEMPLATE[key]]);
    }
    desk = await story.serve();
    // the assistant
    await otea(
      [
        'profile',
        '--role',
        'assistant',
        '--model',
        'claude-opus-5-5',
        '--effort',
        'high',
        '--harness',
        'claude-code',
      ],
      assistant,
    );
    // it listens, as the assistant's text asks it to
    const hears = story.background(['wait', '--assistant'], assistant);

    const ctx = phone
      ? await phoneContext(browser, lang)
      : await browser.newContext({
          viewport: { width: 1280, height: 800 },
          locale: LOCALES[lang].locale,
          colorScheme: 'dark',
          reducedMotion: 'reduce',
          deviceScaleFactor: 1,
        });
    const page = await ctx.newPage();
    await page.goto(desk.link);
    await page.locator('.app').waitFor();
    if (phone) await setCardsAside(page, { ok: s.ok, later: s.later });
    else
      await page
        .getByRole('button', { name: s.ok })
        .click({ timeout: 2500 })
        .catch(() => {});
    if (phone) await page.locator('nav.tabbar [data-tab="hablar"]').tap();
    else await page.goto(desk.page('#/hablar'));
    await page.locator('.hb-composer textarea').waitFor();
    // wait for the status line to say that the assistant listens
    await page.waitForFunction(
      () => /escuchando|is listening/.test(document.querySelector('.hb-status')?.textContent ?? ''),
      null,
      {
        timeout: 40000,
      },
    );
    if (phone) await untilPhoneListening(page);
    else await page.mouse.move(1000, 700);

    const shots = process.env.CAPTURE_SHOTS;
    const grab = async (name) => {
      await settle(page);
      states[name] = { regions: await readRegions(page, regions) };
      if (shots)
        await page.screenshot({
          path: join(shots, `talk-${phone ? 'phone-' : ''}${lang}-${name}.png`),
        });
      console.log(`  ${lang}: ${form} ${name}`);
    };
    // the frame of the scene: the desk as it starts, its regions taken out (the phone's frame is its whole page)
    await grab('empty');
    states.empty.typed = s.message;
    const skeleton = await page.evaluate(
      ([regions, phone]) => {
        const root = phone
          ? document.getElementById('root').cloneNode(true)
          : document.querySelector('.app').cloneNode(true);
        for (const selector of Object.values(regions))
          root.querySelector(selector)?.replaceChildren();
        return phone ? root.innerHTML : root.outerHTML;
      },
      [regions, phone],
    );

    await page.locator('.hb-composer textarea').fill(s.message);
    if (phone) await page.locator('.hb-composer .hb-send').tap();
    else await page.locator('.hb-composer .hb-send').click();
    await page.locator('.hb-flow').getByText(s.message).waitFor();
    await grab('sent');

    // the assistant wakes, reads, makes one item on each board and answers
    const woke = await hears.done;
    const id = Number(woke.match(/to you \((\d+)\)/)?.[1]);
    if (!id) throw new Error(`the assistant did not hear the message: ${woke}`);
    await otea(['conversation'], assistant);
    await page.waitForFunction(() =>
      /\S/.test(document.querySelector('.hb-status')?.textContent ?? ''),
    );
    await grab('read');

    const ids = [];
    for (const item of s.items) {
      const made = await otea(
        [
          'create',
          '--collection',
          s.boards[item.board],
          '--title',
          item.title,
          '--from-message',
          String(id),
          ...item.fields.flatMap((f) => ['--field', f]),
        ],
        assistant,
      );
      ids.push(made.match(/Created (\S+)/)?.[1]);
    }
    if (ids.some((x) => !x)) throw new Error(`items were not made: ${ids}`);
    await otea(
      [
        'say',
        s.reply,
        '--reply-to',
        String(id),
        '--request',
        '--links',
        ids.join(','),
        '--new-topic',
        s.topic,
      ],
      assistant,
    );
    const listens = story.background(['wait', '--assistant'], assistant);
    await page.locator('.hb-branch .hb-chip').nth(2).waitFor();
    await grab('replied');

    // each agent takes the item of its board (the harness launches them once there is work)
    for (const name of s.workers) await declareWorker(otea, name);
    for (const [i, item] of s.items.entries()) {
      await otea(['next', '--collection', s.boards[item.board], '--claim'], s.workers[i]);
    }
    await page
      .waitForFunction(
        () => document.querySelectorAll('.hb-branch .hb-chip .mk').length >= 3,
        null,
        { timeout: 15000 },
      )
      .catch(async (e) => {
        const chips = await page.locator('.hb-branch').innerHTML();
        throw new Error(
          `the agents were not seen taking their items: ${e.message}\n${chips.slice(0, 1500)}`,
        );
      });
    await grab('taken');

    listens.child.kill();
    await ctx.close();
    return {
      lang,
      source: 'otea on a throwaway home',
      form,
      skeleton,
      regions,
      boards: s.boards,
      ids,
      states,
    };
  } finally {
    // whatever the capture got to, no `otea wait --assistant` is left running over the folder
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
    const fx = await capture(lang, form);
    const missing = missingStates(fx.states);
    if (missing.length)
      throw new Error(`${lang} ${form}: states not captured: ${missing.join(', ')}`);
    writeFileSync(
      join(out, `${form === 'phone' ? 'phone-' : ''}${lang}.json`),
      `${JSON.stringify(fx)}\n`,
    );
  }
}
