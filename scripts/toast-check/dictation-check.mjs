// The whole tap of dictation in a real browser, on a narrow phone and on the desk: one tap starts
// it and it goes on listening, a second box rises over the message box, which does not change (same
// place, same size, drawn over the new one; a thread at its foot stays there), the words land in it,
// and a second tap ends it and leaves nothing behind. And its look: the microphone on is one red dot
// that beats (still where motion is reduced), red is said of nothing else, and neither the box, its
// halo nor the stop button is blue. Chrome's fake microphone speaks; the model is a stand-in
// (`ear=fake`, main.tsx). Exit code 1 on the first thing that does not hold.
//
//   node scripts/toast-check/dictation-check.mjs
//
// Starts its own Vite dev server (serve.mjs) on a free port and stops it.
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const SIZES = [
  { name: 'phone 390', width: 390, height: 844, phone: true },
  { name: 'phone 360', width: 360, height: 640, phone: true },
  { name: 'desk', width: 1280, height: 860, phone: false },
  { name: 'desk dark, still', width: 1280, height: 860, phone: false, dark: true, still: true },
];

// What the strip and the box are painted with, as red, blue or neither (runs in the page).
function paint() {
  const strip = document.querySelector('.vc-strip:not([data-leaving])');
  const box = document.querySelector('.hb-composer');
  const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const hue = (colour) => {
    ink.clearRect(0, 0, 1, 1);
    ink.fillStyle = colour;
    ink.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data;
    if (a === 0) return 'none';
    if (r > g * 1.8 && r > b * 1.8) return 'red';
    return b - r > 30 ? 'blue' : 'neutral';
  };
  const mark = strip.querySelector('.vc-mark');
  const stop = strip.querySelector('.vc-stop');
  const dot = () => ({
    colour: hue(getComputedStyle(mark).backgroundColor),
    // what each animation changes
    moves: mark
      .getAnimations()
      .map((a) =>
        [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))]
          .filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k))
          .join(),
      ),
  });
  const kind = strip.dataset.kind;
  const on = dot();
  // Red is only for «the microphone is on»: not while it gets ready, nor once it is off.
  const off = ['preparing', 'finishing'].map((each) => {
    strip.dataset.kind = each;
    return { kind: each, ...dot() };
  });
  strip.dataset.kind = kind;
  return {
    on,
    off,
    parts: strip.querySelectorAll('.vc-mark, .vc-mark *').length,
    word: strip.querySelector('.vc-word').textContent,
    box: hue(getComputedStyle(box).borderTopColor),
    halo: hue(getComputedStyle(strip.querySelector('.vc-halo-ring')).stroke),
    stop: [
      hue(getComputedStyle(stop).backgroundColor),
      hue(getComputedStyle(stop.querySelector('.vc-square')).backgroundColor),
    ],
    stopEdge: getComputedStyle(stop).borderTopWidth,
  };
}

function measure() {
  const rect = (el) => el?.getBoundingClientRect();
  const strip = document.querySelector('.vc-strip:not([data-leaving])');
  const box = document.querySelector('.hb-composer');
  const mic = box?.querySelector('.vc-mic');
  const field = box?.querySelector('textarea');
  const chat = document.querySelector('.hb-chat');
  const row = rect(strip?.querySelector('.vc-strip-in'));
  const around = rect(box);
  // Just under the box's top edge, where the second box's sides still go down.
  const top = document.elementFromPoint(around.left + 2, around.top + around.height / 4);
  return {
    state: mic?.getAttribute('data-state') ?? null,
    strip: strip?.getAttribute('data-kind') ?? null,
    left: document.querySelectorAll('.vc-strip').length,
    // Over the box's top border, its whole width: the line between them is the box's own.
    joined:
      !!row && Math.abs(row.bottom - around.top) < 2 && Math.abs(row.width - around.width) < 1,
    under: !!top && box.contains(top),
    mic: Math.round(rect(mic)?.top ?? 0),
    box: [around.left, around.top, around.width, around.height].map(Math.round).join(),
    boxBottom: Math.round(around?.bottom ?? 0),
    foot: chat ? chat.scrollHeight - chat.scrollTop - chat.clientHeight : 0,
    value: field?.value ?? '',
  };
}

const server = await startVite();
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
let failed = 0;
try {
  for (const size of SIZES) {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      hasTouch: size.phone,
      isMobile: size.phone,
      permissions: ['microphone'],
      colorScheme: size.dark ? 'dark' : 'light',
      reducedMotion: size.still ? 'reduce' : 'no-preference',
    });
    const page = await context.newPage();
    await page.goto(`${server.url}?scene=hablar&ear=fake${size.phone ? '&phone=1' : ''}`);
    await page.waitForSelector('.hb-composer .vc-mic');
    await page.waitForTimeout(800);
    const before = await page.evaluate(measure);
    await page.click('.hb-composer .vc-mic');
    await page.waitForTimeout(4000);
    const during = await page.evaluate(measure);
    const look = await page.evaluate(paint);
    // The person writes on until the box grows a line or two: it goes on listening.
    await page.locator('.hb-composer textarea').focus();
    await page.keyboard.type(' y algo que escribo yo mismo'.repeat(4));
    await page.waitForTimeout(800);
    const grown = await page.evaluate(measure);
    await page.click('.hb-composer .vc-mic');
    await page.waitForTimeout(1500);
    const after = await page.evaluate(measure);
    const wrong = [
      grown.state !== 'listening' && `not listening once the box grew (${grown.state})`,
      !grown.joined && 'the second box left the box as it grew',
      during.state !== 'listening' && `not listening (${during.state})`,
      !['listening', 'loading'].includes(during.strip) && `no second box (${during.strip})`,
      !during.joined && 'the second box is not on the box',
      !during.under && 'the box is not drawn over the second one',
      during.box !== before.box && `the box changed (${before.box} to ${during.box})`,
      before.foot < 2 && during.foot >= 2 && `the thread left its foot (${during.foot})`,
      !during.value.includes('mundo entero.') && `no words in the box (${during.value})`,
      after.state !== null && `still ${after.state} after the second tap`,
      after.left !== 0 && 'the strip stayed',
      after.boxBottom !== before.boxBottom && 'the box stayed moved',
      !after.value.includes('mundo entero.') && `the words were lost (${after.value})`,
      !look.word && 'no words for what it does',
      look.parts !== 1 && `the mark is ${look.parts} elements, not one dot`,
      look.on.colour !== 'red' && `the dot is ${look.on.colour} with the microphone on`,
      size.still && look.on.moves.length > 0 && 'the dot moves where motion is reduced',
      !size.still &&
        look.on.moves.join() !== 'opacity' &&
        `the dot does not beat by its opacity alone (${look.on.moves.join() || 'still'})`,
      ...look.off.map(
        (d) =>
          (d.colour === 'red' || d.moves.length > 0) &&
          `the dot says the microphone is on while ${d.kind} (${d.colour}, ${d.moves.join()})`,
      ),
      look.box === 'blue' && 'the box is blue while it listens',
      look.halo === 'blue' && 'the halo is blue',
      look.stop.includes('blue') && `the stop button is blue (${look.stop.join()})`,
      look.stopEdge !== '1px' && `the stop button has no thin border (${look.stopEdge})`,
    ].filter(Boolean);
    console.log(`${size.name}: ${wrong.length === 0 ? 'ok' : wrong.join('; ')}`);
    failed += wrong.length;
    await context.close();
  }
  // The phone's send-back box draws its edge as an inner shadow: quiet too while it listens.
  const sheet = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    permissions: ['microphone'],
  });
  const back = await sheet.newPage();
  await back.goto(`${server.url}?scene=item-advice&ear=fake&phone=1`);
  await back.click('.p-dock button.quiet[data-move]');
  await back.click('.p-sb .vc-mic');
  await back.waitForTimeout(3000);
  const edge = await back.evaluate(() => {
    const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const shadow = getComputedStyle(document.querySelector('.p-sb-area')).boxShadow;
    ink.fillStyle = shadow.split(' 0px')[0];
    ink.fillRect(0, 0, 1, 1);
    const [r, , b] = ink.getImageData(0, 0, 1, 1).data;
    const strip = document.querySelector('.vc-strip:not([data-leaving])');
    return { strip: strip?.getAttribute('data-kind') ?? null, blue: b - r > 30, shadow };
  });
  const bad = [
    !['listening', 'loading'].includes(edge.strip) && `no second box (${edge.strip})`,
    edge.blue && `the box is blue while it listens (${edge.shadow})`,
  ].filter(Boolean);
  console.log(`phone send back: ${bad.length === 0 ? 'ok' : bad.join('; ')}`);
  failed += bad.length;
  await sheet.close();

  // With no microphone it says so in words, with no red: nothing is on.
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('no', 'NotAllowedError'));
  });
  const page = await context.newPage();
  await page.goto(`${server.url}?scene=hablar&ear=fake`);
  await page.click('.hb-composer .vc-mic');
  await page.waitForSelector('.vc-box[data-kind="error"] p');
  const said = await page.evaluate(() => {
    const words = document.querySelector('.vc-box[data-kind="error"] p');
    const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    ink.fillStyle = getComputedStyle(words, '::before').backgroundColor;
    ink.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data;
    return { words: words.textContent, red: a > 0 && r > g * 1.8 && r > b * 1.8 };
  });
  const wrong = [!said.words && 'no words', said.red && 'a red mark with no microphone'].filter(
    Boolean,
  );
  console.log(`no microphone: ${wrong.length === 0 ? 'ok' : wrong.join('; ')}`);
  failed += wrong.length;
  await context.close();
} finally {
  await browser.close();
  server.child.kill();
}
process.exit(failed === 0 ? 0 : 1);
