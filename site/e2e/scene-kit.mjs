// What the scene tests share: the built site served, one browser, contexts closed after each test, and the
// reads every scene test makes of a frame (the scene writes its state on the frame's <html>).
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';
import { serve } from './static-server.mjs';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
export const framesDir = process.env.FRAMES_DIR ?? join(tmpdir(), 'otea-site-frames');
mkdirSync(framesDir, { recursive: true });

export const LOCALES = { es: 'es-ES', en: 'en-US' };

// Registers the suite's hooks and gives back what the tests use.
export function useSite() {
  const site = { server: null, browser: null };
  const opened = [];
  site.newContext = async (options) => {
    const context = await site.browser.newContext(options);
    opened.push(context);
    return context;
  };
  before(async () => {
    site.server = await serve(dist);
    site.browser = await launch();
  });
  afterEach(async () => {
    for (const context of opened.splice(0)) await context.close().catch(() => {});
  });
  after(async () => {
    await site.browser?.close();
    await site.server?.close();
  });
  return site;
}

// The frame page on its own (a top-level page watches itself and plays at once), with every change of the
// scene's step written down as it happens (window.__steps).
export async function openFrame(site, url, lang, options = {}) {
  const context = await site.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
    locale: LOCALES[lang],
    ...options,
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.addInitScript(() => {
    window.__steps = [];
    const watch = () => {
      new MutationObserver(() => {
        const d = document.documentElement.dataset;
        if (d.sceneStep && window.__steps.at(-1) !== d.sceneStep) window.__steps.push(d.sceneStep);
      }).observe(document.documentElement, { attributes: true });
    };
    if (document.documentElement) watch();
    else document.addEventListener('DOMContentLoaded', watch);
  });
  await page.goto(site.server.url + url);
  return { page, problems };
}

export const attr = (page, name) => page.evaluate((n) => document.documentElement.dataset[n], name);

// The landing, with the scene's frame read through its iframe.
export async function openLanding(site, url, options = {}) {
  const context = await site.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    ...options,
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto(site.server.url + url);
  return { page, problems };
}

// The frame's own data, read from the landing: `id` is the scene's section.
export const frameAttr = (page, id, name) =>
  page.evaluate(
    ([i, n]) =>
      document.querySelector(`#${i} iframe`)?.contentDocument?.documentElement?.dataset[n],
    [id, name],
  );

export const toStage = (page, id) =>
  page.evaluate(
    (i) => document.querySelector(`#${i} [data-stage]`).scrollIntoView({ block: 'center' }),
    id,
  );

export const waitFrame = (page, id, name, value, timeout = 20000) =>
  page.waitForFunction(
    ([i, n, v]) =>
      document.querySelector(`#${i} iframe`)?.contentDocument?.documentElement?.dataset[n] === v,
    [id, name, value],
    { timeout },
  );

// The count of requestAnimationFrame calls made inside a page or frame over 1.2 s (the orb loop asks for one
// per tick while a mark plays; a scene that is off screen or finished asks for none).
export const countRaf = (target) =>
  target.evaluate(
    () =>
      new Promise((done) => {
        window.__raf = 0;
        setTimeout(() => done(window.__raf), 1200);
      }),
  );
export const watchRaf = (context) =>
  context.addInitScript(() => {
    window.__raf = 0;
    const ask = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) => {
      window.__raf++;
      return ask(fn);
    };
  });
