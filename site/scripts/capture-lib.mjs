// What the scene captures share (capture-talk.mjs, capture-phone.mjs): a project on a throwaway Otea home,
// a real server over it (scripts/throwaway-desk.mjs), the real `otea` commands as a fictional agent runs them,
// and the page of the desk read as the scenes play it. Nothing here touches the person's own ~/.otea.
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { stripTags } from './plain-text.mjs';

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(here, '..', '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function argsOf(argv = process.argv.slice(2)) {
  const opt = (name, fallback) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : fallback;
  };
  const lang = opt('lang', 'both');
  // `--form desk|phone|both`: the desk's screens, the phone's (the app's own phone layout), or both
  const form = opt('form', 'both');
  return {
    port: Number(opt('port', '4996')),
    langs: lang === 'both' ? ['es', 'en'] : [lang],
    forms: form === 'both' ? ['desk', 'phone'] : [form],
  };
}

// ── the phone's form of a scene: the app's own phone layout, in a browser that is a phone ──
// A phone is 390 px wide (the app's phone layout is anything up to 720). The scene shows it in a frame of this size, so
// the app's styles see a phone; 720 tall is what a phone leaves the page under the landing's header and above its bar.
export const PHONE_VIEW = { width: 390, height: 720 };
export const PHONE_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

// A touch screen of the phone's size, as the phone scene's own phone browser is.
export function phoneContext(browser, lang) {
  return browser.newContext({
    viewport: PHONE_VIEW,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: PHONE_AGENT,
    locale: LOCALES[lang].locale,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
}

// The cards the app opens by itself on a first visit (the language, installing to the home screen): the person sets them
// aside before the scene begins. `words` are the buttons that do it.
export async function setCardsAside(page, words) {
  for (let i = 0; i < 4; i++) {
    const hit = await page
      .getByRole('button', { name: words.ok })
      .first()
      .tap({ timeout: 1200 })
      .then(() => true)
      .catch(() => false);
    if (!hit) break;
    await sleep(300);
  }
  await page
    .getByRole('button', { name: words.later, exact: true })
    .first()
    .tap({ timeout: 800 })
    .catch(() => {});
}

// Waits until the phone's strip says that the assistant listens (the tab's hidden status line), so no screen is taken
// between two of its waits.
export async function untilPhoneListening(page) {
  await page
    // (the item's page stands over the bar: while it is open there is no status line to read)
    .waitForFunction(
      () => {
        const status = document.querySelector('#tab-assistant-status');
        return !status || /escuchando|is listening/.test(status.textContent ?? '');
      },
      null,
      { timeout: 15000 },
    )
    .catch(async (e) => {
      const bar = await page
        .locator('nav.tabbar')
        .innerHTML()
        .catch(() => '');
      throw new Error(
        `the assistant is not seen listening on the phone: ${e.message}\n${stripTags(bar, '|').slice(0, 400)}`,
      );
    });
}

// The task of the tasks board through its two rounds, on the phone (the same story as walkTask, with the phone's
// own screens): the item is a page pushed over Te toca; Devolver… opens a sheet from below for the note; sending it
// closes both and the list says what it did in a toast; the next round opens the item again.
// `s` is the words (TASK, with `send`). `on.grab(name)` is called at each screen the scene keeps.
export async function walkTaskPhone({ story, page, s, board, worker, on = {} }) {
  const { otea } = story;
  const grab = on.grab ?? (async () => {});
  const row = `.lanes[data-list="toca"] .row[data-k="${s.id}"]`;
  const title = page.locator('.lanes[data-list="toca"] .row .tt', { hasText: s.title }).first();
  const working = (n) =>
    page.waitForFunction(
      (n) =>
        new RegExp(`${n} (trabajando|working)`).test(
          document.querySelector('header.topbar .apill')?.textContent ?? '',
        ),
      n,
      { timeout: 15000 },
    );

  writeFileSync(join(story.base, 'one.diff'), shippingDiff(s.diff1));
  await otea(['attach', s.id, join(story.base, 'one.diff')], worker);
  await otea(['update', s.id, '--field', `${s.did}=${s.did1}`], worker);
  await otea(['handoff', s.id, '--note', s.note1], worker);
  await page.locator(`${row}[data-look="yours"]`).waitFor();
  await grab('handed');

  await title.tap();
  await page.locator('article.sheet .btn.primary').waitFor();
  await grab('review');

  await page.locator('article.sheet .btn.quiet').first().tap();
  await page.locator('.nsheet textarea.p-sb-area').waitFor();
  await grab('notes');
  await page.locator('.nsheet textarea.p-sb-area').fill(s.back);
  on.typed?.(s.back);

  await page.locator('.nsheet .p-sb-acts .btn.primary').tap();
  await page.waitForFunction(
    () => !document.querySelector('.nsheet') && !document.querySelector('article.sheet'),
    null,
    { timeout: 15000 },
  );
  await page.locator('#layer .toast, .layer .toast').first().waitFor();
  await working(2);
  await grab('sent');

  await otea(['next', '--collection', board, '--claim'], worker);
  await working(3);
  await grab('claimed');

  writeFileSync(join(story.base, 'two.diff'), shippingDiff(s.diff2));
  await otea(['attach', s.id, join(story.base, 'two.diff')], worker);
  await otea(['update', s.id, '--field', `${s.did}=${s.did2}`], worker);
  await otea(['handoff', s.id, '--note', s.note2], worker);
  await page.locator(`${row}[data-look="yours"]`).waitFor();
  await grab('handed2');

  // the page closed when the note went, so the person opens the item again for its second round
  await title.tap();
  await page.locator('article.sheet .btn.primary').waitFor();
  await grab('review2');

  await page.locator('article.sheet .btn.primary').tap();
  await page.waitForFunction(() => !document.querySelector('article.sheet'), null, {
    timeout: 15000,
  });
  await page.locator('#layer .toast, .layer .toast').first().waitFor();
  // the first item done also opens a card that offers what comes next (Invitar a otro agente…): it is not this story
  if (s.later)
    await page
      .getByRole('button', { name: s.later, exact: true })
      .tap({ timeout: 4000 })
      .catch(() => {});
  await grab('approved');
}

export function portFree(port) {
  return new Promise((ok) => {
    const probe = net.connect(port, '127.0.0.1');
    probe.once('connect', () => {
      probe.destroy();
      ok(false);
    });
    probe.once('error', () => ok(true));
  });
}

export const LOCALES = {
  es: { locale: 'es-ES', sys: 'es_ES.UTF-8' },
  en: { locale: 'en-US', sys: 'en_US.UTF-8' },
};

// ── the one story the three scenes tell (talk, handoff, phone) ──
// harbor-notes has three boards, in this order, and the same people everywhere: the assistant (it makes the
// items from the person's message and never takes or hands one over); each board has its own agent that does
// the work and delivers it. The item the handoff and the phone scenes follow is the one the talk scene makes on
// the tasks board. scripts/story-frames.test.mjs checks the captured screens keep to this.
//
// The names are what a reader at once takes for what they are: the assistant is called «the assistant» in the
// reader's language, and each agent is named after the tool it runs in, the ones the hero mentions (the tasks
// board's is claude, the bugs board's codex, the content board's opencode). The page's own words never name an
// agent; only these captured screens do.
export const ASSISTANT = { es: 'asistente', en: 'assistant' };
export const WORKERS = { bugs: 'codex', tasks: 'claude', content: 'opencode' };
// What each declares it runs as (`otea profile`). Otea never guesses a model: only claude's is one this story
// can name, so the others declare unknown, which the app accepts and shows as it is.
export const PROFILES = {
  [WORKERS.tasks]: ['--model', 'claude-opus-5-5', '--effort', 'high', '--harness', 'claude-code'],
  [WORKERS.bugs]: ['--model', 'unknown', '--effort', 'unknown', '--harness', 'codex'],
  [WORKERS.content]: ['--model', 'unknown', '--effort', 'unknown', '--harness', 'opencode'],
};
export const declareWorker = (otea, name) => otea(['profile', ...PROFILES[name]], name);
export const TEMPLATE = { tasks: 'tasks', bugs: 'bug-reports', content: 'content' };
export const BOARDS = {
  es: { tasks: 'Tareas', bugs: 'Errores', content: 'Contenido' },
  en: { tasks: 'Tasks', bugs: 'Bugs', content: 'Content' },
};
// The task on the tasks board: its id is the first of the board (TAR-1 in Spanish, TAS-1 in English).
export const TASK = {
  es: {
    id: 'TAR-1',
    title: 'Agregar el plazo de entrega a la página de envíos',
    wantField: 'Qué hay que hacer',
    want: 'Una línea con el plazo de entrega estimado.',
    did: 'Qué hice',
    did1: 'Agregué una línea con el plazo de entrega bajo el título de la página.',
    note1: 'Plazo de entrega agregado. Comprobado en la página.',
    diff1: 'Entrega estimada: 3 a 5 días.',
    back: 'Cuenta días hábiles, no corridos: «3 a 5 días hábiles».',
    did2: 'Cambié el plazo para que cuente días hábiles, bajo el título de la página.',
    note2: 'Plazo en días hábiles. Comprobado en la página.',
    diff2: 'Entrega estimada: 3 a 5 días hábiles.',
  },
  en: {
    id: 'TAS-1',
    title: 'Add the delivery time to the shipping page',
    wantField: 'What to do',
    want: 'One line with the estimated delivery time.',
    did: 'What I did',
    did1: 'Added a line with the delivery time under the page title.',
    note1: 'Delivery time added. Checked on the page.',
    diff1: 'Estimated delivery: 3 to 5 days.',
    back: 'Count business days, not calendar days: «3 to 5 business days».',
    did2: 'Changed the delivery time to count business days, under the page title.',
    note2: 'Delivery time in business days. Checked on the page.',
    diff2: 'Estimated delivery: 3 to 5 business days.',
  },
};

// The three items the talk scene makes from one message, one per board and in this order (ERR-1, TAR-1, PIE-1): the
// handoff and the phone scenes start with all three in progress, each carried by its board's agent, because that is
// where the talk scene leaves the project. `board` is the key of BOARDS.
export const ITEMS = {
  es: [
    {
      board: 'bugs',
      title: 'El IVA sale con tres decimales en el carrito',
      fields: [
        'Lo que reportaron=En el carrito el IVA se ve con tres decimales.',
        'Esfuerzo=Pequeño',
        'Riesgo=baja',
      ],
    },
    { board: 'tasks', title: TASK.es.title, fields: [`${TASK.es.wantField}=${TASK.es.want}`] },
    {
      board: 'content',
      title: 'Avisar del cambio de IVA en el boletín',
      fields: [
        'Planteamiento=Un aviso corto para quien compra: el IVA ya sale redondeado a dos decimales.',
        'Canal=Newsletter',
      ],
    },
  ],
  en: [
    {
      board: 'bugs',
      title: 'The VAT shows three decimals in the cart',
      fields: [
        'What they reported=In the cart the VAT shows three decimals.',
        'Effort=Small',
        'Risk=low',
      ],
    },
    { board: 'tasks', title: TASK.en.title, fields: [`${TASK.en.wantField}=${TASK.en.want}`] },
    {
      board: 'content',
      title: 'Announce the VAT change in the newsletter',
      fields: [
        'Brief=A short notice for buyers: the VAT now shows two decimals.',
        'Channel=Newsletter',
      ],
    },
  ],
};

// The piece on the content board, which the phone scene approves: its board's first step is the outline, which the
// person reviews, and approving it moves the piece on to the draft (it does not close it: the board's steps are
// Esquema/Outline, Redactar/Write, Poner en línea/Go live).
export const PIECE = {
  es: {
    id: 'PIE-1',
    sectionsField: 'Secciones',
    sections:
      'Qué cambió y desde cuándo; qué ve ahora quien compra; a quién escribir si un precio no cuadra.',
    note: 'Esquema listo: tres secciones, una frase cada una.',
  },
  en: {
    id: 'PIE-1',
    sectionsField: 'Sections',
    sections:
      'What changed and since when; what buyers see now; who to write to if a price looks wrong.',
    note: 'Outline ready: three sections, one sentence each.',
  },
};

// The day's start, as the talk scene leaves it: the assistant makes the three items and the agent of each board
// takes its own (every one is in progress). The agents declare their profile first, as a harness has them do.
export async function startTheDay(story, lang) {
  const { otea } = story;
  for (const name of Object.values(WORKERS)) await declareWorker(otea, name);
  for (const item of ITEMS[lang]) {
    await otea(
      [
        'create',
        '--collection',
        BOARDS[lang][item.board],
        '--title',
        item.title,
        ...item.fields.flatMap((f) => ['--field', f]),
      ],
      ASSISTANT[lang],
    );
  }
  for (const item of ITEMS[lang]) {
    await otea(['next', '--collection', BOARDS[lang][item.board], '--claim'], WORKERS[item.board]);
  }
}

// The task on the tasks board goes through its two rounds (the handoff scene): the agent hands it over, the
// person opens it, sends it back with a note, the agent takes it again and hands it over, the person approves it
// and it closes. `page` is the desk, `s` the words (TASK plus the desk's buttons). `on.grab(name)` is called at
// each screen the scene keeps, `on.typed(text)` with the note the person writes.
export async function walkTask({ story, page, s, board, worker, on = {} }) {
  const { otea } = story;
  const grab = on.grab ?? (async () => {});
  const list = `.lanes[data-list="toca"] .row[data-k="${s.id}"]`;
  const title = page.locator('.lanes[data-list="toca"] .row .tt', { hasText: s.title }).first();

  writeFileSync(join(story.base, 'one.diff'), shippingDiff(s.diff1));
  await otea(['attach', s.id, join(story.base, 'one.diff')], worker);
  await otea(['update', s.id, '--field', `${s.did}=${s.did1}`], worker);
  await otea(['handoff', s.id, '--note', s.note1], worker);
  await page.locator(`${list}[data-look="yours"]`).waitFor();
  await grab('handed');

  await title.click();
  await page
    .locator('article.sheet .acts .btn.primary, article.sheet .acts .actions .btn')
    .first()
    .waitFor();
  await grab('review');

  await page.locator('article.sheet .acts .actions button', { hasText: /…$/ }).first().click();
  await page.locator('article.sheet textarea').first().waitFor();
  await grab('notes');
  await page.locator('article.sheet textarea').first().fill(s.back);
  on.typed?.(s.back);

  await page
    .locator('article.sheet button', { hasText: new RegExp(`^${s.send}$`) })
    .first()
    .click();
  await page.locator(`${list}[data-h="ag"]`).waitFor();
  await grab('sent');

  await otea(['next', '--collection', board, '--claim'], worker);
  await page.locator(`${list}[data-look="working"]`).waitFor();
  await grab('claimed');

  writeFileSync(join(story.base, 'two.diff'), shippingDiff(s.diff2));
  await otea(['attach', s.id, join(story.base, 'two.diff')], worker);
  await otea(['update', s.id, '--field', `${s.did}=${s.did2}`], worker);
  await otea(['handoff', s.id, '--note', s.note2], worker);
  await page.locator(`${list}[data-look="yours"]`).waitFor();
  await grab('handed2');

  await page.locator('article.sheet .acts .actions .btn').first().click();
  await page.locator(`${list}[data-h="none"]`).waitFor();
  await grab('approved');
}

// What an agent attaches to the task: the line it added to the shipping page.
export const shippingDiff = (label) => `diff --git a/src/shipping/Page.tsx b/src/shipping/Page.tsx
index 5c1d9e2..a04f7b3 100644
--- a/src/shipping/Page.tsx
+++ b/src/shipping/Page.tsx
@@ -8,6 +8,7 @@ export function ShippingPage() {
   return (
     <main className="shipping">
       <h1>{t('shipping.title')}</h1>
+      <p className="eta">${label}</p>
       <ShippingRates />
     </main>
   );
`;

// The boards of the project and the agents that exist before the scene starts: three boards, the assistant
// (a profile with its role) and the worker of the tasks board. Call before `serve()`.
export async function seedStory(story, lang) {
  for (const [key, name] of Object.entries(BOARDS[lang])) {
    await story.otea(['board', 'add', name, '--template', TEMPLATE[key]]);
  }
}

// The assistant listens, as the harness runs it: a session that lives until there is something for it.
export async function assistantListens(story) {
  await story.otea(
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
    ASSISTANT[story.lang],
  );
  // `otea wait --assistant` returns when something happens for the assistant (what it makes is one thing),
  // and the harness runs it again at once: so does this, until `stop()`.
  let current = story.background(['wait', '--assistant'], ASSISTANT[story.lang]);
  const timer = setInterval(() => {
    if (current.child.exitCode !== null || current.child.signalCode !== null) {
      current = story.background(['wait', '--assistant'], ASSISTANT[story.lang]);
    }
  }, 200);
  return { stop: () => clearInterval(timer) };
}

// Waits until the desk says the assistant listens, so no screen is taken between two of its waits.
export async function untilListening(page) {
  await page
    .waitForFunction(
      () => /escuchando|is listening/.test(document.querySelector('.rail .navs')?.innerHTML ?? ''),
      null,
      { timeout: 15000 },
    )
    .catch(async (e) => {
      const navs = await page.locator('.rail .navs').innerHTML();
      throw new Error(
        `the assistant is not seen listening: ${e.message}\n${stripTags(navs, '|').slice(0, 600)}`,
      );
    });
}

// A project in a folder of its own and a real server over its home. `lan` is the made-up address the
// phone scene pairs on (see throwaway-desk.mjs).
export async function startStory(lang, { port, lan, name = 'harbor-notes' } = {}) {
  const base = mkdtempSync(join(tmpdir(), `otea-scene-${lang}-`));
  const home = join(base, 'home');
  const project = join(base, name);
  mkdirSync(home, { recursive: true });
  mkdirSync(project, { recursive: true });
  const env = {
    ...process.env,
    OTEA_HOME: home,
    LC_ALL: LOCALES[lang].sys,
    LANG: LOCALES[lang].sys,
  };
  delete env.LC_MESSAGES;
  delete env.OTEA_AGENT;
  const otea = async (argv, as) => {
    const full = [join(repo, 'bin', 'otea.mjs'), ...(as ? ['--as', as] : []), ...argv];
    try {
      const { stdout } = await exec(process.execPath, full, { cwd: project, env });
      return stdout;
    } catch (e) {
      throw new Error(`otea ${argv.join(' ')} failed: ${e.stderr || e.stdout || e.message}`);
    }
  };
  // Every process started with `background`, so a capture that fails half way can end them all.
  const agents = new Set();
  // An agent that listens, as a harness runs it: a process that lives until it has something to say.
  const background = (argv, as) => {
    const child = spawn(
      process.execPath,
      [join(repo, 'bin', 'otea.mjs'), ...(as ? ['--as', as] : []), ...argv],
      {
        cwd: project,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    agents.add(child);
    const done = new Promise((ok) => child.once('exit', () => ok(out)));
    return { child, done, output: () => out };
  };
  // Ends every agent still running (a no-op for the ones that already exited).
  const stopAgents = () => {
    for (const child of agents)
      if (child.exitCode === null && child.signalCode === null) child.kill();
    agents.clear();
  };
  await otea(['init']);
  return {
    base,
    lang,
    project,
    otea,
    background,
    stopAgents,
    // Called once the boards exist: the server reads what is there.
    async serve() {
      const server = spawn(
        process.execPath,
        [join(here, 'throwaway-desk.mjs'), String(port), ...(lan ? [lan] : [])],
        { cwd: project, env, stdio: ['pipe', 'pipe', 'pipe'] },
      );
      let log = '';
      const up = await new Promise((ok, fail) => {
        const feed = (d) => {
          log += d;
          const m = log.match(/\{.*\}/);
          if (m) ok(JSON.parse(m[0]));
        };
        server.stdout.on('data', feed);
        server.stderr.on('data', feed);
        server.once('exit', () => fail(new Error(`server stopped: ${log}`)));
        setTimeout(() => fail(new Error(`server did not start: ${log}`)), 20000);
      });
      const id = JSON.parse(await otea(['projects', 'current', '--json'])).id;
      const origin = `http://127.0.0.1:${up.port}`;
      return {
        origin,
        id,
        token: up.token,
        port: up.port,
        link: `${origin}/auth?token=${up.token}&next=${encodeURIComponent(`/p/${id}/`)}`,
        page: (hash = '') => `${origin}/p/${id}/${hash}`,
        // the server ends when its input does
        stop: () => server.stdin.end(),
      };
    },
    // The server and the agents let go of the folder a moment after they are told to stop; what is left in
    // the temp folder is only a throwaway home, so a folder that stays is no failure.
    clean: async () => {
      stopAgents();
      await sleep(1200);
      try {
        rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 });
      } catch (e) {
        console.warn(`capture: ${base} was left in the temp folder (${e.code})`);
      }
    },
  };
}

// What the desk's page gives back of the parts the scenes play: the markup of each region, as the capture
// found it, with the tooltips' text left out (the scene has no hover to show them).
export async function readRegions(page, regions) {
  return page.evaluate((regions) => {
    const clean = (html) => html.replace(/\s*data-tip(-more)?="[^"]*"/g, '');
    const out = {};
    for (const [name, selector] of Object.entries(regions)) {
      const el = document.querySelector(selector);
      out[name] = el ? clean(el.innerHTML) : null;
    }
    return out;
  }, regions);
}

// A step is settled when what the desk animates has come to rest.
export async function settle(page) {
  await page
    .waitForFunction(() => document.getAnimations().length < 3, null, { timeout: 8000 })
    .catch(() => {});
  await sleep(700);
}

// What the page gives back of a desk or a phone that has a list (Te toca), as LaneList is given it (blocks) and
// as the scene writes the parts that change (markup). Runs in the page. It is the one the handoff capture reads
// (scripts/capture-handoff.mjs), with the dialog layer and the phone's bar added.
export function readDesk() {
  const $ = (s, r = document) => r.querySelector(s);
  const clean = (html) => html.replace(/\s*data-tip(-more)?="[^"]*"/g, '');
  const rowOf = (el) => {
    const lift = el.querySelector(':scope > .lift').cloneNode(true);
    lift.querySelector(':scope > .band')?.remove();
    lift.querySelector(':scope > svg.nd')?.remove();
    const known = new Set(['row', 'closed', 'dropped', 'sel', 'child', 'inert', 'ghost']);
    return {
      kind: 'row',
      key: el.dataset.k,
      lane: el.dataset.h,
      look: el.dataset.look,
      sec: el.dataset.sec,
      className: [...el.classList].filter((c) => !known.has(c)).join(' '),
      child: el.classList.contains('child'),
      selected: el.classList.contains('sel'),
      inert: el.classList.contains('inert'),
      content: clean(lift.innerHTML),
    };
  };
  const blocks = [...document.querySelectorAll('.lanes[data-list="toca"] > :not(svg.ink)')].map(
    (el) => {
      if (el.classList.contains('row')) return rowOf(el);
      if (el.classList.contains('sec')) {
        const gloss = el.querySelector(':scope > .gloss');
        const extra = [...el.children].filter((c) => !c.matches('h2, .n, .gloss, i.rl'));
        return {
          kind: 'sec',
          key: el.dataset.k,
          title: el.querySelector('h2').textContent,
          count: Number(el.querySelector('.nv').dataset.v),
          ...(gloss ? { gloss: gloss.textContent, glossTip: gloss.dataset.tip ?? '' } : {}),
          ...(extra.length ? { actionHtml: extra.map((c) => c.outerHTML).join('') } : {}),
        };
      }
      if (el.classList.contains('empty'))
        return {
          kind: 'empty',
          key: el.dataset.k,
          big: el.classList.contains('empty-big'),
          content: clean(el.innerHTML),
        };
      return {
        kind: 'other',
        key: el.dataset.k,
        className: el.className,
        content: clean(el.innerHTML),
      };
    },
  );
  const sheet = $('article.sheet');
  const view = $('main.main > .view');
  return {
    topbar: clean($('header.topbar .tb-end').innerHTML),
    navs: clean($('.rail .navs').innerHTML),
    head: clean($('section.listcol > header.head').innerHTML),
    blocks,
    narrow: view.classList.contains('narrow'),
    listw: document.documentElement.style.getPropertyValue('--listw'),
    sheet: sheet ? clean(sheet.innerHTML) : null,
    layer: clean($('#layer').innerHTML),
    tabbar: $('nav.tabbar') ? clean($('nav.tabbar').innerHTML) : null,
  };
}
