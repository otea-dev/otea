// Short videos of the assistant's floating button giving way, on the desk's real page (1366x768) over the
// harness's fixture data:
//   scroll   an item's page: scrolling down (the button steps back to its mark), up (whole again), and still
//   dock     the item's page read to where its decision is kept at the foot: the button stands above it
//   move     the button moving off a control it would cover (found on the page by scrolling it into place)
//   node scripts/toast-check/orb-videos.mjs --out <dir> [--only scroll,dock,move]
// Starts its own Vite dev server and stops it by its process id. Needs ffmpeg on the PATH; writes
// <case>.mp4 in the folder.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const out = resolve(opt('out', join(tmpdir(), 'otea-orb-videos')));
const only = opt('only', '').split(',').filter(Boolean);
mkdirSync(out, { recursive: true });
const W = 1366;
const H = 768;

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });

// The page's frames, as the browser paints them (the screencast of the devtools protocol): Playwright's own
// recorder needs an ffmpeg build this machine's copy is not, so the frames are kept with their times,
// laid out at 25 fps and encoded by the ffmpeg on the PATH.
async function record(page) {
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', (f) => {
    frames.push({ t: f.metadata.timestamp * 1000, data: f.data });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 88,
    maxWidth: W,
    maxHeight: H,
    everyNthFrame: 1,
  });
  return async (name) => {
    await cdp.send('Page.stopScreencast').catch(() => undefined);
    const dir = join(out, `.rec-${name}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const first = frames[0]?.t ?? 0;
    const end = (frames.at(-1)?.t ?? 0) + 400;
    let at = 0;
    let n = 0;
    for (let t = first; t < end; t += 40, n++) {
      while (at + 1 < frames.length && frames[at + 1].t <= t) at++;
      writeFileSync(
        join(dir, `f${String(n).padStart(5, '0')}.jpg`),
        Buffer.from(frames[at].data, 'base64'),
      );
    }
    const file = join(out, `${name}.mp4`);
    const run = spawnSync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-framerate',
        '25',
        '-i',
        join(dir, 'f%05d.jpg'),
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-crf',
        '26',
        '-preset',
        'fast',
        file,
      ],
      { stdio: 'inherit' },
    );
    rmSync(dir, { recursive: true, force: true });
    console.log(run.status === 0 ? file : `ffmpeg failed for ${name}`, `${n} frames`);
  };
}

async function open(scene) {
  const context = await browser.newContext({
    viewport: { width: W, height: H },
    colorScheme: 'light',
    locale: 'es',
  });
  await context.addInitScript(() => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', 'apart');
  });
  const page = await context.newPage();
  await page.goto(`${url}?scene=${scene}&off=1`);
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForTimeout(1800);
  return { context, page };
}

const paneAt = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector('.sheet');
    const view = [...document.querySelectorAll('.view')].find(
      (v) => v.scrollHeight > v.clientHeight,
    );
    const el = sheet && sheet.scrollHeight > sheet.clientHeight ? sheet : view;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });

async function wheel(page, dy, steps, pause = 60) {
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(pause);
  }
}

try {
  if (!only.length || only.includes('scroll')) {
    const { context, page } = await open('item-long');
    const at = await paneAt(page);
    await page.mouse.move(at.x - 200, at.y);
    const stop = await record(page);
    await page.waitForTimeout(1200);
    await wheel(page, 120, 10); // down: the button steps back to its mark
    await page.waitForTimeout(2200); // still: it is whole again
    await wheel(page, 120, 8);
    await page.waitForTimeout(400);
    await wheel(page, -90, 6); // up: whole at once
    await page.waitForTimeout(1500);
    await stop('scroll-item');
    await context.close();
  }

  if (!only.length || only.includes('dock')) {
    const { context, page } = await open('item-long');
    const at = await paneAt(page);
    await page.mouse.move(at.x - 200, at.y);
    const stop = await record(page);
    await page.waitForTimeout(1000);
    await wheel(page, 160, 14);
    await page.waitForTimeout(2600); // still: the button is above the dock, whole
    await wheel(page, -160, 14);
    await page.waitForTimeout(1500);
    await stop('dock');
    await context.close();
  }

  if (!only.length || only.includes('move')) {
    // Te toca: with the page at the top the button stands up the edge in the gap between two rows (the
    // whole button over a row's text would cover it); as the page goes up under it the gap is gone, and
    // it steps back to its mark in the gutter beyond the rows; at the foot of the page, where nothing is
    // under it, it is whole again at the corner. The person is still for a moment after each 60 px.
    const { context, page } = await open('toca');
    const at = await paneAt(page);
    await page.mouse.move(at.x - 300, at.y);
    const stop = await record(page);
    await page.waitForTimeout(2000);
    await wheel(page, 60, 8, 1500);
    await wheel(page, -60, 8, 1500);
    await page.waitForTimeout(800);
    await stop('move-off-a-control');
    await context.close();
  }
} finally {
  await browser.close();
  child.kill();
}
