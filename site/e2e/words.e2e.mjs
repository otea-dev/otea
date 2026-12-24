// The words as they stand on the screen (e2e/text-kit.mjs), at every place a page is looked at: the home's
// scenes where each says it is still, else one window after another down to the foot. No text lies over
// other text, nothing is cut at the narrow widths, and everything stands out from its ground in both themes.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PAGES, stops, useSite } from './site-kit.mjs';
import { readText } from './text-kit.mjs';
import { twice } from './twice.mjs';

const site = useSite();

const view = (width, height, colorScheme, motion = 'no-preference') => ({
  viewport: { width, height },
  colorScheme,
  reducedMotion: motion,
  hasTouch: width < 760,
  isMobile: width < 760,
});

async function faults(path, options) {
  const { page } = await site.open(path, options);
  await page.waitForTimeout(800);
  const found = new Map();
  let lines = 0;
  for await (const at of stops(page)) {
    const got = await readText(page);
    lines += got.lines;
    for (const kind of ['over', 'cut', 'faint']) {
      for (const what of got[kind]) found.set(`${kind}: ${what}`, at);
    }
  }
  assert.ok(lines > 20, `${path}: words were read (${lines} lines)`);
  await page.context().close();
  return [...found].map(([what, at]) => `${what}  [${at}]`);
}

const check = (path, options) =>
  test(`${path} ${options.viewport.width}x${options.viewport.height} ${options.colorScheme}${options.reducedMotion === 'reduce' ? ' still' : ''}`, (t) =>
    twice(t, async () => assert.deepEqual(await faults(path, options), [])));

describe('the home', () => {
  check(PAGES.es.home, view(1440, 900, 'dark'));
  check(PAGES.en.home, view(1440, 900, 'light'));
  check(PAGES.es.home, view(390, 844, 'light'));
  check(PAGES.en.home, view(320, 640, 'dark'));
  check(PAGES.es.home, view(1440, 900, 'light', 'reduce'));
  check(PAGES.es.home, view(390, 844, 'dark', 'reduce'));
});

describe('the other pages', () => {
  for (const [lang, other] of [
    ['es', 'en'],
    ['en', 'es'],
  ]) {
    for (const page of ['section', 'guide', 'play', 'privacy']) {
      // each language is seen in one theme on the desk and in the other on a narrow phone
      const [desk, phone] = lang === 'es' ? ['light', 'dark'] : ['dark', 'light'];
      check(PAGES[lang][page], view(1440, 900, desk));
      check(PAGES[lang][page], view(320, 640, phone));
    }
  }
});
