// The end-to-end proof of the person's rules (0.40): a real Otea server on a throwaway home, the real
// `otea` command as the assistant and a worker run it, and the real page in headless Chromium.
//
//   node scripts/measure/rules-run.mjs [captures folder] [--port N] [--no-build]
//
// What it does not prove: the model's judgement. The assistant's side (which sentence becomes a
// rule, which two texts clash, when to ask) is played by this script through the real commands, so it
// proves the plumbing: what Otea records, refuses, hands to each agent and shows the person.
//
// The server is `serve`'s own server over the throwaway home (site/scripts/throwaway-desk.mjs), not
// the command: `otea serve --no-open` is refused to a process that stands below an agent's harness,
// which is how this script is often run. It builds the page (ui/dist) first unless --no-build.
// The computer's own ~/.otea is never read or written. Exit 0 when every step is ok, else 1.
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const exec = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const argv = process.argv.slice(2);
const flagAt = argv.indexOf('--port');
const PORT = Number(flagAt >= 0 ? argv[flagAt + 1] : 0);
const BUILD = !argv.includes('--no-build');
const shots = argv.find((each, i) => !each.startsWith('--') && (flagAt < 0 || i !== flagAt + 1));
const SHOTS = shots ? resolve(shots) : undefined;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const ASSISTANT = 'asistente';
const WORKER = 'quill';
const BOARD = 'Tareas';
const FILE_LINE = 'El costo de envío se muestra siempre en euros.';

const base = mkdtempSync(join(tmpdir(), 'otea-rules-run-'));
const home = join(base, 'home');
const project = join(base, 'tienda');
mkdirSync(home);
mkdirSync(project);
const env = { ...process.env, OTEA_HOME: home, LC_ALL: 'es_ES.UTF-8', LANG: 'es_ES.UTF-8' };
for (const name of ['LC_MESSAGES', 'OTEA_AGENT']) delete env[name];
env.OTEA_NO_UPDATE_CHECK = '1';

// ── the command ──
const run = async (argv, as) => {
  const full = [join(repo, 'bin', 'otea.mjs'), ...(as ? ['--as', as] : []), ...argv];
  try {
    const { stdout, stderr } = await exec(process.execPath, full, {
      cwd: project,
      env,
      timeout: 60_000,
    });
    return { code: 0, out: stdout, err: stderr };
  } catch (e) {
    return { code: e.code ?? 1, out: e.stdout ?? '', err: e.stderr ?? e.message };
  }
};
const otea = async (argv, as) => {
  const done = await run(argv, as);
  if (done.code !== 0)
    throw new Error(`otea ${argv.join(' ')} failed (${done.code}): ${done.err || done.out}`);
  return done.out;
};
const json = async (argv, as) => JSON.parse(await otea([...argv, '--json'], as));
const rules = () => json(['rules']);
const comments = () => json(['rules', '--comments'], ASSISTANT);

// The assistant's wait until nothing more reaches it; what each returned.
const drain = async () => {
  const got = [];
  for (let i = 0; i < 8; i++) {
    const done = await run(['wait', '--assistant', '--timeout', '1s'], ASSISTANT);
    if (done.code === 13) return got;
    if (done.code !== 0) throw new Error(`wait --assistant: ${done.err || done.out}`);
    got.push(done.out);
  }
  throw new Error(`the assistant's wait never came to rest: ${got.at(-1)}`);
};

// ── the checks ──
let failed = 0;
const step = async (name, body) => {
  try {
    const note = await body();
    console.log(`ok    ${name}${note ? ` (${note})` : ''}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL  ${name}: ${String(e.message ?? e).slice(0, 700)}`);
    for (const [on, page] of [
      ['', desk],
      ['-phone', phone],
    ])
      if (page) await shot(page, `fail-${name.split(' ')[0]}${on}`).catch(() => {});
  }
};
const must = (value, why) => {
  if (!value) throw new Error(why);
};
const same = (got, want, what) =>
  must(
    JSON.stringify(got) === JSON.stringify(want),
    `${what}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`,
  );
const until = async (what, probe, ms = 12_000) => {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try {
      const got = await probe();
      if (got) return got;
    } catch (e) {
      last = e;
    }
    if (Date.now() > end) throw new Error(`timed out: ${what}${last ? ` (${last.message})` : ''}`);
    await sleep(150);
  }
};

let server;
let browser;
let desk;
let phone;
let signIn;
let origin;
let id;
let token;

const hashes = { rules: '#/rules', talk: '#/hablar', toca: '#/' };
const go = async (page, hash) => {
  await page.goto(`${origin}/p/${id}/${hash}`);
};
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
// The signed-in page's own requests, for what has no control worth driving ten times.
const api = (path, body, page = desk) =>
  page.evaluate(
    async ([url, body]) => {
      const res = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    [`/p/${id}/api${path}`, body],
  );
const sent = async (path, body) => {
  const done = await api(path, body);
  must(done.status < 300, `${path}: ${done.status} ${JSON.stringify(done.body)}`);
  return done.body;
};

const say = async (text) => {
  await go(desk, hashes.talk);
  const box = desk.locator('.hb-composer textarea');
  await box.fill(text);
  await box.press('Enter');
  return until(`the message «${text}» is kept`, async () => {
    const { messages } = (await api('/conversation')).body;
    return messages.filter((m) => m.author === 'person' && m.text === text).at(-1)?.id;
  });
};

// The rules page: its two lists, by their heading.
const listOf = (title) =>
  desk.locator('.rules-page section').filter({ has: desk.getByRole('heading', { name: title }) });
const GENERAL = 'En todos tus proyectos';
const PROJECT = 'En este proyecto';
const addOnPage = async (list, text, topics) => {
  await go(desk, hashes.rules);
  const section = listOf(list);
  await section.getByRole('button', { name: 'Agregar una regla' }).click();
  await section.locator('textarea.rl-input').fill(text);
  if (topics) {
    await section.getByText('Según el tema', { exact: true }).click();
    await section.locator('.rl-topics textarea').fill(topics);
  }
  await section.getByRole('button', { name: 'Guardar' }).click();
  await section.locator('.rl-rule', { hasText: text }).waitFor();
};
const menuOnPage = async (text, item) => {
  await go(desk, hashes.rules);
  await desk.locator('.rl-rule', { hasText: text }).locator('.rl-more').click();
  await desk.getByRole('menuitem', { name: item }).click();
};
const row = (text) => desk.locator('.rl-rule', { hasText: text });

// ── the clash cards ──
const openClashes = async () => (await api('/rules/review')).body.open;
const askingOfAssistant = async () =>
  (await json(['pending'])).entries?.filter((e) => e.kind === 'assistant').length;
const badge = async () => {
  const text = await desk
    .locator('.rail .nrow', { has: desk.locator('.lb', { hasText: /^Te toca$/ }) })
    .locator('.badge')
    .first()
    .textContent();
  return Number(text);
};
const cards = (page) => page.locator('fieldset.hb-ask').filter({ has: page.locator('.hb-opt') });
// The review handed to the assistant and answered with one clash.
const report = async (clash) => {
  await otea(['rules', 'review'], ASSISTANT);
  await otea(['rules', 'review', '--clash', clash], ASSISTANT);
};
const refOf = async (list, text) => (await rules())[list].find((r) => r.text === text)?.ref;

async function main() {
  if (BUILD)
    await exec(
      process.execPath,
      [join(repo, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', 'ui'],
      {
        cwd: repo,
        timeout: 300_000,
      },
    );
  writeFileSync(join(project, 'AGENTS.md'), `# Tienda\n\n- ${FILE_LINE}\n`);
  await otea(['init']);
  await otea(['board', 'add', BOARD, '--template', 'tasks']);
  for (const [name, role] of [
    [ASSISTANT, ['--role', 'assistant']],
    [WORKER, []],
  ])
    await otea(
      [
        'profile',
        ...role,
        '--model',
        'claude-opus-5-5',
        '--effort',
        'high',
        '--harness',
        'claude-code',
      ],
      name,
    );

  server = spawn(
    process.execPath,
    [join(repo, 'site', 'scripts', 'throwaway-desk.mjs'), String(PORT)],
    { cwd: project, env, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let log = '';
  const up = await new Promise((ok, fail) => {
    const feed = (d) => {
      log += d;
      const found = log.match(/\{.*\}/);
      if (found) ok(JSON.parse(found[0]));
    };
    server.stdout.on('data', feed);
    server.stderr.on('data', feed);
    server.once('exit', () => fail(new Error(`server stopped: ${log}`)));
    setTimeout(() => fail(new Error(`server did not start: ${log}`)), 30_000).unref();
  });
  token = up.token;
  origin = `http://127.0.0.1:${up.port}`;
  id = (await json(['projects', 'current'])).id;

  browser = await chromium.launch({ headless: true });
  signIn = async (viewport) => {
    const context = await browser.newContext({
      viewport,
      locale: 'es-ES',
      reducedMotion: 'reduce',
      ...(viewport.width < 700 ? { isMobile: true, hasTouch: true } : {}),
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    await page.goto(`${origin}/auth?token=${token}&next=${encodeURIComponent(`/p/${id}/`)}`);
    return page;
  };
  desk = await signIn({ width: 1366, height: 900 });

  // ── 1 ──
  const RULE = 'Muéstrame capturas de lo que cambia';
  await step(
    '1 a rule the person says: added by the assistant, told with Deshacer, undone, added again',
    async () => {
      const first = await say('siempre muéstrame capturas de lo que cambia');
      const got = await drain();
      must(
        got.join('\n').includes('siempre muéstrame'),
        `the wait did not bring the message: ${got}`,
      );
      await otea(
        ['rules', 'add', RULE, '--from', `m${first}`, '--reply-to', `${first}`],
        ASSISTANT,
      );
      same(
        (await rules()).project.map((r) => r.text),
        [RULE],
        'project list after adding',
      );
      same((await rules()).general, [], 'general list after adding');
      await go(desk, hashes.talk);
      const line = desk.locator('.rl-note-line').filter({ hasText: 'Ver las reglas' });
      await desk.getByText(`«${RULE}»`).first().waitFor();
      await line.getByRole('button', { name: 'Deshacer' }).waitFor();
      await shot(desk, '1-added');
      await line.getByRole('button', { name: 'Deshacer' }).click();
      await until('Deshacer removes it', async () => (await rules()).project.length === 0);
      await desk.getByText('Deshecha: ya no está en tus reglas.').waitFor();
      const refused = await run(['rules', 'add', RULE, '--from', `m${first}`], ASSISTANT);
      must(
        refused.code !== 0 && /removed or refused/.test(refused.err),
        `added again from the words undone: ${refused.out}${refused.err}`,
      );
      const again = await say('sí, muéstrame siempre capturas de lo que cambia');
      await drain();
      await otea(
        ['rules', 'add', RULE, '--from', `m${again}`, '--reply-to', `${again}`],
        ASSISTANT,
      );
      same(
        (await rules()).project.map((r) => r.text),
        [RULE],
        'project list after adding again',
      );
    },
  );

  // ── 2 ──
  const GENERAL_RULE = 'Responde en español neutro';
  await step(
    '2 the assistant cannot write the general list; the person can, on the page',
    async () => {
      const flag = await run(
        ['rules', 'add', GENERAL_RULE, '--general', '--from', 'm1'],
        ASSISTANT,
      );
      must(flag.code !== 0, `rules add --general was taken: ${flag.out}`);
      // With no sign-in of the person's, the page's own route.
      const res = await fetch(`${origin}/p/${id}/api/rules`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ list: 'general', text: GENERAL_RULE }),
      });
      must(res.status === 401 || res.status === 403, `an unsigned write answered ${res.status}`);
      same((await rules()).general, [], 'general list before the person writes');
      await addOnPage(GENERAL, GENERAL_RULE);
      const [rule] = (await rules()).general;
      must(rule?.added.by.kind === 'person', `added by ${JSON.stringify(rule?.added)}`);
      await shot(desk, '2-lists');
    },
  );

  // ── 3 ──
  const API_RULE = 'Las respuestas de la API van en JSON';
  const TASK = 'Cambiar la pantalla de envíos';
  let item;
  await step(
    "3 a worker's next prints the project and general rules; the API one is shown apart",
    async () => {
      await addOnPage(PROJECT, API_RULE, 'API');
      item = (
        await json(
          [
            'create',
            '--collection',
            BOARD,
            '--title',
            TASK,
            '--field',
            'Qué hay que hacer=Mostrar el plazo',
          ],
          ASSISTANT,
        )
      ).id;
      const text = await otea(['next', '--collection', BOARD, '--claim'], WORKER);
      must(text.includes(RULE), `the project rule is not there:\n${text}`);
      must(text.includes(GENERAL_RULE), `the general rule is not there:\n${text}`);
      // A topic rule the task's words do not reach is shown apart, for the agent to judge.
      const [said, maybe] = text.split('Only if your task touches it:');
      must(
        maybe?.includes(API_RULE) && !said.includes(API_RULE),
        `the API rule is not apart:\n${text}`,
      );
      must((await otea(['rules', '--all'], WORKER)).includes(API_RULE), 'rules --all hides it');
      return maybe.trim().split('\n')[0];
    },
  );

  // ── 4 ──
  const EDITED = 'Muéstrame capturas en claro y en oscuro';
  await step(
    '4 edit, move both ways and delete on the page; who and when; the next next says it',
    async () => {
      await menuOnPage(RULE, 'Editar');
      await desk.locator('textarea.rl-input').fill(EDITED);
      await desk.getByRole('button', { name: 'Guardar' }).click();
      await row(EDITED).waitFor();
      const meta = await row(EDITED).locator('.rl-meta').textContent();
      must(
        /La agregó tu asistente, hoy/.test(meta) && /El texto es tuyo desde hoy/.test(meta),
        meta,
      );
      const [edited] = (await rules()).project.filter((r) => r.text === EDITED);
      must(edited.changed?.by.kind === 'person', `changed by ${JSON.stringify(edited.changed)}`);
      await menuOnPage(EDITED, 'Pasar a todos mis proyectos');
      await listOf(GENERAL).locator('.rl-rule', { hasText: EDITED }).waitFor();
      same(
        (await rules()).project.map((r) => r.text),
        [API_RULE],
        'project after moving out',
      );
      await menuOnPage(GENERAL_RULE, 'Pasar a este proyecto');
      await listOf(PROJECT).locator('.rl-rule', { hasText: GENERAL_RULE }).waitFor();
      same(
        (await rules()).general.map((r) => r.text),
        [EDITED],
        'general after moving in',
      );
      await shot(desk, '4-moved');
      await menuOnPage(API_RULE, 'Borrar');
      await until('the deleted rule is gone', async () => (await row(API_RULE).count()) === 0);
      same(
        (await rules()).project.map((r) => r.text),
        [GENERAL_RULE],
        'project after deleting',
      );
      const text = await otea(['next', '--collection', BOARD, '--claim'], WORKER);
      must(
        text.includes(EDITED) && !text.includes(RULE),
        `next does not tell the change:\n${text}`,
      );
      must(!text.includes('otea rules --all'), `next still counts a rule left out:\n${text}`);
    },
  );

  // ── 5 ──
  await step(
    '5 ten comments are in the log with their links, and wake the review once',
    async () => {
      const BATCH = 10;
      const handoff = (which) =>
        otea(
          ['handoff', which, '--field', 'Qué hice=Hecho', '--note', 'Listo para revisar'],
          WORKER,
        );
      const claim = () => otea(['next', '--collection', BOARD, '--claim'], WORKER);
      // The first comment is made with the page's own controls.
      await handoff(item);
      await go(desk, hashes.toca);
      await desk.locator('.lanes[data-list="toca"] .row .tt', { hasText: TASK }).first().click();
      await desk.locator('article.sheet button', { hasText: /^Devolver…$/ }).click();
      await desk.locator('article.sheet textarea').first().fill('El plazo va en días hábiles');
      await desk.locator('article.sheet button', { hasText: /^Devolver$/ }).click();
      await until('the send-back is in the log', async () => (await comments()).length >= 1);
      const other = (
        await json(
          [
            'create',
            '--collection',
            BOARD,
            '--title',
            'Ordenar el pie de página',
            '--field',
            'Qué hay que hacer=Ordenar',
          ],
          ASSISTANT,
        )
      ).id;
      // An approval with words, on the second item.
      await claim();
      await handoff(item);
      await claim();
      await handoff(other);
      await sent(`/items/${other}/move`, { to: 'done', reason: 'Bien así: sin colores nuevos' });
      // The rest, as notes and one more send-back on the first item, through the same routes.
      await sent(`/items/${item}/send-back`, {
        round: 2,
        notes: [{ text: 'El botón va a la derecha' }],
        verdicts: [],
      });
      await claim();
      for (let n = (await comments()).length; n < BATCH - 1; n++)
        await sent(`/items/${item}/notes`, { text: `Otra cosa para la pantalla, número ${n + 1}` });
      const before = await comments();
      same(before.length, BATCH - 1, 'comments before the last one');
      const early = (await drain()).filter((out) => /new comments? on tasks/.test(out));
      same(early.length, 0, `review wakes with ${BATCH - 1} comments`);
      await sent(`/items/${item}/notes`, { text: 'Los precios llevan dos decimales' });
      const all = await comments();
      same(all.length, BATCH, 'comments');
      const woken = (await drain()).filter((out) => /new comments? on tasks/.test(out));
      same(woken.length, 1, 'review wakes at the tenth comment');
      must(
        all.every((c) => woken[0].includes(`${c.ref} ·`)),
        `a comment is missing:\n${woken[0]}`,
      );
      // The log on the page: each row links its item.
      await go(desk, hashes.rules);
      const said = desk.locator('.rl-said');
      await said.first().waitFor();
      await desk.getByRole('button', { name: /^Ver \d+ más/ }).click();
      same(await said.count(), BATCH, 'rows of the log on the page');
      await shot(desk, '5-log');
      for (const [text, want] of [
        ['El plazo va en días hábiles', item],
        ['Bien así: sin colores nuevos', other],
      ]) {
        await go(desk, hashes.rules);
        await said.first().waitFor();
        // The log may still be open from the last look.
        const more = desk.getByRole('button', { name: /^Ver \d+ más/ });
        if (await more.count()) await more.click();
        await said.filter({ hasText: text }).locator('a').first().click();
        await until(`the link of «${text}» opens ${want}`, async () =>
          desk.url().endsWith(`#${want}`),
        );
        await desk.locator('article.sheet', { hasText: want }).waitFor();
      }
      await otea(['rules', 'settle', '--task', all.map((c) => c.ref).join(',')], ASSISTANT);
      same(
        (await drain()).filter((out) => /new comments? on tasks/.test(out)).length,
        0,
        'wakes after',
      );
    },
  );

  // ── 6 ──
  const WITH = 'Los precios se muestran con impuestos';
  const WITHOUT = 'Los precios se muestran sin impuestos';
  const DOLLARS = 'El costo de envío se muestra en dólares';
  await step(
    '6a two rules that clash: one card, counting one, in Te toca and the conversation; tap, undo, tap',
    async () => {
      await addOnPage(GENERAL, WITHOUT);
      await addOnPage(PROJECT, WITH);
      await drain();
      await go(desk, hashes.toca);
      await desk.locator('.lanes[data-list="toca"] .row').first().waitFor();
      const before = { badge: await badge(), asking: (await askingOfAssistant()) ?? 0 };
      await report(`${await refOf('general', WITHOUT)} || ${await refOf('project', WITH)}`);
      same((await openClashes()).length, 1, 'open clashes');
      await until('Te toca counts one more', async () => (await badge()) === before.badge + 1);
      same(await askingOfAssistant(), before.asking + 1, 'pending entries of the assistant');
      // A project's Te toca says the question in a row that opens the conversation on its card.
      const asked = desk
        .locator('.lanes[data-list="toca"] .row')
        .filter({ hasText: 'Dos textos se contradicen' });
      await until('one row in Te toca', async () => (await asked.count()) === 1);
      await shot(desk, '6a-toca');
      await asked.locator('.tt').click();
      await until('one card in the conversation', async () => (await cards(desk).count()) === 1);
      await shot(desk, '6a-talk');
      await cards(desk).getByRole('button', { name: 'Quedarme con la del proyecto' }).click();
      await until('the general rule is removed', async () =>
        (await rules()).general.every((r) => r.text !== WITHOUT),
      );
      await until('the card closes', async () => (await openClashes()).length === 0);
      await until('Te toca counts it no more', async () => (await badge()) === before.badge);
      await desk.locator('.toast button', { hasText: 'Deshacer' }).first().click();
      await until('Deshacer puts the rule back', async () =>
        (await rules()).general.some((r) => r.text === WITHOUT),
      );
      await until('the card waits again', async () => (await openClashes()).length === 1);
      await go(desk, hashes.talk);
      await cards(desk).getByRole('button', { name: 'Quedarme con la del proyecto' }).click();
      await until('tapped again in the conversation', async () =>
        (await rules()).general.every((r) => r.text !== WITHOUT),
      );
      await until('the card is closed', async () => (await openClashes()).length === 0);
    },
  );

  await step(
    '6b a rule against a line of AGENTS.md, at 390 px: the line without its bullet, one card, tap',
    async () => {
      await addOnPage(PROJECT, DOLLARS);
      await report(`${await refOf('project', DOLLARS)} || AGENTS.md: siempre en euros`);
      const open = await openClashes();
      same(open.length, 1, 'open clashes');
      same(
        open[0].sides.map((s) => s.text),
        [DOLLARS, FILE_LINE],
        'the two texts of the card',
      );
      phone = await signIn({ width: 390, height: 844 });
      await go(phone, hashes.talk);
      await until('one card on the phone width', async () => (await cards(phone).count()) === 1);
      await phone.getByText(`«${FILE_LINE}»`).first().waitFor();
      same(await phone.getByText(`«- ${FILE_LINE}»`).count(), 0, 'the line with its bullet');
      await cards(phone).scrollIntoViewIfNeeded();
      await shot(phone, '6b-390');
      const wide = await phone.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      must(wide <= 0, `the page is ${wide} px wider than the phone`);
      await cards(phone).getByRole('button', { name: 'Quedarme con mi regla' }).click();
      await until('the card is closed', async () => (await openClashes()).length === 0);
      must((await refOf('project', DOLLARS)) !== undefined, 'the rule that holds was removed');
      const made = (await json(['list'])).find((each) => each.title.includes('AGENTS.md'));
      must(made, 'no task asks for the file to change');
      await shot(phone, '6b-390-tapped');
      return `${made.id} asks for the file`;
    },
  );

  await step(
    '6c a tap after the file changed is refused in plain words, and changes nothing',
    async () => {
      const CASH = 'El costo de envío se muestra en pesos';
      await addOnPage(PROJECT, CASH);
      await report(`${await refOf('project', CASH)} || AGENTS.md: siempre en euros`);
      await go(desk, hashes.talk);
      await cards(desk).first().waitFor();
      writeFileSync(
        join(project, 'AGENTS.md'),
        '# Tienda\n\n- El costo de envío va en la moneda local.\n',
      );
      await cards(desk).getByRole('button', { name: 'Quedarme con lo del archivo' }).click();
      const told = await desk
        .getByText(/No se cambió nada/)
        .first()
        .textContent();
      // The toast that was there fades out first.
      await sleep(1000);
      await shot(desk, '6c-refused');
      must((await refOf('project', CASH)) !== undefined, 'the rule was removed anyway');
      must(!/esa regla cambió/.test(told), `it blames a rule when the file changed: ${told}`);
      return told;
    },
  );

  await step(
    '7 «Ver las reglas» opens the tab beside the conversation with the rule lit; it adds to the list in view; Back returns; at 390 px it is a third tab',
    async () => {
      const TAB_RULE = 'Los correos salen una sola vez';
      const ADDED = 'Responde en pocas líneas';
      const said = await say('los correos salen siempre una sola vez');
      await drain();
      await otea(
        ['rules', 'add', TAB_RULE, '--from', `m${said}`, '--reply-to', `${said}`],
        ASSISTANT,
      );
      await go(desk, hashes.talk);
      const line = desk.locator('.hb-row', { hasText: TAB_RULE }).getByRole('link', {
        name: 'Ver las reglas',
      });
      await line.last().click();
      const panel = desk.locator('.hb-side .rl-panel');
      await panel.locator('.rl-rule[data-lit]', { hasText: TAB_RULE }).waitFor();
      await shot(desk, '7-lit');
      must(/#\/hablar\/rules\/p\d+$/.test(desk.url()), `the address: ${desk.url()}`);
      must(await desk.locator('.hb-composer textarea').isVisible(), 'the conversation left');
      await panel.getByRole('radio', { name: 'Generales' }).click();
      await panel.getByRole('button', { name: 'Agregar una regla' }).click();
      await panel.locator('textarea.rl-input').fill(ADDED);
      await panel.getByRole('button', { name: 'Guardar' }).click();
      await panel.locator('.rl-rule', { hasText: ADDED }).waitFor();
      must((await refOf('general', ADDED)) !== undefined, 'not added to the general list');
      await desk.goBack();
      await until('Back returns to the conversation', async () => /#\/hablar$/.test(desk.url()));
      phone ??= await signIn({ width: 390, height: 844 });
      await go(phone, '#/hablar');
      await phone.getByRole('tab', { name: 'Reglas' }).filter({ visible: true }).click();
      await phone.locator('.rl-panel .rl-rule', { hasText: TAB_RULE }).waitFor();
      await shot(phone, '7-390');
      return 'tab, lit rule, general list, Back and the 390 px tab';
    },
  );
}

const started = Date.now();
try {
  await main();
} catch (e) {
  failed += 1;
  console.log(`FAIL  setup: ${e.stack ?? e}`);
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.stdin.end();
    await Promise.race([new Promise((ok) => server.once('exit', ok)), sleep(4000)]);
    if (server.exitCode === null) process.kill(server.pid);
  }
  await sleep(500);
  try {
    rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 });
  } catch (e) {
    console.warn(`rules-run: ${base} was left in the temp folder (${e.code})`);
  }
}
console.log(
  `${failed === 0 ? 'rules-run ok' : `rules-run FAILED: ${failed} step(s)`} in ${Math.round((Date.now() - started) / 1000)} s`,
);
process.exit(failed === 0 ? 0 : 1);
