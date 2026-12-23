// Do the words of a notice read centred in their capsule? Measured on the pixels, on the desk's real CSS
// and fonts (this folder's page): the centre of the letters' ink (from the x-height to the baseline, the
// rows dense with ink, so ascenders, descenders and accents do not count) against the capsule's centre and
// against the centre of the button's word, at 1x and 2x, on one line and two, light and dark. Each must be
// within half a CSS pixel.
//
//   node scripts/toast-check/toast-center-check.mjs [--out <dir>]
//
// Exit code 1 when a notice is off. Starts its own Vite dev server and stops it by its process id.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const out = resolve(opt('out', join(tmpdir(), 'otea-toast-center')));
mkdirSync(out, { recursive: true });
const MOST = 0.5;

const CASES = [
  { id: 'short', msg: 'Anotado', undo: true },
  { id: 'short-alone', msg: 'Enlace copiado' },
  { id: 'answer', msg: 'Respondiste: El IVA del carrito', undo: true },
  { id: 'id', toastId: 'CAM-2', msg: 'aprobado · pasa a Hecho', undo: true },
  {
    id: 'two-lines',
    msg: 'Algo te esperaba mientras esta pestaña estaba oculta. ¿Quieres un aviso la próxima vez?',
    action: 'Activar',
  },
];

// In a page: the first and last row of the picture that hold enough ink to be the letters' body. On two
// lines each end is judged against its own half: a short second line has less ink than the first.
async function inkRows({ png, share, lines }) {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const draw = canvas.getContext('2d');
  draw.drawImage(image, 0, 0);
  const { data, width, height } = draw.getImageData(0, 0, image.width, image.height);
  const lum = (i) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  // the ground is the corner of the box: nothing is written there
  const ground = lum(0);
  const rows = [];
  for (let y = 0; y < height; y++) {
    let ink = 0;
    for (let x = 0; x < width; x++) {
      const d = Math.abs(lum((y * width + x) * 4) - ground);
      // a pixel half covered counts half
      if (d > 20) ink += Math.min(1, d / 150);
    }
    rows.push(ink);
  }
  const half = lines > 1 ? Math.floor(height / 2) : height;
  const top = Math.max(...rows.slice(0, half));
  const bottom = Math.max(...rows.slice(height - half));
  const first = rows.findIndex((v) => v >= top * share);
  const last = rows.findLastIndex((v) => v >= bottom * share);
  return { first, last };
}

// The centre, in the page's pixels, of the ink's body inside a box of the page.
async function inkCentre(page, box, dpr, lines = 1) {
  const clip = {
    x: Math.floor(box.x),
    y: Math.floor(box.y),
    width: Math.ceil(box.width),
    height: Math.ceil(box.height),
  };
  const png = (await page.screenshot({ clip })).toString('base64');
  const { first, last } = await page.evaluate(inkRows, { png, share: 0.4, lines });
  return clip.y + (first + last + 1) / 2 / dpr;
}

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });
const rows = [];
let failed = false;
try {
  for (const dpr of [1, 2]) {
    for (const scheme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width: 1366, height: 768 },
        deviceScaleFactor: dpr,
        colorScheme: scheme,
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      await page.goto(`${url}?scene=hablar&phone=0&off=1`);
      await page.waitForSelector('#layer', { state: 'attached' });
      const gotIt = page.getByRole('button', { name: 'Entendido' });
      if (await gotIt.isVisible({ timeout: 1500 }).catch(() => false)) await gotIt.click();
      await page.evaluate(() => document.fonts.ready);
      for (const c of CASES) {
        await page.mouse.move(2, 500);
        await page.evaluate(
          (c) =>
            window.raiseToast({
              msg: c.msg,
              ...(c.toastId ? { id: c.toastId } : {}),
              ...(c.undo ? { undo: () => undefined } : {}),
              ...(c.action ? { action: { label: c.action, run: () => undefined } } : {}),
            }),
          c,
        );
        await page.waitForTimeout(900);
        const cap = await page.locator('.toast .tcap').boundingBox();
        const words = await page.locator('.toast .tmsg:not(.out)').boundingBox();
        const lines = await page
          .locator('.toast .tmsg:not(.out)')
          .evaluate((p) =>
            Math.round(
              p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight),
            ),
          );
        const button = page.locator('.toast .tbtns .btn:not([hidden])');
        let word = null;
        if (await button.count()) {
          const b = await button.boundingBox();
          // inside its border
          word = await inkCentre(
            page,
            { x: b.x + 4, y: b.y + 3, width: b.width - 8, height: b.height - 6 },
            dpr,
          );
        }
        const text = await inkCentre(page, words, dpr, lines);
        const middle = cap.y + cap.height / 2;
        const off = text - middle;
        const beside = word === null ? null : text - word;
        const ok = Math.abs(off) <= MOST && (beside === null || Math.abs(beside) <= MOST);
        if (!ok) failed = true;
        rows.push({
          case: c.id,
          lines,
          dpr,
          scheme,
          height: cap.height,
          fromCapsule: Number(off.toFixed(2)),
          fromButton: beside === null ? null : Number(beside.toFixed(2)),
          buttonFromCapsule: word === null ? null : Number((word - middle).toFixed(2)),
        });
        console.log(
          `${ok ? 'ok  ' : 'FAIL'} ${c.id} ${lines} line(s) ${dpr}x ${scheme}: words ${off.toFixed(2)} px from the capsule's centre` +
            (beside === null
              ? ''
              : `, ${beside.toFixed(2)} px from the button's word (button ${(word - middle).toFixed(2)})`),
        );
        await page.screenshot({
          path: join(out, `${c.id}__${dpr}x-${scheme}.png`),
          clip: {
            x: cap.x - 8,
            y: cap.y - 8,
            width: cap.width + 16,
            height: cap.height + 16,
          },
        });
        await page.locator('.toast [data-close]').click();
        await page.waitForSelector('.toast', { state: 'detached', timeout: 8000 });
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, 'toast-center.json'), JSON.stringify(rows, null, 2));
console.log(`\n${rows.length} notices measured; pictures in ${out}`);
process.exit(failed ? 1 : 0);
