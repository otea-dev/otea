// Captures the first frame of each scene as a picture, for the landing to show while the scene's code loads (on a phone that
// waits for the intro to end), so the stage is never an empty box.
//
//   npm --prefix site run build            (the frames are read from the built site)
//   npm --prefix site run capture:posters  then build again, so the pictures are served
//
// The scene's frame page is opened alone at a speed so low that it stays at its first moment, in each language and each
// theme. The second demo is a whole desk (a JPEG of about 20 KB, taken at the desk's size, scaled down). The first and the
// third are objects on the page's own ground, so their pictures have none: a PNG with alpha, cut as the page cuts it (the
// thread of Talk at scale 1, or the pairing dialog alone on the field), at the size a screen of 900 px, or a phone's, gives
// the stage. It writes public/scene-posters/<scene>-<lang>-<theme>[-phone].<jpg|png> and source.json, which says which
// ui/src they were taken from: scripts/poster-frames.test.mjs fails when the app's source has moved on (the same guard as
// the captured screens).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../e2e/browser.mjs';
import { serve } from '../e2e/static-server.mjs';
import { uiSourceHash } from './ui-source-hash.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, '..', 'dist');
const out = resolve(here, '..', 'public', 'scene-posters');
mkdirSync(out, { recursive: true });

// the second demo's desk (a JPEG), and its form for a phone's screen
export const DESK = 'handoff';
// the first demo's thread: cut from the desk at scale 1 (scripts/scene.ts CROP), 744 tall (the stage on a 900 px screen: the
// thread's own height, on the middle of the screen under the bar), and on a phone the thread without its bars, 760 tall (the
// stage of an 844 px screen)
const TALK = { x: 301, y: 60, w: 617, h: 744 };
const TALK_PHONE = { w: 390, h: 760 };
// the third demo's field: the stage of a 900 px screen, and a phone's own screen under the bar
const PHONE = { w: 1296, h: 760 };
const PHONE_SCREEN = { w: 390, h: 788 };
const LANGS = {
  es: { path: '/scene/', locale: 'es-ES' },
  en: { path: '/en/scene/', locale: 'en-US' },
};

const server = await serve(dist);
const browser = await launch();

// a page of the site, alone, at its first moment
async function first(context, url) {
  const page = await context.newPage();
  await page.goto(`${server.url}${url}`);
  await page.waitForFunction(() => !!document.documentElement.dataset.sceneState, null, {
    timeout: 20000,
  });
  await page.waitForTimeout(1200);
  return page;
}
// an object on the page's ground: a PNG with nothing behind it
async function onNothing(path, url, viewport, clip, theme, locale, touch) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    isMobile: touch,
    hasTouch: touch,
    colorScheme: theme,
    locale,
  });
  const page = await first(context, url);
  await page.screenshot({ path, type: 'png', omitBackground: true, ...(clip ? { clip } : {}) });
  await context.close();
}

try {
  for (const [lang, cfg] of Object.entries(LANGS)) {
    for (const theme of ['dark', 'light']) {
      // the desk
      let context = await browser.newContext({
        // (the desk at its widest, 1296 by 810 as the page lays it at most: the stage's width shows it, from its top)
        viewport: { width: 1296, height: 810 },
        deviceScaleFactor: 0.6,
        colorScheme: theme,
        locale: cfg.locale,
      });
      let page = await first(context, `${cfg.path}${DESK}/?speed=0.0001`);
      await page.screenshot({
        path: join(out, `${DESK}-${lang}-${theme}.jpg`),
        type: 'jpeg',
        quality: 72,
      });
      await context.close();
      // its form for a phone's screen: the app's own phone layout, in a page of a phone's size
      context = await browser.newContext({
        viewport: { width: 390, height: 720 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        colorScheme: theme,
        locale: cfg.locale,
      });
      page = await first(context, `${cfg.path}${DESK}/phone/?speed=0.0001`);
      await page.screenshot({
        path: join(out, `${DESK}-${lang}-${theme}-phone.jpg`),
        type: 'jpeg',
        quality: 72,
      });
      await context.close();
      console.log(`${DESK} ${lang} ${theme}`);

      // the first demo
      await onNothing(
        join(out, `talk-${lang}-${theme}.png`),
        `${cfg.path}talk/?crop&speed=0.0001`,
        { width: 1280, height: TALK.y + TALK.h },
        { x: TALK.x, y: TALK.y, width: TALK.w, height: TALK.h },
        theme,
        cfg.locale,
        false,
      );
      await onNothing(
        join(out, `talk-${lang}-${theme}-phone.png`),
        `${cfg.path}talk/phone/?bare&speed=0.0001`,
        { width: TALK_PHONE.w, height: TALK_PHONE.h },
        null,
        theme,
        cfg.locale,
        true,
      );
      console.log(`talk ${lang} ${theme}`);

      // the third
      await onNothing(
        join(out, `phone-${lang}-${theme}.png`),
        `${cfg.path}phone/?solo&speed=0.0001`,
        { width: PHONE.w, height: PHONE.h },
        null,
        theme,
        cfg.locale,
        false,
      );
      await onNothing(
        join(out, `phone-${lang}-${theme}-phone.png`),
        `${cfg.path}phone/?solo&speed=0.0001`,
        { width: PHONE_SCREEN.w, height: PHONE_SCREEN.h },
        null,
        theme,
        cfg.locale,
        true,
      );
      console.log(`phone ${lang} ${theme}`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(
  join(out, 'source.json'),
  `${JSON.stringify({ uiSource: uiSourceHash() }, null, 2)}\n`,
);
