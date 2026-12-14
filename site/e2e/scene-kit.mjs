// What the browser tests share: the built site served, one browser, contexts closed after each test, and
// the reads a test makes of a scene's frame (the scene writes its state on the frame's <html>).
import { after, afterEach, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';
import { serve } from './static-server.mjs';

const dist = fileURLToPath(new URL('../dist', import.meta.url));

// Registers the suite's hooks and gives back what the tests use.
export function useSite() {
  const site = { server: null, browser: null };
  const opened = [];
  site.newContext = async (options) => {
    const context = await site.browser.newContext(options);
    // The Web Analytics beacon (src/analytics.ts) only reports for the real host: from a local address Cloudflare refuses
    // it with a CORS error, which says nothing about the page. The tests answer it themselves, so they need no network.
    await context.route(/^https:\/\/(static\.)?cloudflareinsights\.com\//, (route) => {
      const request = route.request();
      if (request.url().endsWith('.js'))
        return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
      return route.fulfill({
        status: 204,
        headers: { 'access-control-allow-origin': request.headers().origin ?? '*' },
      });
    });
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
