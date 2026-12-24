// Takes the stills of docs/images from the real desk, light and dark, over one demo project, tienda-web, in
// English:
//   desk-talk-*.png         the assistant's page, 1280x800: a connected assistant and two conversation topics,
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
import { PUT_AWAY, understandNote } from '../../scripts/demo/capture.mjs';
import { assertImpersonal } from '../../scripts/demo/private.mjs';
import { launch } from '../e2e/browser.mjs';
import { argsOf, LOCALES, portFree, settle, sleep, startStory } from './capture-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const { port } = argsOf(argv);
// `--only talk,your-turn,review,phone`: some of the stills (all by default; Your turn waits minutes for the stuck change)
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : null;
const want = (name) => !only || only.includes(name);
const look = argv.includes('--look') ? resolve(argv[argv.indexOf('--look') + 1]) : undefined;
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
async function openDesk(
  browser,
  desk,
  scheme,
  { width, height, phone = false, lang = 'en', putAway = true },
) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    locale: LOCALES[lang].locale,
    colorScheme: scheme,
    reducedMotion: 'reduce',
    deviceScaleFactor: phone ? 2 : 1,
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
  });
  await ctx.addInitScript(
    putAway
      ? PUT_AWAY
      : "try { localStorage.setItem('otea.languageNote', 'seen'); localStorage.setItem('otea.homeScreenHint', 'dismissed'); } catch {}",
  );
  const page = await ctx.newPage();
  await page.goto(desk.link);
  await page.locator('.app, .tabbar').first().waitFor();
  return { ctx, page };
}

// The look (`--look <dir>`): a picture of each view the person lives in, at each size, in each theme and
// language, with what the desk measures of itself where two things meet (the phone note over the thread's
// column), and a sheet of pictures for each size and language.
const ALL_LOOK_SIZES = [
  ['desk-1366x768', { width: 1366, height: 768 }],
  ['desk-2560x1440', { width: 2560, height: 1440 }],
  ['phone-390x844', { width: 390, height: 844, phone: true }],
  ['phone-412x690', { width: 412, height: 690, phone: true }],
];
// `--look-size desk-1366x768,...` narrows the sizes to look at
const LOOK_ONLY = argv.includes('--look-size')
  ? argv[argv.indexOf('--look-size') + 1].split(',')
  : null;
const LOOK_SIZES = ALL_LOOK_SIZES.filter(([name]) => !LOOK_ONLY || LOOK_ONLY.includes(name));
const LOOK_VIEWS = ['hablar', 'topic', 'toca', 'review', 'board', 'prefs'];

async function lookAround(browser, desk, dir) {
  mkdirSync(dir, { recursive: true });
  const measures = [];
  for (const [size, box] of LOOK_SIZES) {
    if (!box.phone) measures.push(...(await measureNote(browser, desk, size, box)));
    for (const lang of ['en', 'es']) {
      for (const scheme of ['light', 'dark']) {
        const { ctx, page } = await openDesk(browser, desk, scheme, {
          ...box,
          lang,
          putAway: false,
        });
        const tap = (loc) => (box.phone ? loc.tap() : loc.click());
        const go = async (hash, ready) => {
          await page.goto(desk.page(hash));
          await ready.first().waitFor({ timeout: 20000 });
          await settle(page);
          await page.mouse.move(box.width - 4, 4);
        };
        const take = (view) => shot(page, join(dir, `${size}-${lang}-${scheme}-${view}.png`));
        try {
          await go('#/hablar', page.locator('.hb-flow, .hb-chat'));
          await take('hablar');
          await tap(page.getByText(/Coupon field at checkout/).first());
          await settle(page);
          await take('topic');
          await go('#/', page.locator('.lanes'));
          await take('toca');
          await tap(page.getByText('Show the VAT in the cart').first());
          await page.locator('article.sheet, .sheet').first().waitFor({ timeout: 20000 });
          await settle(page);
          await take('review');
          await go('#/b/Changes', page.locator('main'));
          await take('board');
          await go('#/preferences', page.locator('main'));
          await take('prefs');
        } catch (e) {
          await page
            .screenshot({ path: join(dir, `${size}-${lang}-${scheme}-FAILED.png`) })
            .catch(() => {});
          console.log(`${size} ${lang} ${scheme}: ${e.message.split('\n')[0]}`);
        }
        await ctx.close();
      }
    }
  }
  writeFileSync(join(dir, 'measures.json'), `${JSON.stringify(measures, null, 1)}\n`);
  console.log(JSON.stringify(measures));
  await sheets(browser, dir);
}

// What the desk measures of the note over the thread: its box against the thread's column and the box's, and
// whether putting it away moves what is read, with the thread read at its foot and part way up (the turn at the
// thread's top, the last turn, the scroll).
async function measureNote(browser, desk, size, box) {
  const out = [];
  for (const where of ['foot', 'up']) {
    const { ctx, page } = await openDesk(browser, desk, 'light', { ...box, putAway: false });
    await page.goto(desk.page('#/hablar'));
    await page.locator('.hb-chat').waitFor();
    await settle(page);
    await page.evaluate((where) => {
      const c = document.querySelector('.hb-chat');
      c.scrollTop = where === 'foot' ? c.scrollHeight : Math.max(0, c.scrollHeight / 2 - 200);
    }, where);
    await page.waitForTimeout(700);
    const read = () => {
      const r = (el) => {
        const b = el?.getBoundingClientRect();
        return b
          ? {
              x: Math.round(b.x),
              y: Math.round(b.y),
              w: Math.round(b.width),
              h: Math.round(b.height),
            }
          : null;
      };
      const c = document.querySelector('.hb-chat');
      const turns = [...document.querySelectorAll('.hb-turn')];
      const top = c.getBoundingClientRect().top;
      const seen = turns.find((t) => t.getBoundingClientRect().bottom > top + 20);
      return {
        note: r(document.querySelector('.phonenote')),
        strip: r(document.querySelector('.hb-te')),
        column: r(c),
        composer: r(document.querySelector('.hb-composer')),
        scrollTop: Math.round(c.scrollTop),
        seenTurnY: seen ? Math.round(seen.getBoundingClientRect().top) : null,
        lastTurnY: Math.round(turns.at(-1).getBoundingClientRect().top),
      };
    };
    const before = await page.evaluate(read);
    let after = null;
    const away = page.locator('.phonenote button').last();
    if (await away.count()) {
      await away.click();
      await page.waitForTimeout(900);
      after = await page.evaluate(read);
    }
    out.push({ size, where, before, after });
    await ctx.close();
  }
  return out;
}

// One sheet for each size and language: the views across, light over dark.
async function sheets(browser, dir) {
  const ctx = await browser.newContext({ viewport: { width: 1800, height: 1200 } });
  const page = await ctx.newPage();
  for (const [size, box] of LOOK_SIZES) {
    for (const lang of ['en', 'es']) {
      const w = box.phone ? 280 : 580;
      const cells = ['light', 'dark']
        .flatMap((scheme) =>
          LOOK_VIEWS.map((view) => {
            const file = join(dir, `${size}-${lang}-${scheme}-${view}.png`).replaceAll('\\', '/');
            return `<figure><img src="file:///${file}"><figcaption>${scheme} ${view}</figcaption></figure>`;
          }),
        )
        .join('');
      const html = `<style>body{margin:0;background:#888;font:12px sans-serif}main{display:grid;grid-template-columns:repeat(${box.phone ? 6 : 3},${w}px);gap:8px;padding:8px}figure{margin:0}img{width:${w}px;display:block}figcaption{color:#fff;padding:2px}</style><main>${cells}</main>`;
      const file = join(dir, `sheet-${size}-${lang}.html`);
      writeFileSync(file, html);
      await page.goto(`file:///${file.replaceAll('\\', '/')}`);
      await page.waitForLoadState('load');
      await page.screenshot({ path: join(dir, `sheet-${size}-${lang}.png`), fullPage: true });
    }
  }
  await ctx.close();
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

  // A bug whose lease ran out with nobody to take it up: iris asked for one second, then said nothing
  // more. It is stuck only once iris has gone silent (it is «connected», and the item only back in the
  // queue, while it called Otea lately), so this is the first thing done and the stills wait for it. It is
  // on the Bugs board because a board has two workers at a time and quill and lumen are at Changes.
  await otea(['profile', '--model', 'gpt-5-5', '--effort', 'medium', '--harness', 'codex'], 'iris');
  await otea(
    [
      'create',
      '--collection',
      'Bugs',
      '--title',
      'Update the shipping estimate',
      '--field',
      'What they reported=The estimate says 5 to 7 days, and it is 3 to 5.',
    ],
    ASSISTANT,
  );
  await otea(['claim', 'BUG-2', '--ttl', '1s'], 'iris');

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
  await understandNote(dark.page);
  const { page, ctx } = await open('light');

  // one round: the person writes, the assistant makes the item, says so and names the topic
  const ask = async (round) => {
    await page.locator('.hb-composer textarea').fill(round.message);
    await page.locator('.hb-composer .hb-send').click();
    await page.locator('.hb-flow').getByText(round.message).waitFor();
    const woke = await hears.done;
    // the last of the person's messages it was given is this one (earlier ones may come with it)
    const id = Number([...woke.matchAll(/^\[(\d+)\] person,/gm)].at(-1)?.[1]);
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
  };
  // the conversation's picture has the two changes, so the whole of it fits the window
  for (const round of ROUNDS.slice(0, 2)) await ask(round);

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

  for (const [scheme, p] of [
    ['light', page],
    ['dark', dark.page],
  ]) {
    await p.mouse.move(1000, 760);
    // the assistant waits again and nothing is being written: the thread is at rest
    await p.waitForFunction(
      () =>
        /is listening/.test(document.querySelector('.hb-status')?.textContent ?? '') &&
        !/thinking/.test(document.querySelector('.hb-flow')?.textContent ?? ''),
      null,
      { timeout: 60000 },
    );
    await p.locator('.hb-chat').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await settle(p);
    if (want('talk')) await shot(p, join(out, `desk-talk-${scheme}.png`));
  }
  // then the bug, which the other stills show too
  await ask(ROUNDS[2]);
  await dark.ctx.close();
  await ctx.close();

  // The rest of the day, as the other stills show it. The assistant goes on listening.
  const keeper = setInterval(() => {
    if (hears.child.exitCode !== null || hears.child.signalCode !== null)
      hears = story.background(['wait', '--assistant'], ASSISTANT);
  }, 200);
  await seedTheDay(browser, story, otea);

  // `--look <dir>`: not the stills, a look at the desk over the same day, at the sizes and in the themes and
  // languages a person uses it in, to see it with one's own eyes (and sheets of it, which the owner can flip
  // through), with the desk's note that there is a phone left as it comes.
  if (look) await lookAround(browser, desk, look);

  for (const scheme of look ? [] : ['light', 'dark']) {
    // Your turn
    if (want('your-turn')) {
      const { ctx, page } = await openDesk(browser, desk, scheme, { width: 1280, height: 800 });
      await page.goto(desk.page('#/'));
      await page.getByRole('heading', { name: 'Your turn' }).first().waitFor();
      await page.getByText('Update the shipping estimate').first().waitFor();
      // iris has to have been silent for several minutes before its change counts as stuck
      await page.waitForFunction(() => /Stuck\s*1/.test(document.body.textContent ?? ''), null, {
        timeout: 12 * 60_000,
      });
      await page.mouse.move(1000, 20);
      await settle(page);
      await shot(page, join(out, `desk-your-turn-${scheme}.png`));
      await ctx.close();
    }
    // the change under review: its diff and its before and after
    if (want('review')) {
      const { ctx, page } = await openDesk(browser, desk, scheme, { width: 1280, height: 1000 });
      await page.goto(desk.page('#/'));
      await page.getByText('Show the VAT in the cart').first().waitFor();
      await settle(page);
      await page.getByText('Show the VAT in the cart').first().click();
      await page.getByRole('button', { name: 'Approve' }).first().waitFor();
      // the item takes the whole page, as a reviewer who reads the diff opens it
      await page.getByRole('button', { name: 'Expand' }).first().click();
      await settle(page);
      await page.getByText('cart-after.png').first().waitFor();
      // the diff (the last of the evidence) is opened on the page, so its lines are read
      await page.getByRole('button', { name: 'View here' }).last().click();
      await settle(page);
      // the page scrolls to the pictures, with the diff under them
      await page
        .locator('article.sheet')
        .getByText('Screenshots', { exact: true })
        .first()
        .evaluate((el) => {
          el.scrollIntoView({ block: 'start' });
          let up = el.parentElement;
          while (up && up.scrollHeight <= up.clientHeight) up = up.parentElement;
          if (up) up.scrollTop -= 104;
        });
      await page.mouse.move(1000, 20);
      await settle(page);
      await shot(page, join(out, `desk-review-${scheme}.png`));
      await ctx.close();
    }
    // the same change on a phone
    if (want('phone')) {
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
