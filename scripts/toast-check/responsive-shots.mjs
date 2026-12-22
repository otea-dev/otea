// The Responsive card as the person meets it, on a real desk over a throwaway Otea home: an agent runs
// the real Width Lens CLI (the pinned @width-lens/cli, by npx) on a small page that has real faults, and
// hands the folder in with `otea handoff --responsive`. For each theme (light, dark) and form (desk,
// phone): the item's page with the card, and the reader on the capture of a width with the boxes drawn
// on it. Nothing of the person's own ~/.otea or port 4400 is touched: the home is a folder under the
// system temp dir and the port is the one asked (default 4991).
//
//   node scripts/toast-check/responsive-shots.mjs --out <dir> [--lang es|en] [--port 4991] [--page <html>]
//
// Pictures are width-lens-<form>-<lang>-<theme>-<card|reader>.png. Needs `npm run build:ui` first, and a
// Chrome, Chromium or Edge on the computer (Width Lens takes none of its own).
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { ASSISTANT, BOARDS, startStory, TASK, WORKERS } from '../../site/scripts/capture-lib.mjs';

const run = promisify(execFile);
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const lang = opt('lang', 'es');
const port = Number(opt('port', '4991'));
const out = resolve(opt('out', '.'));
mkdirSync(out, { recursive: true });
const PINNED = '0.1.1';

const story = await startStory(lang, { port, name: 'tienda-web' });
const { otea } = story;
const s = TASK[lang];
const worker = WORKERS.tasks;
let browser;
try {
  await otea(['board', 'add', BOARDS[lang].tasks, '--template', 'tasks']);
  const desk = await story.serve();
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
    ASSISTANT[lang],
  );
  await otea(
    ['profile', '--model', 'claude-opus-5-5', '--effort', 'high', '--harness', 'claude-code'],
    worker,
  );
  await otea(
    [
      'create',
      '--collection',
      BOARDS[lang].tasks,
      '--title',
      s.title,
      '--field',
      `${s.wantField}=${s.want}`,
    ],
    ASSISTANT[lang],
  );
  const id = s.id;
  await otea(['next', '--collection', BOARDS[lang].tasks, '--claim'], worker);

  // The page the agent is working on, and the real Width Lens run over it, as the person's accepted
  // check says: into the item's own folder under .otea/tmp.
  const pageFile = opt('page', '');
  const html = pageFile ? readFileSync(pageFile, 'utf8') : '';
  if (!html) throw new Error('--page <html> is needed: the page Width Lens measures');
  const site = join(story.base, 'site');
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, 'index.html'), html);
  const folder = join(story.project, '.otea', 'tmp', 'width-lens', id);
  mkdirSync(folder, { recursive: true });
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const measured = await run(
    npx,
    [
      '-y',
      `@width-lens/cli@${PINNED}`,
      'check',
      join(site, 'index.html'),
      '--json',
      '--shots',
      folder,
      '--widths',
      '390,768',
      '--fail-on',
      'overflow,edge,cut,spill,overlap',
    ],
    { shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 },
  ).catch((error) => error); // exit 1 is faults: the report is there all the same
  console.log('width-lens exit', measured.code ?? 0);

  await otea(['update', id, '--field', `${s.did}=${s.did1}`], worker);
  console.log(await otea(['handoff', id, '--note', s.note1, '--responsive', folder], worker));

  // The browser the computer has (Width Lens takes none of its own, nor does this): `--channel chrome|msedge`.
  browser = await chromium.launch({ channel: opt('channel', 'msedge') });
  for (const scheme of ['light', 'dark']) {
    for (const form of ['desk', 'phone']) {
      const phone = form === 'phone';
      const ctx = await browser.newContext({
        viewport: phone ? { width: 390, height: 900 } : { width: 1280, height: 1000 },
        ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
        locale: lang === 'es' ? 'es-ES' : 'en-US',
        colorScheme: scheme,
        reducedMotion: 'reduce',
      });
      await ctx.addInitScript(
        "try { localStorage.setItem('otea.languageNote', 'seen'); localStorage.setItem('otea.homeScreenHint', 'dismissed'); } catch {}",
      );
      const page = await ctx.newPage();
      await page.goto(desk.link);
      await page.locator('.app, .tabbar').first().waitFor();
      await page.waitForTimeout(1200);
      await page.locator('.row .tt', { hasText: s.title }).first().click();
      await page.locator('.wl-card').first().waitFor({ timeout: 15000 });
      // The on-screen guide stands over the page the first time, a moment after it opens: set aside, as a
      // person would, until none is up, and once more right before the picture.
      const setAside = async () => {
        for (let tries = 0; tries < 6 && (await page.locator('.gd').count()); tries++) {
          await page
            .locator('.gd button')
            .first()
            .click({ timeout: 3000 })
            .catch(() => undefined);
          await page.waitForTimeout(700);
        }
      };
      await page.waitForTimeout(2500);
      await setAside();
      const tag = `width-lens-${form}-${lang}-${scheme}`;
      const card = page.locator('.wl-card').first();
      // Read from its top, above the phone's dock (which would cover what a tap on the widths reaches).
      await card.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(800);
      await setAside();
      await page.screenshot({ path: join(out, `${tag}-card.png`) });
      // The reader, on the capture of 390 px with the boxes of its problems drawn on it.
      await page.locator('.wl-captures .wl-w', { hasText: /^390$/ }).click();
      await page.locator('.wl-marks').first().waitFor({ timeout: 10000 });
      await page.waitForTimeout(900);
      await page.screenshot({ path: join(out, `${tag}-reader.png`) });
      console.log('shot', tag);
      await ctx.close();
    }
  }
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await story.clean();
}
