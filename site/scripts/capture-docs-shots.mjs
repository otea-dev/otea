// Takes the stills of docs/images from the real desk, light and dark, over one demo project, tienda-web, in
// English:
//   desk-talk-*.png         the assistant's page, 1280x800: a connected assistant and three conversation topics,
//                           each made the way a real assistant makes one (`otea say --new-topic "<2 to 5 words>"`)
//   desk-your-turn-*.png    Your turn, 1280x800: a stuck item, two questions, a change to review, a bug to
//                           triage and a change an agent is working on
//   desk-review-*.png       the change under review, 1280x1000: the agent's diff and its before and after
//   phone-review-*.png      the same change on a phone, 390x844 at twice the pixels
//
//   npm --prefix site run capture:docs-shots              needs a built UI (npm run build:ui at the repo's root)
//   npm --prefix site run capture:docs-shots -- --out <folder>     another output folder than docs/images
//
// (`npm run docs:images` at the root makes these and the GIFs.) It starts a real Otea server over a throwaway
// home (scripts/throwaway-desk.mjs: its own OTEA_HOME and port, 4996 unless --port, never your own ~/.otea). The
// person writes in the real composer; the agents are real `otea` commands run `--as` their own session, so
// nothing on the page says «unverified». Before each picture the page's words are read for anything personal
// (the person's name, folders, e-mail, computer: scripts/demo/private.mjs) and the run stops if one is there.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUT_AWAY } from '../../scripts/demo/capture.mjs';
import { assertImpersonal } from '../../scripts/demo/private.mjs';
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
    fields: ['What they reported=Tapping Go to checkout does nothing on Safari.'],
    reply: 'Queued as {id}: it waits for an agent on the Bugs board.',
    topic: 'Safari checkout bug',
  },
];

async function shot(page, path) {
  await assertImpersonal(page, path);
  await page.screenshot({ path, type: 'png' });
  console.log(`${path}`);
}

// A page of the signed-in desk, in a browser of the size asked (a phone: a touch screen at twice the pixels).
async function openDesk(browser, desk, scheme, { width, height, phone = false }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    locale: LOCALES.en.locale,
    colorScheme: scheme,
    reducedMotion: 'reduce',
    deviceScaleFactor: phone ? 2 : 1,
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
  });
  await ctx.addInitScript(PUT_AWAY);
  const page = await ctx.newPage();
  await page.goto(desk.link);
  await page.locator('.app, .tabbar').first().waitFor();
  return { ctx, page };
}

// The cart of the project's shop, before and after the VAT line, as the agent's pictures of it.
const cartHtml = (withVat) => {
  const row = (a, b) => `<div class="r"><span>${a}</span><span>${b}</span></div>`;
  return `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#f1efe6;font:15px/1.4 system-ui,sans-serif;color:#1c2a22}
    header{background:#1f3a2c;color:#fff;text-align:center;font-weight:600;font-size:13px;padding:14px}
    main{margin:22px;background:#fff;border-radius:10px;padding:20px 24px;box-shadow:0 2px 10px rgba(20,40,30,.12)}
    h1{font-size:15px;margin:0 0 14px}
    .r{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #eee;font-size:12.5px}
    .t{font-weight:700;border-top:2px solid #1c2a22;border-bottom:0;margin-top:8px;padding-top:12px}
    button{display:block;width:100%;margin-top:18px;background:#2b5f45;color:#fff;border:0;border-radius:6px;padding:11px;font-size:12.5px}
  </style><header>tienda-web</header><main><h1>Your cart</h1>
    ${row('Ceramic mug ×2', '€18.00')}${row('Linen tea towel', '€12.50')}${row('Olive wood spoon', '€9.00')}
    ${withVat ? row('Subtotal', '€32.64') + row('VAT (21%)', '€6.86') : ''}
    <div class="r t"><span>Total</span><span>€39.50</span></div><button>Go to checkout</button></main>`;
};

const DIFF = `diff --git a/cart.html b/cart.html
index 41c2e7a..9b04d3f 100644
--- a/cart.html
+++ b/cart.html
@@ -3,6 +3,8 @@
     <div class="line"><span>Ceramic mug ×2</span><span>€18.00</span></div>
     <div class="line"><span>Linen tea towel</span><span>€12.50</span></div>
     <div class="line"><span>Olive wood spoon</span><span>€9.00</span></div>
+    <div class="sum"><span>Subtotal</span><span>€32.64</span></div>
+    <div class="sum"><span>VAT (21%)</span><span>€6.86</span></div>
     <div class="sum total"><span>Total</span><span>€39.50</span></div>
     <button>Go to checkout</button>
   </main>
`;

// The rest of the day: quill hands the VAT change over with its diff and pictures, lumen asks about the coupon
// and holds a change whose lease ran out, quill takes one more, and the assistant asks which comes first.
async function seedTheDay(browser, story, otea) {
  const dir = story.base;
  writeFileSync(join(dir, 'cart.diff'), DIFF);
  const ctx = await browser.newContext({ viewport: { width: 640, height: 420 } });
  const page = await ctx.newPage();
  for (const [name, vat] of [
    ['before', false],
    ['after', true],
  ]) {
    await page.setContent(cartHtml(vat));
    await page.screenshot({ path: join(dir, `cart-${name}.png`) });
  }
  await ctx.close();

  await otea(
    [
      'update',
      'CHA-1',
      '--field',
      'How I check it=- A VAT line shows under the subtotal',
      '--field',
      'Kind of change=Visual interface',
    ],
    'quill',
  );
  // Clarify is done: the item moves on to Do it, where quill takes it again and works on its branch.
  await otea(['handoff', 'CHA-1', '--note', 'Clear: one VAT line under the subtotal.'], 'quill');
  await otea(['claim', 'CHA-1'], 'quill');
  await otea(['update', 'CHA-1', '--field', 'Branch=change/cha-1-cart-vat'], 'quill');
  await otea(['attach', 'CHA-1', join(dir, 'cart.diff')], 'quill');
  await otea(
    [
      'attach',
      'CHA-1',
      join(dir, 'cart-before.png'),
      '--role',
      'before',
      '--caption',
      'Before: only the total',
    ],
    'quill',
  );
  await otea(
    [
      'attach',
      'CHA-1',
      join(dir, 'cart-after.png'),
      '--role',
      'after',
      '--caption',
      'After: subtotal, VAT and total',
    ],
    'quill',
  );
  await otea(
    [
      'handoff',
      'CHA-1',
      '--note',
      'Added the Subtotal and VAT (21%) lines above the total on the cart page.\n\nPrices already include VAT, so the subtotal and the VAT are read back from the total and rounded to the cent: 32.64 + 6.86 = 39.50, the same total as before. Left out: the checkout page, which still shows only the total.',
    ],
    'quill',
  );
  await otea(['ask', 'CHA-2', 'Should the coupon apply before or after the VAT?'], 'lumen');
  await otea(
    [
      'create',
      '--collection',
      'Changes',
      '--title',
      'Fix the broken newsletter link',
      '--field',
      'What I want=The footer link opens a 404.',
      '--field',
      'How I check it=- The footer link opens the newsletter page',
      '--field',
      'Kind of change=Visual interface',
    ],
    ASSISTANT,
  );
  // The bug was reproduced by quill and now waits for the person to triage it.
  await otea(['claim', 'BUG-1'], 'quill');
  await otea(
    [
      'update',
      'BUG-1',
      '--field',
      'Steps to reproduce=Open a cart on Safari and tap Go to checkout.',
      '--field',
      'Expected=The payment step opens.',
      '--field',
      'Actual=Nothing happens: the click handler never runs.',
      '--field',
      'Where it happens=Safari 17',
    ],
    'quill',
  );
  await otea(
    [
      'handoff',
      'BUG-1',
      '--note',
      'Reproduced on Safari 17: the tap is not delivered to the button.',
    ],
    'quill',
  );
  await otea(
    [
      'create',
      '--collection',
      'Changes',
      '--title',
      'Update the shipping estimate',
      '--field',
      'What I want=Say 3 to 5 business days.',
      '--field',
      'How I check it=- The estimate says 3 to 5 business days',
      '--field',
      'Kind of change=Visual interface',
    ],
    ASSISTANT,
  );
  await otea(['claim', 'CHA-4', '--ttl', '1s'], 'lumen');
  await sleep(2500);
  await otea(
    [
      'say',
      'Should I put the VAT change ahead of the coupon one?',
      '--option',
      'Yes, VAT first',
      '--option',
      'No, coupon first',
    ],
    ASSISTANT,
  );
}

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
    await ctx.addInitScript(PUT_AWAY);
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
    await shot(p, join(out, `desk-talk-${scheme}.png`));
    await c.close();
  }

  // The rest of the day, as the other stills show it. The assistant goes on listening.
  const keeper = setInterval(() => {
    if (hears.child.exitCode !== null || hears.child.signalCode !== null)
      hears = story.background(['wait', '--assistant'], ASSISTANT);
  }, 200);
  await seedTheDay(browser, story, otea, ids);

  for (const scheme of ['light', 'dark']) {
    // Your turn
    {
      const { ctx, page } = await openDesk(browser, desk, scheme, { width: 1280, height: 800 });
      await page.goto(desk.page('#/'));
      await page.getByRole('heading', { name: 'Your turn' }).first().waitFor();
      await page.getByText('Update the shipping estimate').first().waitFor();
      await page.mouse.move(1000, 20);
      await settle(page);
      await shot(page, join(out, `desk-your-turn-${scheme}.png`));
      await ctx.close();
    }
    // the change under review: its diff and its before and after
    {
      const { ctx, page } = await openDesk(browser, desk, scheme, { width: 1280, height: 1000 });
      await page.goto(desk.page('#/'));
      await page.getByText('Show the VAT in the cart').first().waitFor();
      await settle(page);
      await page.getByText('Show the VAT in the cart').first().click();
      await page
        .getByRole('button', { name: 'Approve' })
        .first()
        .waitFor()
        .catch(async (e) => {
          await page.screenshot({ path: join(out, '_fail.png') });
          throw e;
        });
      await page.getByText('cart-after.png').first().waitFor();
      // the page scrolls to where the diff begins, so the diff and the two pictures stand together
      await page
        .locator('article.sheet')
        .getByText('cart.diff')
        .first()
        .evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.mouse.move(1000, 20);
      await settle(page);
      await shot(page, join(out, `desk-review-${scheme}.png`));
      await ctx.close();
    }
    // the same change on a phone
    {
      const { ctx, page } = await openDesk(browser, desk, scheme, {
        width: 390,
        height: 844,
        phone: true,
      });
      await page.goto(desk.page('#/'));
      await page.getByText('Show the VAT in the cart').first().waitFor();
      await settle(page);
      await page.getByText('Show the VAT in the cart').first().tap();
      await page.getByRole('button', { name: 'Approve' }).first().waitFor();
      await settle(page);
      await shot(page, join(out, `phone-review-${scheme}.png`));
      await ctx.close();
    }
  }
  clearInterval(keeper);
  hears.child.kill();
} finally {
  story.stopAgents();
  await browser.close();
  desk?.stop();
  await sleep(500);
  await story.clean();
}
