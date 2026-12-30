// Every view and state of the desk and the phone, over a real server on throwaway homes, at many
// window widths, looking for texts that are cut, cut to a stub, overlapped, squeezed or out of the
// window (cut-text-scan.mjs says how each is measured).
//
//   npm run build:ui
//   node scripts/toast-check/cut-text-check.mjs                    every part, two at a time
//   node scripts/toast-check/cut-text-check.mjs --part toca-es     one part
//   node scripts/toast-check/cut-text-check.mjs --list             the parts
//   node scripts/toast-check/cut-text-check.mjs --part seed-es     seed a language and keep it
//   node scripts/toast-check/cut-text-check.mjs --clean            remove what was seeded
//   [--out <dir>]     where <part>.json and the captures go (default: .local/cut-texts)
//   [--light] [--capture]    the light theme; a capture of every view at every width
//   [--widths 1024,1920] [--only <state names, a final * for the rest>] [--shots 30] [--jobs 2]
//
// The projects (long and short names, every state of an item) are seeded once per language in the
// system's temp folder, never ~/.otea (about three minutes: every step is a real `otea` command); each
// part serves them with its own server and browser and stops both when it ends. One line per part;
// exit code 1 when something was found or a state could not be reached.
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { setPriority } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { repo, sleep, startStory } from '../../site/scripts/capture-lib.mjs';
import { scan } from './cut-text-scan.mjs';
import { startVite } from './serve.mjs';

const SEEN_BUT_TOCA =
  'start,talk,language,agents,board,task,review,paperwork,round2,quiet,waiting,nofit,tray,space,editor-route,editor-card,editor-reads,editor,lanes,direct,turns,meter,report,progress';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const OUT = resolve(arg('out', join(repo, '.local', 'cut-texts')));
const WIDTHS = arg('widths', '1024,1280,1440,1600,1920,2560').split(',').map(Number);
const PHONE_WIDTHS = [360, 390];
const ONLY = arg('only')?.split(',');
const wanted = (name) =>
  !ONLY || ONLY.some((o) => (o.endsWith('*') ? name.startsWith(o.slice(0, -1)) : name === o));
const SHOTS = Number(arg('shots', '30'));
const GROUPS = ['toca', 'board', 'item', 'wide', 'review', 'talk', 'chrome', 'setup', 'phone'];
const PARTS = GROUPS.flatMap((g) => ['es', 'en'].map((l) => `${g}-${l}`));

const W = {
  es: {
    project: 'web-de-la-tienda-artesanal',
    board: 'Cambios de la tienda en línea',
    short: 'Errores',
    content: 'Contenido para las redes sociales',
    worker: 'claude-asis-cambios',
    boss: 'asistente',
    want: 'Qué hay que hacer',
    did: 'Qué hice',
    title: [
      'Mostrar el costo total de envío antes de que la persona cargue los datos de su tarjeta hoy',
      'Arreglar el correo de confirmación de compra que le llega duplicado a quienes pagan en cuotas',
      'Elegir cómo mostrar los productos agotados en la portada y en los resultados de la búsqueda',
      'Reescribir la página de devoluciones para que se entienda el plazo y quién paga cada envío',
      'Agregar el plazo de entrega estimado en la ficha de cada producto según la provincia elegida',
      'Ordenar los medios de pago según lo que más usan las personas que compran desde el teléfono',
      'Actualizar las fotos de la colección de otoño sin que la portada tarde más en aparecer hoy',
    ],
    shortTitle: 'Ordenar pagos',
    question:
      '¿Los productos sin existencias se ocultan de la portada o se muestran al final con un aviso de que vuelven pronto y un botón para avisarme?',
    options: [
      'Ocultarlos de la portada y del buscador',
      'Mostrarlos al final con el aviso de vuelta',
      'Preguntarme producto por producto',
    ],
    note: 'Listo: el costo de envío se ve en el carrito y antes del pago, probado con tres provincias distintas.',
    back: 'El costo tiene que verse también en el teléfono, antes del botón de pagar y sin abrir nada.',
    say: 'Necesito que la tienda muestre el costo de envío antes de pagar y que el correo no llegue duplicado.',
    reply:
      'Armé dos tareas en Cambios de la tienda en línea y claude-asis-cambios ya puede tomarlas.',
    ask: '¿Quieres que el aviso de costo de envío salga también en la portada, o solo en el carrito?',
    askOptions: ['Solo en el carrito y antes del pago', 'También en la portada de la tienda'],
    topic: 'Costos de envío y medios de pago de la tienda',
    jot: 'Revisar con la contadora si las facturas de envíos al exterior llevan otro impuesto distinto.',
    other: 'tienda',
    otherBoard: 'Tareas',
    draft: 'Reclamos de quienes compran por mayor',
    rules: {
      long: 'El costo de envío y el plazo de entrega se muestran antes de pedir los datos de la tarjeta, también cuando la compra es por mayor o sale del país, y el correo de confirmación los repite enteros.',
      longWords: [
        'envíos al exterior',
        'ventas por mayor',
        'correos de confirmación',
        'medios de pago',
        'facturación',
      ],
      general: 'Si cambias algo que se ve, muéstrame capturas en escritorio y en teléfono.',
      topics: 'No agregues dependencias nuevas sin preguntarme antes.',
      words: ['dependencias', 'paquetes'],
      board: 'El costo de envío se prueba con tres provincias distintas antes de entregarlo.',
      added: 'El costo de envío se muestra antes de pedir los datos de la tarjeta.',
      proposed: 'El costo se ve en el teléfono sin abrir nada.',
      file: 'El costo de envío se prueba con una sola provincia antes de entregarlo.',
    },
  },
  en: {
    project: 'web-de-la-tienda-artesanal',
    board: 'Changes to the online shop pages',
    short: 'Bugs',
    content: 'Content for the social networks',
    worker: 'claude-asis-cambios',
    boss: 'assistant',
    want: 'What to do',
    did: 'What I did',
    title: [
      'Show the total shipping cost before the person types in the details of their payment card',
      'Fix the purchase confirmation email that arrives twice for people who pay in installments',
      'Choose how to show the sold out products on the front page and in the results of a search',
      'Rewrite the returns page so the time allowed and who pays for each shipment are both clear',
      'Add the estimated delivery time to every product page according to the chosen province now',
      'Order the payment methods by what people who buy from their phone actually use the most now',
      'Update the pictures of the autumn collection without making the front page any slower today',
    ],
    shortTitle: 'Order payments',
    question:
      'Should sold out products be hidden from the front page, or shown at the end with a note saying they return soon and a button to tell me?',
    options: [
      'Hide them from the front page and search',
      'Show them at the end with the note',
      'Ask me product by product',
    ],
    note: 'Done: the shipping cost shows in the cart and before payment, tried with three different provinces.',
    back: 'The cost must also show on the phone, before the pay button and without opening anything.',
    say: 'I need the shop to show the shipping cost before paying and the email not to arrive twice.',
    reply:
      'I made two tasks on Changes to the online shop pages and claude-asis-cambios can take them.',
    ask: 'Do you want the shipping cost notice on the front page too, or only in the cart?',
    askOptions: ['Only in the cart and before payment', 'On the front page of the shop too'],
    topic: 'Shipping costs and payment methods of the shop',
    jot: 'Check with the accountant whether the invoices for shipments abroad carry a different tax.',
    other: 'shop',
    otherBoard: 'Tasks',
    draft: 'Complaints of the people who buy wholesale',
    rules: {
      long: 'The shipping cost and the delivery time show before the card details are asked for, also for bulk orders and orders that leave the country, and the confirmation email repeats both of them whole.',
      longWords: [
        'orders that leave the country',
        'bulk orders',
        'confirmation emails',
        'payment methods',
        'invoicing',
      ],
      general: 'If you change something visible, show me screenshots on desktop and phone.',
      topics: 'Do not add new dependencies without asking me first.',
      words: ['dependencies', 'packages'],
      board: 'Try the shipping cost with three different provinces before you hand it in.',
      added: 'The shipping cost shows before the card details are asked for.',
      proposed: 'The cost shows on the phone without opening anything.',
      file: 'Try the shipping cost with a single province before you hand it in.',
    },
  },
};

// What the scan finds and is meant, each with its reason: the kinds, the element, and where.
const MEANT = [
  {
    kinds: /^(scrolls-sideways|out-of-window)$/,
    sel: /fieldset\.p-rseg>/,
    why: 'the rounds of a phone item are a strip that scrolls sideways past the screen',
  },
  {
    // Only against the header: two message blocks over each other are still found.
    kinds: /^overlap$/,
    // (the header holds the «Te toca» strip too: a path starting at div.hb-top is inside it).
    with: /header\.head>div\.hb-title|section\.hb-main>div\.hb-top|(^|\()div\.hb-top>/,
    where: /^phone-talk@/,
    why: "the thread's messages scroll under the phone assistant's sticky header",
  },
  {
    // Seen only once the seed is some 35 minutes old, when its assistant reads offline.
    kinds: /^overlap$/,
    with: /(section\.hb-away|div\.hb-away-head)>/,
    where: /^phone-(talk|topic)@/,
    why: "the thread and a topic's title scroll under the opaque line that says the assistant is offline",
  },
  {
    kinds: /^early-wrap$/,
    sel: /div\.md\.brief-md>/,
    why: 'the brief is a document: its lines keep a readable measure (72ch)',
  },
  {
    kinds: /^stub$/,
    sel: /div\.row(\.closed)?\.trow>.*span\.tt/,
    where: /-item[^@]*@1024f$/,
    why: 'a table in a 360 px pane: two lines of the title, the whole in its tooltip',
  },
  {
    kinds: /^early-cut$/,
    sel: /button\.hb-re$/,
    why: 'the message a reply answers is quoted as a preview, cut by its characters',
  },
  {
    kinds: /^stub$/,
    sel: /button\.tm-row>span\.tm-l2$/,
    why: "a topic's last message is a two-line preview: the whole in its tooltip and in the thread",
  },
];
const meant = (f, where) =>
  MEANT.some(
    (m) =>
      m.kinds.test(f.kind) &&
      (!m.sel || m.sel.test(f.sel)) &&
      // An overlap names two elements, the second in its detail: either one may be the header.
      (!m.with || m.with.test(f.sel) || m.with.test(f.detail)) &&
      (!m.where || m.where.test(where)),
  );

// ── the project ──
const diff = (
  label,
) => `diff --git a/src/checkout/shipping-cost-summary.tsx b/src/checkout/shipping-cost-summary.tsx
index 5c1d9e2..a04f7b3 100644
--- a/src/checkout/shipping-cost-summary.tsx
+++ b/src/checkout/shipping-cost-summary.tsx
@@ -8,6 +8,7 @@ export function ShippingCostSummary() {
   return (
     <section className="summary">
       <h2>{t('checkout.summary')}</h2>
+      <p className="cost">${label}</p>
       <Totals />
     </section>
   );
`;

const seedRules = (story, what) =>
  promisify(execFile)(
    process.execPath,
    [join(repo, 'scripts', 'toast-check', 'seed-rules.mjs'), story.project, JSON.stringify(what)],
    { env: { ...process.env, OTEA_HOME: join(story.base, 'home') } },
  );

async function seed(story, lang, png) {
  const s = W[lang];
  const { otea } = story;
  const L = s.board;
  for (const [name, template] of [
    [L, 'tasks'],
    [s.short, 'bug-reports'],
    [s.content, 'content'],
  ])
    await otea(['board', 'add', name, '--template', template]);
  const profile = [
    'profile',
    '--model',
    'claude-opus-5-5',
    '--effort',
    'high',
    '--harness',
    'claude-code',
  ];
  await otea([...profile, '--role', 'assistant'], s.boss);
  await otea(profile, s.worker);
  await otea(profile, 'lira');
  // The rules stand before any item is claimed: each agent's item says which it was given.
  await seedRules(story, {
    mine: [
      { list: 'general', text: s.rules.general },
      { list: 'general', text: s.rules.topics, where: { topics: s.rules.words } },
      { list: 'project', text: s.rules.board, where: { boards: [L] } },
      { list: 'project', text: s.rules.long, where: { topics: s.rules.longWords } },
    ],
  });
  const make = async (board, title, fields = [`${s.want}=${s.say}`]) => {
    const out = await otea(
      ['create', '--collection', board, '--title', title, ...fields.flatMap((f) => ['--field', f])],
      s.boss,
    );
    const id = /\b[A-Z][A-Z0-9]{1,5}-\d+\b/.exec(out)?.[0];
    if (!id) throw new Error(`no id in: ${out}`);
    return id;
  };
  const files = join(story.project, '.otea', 'tmp', 'files');
  mkdirSync(files, { recursive: true });
  const file = (name, body) => {
    writeFileSync(join(files, name), body);
    return join(files, name);
  };
  const deliver = async (id, n) => {
    await otea(['claim', id], s.worker);
    const files = [
      file(`resumen-del-costo-de-envio-${n}.diff`, diff(`${s.note} ${n}`)),
      file('captura-del-carrito-en-el-telefono.png', png),
      file(`pruebas-${n}.log`, `$ npm test\n${'checkout shipping cost ok\n'.repeat(8)}${n}\n`),
    ];
    await otea(
      [
        'handoff',
        id,
        '--note',
        s.note,
        '--field',
        `${s.did}=${s.note}`,
        // Every round after the first answers the note the person sent it back with.
        ...(n > 1 ? ['--reply', `${n - 1}=ok`] : []),
        ...files.flatMap((f) => ['--attach', f]),
      ],
      s.worker,
    );
  };
  const ids = {};
  for (const [i, key] of [
    'review',
    'rounds',
    'question',
    'done',
    'waiting',
    'working',
    'stuck',
  ].entries())
    ids[key] = await make(L, s.title[i]);
  ids.short = await make(s.short, s.shortTitle, []).catch(() => make(L, s.shortTitle));
  // Taken with `next`, which is what gives an agent the rules: the first item made, the one reviewed.
  const taken = await otea(['next', '--claim', '--collection', L], s.worker);
  if (!taken.includes(ids.review)) throw new Error(`next did not take ${ids.review}: ${taken}`);
  await otea(['claim', ids.stuck], s.worker);
  // Its lease ran out two hours ago, as of an agent that went quiet: written in the throwaway
  // project's own database, the one way to have it without waiting.
  const data = join(story.base, 'home', 'data');
  let aged = 0;
  for (const rel of readdirSync(data, { recursive: true }))
    if (rel.endsWith('.db')) {
      const db = new DatabaseSync(join(data, rel));
      try {
        aged += db
          .prepare('UPDATE items SET lease_expires_at = ? WHERE id = ?')
          .run(new Date(Date.now() - 7200000).toISOString(), ids.stuck).changes;
      } catch {
        // a database without items
      }
      db.close();
    }
  if (!aged) throw new Error('no stuck item: the database was not found');
  await deliver(ids.review, 1);
  await deliver(ids.done, 1);
  await otea(['claim', ids.question], s.worker);
  await otea(
    [
      'ask',
      ids.question,
      s.question,
      ...s.options.flatMap((o) => ['--option', o]),
      '--recommend',
      '2',
    ],
    s.worker,
  );
  await otea(['claim', ids.working, '--ttl', '2h'], s.worker);
  await deliver(ids.rounds, 1);
  // One more review, the one the toast state approves: the others stay as they are.
  ids.toast = await make(L, s.title[4]);
  await deliver(ids.toast, 1);
  // A board an agent drafted and handed in: what the phone reads before it publishes it.
  const made = JSON.parse(
    await otea(['board', 'draft', '--new', s.draft, '--why', s.say, '--json'], s.boss),
  );
  ids.draft = made.item;
  const definition = file('tablero.json', await otea(['board', 'draft', ids.draft], s.boss));
  await otea(['board', 'draft', ids.draft, '--file', definition], s.boss);
  return { ids, deliver };
}

// The server over a seeded project, stopped when its input ends.
async function serve(base, project) {
  const env = { ...process.env, OTEA_HOME: join(base, 'home') };
  delete env.OTEA_AGENT;
  const server = spawn(
    process.execPath,
    [join(repo, 'site', 'scripts', 'throwaway-desk.mjs'), '0'],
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
    setTimeout(() => fail(new Error(`server did not start: ${log}`)), 30000).unref();
  });
  const run = await promisify(execFile)(
    process.execPath,
    [join(repo, 'bin', 'otea.mjs'), 'projects', 'current', '--json'],
    { cwd: project, env },
  );
  const { id } = JSON.parse(run.stdout);
  const origin = `http://127.0.0.1:${up.port}`;
  return {
    origin,
    id,
    link: `${origin}/auth?token=${up.token}&next=${encodeURIComponent(`/p/${id}/`)}`,
    stop: () => server.stdin.end(),
  };
}

const seedFile = (lang) => join(OUT, `seed-${lang}.json`);
const seeded = (lang) => {
  try {
    const data = JSON.parse(readFileSync(seedFile(lang), 'utf8'));
    return existsSync(join(data.base, 'home')) ? data : null;
  } catch {
    return null;
  }
};

// The reports of an invited person, answered in the browser: nothing reaches a service.
const stubReports = (context) =>
  context.route(/\/api\/reports(\/|\?|$)/, async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/reports/, '');
    const json =
      path === '/draft'
        ? route.request().method() === 'GET'
          ? { draft: null }
          : { draft: { ...route.request().postDataJSON(), key: 'seeded' } }
        : path === '/mine'
          ? {
              outcome: 'ok',
              at: Date.now(),
              reports: [],
            }
          : path === '/news'
            ? { news: null }
            : {
                available: true,
                invited: true,
                name: 'Prueba',
                from: 'browser',
                platform: 'windows',
              };
    await route.fulfill({ json });
  });

// Seeds a language's projects once; the parts read them until `--clean` (or the whole run) ends.
async function prepare(lang) {
  const s = W[lang];
  const story = await startStory(lang, { port: 0, name: s.project });
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const shot = await browser.newPage({ viewport: { width: 900, height: 600 } });
    await shot.setContent(
      '<body style="margin:0;background:#dde3ee;font:40px sans-serif;padding:60px">Carrito: envío $ 4.500</body>',
    );
    const png = await shot.screenshot();
    const made = await seed(story, lang, png);
    const near = await neighbours(story, lang);
    story.desk = await serve(story.base, story.project);
    const context = await browser.newContext({ locale: lang === 'es' ? 'es-ES' : 'en-US' });
    const page = await context.newPage();
    await page.goto(story.desk.link);
    await page.locator('.app').first().waitFor();
    await history(story, lang, made, page);
    const data = { base: story.base, project: story.project, ids: made.ids, neighbours: near };
    writeFileSync(seedFile(lang), JSON.stringify(data));
    return data;
  } catch (e) {
    await story.clean();
    throw e;
  } finally {
    await browser?.close();
    story.desk?.stop();
  }
}

async function clean() {
  await sleep(1000);
  for (const lang of ['es', 'en']) {
    const data = seeded(lang);
    if (data) rmSync(data.base, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 });
    rmSync(seedFile(lang), { force: true });
  }
}

// The other project of the computer (all projects) and one with nothing in it.
async function neighbours(story, lang) {
  const s = W[lang];
  const make = async (name) => {
    const dir = join(story.base, name);
    mkdirSync(dir, { recursive: true });
    const env = { ...process.env, OTEA_HOME: join(story.base, 'home'), LC_ALL: `${lang}_ES.UTF-8` };
    delete env.OTEA_AGENT;
    const run = async (argv, as) =>
      (
        await promisify(execFile)(
          process.execPath,
          [join(repo, 'bin', 'otea.mjs'), ...(as ? ['--as', as] : []), ...argv],
          { cwd: dir, env },
        )
      ).stdout;
    await run(['init']);
    return { run, id: JSON.parse(await run(['projects', 'current', '--json'])).id };
  };
  const other = await make(s.other);
  await other.run(['board', 'add', s.otherBoard, '--template', 'tasks']);
  await other.run(
    ['profile', '--model', 'unknown', '--effort', 'unknown', '--harness', 'codex'],
    'codex',
  );
  await other.run(
    [
      'create',
      '--collection',
      s.otherBoard,
      '--title',
      s.title[4],
      '--field',
      `${s.want}=${s.say}`,
    ],
    'codex',
  );
  const id = /\b[A-Z][A-Z0-9]{1,5}-\d+\b/.exec(
    await other.run(
      [
        'create',
        '--collection',
        s.otherBoard,
        '--title',
        s.shortTitle,
        '--field',
        `${s.want}=${s.say}`,
      ],
      'codex',
    ),
  )[0];
  await other.run(['claim', id], 'codex');
  await other.run(['ask', id, s.ask, ...s.askOptions.flatMap((o) => ['--option', o])], 'codex');
  const empty = await make('vacio');
  return { other: other.id, empty: empty.id };
}

// A request of the page itself, as the person's act.
const post = (page, path, body) =>
  page.evaluate(
    async ([path, body]) => {
      const base = location.pathname.replace(/\/$/, '');
      const r = await fetch(`${base}/api${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
      return r.json().catch(() => null);
    },
    [path, body],
  );

// Twelve rounds, and a conversation with a topic, a question of the assistant's and a note.
async function history(story, lang, seeded, page) {
  const s = W[lang];
  const { ids, deliver } = seeded;
  for (let round = 1; round < 12; round++) {
    await post(page, `/items/${ids.rounds}/send-back`, {
      round,
      notes: [{ text: s.back }],
      verdicts: [],
    });
    await deliver(ids.rounds, round + 1);
  }
  await page
    .getByRole('button', { name: /Aprobar|Approve/ })
    .first()
    .waitFor({ timeout: 100 })
    .catch(() => {});
  await post(page, '/conversation/messages', { text: s.say });
  const listed = await story.otea(['conversation'], s.boss);
  const n = /(?:^|\s|#)(\d+)\b/.exec(listed)?.[1] ?? '1';
  await story.otea(
    [
      'say',
      s.reply,
      '--reply-to',
      n,
      '--request',
      '--links',
      `${ids.review},${ids.waiting}`,
      '--new-topic',
      s.topic,
    ],
    s.boss,
  );
  await story.otea(['say', s.ask, ...s.askOptions.flatMap((o) => ['--option', o])], s.boss);
  // A rule the assistant took from the message, and one it asks about, from a comment.
  const comment = /\bc\d+\b/.exec(await story.otea(['rules', '--comments'], s.boss))?.[0];
  if (!comment) throw new Error('no comment in the log of rules');
  await seedRules(story, {
    agent: s.boss,
    added: { text: s.rules.added, from: [`m${n}`], replyTo: Number(n) },
    proposed: { text: s.rules.proposed, from: [comment] },
  });
  // Two clashes to answer: a rule of theirs against a rule file, and against another of theirs.
  writeFileSync(join(story.project, 'AGENTS.md'), `# Agents\n\n- ${s.rules.file}\n`);
  await seedRules(story, {
    agent: s.boss,
    clashes: [`p1 || AGENTS.md: ${s.rules.file}`, 'g1 || p2'],
  });
  await post(page, '/bandeja', { text: s.jot });
  await post(page, `/items/${ids.done}/move`, { to: 'done' }).catch(async () => {
    await page.goto(`${story.desk.origin}/p/${story.desk.id}/#/i/${ids.done}`);
    await page.locator('.d-decide .btn.primary, article.sheet .acts .btn.primary').first().click();
    await sleep(800);
  });
}

// ── the views ──
const first = (page, ...selectors) =>
  page.locator(selectors.join(', ')).locator('visible=true').first();
const click = async (page, locator) => {
  await locator.click({ timeout: 4000 });
  await page.waitForTimeout(600);
};
const button = (page, name) => page.getByRole('button', { name }).locator('visible=true').first();

const ABSENT = new Error('not in this build');

// A state: where it is, what is pressed to get there (`act`), whether a resize loses it (`fresh`), and
// whether the rail folded is tried too.
function states(group, lang, ctx) {
  const s = W[lang];
  const { ids, neighbours: n } = ctx;
  const b = `#/b/${encodeURIComponent(s.board)}`;
  const at = (name, hash, extra = {}) => ({ name, hash, ...extra });
  const enlarge = async (page) => click(page, button(page, /^(Ampliar|Expand)/));
  const view = (mode) => ({ storage: { [`otea.view.${s.board}`]: mode } });
  // Comparing two rounds on the desk: a build without that bar has no such state.
  const compare = async (page) => {
    if (!(await page.locator('.rbar').count())) throw ABSENT;
    await click(page, first(page, '.rbar > .btn'));
  };
  const items = ['review', 'waiting', 'question', 'stuck', 'done', 'rounds', 'working'];
  // «Reglas que recibió», the quiet line of an item's page, opened.
  const given = async (page) => {
    const line = page.getByText(/^(Reglas que recibió|Rules it was given)/).locator('visible=true');
    await click(page, line.first());
  };
  // The «Reglas» tab of the assistant's view, and its editor open on a rule.
  const editRule = (words) => async (page) => {
    const rule = page.locator('.rl-panel .rl-rule:visible', { hasText: words });
    await click(page, rule.locator('.rl-more'));
    await click(page, page.getByRole('menuitem', { name: /^(Editar|Edit)$/ }));
  };
  if (group === 'toca')
    return [
      at('toca', '#/'),
      at('toca-item', `#/i/${ids.review}`),
      at('toca-item-waiting', `#/i/${ids.waiting}`),
      at('toca-item-question', `#/i/${ids.question}`),
      at('toca-todos', '#/projects'),
      at('toca-todos-juntos', '#/projects', {
        act: (page) =>
          click(
            page,
            page.getByText(/^(Todo junto|Todos juntos|Juntos|All together|Together)/).first(),
          ),
      }),
      at('toca-todos-item', `#/projects/i/${ids.review}`),
      // The other project's agent ended with the seeding: its boards with work and no agent.
      at('toca-no-agent', '#/', { project: n?.other }),
      at('toca-no-agent-item', `#/i/${ids.review}`, { project: n?.other }),
    ];
  if (group === 'board')
    return ['lista', 'pasos', 'tabla'].flatMap((mode) => [
      at(`board-${mode}`, b, view(mode)),
      at(`board-${mode}-item`, `${b}/i/${ids.review}`, view(mode)),
      at(`board-${mode}-item-rounds`, `${b}/i/${ids.rounds}`, view(mode)),
    ]);
  if (group === 'item')
    return [
      ...items.map((k) => at(`item-${k}`, `${b}/i/${ids[k]}`)),
      at('item-rules', `${b}/i/${ids.review}`, { fresh: true, act: given }),
    ];
  if (group === 'wide')
    return [
      ...items.map((k) => at(`item-${k}-enlarged`, `${b}/i/${ids[k]}`, { act: enlarge })),
      at('item-compare-enlarged', `${b}/i/${ids.rounds}`, {
        act: async (page) => {
          await enlarge(page);
          await compare(page);
        },
      }),
    ];
  if (group === 'review')
    return [
      at('item-compare', `${b}/i/${ids.rounds}`, { act: compare }),
      at('reader', `${b}/i/${ids.review}`, {
        fresh: true,
        act: (page) =>
          click(page, page.getByText('captura-del-carrito-en-el-telefono.png').first()).catch(() =>
            click(page, first(page, '.ev-thumb, .iv2 img, article.sheet img')),
          ),
      }),
      at('triage', '#/triage'),
    ];
  if (group === 'talk')
    return [
      at('talk', '#/hablar'),
      at('talk-topic', '#/hablar/t1'),
      at('talk-note', '#/hablar/B-1'),
      at('talk-panel', b, { fresh: true, act: (page) => click(page, first(page, '.ask-btn')) }),
      at('talk-panel-item', `${b}/i/${ids.review}`, {
        fresh: true,
        act: (page) => click(page, first(page, '.ask-btn')),
      }),
    ];
  if (group === 'chrome')
    return [
      at('menu-project', '#/', {
        fresh: true,
        act: (page) => click(page, first(page, 'header.topbar button')),
      }),
      at('menu-agents', '#/', { fresh: true, act: (page) => click(page, first(page, '.apill')) }),
      at('search', '#/', {
        fresh: true,
        act: async (page) => {
          await click(page, button(page, /^(Buscar|Search)/));
          await page.keyboard.type(lang === 'es' ? 'envío' : 'shipping');
          await page.waitForTimeout(900);
        },
      }),
      at('new-item', b, {
        fresh: true,
        // The board's own button: a folded rail has none.
        act: (page) =>
          click(
            page,
            page
              .locator('button:not(.rnew), a')
              .filter({ hasText: /^\s*(Crear|Create|New |Nuevo ítem)/ })
              .locator('visible=true')
              .first(),
          ),
      }),
      at('send-back', `${b}/i/${ids.review}`, {
        fresh: true,
        act: (page) => click(page, button(page, /^(Devolver|Send back)/)),
      }),
      at('discard', `${b}/i/${ids.waiting}`, {
        fresh: true,
        act: (page) => click(page, button(page, /^(Descartar|Discard|Drop)/)),
      }),
      at('report', '#/', {
        fresh: true,
        reports: true,
        act: (page) => click(page, first(page, '.rep-btn')),
      }),
      at('report-write', '#/', {
        fresh: true,
        reports: true,
        act: async (page) => {
          await click(page, first(page, '.rep-btn'));
          await click(page, button(page, /^(Seguir sin imagen|Continue without)/));
        },
      }),
      at('toast-approved', `${b}/i/${ids.toast}`, {
        once: true,
        act: async (page) => {
          await click(
            page,
            first(page, '.d-decide .btn.primary, article.sheet .acts .btn.primary'),
          );
        },
      }),
    ];
  if (group === 'setup')
    return [
      at('studio', '#/studio'),
      at('studio-board', '#/studio', {
        fresh: true,
        act: (page) => click(page, page.getByText(s.board).locator('visible=true').last()),
      }),
      at('preferences', '#/preferences'),
      at('rules', '#/rules'),
      at('rules-empty', '#/rules', { project: n?.empty }),
      at('rules-edit', '#/rules', {
        fresh: true,
        act: async (page) => {
          await click(page, first(page, '.rl-more'));
          await click(page, page.getByRole('menuitem', { name: /^(Editar|Edit)$/ }));
        },
      }),
      at('rules-tab', '#/hablar/rules/project', { fresh: true }),
      at('rules-tab-general', '#/hablar/rules/general', { fresh: true }),
      at('rules-tab-topics', '#/hablar/rules/project', {
        fresh: true,
        act: editRule(s.rules.long),
      }),
      at('rules-tab-boards', '#/hablar/rules/project', {
        fresh: true,
        act: editRule(s.rules.board),
      }),
      at('settings', '#/settings'),
      at('settings-phone', '#/settings/lan'),
      at('guide-page', '#/guide'),
      // The guide's box over the harness's own scene (guide-check.mjs): every other moment seen.
      at('guide-box', '', { harness: 'guide-toca' }),
      at('performance', '#/performance'),
      at('computer', '#/computer'),
      at('modules', '#/modules'),
      at('brief', `#/brief/${ids.review},${ids.rounds}`),
      at('projects-list', '#/projects/list'),
      at('empty-project', '#/', { project: n?.empty }),
    ];
  return [
    at('phone-toca', '#/'),
    at('phone-toca-todos', '#/projects'),
    at('phone-board', b),
    ...items.map((k) => at(`phone-item-${k}`, `${b}/i/${ids[k]}`)),
    at('phone-rules', '#/rules'),
    at('phone-rules-tab', '#/hablar/rules/project', { fresh: true }),
    at('phone-rules-tab-general', '#/hablar/rules/general', { fresh: true }),
    at('phone-item-rules', `${b}/i/${ids.review}`, { fresh: true, act: given }),
    at('phone-talk', '#/hablar'),
    at('phone-topic', '#/hablar/t1'),
    at('phone-board-review', `#/i/${ids.draft}`),
    at('phone-board-lines', `#/i/${ids.draft}`, {
      fresh: true,
      act: (page) => click(page, first(page, '.br-nsrow')),
    }),
    at('phone-report', '#/', {
      fresh: true,
      reports: true,
      act: async (page) => {
        await click(page, first(page, '.tabbar button >> nth=-1'));
        await click(page, button(page, /^(Enviar (un )?comentario|Send (a )?(comment|feedback))/));
      },
    }),
    at('phone-triage', '#/triage'),
    at('phone-preferences', '#/preferences'),
    at('phone-guide', '#/guide'),
    at('phone-empty', '#/', { project: n?.empty }),
    at('phone-menu-project', '#/', {
      fresh: true,
      act: (page) => click(page, first(page, 'header.topbar button')),
    }),
    at('phone-nav', '#/', {
      fresh: true,
      act: (page) => click(page, first(page, '.tabbar button >> nth=-1')),
    }),
  ];
}

async function part(name) {
  const [group, lang] = name.split('-');
  const s = W[lang];
  const phone = group === 'phone';
  const data = seeded(lang) ?? (await prepare(lang));
  const found = new Map();
  const failed = [];
  const story = {};
  let vite;
  let browser;
  let shots = 0;
  try {
    browser = await chromium.launch({ headless: true });
    // The agent that «works» ended with the run that seeded: it says it is here again.
    await promisify(execFile)(
      process.execPath,
      [join(repo, 'bin', 'otea.mjs'), '--as', s.worker, 'claim', data.ids.working, '--ttl', '2h'],
      { cwd: data.project, env: { ...process.env, OTEA_HOME: join(data.base, 'home') } },
    ).catch(() => {});
    story.desk = await serve(data.base, data.project);
    const open = async (viewport, storage = {}, reports = false) => {
      const context = await browser.newContext({
        viewport,
        locale: lang === 'es' ? 'es-ES' : 'en-US',
        reducedMotion: 'reduce',
        colorScheme: process.argv.includes('--light') ? 'light' : 'dark',
        isMobile: phone,
        hasTouch: phone,
        // A service worker would answer before the stubbed routes.
        ...(reports ? { serviceWorkers: 'block' } : {}),
      });
      if (reports) await stubReports(context);
      await context.addInitScript(
        ([lang, storage]) => {
          localStorage.setItem('otea.language', lang);
          localStorage.setItem('otea.languageNote', 'seen');
          localStorage.setItem('otea.homeScreenHint', 'dismissed');
          for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
        },
        [lang, storage],
      );
      const page = await context.newPage();
      await page.goto(story.desk.link);
      await page.locator('.app').first().waitFor();
      return { context, page };
    };
    // Names that must not be cut; a short common word («tienda») would match any sentence.
    const names = [s.project, s.board, s.content, s.worker];
    const ctx = { ids: data.ids, neighbours: data.neighbours };

    for (const state of states(group, lang, ctx)) {
      if (!wanted(state.name)) continue;
      const widths = state.once ? [1440] : phone ? PHONE_WIDTHS : WIDTHS;
      const folds = phone || state.once ? ['open'] : ['open', 'folded'];
      for (const fold of folds) {
        const { context, page } = await open(
          { width: widths[0], height: phone ? 800 : 1000 },
          { ...state.storage, 'otea.sidebar': fold },
          state.reports,
        );
        // Vite runs one dev server per folder: the other language's part may have it for a while.
        for (let i = 0; state.harness && !vite && i < 60; i++)
          vite = await startVite().catch(async (e) => {
            if (i === 59) throw e;
            await sleep(3000);
          });
        const url = state.harness
          ? `${vite.url}?scene=${state.harness}&seen=${SEEN_BUT_TOCA}`
          : `${story.desk.origin}/p/${state.project ?? story.desk.id}/${state.hash}`;
        const enter = async () => {
          await page.goto('about:blank');
          await page.goto(url);
          if (state.harness) await page.locator('.gd-box[data-on]').waitFor({ timeout: 20000 });
          await page.locator('.app').first().waitFor();
          await page.waitForLoadState('load');
          await page.waitForTimeout(1500);
          if (state.act) await state.act(page);
        };
        try {
          await enter();
          for (const [i, width] of widths.entries()) {
            if (i > 0) {
              await page.setViewportSize({ width, height: phone ? 800 : 1000 });
              if (state.fresh) await enter();
              else await page.waitForTimeout(450);
            }
            const list = await page.evaluate(scan, { names });
            const where = `${state.name}@${width}${fold === 'folded' ? 'f' : ''}`;
            // Every view as it stands, to read by eye.
            if (process.argv.includes('--capture'))
              await page.screenshot({ path: join(OUT, `${name}-${where}.png`) });
            const fresh = [];
            for (const f of list.filter((f) => !meant(f, where))) {
              const key = `${f.kind}|${f.sel}`;
              let entry = found.get(key);
              if (!entry) {
                entry = {
                  kind: f.kind,
                  sel: f.sel,
                  text: f.text,
                  detail: f.detail,
                  views: [],
                  shot: null,
                };
                found.set(key, entry);
                fresh.push([entry, f.rect]);
              }
              entry.views.push(where);
            }
            const boxed = fresh.filter(([, rect]) => rect);
            if (boxed.length && shots < SHOTS) {
              const file = `${name}-${String(++shots).padStart(2, '0')}-${state.name}-${width}${fold === 'folded' ? 'f' : ''}.png`;
              // Its boxes drawn on the page, numbered as the json says.
              await page.evaluate(
                (rects) => {
                  for (const [n, [x, y, w, h]] of rects.entries()) {
                    const d = document.createElement('div');
                    d.className = 'cut-mark';
                    d.textContent = String(n + 1);
                    d.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${w}px;height:${h}px;outline:2px solid #f0f;color:#f0f;font:bold 11px sans-serif;text-align:right;z-index:2147483647;pointer-events:none`;
                    document.body.append(d);
                  }
                },
                boxed.map(([, rect]) => rect),
              );
              await page.screenshot({ path: join(OUT, file) });
              await page.evaluate(() => {
                for (const d of document.querySelectorAll('.cut-mark')) d.remove();
              });
              for (const [n, [entry]] of boxed.entries()) entry.shot = `${file}#${n + 1}`;
            }
          }
        } catch (e) {
          if (e === ABSENT) console.log(`  skipped ${state.name} ${fold}: ${e.message}`);
          else {
            failed.push(`${state.name} ${fold}: ${String(e.message).split('\n')[0]}`);
            await page
              .screenshot({ path: join(OUT, `${name}-failed-${state.name}-${fold}.png`) })
              .catch(() => {});
          }
        }
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    story.desk?.stop();
    vite?.child.kill();
  }
  writeFileSync(
    join(OUT, `${name}.json`),
    JSON.stringify({ failed, found: [...found.values()] }, null, 1),
  );
  console.log(
    `cut text ${name} ${found.size} found${failed.length ? `, ${failed.length} states not reached` : ''}`,
  );
  for (const f of failed) console.log(`  not reached ${f}`);
  process.exitCode = found.size || failed.length ? 1 : 0;
}

async function all() {
  let failures = 0;
  const self = fileURLToPath(import.meta.url);
  const two = async (names) => {
    const queue = [...names];
    await Promise.all(
      Array.from({ length: Math.min(2, Number(arg('jobs', '2'))) }, async () => {
        for (let name = queue.shift(); name; name = queue.shift()) {
          const started = Date.now();
          try {
            const run = await promisify(execFile)(
              process.execPath,
              [self, ...process.argv.slice(2), '--part', name],
              { timeout: 900000, maxBuffer: 32 * 1024 * 1024 },
            );
            process.stdout.write(run.stdout);
          } catch (e) {
            failures++;
            process.stdout.write(e.stdout || `cut text ${name} FAIL ${e.message}\n`);
          }
          console.log(`  ${name} took ${Math.round((Date.now() - started) / 1000)} s`);
        }
      }),
    );
  };
  await clean();
  await two(['seed-es', 'seed-en']);
  failures = 0;
  await two(PARTS);
  await clean();
  // One list for the run: each cause once, with the parts it was seen in.
  const merged = new Map();
  for (const name of PARTS) {
    let data;
    try {
      data = JSON.parse(readFileSync(join(OUT, `${name}.json`), 'utf8'));
    } catch {
      continue;
    }
    for (const f of data.found) {
      const key = `${f.kind}|${f.sel}`;
      if (!merged.has(key)) merged.set(key, { ...f, views: [] });
      merged.get(key).views.push(...f.views.map((v) => `${name.split('-')[1]}:${v}`));
    }
  }
  writeFileSync(join(OUT, 'all.json'), JSON.stringify([...merged.values()], null, 1));
  console.log(`cut text ${merged.size} causes by element, ${join(OUT, 'all.json')}`);
  process.exitCode = failures ? 1 : 0;
}

if (process.argv.includes('--list')) console.log(PARTS.join('\n'));
else {
  try {
    setPriority(10);
  } catch {
    // not allowed here
  }
  mkdirSync(OUT, { recursive: true });
  const only = arg('part');
  if (process.argv.includes('--clean')) await clean();
  else if (only?.startsWith('seed-')) await prepare(only.slice(5));
  else if (only) await part(only);
  else await all();
}
