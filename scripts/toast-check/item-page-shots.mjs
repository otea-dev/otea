// Pictures of the item page (scenes item-v2-*): a scene, a size, a theme and a language. Two kinds:
//   whole    the sheet whole: the window is made as tall as the sheet's content (up to 4200 px)
//   screen   the first screen only, where the decision bar stands at the pane's foot
// `--act` does something before the picture: `open` (the bar's notices count), `press` (Aprobar once,
// for the question beside it), `unseen` (the same page with nothing opened, the default).
//   node scripts/toast-check/item-page-shots.mjs --scenes review,small --sizes 390,480,1366,1920
//        --themes light,dark --langs es --kinds whole,screen --out <dir> [--act press]
// One line per picture. Starts its own Vite dev server on a free port and stops it by its process id.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const rest = process.argv.slice(2);
const opt = (name, d) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1].split(',') : d;
};
const scenes = opt('scenes', ['review']);
const sizes = opt('sizes', ['1366']);
const themes = opt('themes', ['light']);
const langs = opt('langs', ['es']);
const kinds = opt('kinds', ['whole', 'screen']);
const out = resolve(opt('out', ['./item-page-shots'])[0]);
const act = opt('act', [''])[0];
mkdirSync(out, { recursive: true });

const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
try {
  for (const lang of langs)
    for (const theme of themes)
      for (const size of sizes) {
        const phone = Number(size) <= 430;
        const width = Number(size);
        const context = await browser.newContext({
          viewport: { width, height: phone ? 844 : 900 },
          deviceScaleFactor: 1,
          colorScheme: theme,
          reducedMotion: 'reduce',
          locale: lang,
          hasTouch: phone,
          isMobile: phone,
        });
        await context.addInitScript(
          ([l, th]) => {
            localStorage.setItem('otea.languageNote', 'seen');
            localStorage.setItem('otea.language', l);
            localStorage.setItem('otea.theme', th);
          },
          [lang, theme],
        );
        for (const scene of scenes)
          for (const kind of kinds) {
            const page = await context.newPage();
            await page.setViewportSize({ width, height: phone ? 844 : 900 });
            await page.goto(`${url}?scene=item-v2-${scene}${phone ? '&phone=1' : ''}&off=1`);
            await page
              .waitForSelector('.sheet .headline, .p-item, .p-ihead', { timeout: 20000 })
              .catch(() => undefined);
            await page.waitForTimeout(1500);
            const entry = page.getByRole('button', { name: /Entendido|Got it/ });
            if (await entry.isVisible({ timeout: 300 }).catch(() => false)) await entry.click();
            if (kind === 'whole') {
              const h = await page.evaluate(() => {
                const els = [...document.querySelectorAll('.sheet, .p-item, .sh-scroll, .main')];
                return Math.max(...els.map((el) => el.scrollHeight), document.body.scrollHeight);
              });
              const want = Math.min(Math.max(h + (phone ? 0 : 70), phone ? 844 : 900), 4200);
              await page.setViewportSize({ width, height: want });
              await page.waitForTimeout(500);
            }
            if (act === 'open')
              await page
                .locator('.iv2-b-count')
                .first()
                .click()
                .catch(() => undefined);
            if (act === 'press')
              await page
                .locator('.d-decide .iv2-approve, .p-dock .iv2-approve')
                .first()
                .click()
                .catch(() => undefined);
            if (act) await page.waitForTimeout(500);
            const file = `${out}/${scene}-${kind}${act ? `-${act}` : ''}-${size}-${theme}-${lang}.png`;
            await page.screenshot({ path: file });
            console.log(file);
            await page.close();
          }
        await context.close();
      }
} finally {
  await browser.close();
  child.kill();
}
