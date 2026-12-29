// Te toca's list beside an open item, on the real page of this computer's server, measured by its
// boxes: no text loses its first letters or leaves its box, the board, the step and the round are
// whole words, a title takes the row's width less the age and at most three lines, the line that says
// no agent hears an item at most two. At windows 1280 to 2560, in this project's list and every one's,
// Spanish and English. One line per page, what is wrong only when it fails.
//   npx vite build ui && node scripts/toast-check/narrow-rows-check.mjs [captures] [--root <tree>]
// Seeds two invented projects in a temporary Otea home of its own, never the person's, and removes
// it. `--root` measures another checkout (built), with this same script.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const at = args.indexOf('--root');
const root = resolve(
  at >= 0 ? args.splice(at, 2)[1] : join(dirname(fileURLToPath(import.meta.url)), '..', '..'),
);
const shots = args[0] ? resolve(args[0]) : undefined;
if (shots) mkdirSync(shots, { recursive: true });

const temp = mkdtempSync(join(tmpdir(), 'otea-narrow-rows-'));
process.env.OTEA_HOME = join(temp, 'home');
process.env.OTEA_NO_UPDATE_CHECK = '1';

const load = (file) => import(pathToFileURL(join(root, 'src', file)).href);
const { createItem } = await load('app/items.ts');
const { claimItem } = await load('app/leases.ts');
const { handoffItem, sendBackItem } = await load('app/next.ts');
const { askQuestion } = await load('app/questions.ts');
const { setWaitingOn } = await load('app/waiting-on.ts');
const { escalateToAssistant } = await load('app/escalate.ts');
const { saveRole } = await load('store/assistant.ts');
const { declareProfile } = await load('app/profile.ts');
const { openProject } = await load('app/project.ts');
const { publishAs } = await load('app/testing.ts');
const { cambios } = await load('core/board/testing.ts');

let clock = Date.now() - 600 * 60_000;
const now = () => {
  clock += 1000;
  return new Date(clock).toISOString();
};
const you = { kind: 'human', name: 'ana' };
const BOARDS = [
  ['Tareas', 'brt'],
  ['Cambios', 'bcam'],
  ['Mantenimiento de la tienda', 'bman'],
];

// Every kind of row Te toca draws from records: a review on its 12th round, a question, a stuck item,
// a step of the person's waiting on someone, items no agent hears (and their boards' row), a report
// and what an agent Otea does not know said.
function seed(name) {
  const folder = join(temp, name);
  mkdirSync(folder);
  const git = (...rest) => execFileSync('git', rest, { cwd: folder, stdio: 'ignore' });
  git('init', '-q');
  git('-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '-q', '--allow-empty', '-m', 'init');
  execFileSync(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', join(root, 'src/cli/main.ts'), 'init'],
    { cwd: folder, stdio: 'ignore' },
  );
  const project = openProject(folder);
  for (const [board, id] of BOARDS) {
    const def = cambios();
    delete def.split;
    def.steps = def.steps.map((step) => ({ ...step, waits: [] }));
    def.name = board;
    publishAs(project, def, id, now);
  }
  const make = (board, title) =>
    createItem(
      project,
      { collection: board, title, fields: { fwhat: title, fplan: 'x' }, actor: you, channel: 'ui' },
      now,
    ).id;
  const take = (id, who) => {
    const agent = { kind: 'agent', name: who };
    declareProfile(
      project.db,
      {
        agent: who,
        model: 'claude-opus-5-5',
        effort: 'high',
        channel: 'cli',
        given: 'claude-code',
      },
      now,
    );
    claimItem(project, { id, actor: agent }, now);
    return agent;
  };
  const review = make('Cambios', 'Mostrar el costo de envío antes de pagar');
  const vega = take(review, 'vega');
  for (let round = 1; round < 12; round++) {
    handoffItem(project, { id: review, actor: vega, channel: 'cli', note: 'Listo' }, now);
    sendBackItem(project, { id: review, actor: you, channel: 'ui', reason: 'Otra vez.' }, now);
    claimItem(project, { id: review, actor: vega }, now);
  }
  handoffItem(project, { id: review, actor: vega, channel: 'cli', note: 'Listo' }, now);
  const asked = make('Tareas', 'Ordenar los medios de pago');
  askQuestion(
    project,
    {
      id: asked,
      actor: take(asked, 'robin'),
      channel: 'cli',
      text: '¿Qué medio de pago mostramos primero en el teléfono?',
    },
    now,
  );
  take(make('Tareas', 'Aviso cuando el pedido sale'), 'lira');
  const waiting = make('Mantenimiento de la tienda', 'Renovar el certificado del dominio');
  const nova = take(waiting, 'nova');
  handoffItem(project, { id: waiting, actor: nova, channel: 'cli', note: 'Listo' }, now);
  setWaitingOn(
    project,
    { id: waiting, who: 'Mara de contabilidad', actor: you, channel: 'ui' },
    now,
  );
  make('Tareas', 'Arreglar el correo de confirmación que llega duplicado');
  make('Cambios', 'Guardar la dirección para la próxima compra');
  saveRole(project.db, 'sol', 'assistant', now());
  for (const agent of ['vega', 'desconocido'])
    escalateToAssistant(
      project,
      { agent, about: review, text: 'No pude subir los cambios al repositorio remoto' },
      now,
    );
  project.db.close();
  return { review, asked, waiting };
}

const opened = seed('tienda');
seed('web-de-la-tienda');

const { openMachine } = await load('app/machine.ts');
const { machineProjects } = await load('server/hub.ts');
const { createServer } = await load('server/server.ts');
const { listen } = await load('server/listen.ts');
const { ensureUiToken } = await load('server/token.ts');
const { GUIDE_IDS } = await load('core/guide.ts');
const token = ensureUiToken(process.env.OTEA_HOME);
const machine = openMachine();
for (const id of GUIDE_IDS)
  machine
    .prepare("INSERT OR IGNORE INTO guide_seen (moment, at, how) VALUES (?, ?, 'known')")
    .run(id, new Date(Date.now() - 86_400_000).toISOString());
const source = machineProjects(process.env, machine);
const server = createServer(source, { token, machine, uiDir: join(root, 'ui', 'dist') });
const listening = await listen(server, 0);
const base = listening.url.replace(/\/$/, '');
const browser = await chromium.launch({ headless: true });

// What is wrong in the list, by its boxes.
const measure = () => {
  const list =
    document.querySelector('.view.narrow .lanes') ?? document.querySelector('.view.narrow');
  const all = list.getBoundingClientRect();
  const bad = [];
  const say = (kind, el, extra = '') => {
    const row = el.closest('.row')?.querySelector('.tt')?.textContent ?? '';
    bad.push(`${kind} «${el.textContent.trim().slice(0, 28)}» ${extra}[${row.slice(0, 20)}]`);
  };
  const shown = (el) => {
    if (el.closest('.visually-hidden, [hidden], .ghost, .row .a')) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  };
  // The box a text of `el` can be seen in: the list, narrowed by every ancestor that clips.
  const seen = (el) => {
    let left = all.left;
    let right = all.right;
    let ellipsis = false;
    for (let node = el; node && node !== list; node = node.parentElement) {
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      const inset = /^inset\((.*)\)$/.exec(style.clipPath)?.[1]?.split(' ').map(Number.parseFloat);
      if (inset) {
        left = Math.max(left, box.left + (inset[3] ?? inset[1] ?? inset[0]));
        right = Math.min(right, box.right - (inset[1] ?? inset[0]));
      }
      if (
        style.overflowX !== 'visible' &&
        style.display !== 'contents' &&
        style.display !== 'inline'
      ) {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
        if (style.textOverflow === 'ellipsis') ellipsis = true;
      }
    }
    return { left, right, ellipsis };
  };
  const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!node.textContent.trim() || el.closest('svg') || !shown(el)) continue;
    const box = seen(el);
    for (const word of node.textContent.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0);
      if (rects.length === 0) continue;
      // A title says «…» after three lines and a long line after two: what is past them is not drawn.
      const clamp = el.closest('.tt, [data-unheard] > span');
      if (clamp && rects[0].top > clamp.getBoundingClientRect().bottom - 2) continue;
      // A dot that starts a wrapped line is clipped on purpose.
      if (rects[0].left < box.left - 1 && !el.closest('.sep')) say('lost-start', el, `${word[0]} `);
      else if (rects.at(-1).right > box.right + 1 && !box.ellipsis && !el.closest('.sep'))
        say('out', el, `${word[0]} `);
      const lines = new Set(rects.map((r) => Math.round(r.top)));
      if (lines.size > 1 && !word[0].includes('-')) say('broken-word', el, `${word[0]} `);
    }
  }
  // Said whole or on another line, never «H…».
  for (const el of list.querySelectorAll(
    '.row .m .id, .row .m .bdc, .row .m .bds, .row .m .round, .wboards a, .wboards-n, .wboards button, .sec h2, .sec h3',
  )) {
    if (!shown(el) || el.clientWidth === 0) continue;
    if (el.scrollWidth > el.clientWidth + 1) say('cut', el, `${el.clientWidth}/${el.scrollWidth} `);
  }
  for (const el of list.querySelectorAll('.wboards a'))
    if (shown(el) && el.getBoundingClientRect().width < 4) say('gone', el);
  for (const title of list.querySelectorAll('.row .tt')) {
    const holder = title.closest('.t');
    if (!shown(holder) || holder.classList.contains('wk')) continue;
    const line = Number.parseFloat(getComputedStyle(holder).lineHeight) || 21;
    const lines = Math.round(holder.getBoundingClientRect().height / line);
    const cut =
      holder.scrollWidth > holder.clientWidth + 1 || holder.scrollHeight > holder.clientHeight + 3;
    if (lines > 3) say('title-over-three-lines', holder, `${lines} `);
    if (cut && lines < 2) say('title-cut-on-one-line', holder);
    // What stands right after the title, by where it is drawn: the age, or who has it.
    const next = [...holder.closest('.row').querySelectorAll('.sev, .who, .a, .age')]
      .filter((el) => shown(el) && el.getBoundingClientRect().width > 0)
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0];
    if (next && (lines > 1 || cut)) {
      const room = next.getBoundingClientRect().left - holder.getBoundingClientRect().right;
      if (room > 24) say('title-narrow', holder, `${Math.round(room)}px free `);
    }
  }
  for (const el of list.querySelectorAll('.row .m [data-unheard] > :last-child')) {
    if (!shown(el)) continue;
    const lines = Math.round(el.getBoundingClientRect().height / 18);
    const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 3;
    if (lines > 2) say('unheard-over-two-lines', el, `${lines} `);
    if (cut && lines < 2) say('unheard-cut-on-one-line', el);
  }
  return { width: Math.round(all.width), bad: [...new Set(bad)] };
};

let failed = 0;
try {
  const shop = source.list().find((each) => each.name === 'tienda');
  // Every list that shares these rows, each with an item open beside it.
  const looks = {
    here: `#/i/${opened.review}`,
    all: `#/projects/i/${opened.review}`,
    together: `#/projects/i/${opened.review}`,
    'board-short': `#/b/Tareas/i/${opened.asked}`,
    'board-long': `#/b/${encodeURIComponent('Mantenimiento de la tienda')}/i/${opened.waiting}`,
  };
  for (const lang of ['es', 'en']) {
    for (const width of [1280, 1440, 1600, 1900, 2200, 2560]) {
      // The divider as the person left it: as far left as it goes (340 px, 220 of them for a row's
      // words), and never dragged.
      for (const divider of [340, null]) {
        const context = await browser.newContext({
          viewport: { width, height: 1300 },
          locale: lang,
          reducedMotion: 'reduce',
        });
        await context.addInitScript(
          ([language, listw]) => {
            localStorage.setItem('otea.languageNote', 'seen');
            localStorage.setItem('otea.language', language);
            if (listw) localStorage.setItem('otea.listWidth', String(listw));
          },
          [lang, divider],
        );
        const page = await context.newPage();
        await page.goto(`${base}/auth?token=${token}`);
        for (const [look, hash] of Object.entries(looks)) {
          await page.goto(`${base}/p/${shop.id}/${hash}`);
          await page.reload();
          const listed = await page.waitForSelector('.view.narrow .row', { timeout: 8000 }).then(
            () => true,
            () => false,
          );
          if (!listed) {
            failed++;
            console.log(`narrow rows ${lang} ${width} ${look} FAIL no list beside the item`);
            continue;
          }
          if (look === 'all' || look === 'together') {
            const at = look === 'all' ? 0 : 1;
            const grouping = page.locator('.view.narrow .seg2.quiet [role="radio"]').nth(at);
            if (await grouping.count()) await grouping.click();
          }
          await page.waitForTimeout(1200);
          const got = await page.evaluate(measure);
          const how = divider ? 'dragged' : 'as-is';
          const name = `narrow rows ${lang} ${width} ${how} ${look} (list ${got.width} px)`;
          if (got.bad.length) failed++;
          console.log(
            `${name} ${got.bad.length ? `FAIL ${got.bad.length}\n    ${got.bad.join('\n    ')}` : 'ok'}`,
          );
          if (shots && (width === 1900 || width === 2560))
            await page.screenshot({
              path: join(shots, `narrow-${lang}-${width}-${how}-${look}.png`),
            });
        }
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  await listening.close();
  machine.close();
  try {
    rmSync(temp, { recursive: true, force: true });
  } catch {
    console.log(`left behind: ${temp}`);
  }
}
process.exit(failed ? 1 : 0);
