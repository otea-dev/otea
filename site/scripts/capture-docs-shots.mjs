// Takes docs/images/desk-talk-{light,dark}.png from the real desk: the assistant's page of the demo project
// tienda-web (the one of the other screenshots in docs/images), in English, 1280 by 800, with a connected
// assistant and three conversation topics, each made the way a real assistant makes one
// (`otea say --new-topic "<2 to 5 words>"`).
//
//   npm --prefix site run capture:docs-talk              needs a built UI (npm run build:ui at the repo's root)
//   npm --prefix site run capture:docs-talk -- --out <folder>     another output folder than docs/images
//
// It starts a real Otea server over a throwaway home (scripts/throwaway-desk.mjs: its own OTEA_HOME and port,
// 4996 unless --port, never your own ~/.otea). The person writes in the real composer; the agents are real
// `otea` commands run `--as` their own session, so nothing on the page says «unverified».
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../e2e/browser.mjs';
import { argsOf, LOCALES, portFree, settle, sleep, startStory } from './capture-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const { port } = argsOf(argv);
const out = resolve(argv[argv.indexOf('--out') + 1] ?? join(here, '..', '..', 'docs', 'images'));
if (argv.includes('--out')) mkdirSync(out, { recursive: true });

const ASSISTANT = 'ana';
const BOARDS = [
  ['Changes', 'changes'],
  ['Bugs', 'bug-reports'],
];
// what the person writes, what the assistant makes of it and says, and the topic it names
const ROUNDS = [
  {
    message: 'The cart should show the VAT.',
    board: 'Changes',
    title: 'Show the VAT in the cart',
    fields: ['What I want=Show the VAT as its own line in the cart.'],
    reply: 'Queued as {id}: an agent takes it now.',
    topic: 'VAT in the cart',
  },
  {
    message: 'Add a coupon field to checkout.',
    board: 'Changes',
    title: 'Add a coupon field to checkout',
    fields: ['What I want=A box for a coupon code above the total.'],
    reply: 'Queued as {id}: an agent takes it now.',
    topic: 'Coupon field at checkout',
  },
  {
    message: 'The checkout button does nothing on Safari.',
    board: 'Bugs',
    title: 'Checkout button does nothing on Safari',
    fields: ['What they reported=Tapping Go to checkout does nothing on Safari.', 'Effort=Small'],
    reply: 'Queued as {id}: it waits for an agent on the Bugs board.',
    topic: 'Safari checkout bug',
  },
];

const story = await startStory('en', { port, name: 'tienda-web' });
const { otea } = story;
let desk;
const browser = await launch();
try {
  if (!(await portFree(port))) throw new Error(`port ${port} is in use`);
  for (const [name, template] of BOARDS) await otea(['board', 'add', name, '--template', template]);
  desk = await story.serve();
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
    ASSISTANT,
  );
  let hears = story.background(['wait', '--assistant'], ASSISTANT);

  const open = async (scheme) => {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: LOCALES.en.locale,
      colorScheme: scheme,
      reducedMotion: 'reduce',
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(desk.link);
    await page.locator('.app').waitFor();
    await page
      .getByRole('button', { name: 'Got it' })
      .click({ timeout: 2500 })
      .catch(() => {});
    await page.goto(desk.page('#/hablar'));
    await page.locator('.hb-composer textarea').waitFor();
    await page.waitForFunction(
      () => /is listening/.test(document.querySelector('.hb-status')?.textContent ?? ''),
      null,
      { timeout: 40000 },
    );
    return { ctx, page };
  };
  const dark = await open('dark');
  const { page, ctx } = await open('light');

  const ids = [];
  for (const round of ROUNDS) {
    await page.locator('.hb-composer textarea').fill(round.message);
    await page.locator('.hb-composer .hb-send').click();
    await page.locator('.hb-flow').getByText(round.message).waitFor();
    const woke = await hears.done;
    const id = Number(woke.match(/to you \((\d+)\)/)?.[1]);
    if (!id) throw new Error(`the assistant did not hear the message: ${woke}`);
    await otea(['conversation'], ASSISTANT);
    const made = await otea(
      [
        'create',
        '--collection',
        round.board,
        '--title',
        round.title,
        '--from-message',
        String(id),
        ...round.fields.flatMap((f) => ['--field', f]),
      ],
      ASSISTANT,
    );
    const item = made.match(/Created (\S+)/)?.[1];
    if (!item) throw new Error(`the item was not made: ${made}`);
    ids.push(item);
    await otea(
      [
        'say',
        round.reply.replace('{id}', item),
        '--reply-to',
        String(id),
        '--request',
        '--links',
        item,
        '--new-topic',
        round.topic,
      ],
      ASSISTANT,
    );
    hears = story.background(['wait', '--assistant'], ASSISTANT);
    await page.locator('.hb-flow').getByText(round.reply.replace('{id}', item)).waitFor();
  }

  // two agents take the two changes
  for (const [name, harness] of [
    ['quill', 'claude-code'],
    ['lumen', 'codex'],
  ]) {
    await otea(
      [
        'profile',
        '--model',
        harness === 'codex' ? 'gpt-5-5' : 'claude-opus-5-5',
        '--effort',
        harness === 'codex' ? 'medium' : 'high',
        '--harness',
        harness,
      ],
      name,
    );
    console.log((await otea(['next', '--collection', 'Changes', '--claim'], name)).slice(0, 120));
  }
  await page.waitForFunction(
    () => (document.querySelector('.tm')?.textContent.match(/works on/g) ?? []).length >= 2,
    null,
    { timeout: 20000 },
  );

  for (const [scheme, p, c] of [
    ['light', page, ctx],
    ['dark', dark.page, dark.ctx],
  ]) {
    await p.mouse.move(1000, 760);
    await p.locator('.hb-chat').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await settle(p);
    await p.screenshot({ path: join(out, `desk-talk-${scheme}.png`) });
    console.log(`desk-talk-${scheme}.png in ${out}`);
    await c.close();
  }
  hears.child.kill();
} finally {
  story.stopAgents();
  await browser.close();
  desk?.stop();
  await sleep(500);
  await story.clean();
}
