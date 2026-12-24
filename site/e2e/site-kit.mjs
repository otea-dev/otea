// What the browser tests share: the built site served, one browser, contexts closed after each test, and a
// page opened with a note of what went wrong on it and of every request that left the site.
import { after, afterEach, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { launch } from './browser.mjs';
import { serve } from './static-server.mjs';

const dist = fileURLToPath(new URL('../dist', import.meta.url));

// The pages of the site's own, per language.
export const PAGES = {
  es: {
    home: '/',
    section: '/diagramas/',
    guide: '/diagramas/guia/',
    play: '/diagramas/probar/',
    privacy: '/privacidad/',
  },
  en: {
    home: '/en/',
    section: '/en/diagrams/',
    guide: '/en/diagrams/guide/',
    play: '/en/diagrams/try/',
    privacy: '/en/privacy/',
  },
};

export const DESK = { viewport: { width: 1440, height: 900 } };
export const PHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};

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
  // A page of the site, loaded: `problems` are its errors and failed requests, `outside` what it asked of
  // another host (the beacon apart).
  site.open = async (path, options = DESK) => {
    const context = await site.newContext(options);
    const page = await context.newPage();
    const problems = [];
    const outside = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    page.on('requestfailed', (r) => problems.push(`failed: ${r.url()}`));
    page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()}: ${r.url()}`));
    page.on('request', (r) => {
      const url = r.url();
      if (url.startsWith(site.server.url) || /^(data|blob):/.test(url)) return;
      if (!/^https:\/\/(static\.)?cloudflareinsights\.com\//.test(url)) outside.push(url);
    });
    await page.goto(site.server.url + path, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready).catch(() => {});
    return { page, problems, outside };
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

// The places of a page to look at, one after another: each of the home's scenes at the moments it names as
// still (data-still), else one window of scroll after another down to the foot.
export async function* stops(page) {
  const scenes = await page.evaluate(() => {
    if (!window.OteaHome || document.documentElement.dataset.mode === 'still') return [];
    return [...document.querySelectorAll('[data-scene]')].flatMap((el) =>
      el.dataset.still.split(',').map((t) => [el.dataset.scene, Number(t)]),
    );
  });
  const go = async (y) => {
    await page.evaluate((v) => scrollTo({ top: v, behavior: 'instant' }), y);
    await page.waitForTimeout(700);
  };
  for (const [scene, t] of scenes) {
    await go(await page.evaluate(([n, v]) => window.OteaHome.placeOf(n, v), [scene, t]));
    yield `${scene} at ${t}`;
  }
  // and what follows the scenes, or the whole of a plain page
  const [from, height, window_] = await page.evaluate(() => [
    document.querySelector('[data-scene]') && document.documentElement.dataset.mode !== 'still'
      ? (document.querySelector('#instalar')?.getBoundingClientRect().top ?? 0) + scrollY
      : 0,
    document.documentElement.scrollHeight,
    innerHeight,
  ]);
  for (let y = from; y < height; y += window_ * 0.8) {
    await go(y);
    yield `${Math.round(y)} px down`;
  }
}
