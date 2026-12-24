// Makes the moving picture at the top of the READMEs from the home's own scenes, as the built site draws them:
//
//   npm run build && npm run readme:loop            the four of them: English and Spanish, light and dark
//   npm run readme:loop -- en-dark                  one
//
// It writes .github/images/otea-loop-<lang>-<scheme>.webp and, for who asked their system for less movement,
// otea-still-<lang>-<scheme>.webp. They stay out of docs/ on purpose: npm publishes that folder, and these weigh
// a few MB; the READMEs name them by their address on GitHub. Run it again when the home's scenes or their
// pictures change.
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { launch } from '../e2e/browser.mjs';
import { serve } from '../e2e/static-server.mjs';

const site = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(site, '../.github/images');
const [FPS, WIDTH, HEIGHT] = [12, 960, 600];
// what is told: [scene, from, to, seconds]; where both are the same it stands still
const STORY = [
  ['plan', 0.44, 0.44, 1],
  ['plan', 0.49, 0.69, 1.6],
  ['plan', 0.7, 0.7, 1.5],
  ['plan', 0.72, 0.92, 1.7],
  ['plan', 0.925, 0.925, 1.1],
  ['explode', 0, 0.55, 1.9],
  ['explode', 0.6, 0.6, 1.7],
  ['explode', 0.8, 1, 1],
  ['look', 0, 0.15, 0.8],
  ['look', 0.16, 0.16, 0.8],
  ['look', 0.18, 0.33, 1.6],
  ['look', 0.51, 0.64, 1.5],
  ['look', 0.64, 0.64, 0.6],
  ['finale', 0.48, 0.64, 1.1],
  ['finale', 0.642, 0.642, 0.8],
  ['finale', 0.645, 0.8, 1.5],
  ['finale', 0.83, 0.83, 1.8],
];
const OPEN = 6; // the delivery with its five layers apart: the still

const all = ['en-light', 'en-dark', 'es-light', 'es-dark'];
const asked = process.argv.slice(2);
const names = asked.length ? all.filter((name) => asked.includes(name)) : all;
mkdirSync(out, { recursive: true });
const server = await serve(join(site, 'dist'));
const browser = await launch();
const ease = (x) => x * x * (3 - 2 * x);

async function film(name) {
  const [lang, colorScheme] = name.split('-');
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme });
  await page.goto(server.url + (lang === 'es' ? '/' : '/en/'), { waitUntil: 'load' });
  // one plain ground from end to end: the compression leaves stripes of its dots, and patches of one scene's
  // ground under the next one's
  await page.addStyleTag({
    content: `.site-head, .sky { display: none !important; }
      :root, :root * { --dot: transparent !important; --deep-dot: transparent !important; }
      :root { --deep: var(--ground) !important; }`,
  });
  await page.waitForTimeout(6000); // the scenes draw themselves once beforehand
  const stand = (scene, t) =>
    page.evaluate(
      ([s, v]) =>
        new Promise((done) => {
          scrollTo({ top: window.OteaHome.placeOf(s, v), behavior: 'instant' });
          requestAnimationFrame(() => requestAnimationFrame(done));
        }),
      [scene, t],
    );
  const frames = [];
  const delay = [];
  let still = 0;
  let last = null;
  for (const [i, [scene, from, to, seconds]] of STORY.entries()) {
    if (i === OPEN) still = frames.length;
    await stand(scene, from);
    if (scene !== last) await page.waitForTimeout(700);
    last = scene;
    if (from === to) {
      await page.waitForTimeout(500); // the cords come to rest
      frames.push(await page.screenshot());
      delay.push(seconds * 1000);
      continue;
    }
    const count = Math.round(seconds * FPS);
    for (let n = 0; n < count; n++) {
      await stand(scene, from + (to - from) * ease(n / (count - 1)));
      frames.push(await page.screenshot());
      delay.push(Math.round(1000 / FPS));
    }
  }
  await page.close();
  const small = await Promise.all(
    frames.map((frame) => sharp(frame).resize(WIDTH, HEIGHT).removeAlpha().raw().toBuffer()),
  );
  const file = join(out, `otea-loop-${name}.webp`);
  await sharp(Buffer.concat(small), {
    raw: { width: WIDTH, height: HEIGHT * small.length, channels: 3, pageHeight: HEIGHT },
    limitInputPixels: false,
  })
    .webp({ quality: 86, effort: 4, loop: 0, delay })
    .toFile(file);
  await sharp(frames[still])
    .resize(WIDTH, HEIGHT)
    .webp({ quality: 88 })
    .toFile(join(out, `otea-still-${name}.webp`));
  const seconds = delay.reduce((sum, ms) => sum + ms, 0) / 1000;
  console.log(
    `${name}: ${frames.length} frames, ${seconds.toFixed(1)} s, ${(statSync(file).size / 1e6).toFixed(2)} MB`,
  );
}

try {
  await Promise.all(names.map(film));
} finally {
  await browser.close();
  await server.close?.();
}
