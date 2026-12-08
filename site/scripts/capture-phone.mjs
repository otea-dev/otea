// Captures the screens of the «desk to phone» scene from the real desk and the real phone.
//
//   npm --prefix site run capture:phone            both languages
//   npm --prefix site run capture:phone -- --lang es
//
// It starts a real Otea server over a throwaway home (scripts/throwaway-desk.mjs: its own OTEA_HOME and port,
// 4996 unless --port, never your own ~/.otea), with the local network open on a made-up address, and plays the
// day as the talk and handoff scenes leave it: three items in progress with their agents, the task of the tasks
// board taken through its rounds and closed on the desk (the handoff scene), and then the agent of the content
// board handing over the outline of its piece. It walks the real desk and the real phone UI (needs a built UI:
// npm run build:ui at the repo's root): the desk shows its pairing dialog with the real pairing code and its QR;
// a phone browser (a touch screen of 390 px with an Android user agent) opens the address the QR carries, pairs,
// opens Otea, opens the piece and approves its outline (the content board's next step is the draft, so the
// piece does not close). After each settled step it writes down what the screen shows into
// src/scenes/phone/frames/<lang>.json. Nothing on those screens is drawn by hand.
//
// About the QR. It is the server's own: the pairing code is real (single-use, valid for ten minutes, and the
// throwaway server is gone when the capture ends), and it points at 192.168.1.23, an address of nobody's: the
// film never carries this computer's address or name, and it holds no key. Run it again whenever the app's
// desk or phone change, and commit what it writes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../e2e/browser.mjs';
import { missingStates } from '../src/scenes/phone/manifest.mjs';
import {
  argsOf,
  assistantListens,
  BOARDS,
  LOCALES,
  PIECE,
  portFree,
  readDesk,
  seedStory,
  settle,
  sleep,
  startStory,
  startTheDay,
  TASK,
  untilListening,
  WORKERS,
  walkTask,
} from './capture-lib.mjs';
import { uiSourceHash } from './ui-source-hash.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..', 'src', 'scenes', 'phone', 'frames');
const { port, langs } = argsOf();

// The address the QR points at: nobody's (RFC 1918, not this computer's).
const LAN = '192.168.1.23';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
// the phone's screen, in CSS pixels
const PHONE = { width: 390, height: 780 };

// What the desk and the phone call their buttons, per language; the task is the one of the other scenes.
const WORDS = {
  es: {
    ok: 'Entendido',
    pair: 'Emparejar este teléfono',
    open: 'Abrir Otea',
    approve: 'Aprobar',
    later: 'Ahora no',
    send: 'Enviar',
  },
  en: {
    ok: 'Got it',
    pair: 'Pair this phone',
    open: 'Open Otea',
    approve: 'Approve',
    later: 'Not now',
    send: 'Send',
  },
};

async function capture(lang) {
  const s = { ...WORDS[lang], ...TASK[lang] };
  const p = PIECE[lang];
  const board = BOARDS[lang].tasks;
  const worker = WORKERS.tasks;
  const story = await startStory(lang, { port, lan: LAN });
  const { otea } = story;
  const browser = await launch({ args: [`--host-resolver-rules=MAP ${LAN} 127.0.0.1`] });
  const desk = { states: {} };
  const phone = { states: {} };
  let served;
  let listens;
  try {
    await seedStory(story, lang);
    served = await story.serve();
    // the day goes on where the handoff scene ends: the three items are in progress with their agents, the task
    // of the tasks board went through its rounds and is closed (the person approved it on the desk), and the piece
    // of the content board has its outline handed over: it waits for the person's review
    listens = await assistantListens(story);
    await startTheDay(story, lang);

    const shots = process.env.CAPTURE_SHOTS;
    // ── the desk, with its pairing dialog ──
    const deskCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: LOCALES[lang].locale,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      deviceScaleFactor: 1,
    });
    const dpage = await deskCtx.newPage();
    await dpage.goto(served.link);
    await dpage.locator('.app').waitFor();
    await dpage
      .getByRole('button', { name: s.ok })
      .click({ timeout: 2500 })
      .catch(() => {});
    await dpage.locator('.lanes[data-list="toca"] .row[data-look="working"]').nth(2).waitFor();
    // the person opens the task once the handoff has settled: the app takes no click on a row that is still on its way
    await walkTask({
      story,
      page: dpage,
      s: { ...s, ...TASK[lang] },
      board,
      worker,
      on: { grab: () => settle(dpage) },
    });
    // the first task done also opens a card that offers what comes next (Invitar a otro agente…): it is not
    // this story, so the person sets it aside, as the person would
    await dpage
      .getByRole('button', { name: s.later, exact: true })
      .click({ timeout: 4000 })
      .catch(() => {});
    await otea(['update', p.id, '--field', `${p.sectionsField}=${p.sections}`], WORKERS.content);
    await otea(['handoff', p.id, '--note', p.note], WORKERS.content);
    await dpage
      .locator(`.lanes[data-list="toca"] .row[data-k="${p.id}"][data-look="yours"]`)
      .waitFor();
    // the desk as it starts: the frame of the scene is this, with its list taken out
    desk.skeleton = await dpage.evaluate(() => {
      const app = document.querySelector('.app').cloneNode(true);
      app.querySelector('.lanes[data-list="toca"]')?.replaceChildren();
      return app.outerHTML;
    });
    // what the desk said of the first task (a toast) is gone by the time the person pairs a phone: the desk is opened again
    await dpage.goto(served.page('#/lan'));
    await dpage.reload();
    await dpage.locator('svg.qr').waitFor({ timeout: 15000 });
    await dpage.mouse.move(1100, 700);
    await settle(dpage);
    await untilListening(dpage);
    desk.states.qr = await dpage.evaluate(readDesk);
    if (shots) await dpage.screenshot({ path: join(shots, `phone-${lang}-desk-qr.png`) });
    console.log(`  ${lang}: desk qr`);
    const code = (await dpage.locator('.lan-code').first().textContent()).match(
      /[A-Z0-9]{4}-[A-Z0-9]{4}/,
    )?.[0];
    if (!code) throw new Error('the dialog shows no pairing code');
    // what the QR says is the real address of the made-up network, and nothing of this computer
    const shown = await dpage.locator('.lan-addr').first().textContent();
    if (!shown.includes(LAN)) throw new Error(`the dialog points at ${shown}, not at ${LAN}`);

    // ── the phone: a touch screen, an Android browser, the address the QR carries ──
    const phoneCtx = await browser.newContext({
      viewport: PHONE,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      userAgent: ANDROID,
      locale: LOCALES[lang].locale,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    });
    const ppage = await phoneCtx.newPage();
    await ppage.goto(`http://${LAN}:${served.port}/pair#code=${code}`);
    await ppage.getByRole('button', { name: s.pair }).waitFor();
    const grabPage = async (name) => {
      await settle(ppage);
      phone.states[name] = {
        root: await ppage.evaluate(() => document.getElementById('root').innerHTML),
      };
      if (shots) await ppage.screenshot({ path: join(shots, `phone-${lang}-${name}.png`) });
      console.log(`  ${lang}: phone ${name}`);
    };
    await grabPage('pair');
    await ppage.getByRole('button', { name: s.pair }).tap();
    await ppage.getByRole('button', { name: s.open }).waitFor();
    await grabPage('paired');

    await ppage.getByRole('button', { name: s.open }).tap();
    await ppage.locator('.lanes[data-list="toca"] .row[data-look="yours"]').waitFor();
    await ppage
      .getByRole('button', { name: s.ok })
      .tap({ timeout: 2500 })
      .catch(() => {});
    // the card that offers what comes next after a first task done (the phone is a new browser, so it shows it too)
    await ppage
      .getByRole('button', { name: s.later, exact: true })
      .tap({ timeout: 4000 })
      .catch(() => {});
    const grab = async (name) => {
      await settle(ppage);
      await untilListening(ppage);
      phone.states[name] = await ppage.evaluate(readDesk);
      if (shots) await ppage.screenshot({ path: join(shots, `phone-${lang}-${name}.png`) });
      console.log(`  ${lang}: phone ${name}`);
    };
    await ppage.mouse.move(0, 0);
    await grab('toca');
    phone.skeleton = await ppage.evaluate(() => {
      const root = document.getElementById('root').cloneNode(true);
      root.querySelector('.lanes[data-list="toca"]')?.replaceChildren();
      return root.innerHTML;
    });

    await ppage.locator('.lanes[data-list="toca"] .row[data-look="yours"] .tt').first().tap();
    await ppage.getByRole('button', { name: s.approve, exact: true }).waitFor();
    await grab('review');

    await ppage.getByRole('button', { name: s.approve, exact: true }).tap();
    // the outline is approved: nothing is left to review (the piece goes on to its next step, with the agents),
    // and the desk says what it did (a toast, with Deshacer)
    await ppage.waitForFunction(
      () =>
        !document.querySelector('.lanes[data-list="toca"] .row[data-look="yours"]') &&
        document.querySelector('#layer')?.textContent?.trim(),
    );
    // a card that offers what comes next (Invitar a otro agente…) is not this story: the person sets it aside
    await ppage
      .getByRole('button', { name: s.later, exact: true })
      .tap({ timeout: 4000 })
      .catch(() => {});
    await grab('approved');

    await deskCtx.close();
    await phoneCtx.close();
    return {
      lang,
      source: 'otea on a throwaway home',
      uiSource: uiSourceHash(),
      lan: LAN,
      id: p.id,
      desk,
      phone,
    };
  } finally {
    listens?.stop();
    await browser.close();
    served?.stop();
    await sleep(500);
    await story.clean();
  }
}

if (!(await portFree(port)))
  throw new Error(`port ${port} is in use: stop whatever holds it first`);
mkdirSync(out, { recursive: true });
for (const lang of langs) {
  console.log(`capturing ${lang}`);
  const fx = await capture(lang);
  const missing = missingStates(fx);
  if (missing.length) throw new Error(`${lang}: states not captured: ${missing.join(', ')}`);
  writeFileSync(join(out, `${lang}.json`), `${JSON.stringify(fx)}\n`);
}
