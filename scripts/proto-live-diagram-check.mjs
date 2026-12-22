// Drives the built live diagram prototype in headless Chromium: what a person does on the desk and
// the phone, the second round, frame times at 200 boxes, a clean console, and the pictures.
// usage: node scripts/proto-live-diagram-check.mjs <page.html> [pictures-dir]

import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const page_ = pathToFileURL(resolve(process.argv[2] ?? 'dist-proto/live-diagram.html')).href;
const out = resolve(process.argv[3] ?? 'dist-proto/pictures');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ headless: true });
const problems = [];
let failed = 0;
const check = (ok, what, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? ` (${detail})` : ''}`);
};

async function open(query, { w = 1366, h = 800, phone = false, motion = 'no-preference' } = {}) {
  const context = await browser.newContext({
    viewport: { width: w, height: h },
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: motion,
    deviceScaleFactor: phone ? 2 : 1,
  });
  const page = await context.newPage();
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) problems.push(`network request ${r.url()}`);
  });
  await page.goto(`${page_}${query}`);
  await page.waitForSelector('.dl-box');
  await page.waitForTimeout(1700);
  return page;
}

const box = (page, id) => page.locator(`.dl-box[data-id="${id}"]`);
const centre = async (locator) => {
  const r = await locator.boundingBox();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
const placeOf = (page, id) => box(page, id).evaluate((el) => el.style.transform);
const bar = (page) =>
  page
    .locator('.dl-count')
    .textContent({ timeout: 500 })
    .catch(() => '');
const settle = (page, ms = 500) => page.waitForTimeout(ms);

async function drag(page, from, to, steps = 12) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

// ---- the desk ----
{
  const page = await open('?theme=light');
  check((await page.locator('.dl-box').count()) === 12, 'twelve boxes drawn');

  const was = await placeOf(page, 'buscador');
  const from = await centre(box(page, 'buscador'));
  await drag(page, from, { x: from.x + 24, y: from.y + 18 });
  await settle(page);
  const moved = await placeOf(page, 'buscador');
  check(moved !== was, 'drag moves a box');
  check((await bar(page)) === '', 'a move is layout only: nothing to send');
  check(/solo acomodo/.test(await page.locator('.dl-said-toast').textContent()), 'and says so');
  await page.keyboard.press('Control+z');
  await settle(page);
  check((await placeOf(page, 'buscador')) === was, 'undo puts it back');
  await page.keyboard.press('Control+y');
  await settle(page);
  check((await placeOf(page, 'buscador')) === moved, 'redo moves it again');

  // Connect by dragging from a point of the box.
  await box(page, 'buscador').hover();
  const port = await centre(box(page, 'buscador').locator('[data-port="b"]'));
  await drag(page, port, await centre(box(page, 'db')));
  await settle(page, 700);
  check((await bar(page)).startsWith('1 cambio'), 'connect proposes an arrow', await bar(page));
  await page.locator('.dl-new-edge input').fill('indexa productos');
  await page.locator('.dl-new-edge input').press('Enter');
  await settle(page);
  await page.locator('.dl-new-edge select').selectOption('async');
  await settle(page);

  await page.keyboard.press('Escape');
  await page.locator('.dl-view').click({ position: { x: 20, y: 20 } });
  await box(page, 'cola').dblclick();
  await page.locator('.dl-box .dl-rename').fill('Cola de eventos');
  await page.keyboard.press('Enter');
  await settle(page);
  check((await bar(page)).startsWith('2 cambios'), 'rename in place', await bar(page));

  await page.locator('.dl-view').click({ position: { x: 20, y: 20 } });
  await box(page, 'sesiones').click();
  await page.keyboard.press('Delete');
  await settle(page);
  check((await bar(page)).startsWith('3 cambios'), 'Delete proposes removal', await bar(page));
  await page.keyboard.press('Control+z');
  await settle(page);
  check((await bar(page)).startsWith('2 cambios'), 'undo takes the removal back');
  await page.keyboard.press('Control+Shift+z');
  await settle(page);
  check((await bar(page)).startsWith('3 cambios'), 'and redo returns it');

  // A note and a question on a box, from its card.
  await page.locator('.dl-view').click({ position: { x: 20, y: 20 } });
  await box(page, 'db').click();
  await settle(page, 700);
  await page.getByRole('button', { name: 'Anotar' }).click();
  await page.locator('.dl-composer textarea').fill('Falta cada cuánto se respalda.');
  await page.keyboard.press('Control+Enter');
  await settle(page);
  check((await bar(page)).startsWith('4 cambios'), 'a note joins the changes', await bar(page));
  await page.getByRole('button', { name: 'Preguntar sobre esto' }).click();
  await page.locator('.dl-composer textarea').fill('¿Hay una réplica de lectura?');
  await page.getByRole('button', { name: 'Enviar pregunta' }).click();
  await settle(page);
  check(
    /sin respuesta todavía/.test(await page.locator('.dl-card').textContent()),
    'a question is sent at once and waits',
  );
  await page.getByRole('button', { name: 'Cerrar la ficha' }).click();

  // Carried into another zone: asks, and can be given back.
  await page.getByRole('button', { name: 'Encajar' }).click();
  await settle(page, 900);
  const home = await placeOf(page, 'imagenes');
  const into = await page.locator('.dl-zone[data-zone="externos"] rect').boundingBox();
  const grab = () => centre(box(page, 'imagenes'));
  await drag(page, await grab(), { x: into.x + into.width - 20, y: into.y + into.height / 2 });
  await settle(page);
  check((await page.locator('.dl-ask').count()) === 1, 'dropping into another zone asks');
  await page.getByRole('button', { name: 'Devolverla' }).click();
  await settle(page);
  check((await placeOf(page, 'imagenes')) === home, 'given back, it stands where it stood');
  await drag(page, await grab(), { x: into.x + into.width - 20, y: into.y + into.height / 2 });
  await settle(page);
  await page.getByRole('button', { name: 'Proponer el cambio' }).click();
  await settle(page);
  check((await bar(page)).startsWith('5 cambios'), 'proposed, it is a change', await bar(page));

  // Several at once.
  await page.getByRole('button', { name: 'Encajar' }).click();
  await settle(page, 900);
  const clients = await page.locator('.dl-zone[data-zone="clientes"] rect').boundingBox();
  await page.keyboard.down('Shift');
  await drag(
    page,
    { x: clients.x - 12, y: clients.y - 8 },
    { x: clients.x + clients.width + 6, y: clients.y + clients.height - 4 },
  );
  await page.keyboard.up('Shift');
  await settle(page);
  check(
    /2 seleccionadas/.test(await page.locator('.dl-many').textContent()),
    'Shift and drag selects several',
  );
  const before = await placeOf(page, 'web');
  await page.keyboard.press('ArrowLeft');
  await settle(page);
  check((await placeOf(page, 'web')) !== before, 'arrows move what is selected');
  await page.keyboard.press('Escape');
  check((await page.locator('.dl-many').count()) === 0, 'Escape lets go');

  // Zoom at the pointer, pan by the ground.
  const zoom = () => page.locator('.dl-percent').textContent();
  const z0 = await zoom();
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, -240);
  await settle(page);
  check((await zoom()) !== z0, 'the wheel zooms', `${z0} to ${await zoom()}`);
  const world = () => page.locator('.dl-world').evaluate((el) => el.style.transform);
  const w0 = await world();
  await drag(page, { x: 120, y: 500 }, { x: 260, y: 440 });
  check((await world()) !== w0, 'dragging the ground pans');
  await page.keyboard.press('0');
  await settle(page, 900);

  // The list, then send.
  await page.locator('.dl-count').click();
  await page.locator('.dl-bar-list summary').click();
  const read = await page.locator('.dl-bar-list pre').textContent();
  check(
    /Nueva conexión: Buscador → Base de datos «indexa productos» \(async\)/.test(read) &&
      /Renombrar «Cola de pedidos» a «Cola de eventos»/.test(read) &&
      /Quitar la caja «Caché de sesiones»/.test(read) &&
      /Mover «Imágenes del catálogo» de Plataforma a Servicios externos/.test(read) &&
      /diagrama · caja Base de datos · Falta cada cuánto/.test(read),
    'the agent reads each change as a clear line',
  );
  await page.screenshot({ path: join(out, '1366-claro-cambios.png') });
  await page.locator('.dl-count').click();
  await page.locator('.dl-add-note').click();
  await page.locator('.dl-general').fill('Lo importante es no perder pedidos.');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Mandar al agente' }).click();
  await settle(page);
  check(/Enviado a claude/.test(await bar(page)), 'sent', await bar(page));
  await box(page, 'api').click();
  await settle(page, 700);
  const offered = await page.locator('.dl-card button').allTextContents();
  check(
    offered.includes('Preguntar sobre esto') &&
      !offered.some((t) => ['Anotar', 'Quitar', 'Renombrar'].includes(t)),
    'once sent the round takes no more changes',
    offered.join(', '),
  );
  await page.getByRole('button', { name: 'Cerrar la ficha' }).click();

  // The second round keeps the person's layout and says how each request stands.
  const keep = await placeOf(page, 'buscador');
  await page.getByRole('button', { name: 'Ver la vuelta 2 (ejemplo)' }).click();
  await settle(page, 2200);
  check((await placeOf(page, 'buscador')) === keep, 'round 2 keeps where the person put a box');
  const panel = await page.locator('.dl-panel').textContent();
  check(
    /Lo que cambió/.test(panel) && /Receptor de pagos/.test(panel),
    'round 2 says what changed',
  );
  const standing = await page
    .locator('.dl-asked li')
    .evaluateAll((l) => l.map((x) => x.dataset.standing));
  check(
    standing.length === 5 && standing.includes('open') && standing.includes('moved'),
    'each request has a standing',
    standing.join(','),
  );
  check((await box(page, 'sesiones').getAttribute('data-mark')) === 'removed', 'removed is marked');
  check((await box(page, 'webhooks').getAttribute('data-mark')) === 'added', 'added is marked');
  check((await box(page, 'worker').getAttribute('data-mark')) === 'changed', 'changed is marked');
  await page.screenshot({ path: join(out, '1366-claro-vuelta2-tus-notas.png') });

  // Kept across a reload.
  await page.reload();
  await page.waitForSelector('.dl-box');
  await settle(page, 1200);
  check((await placeOf(page, 'buscador')) === keep, 'the layout survives a reload');
  await page.context().close();
}

// ---- less motion ----
{
  const page = await open('?theme=light', { motion: 'reduce' });
  await page.getByRole('radio', { name: 'Vuelta 2' }).click();
  const longest = await page.evaluate(() =>
    Math.max(0, ...document.getAnimations().map((a) => a.effect.getTiming().duration)),
  );
  check(longest <= 360, 'with less motion only short fades', `longest ${longest} ms`);
  const travels = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) =>
        a.effect.getKeyframes?.().some((k) => k.transform || k.translate || k.scale || k.x),
      )
      .map((a) => a.animationName ?? a.effect.target.className),
  );
  // The segmented switch of the prototype's own bar is the kit's.
  check(
    travels.filter((t) => !String(t).includes('knob')).length === 0,
    'and nothing travels',
    travels.join(),
  );
  await page.context().close();
}

// ---- the phone ----
{
  const page = await open('?theme=light', { w: 390, h: 844, phone: true });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((p, i) => ({ ...p, id: i })),
    });
  const zoom = () => page.locator('.dl-percent').textContent();
  const z0 = await zoom();
  await touch('touchStart', [
    { x: 150, y: 420 },
    { x: 240, y: 460 },
  ]);
  for (let i = 1; i <= 8; i++)
    await touch('touchMove', [
      { x: 150 - i * 7, y: 420 - i * 4 },
      { x: 240 + i * 7, y: 460 + i * 4 },
    ]);
  await touch('touchEnd', []);
  await settle(page);
  check((await zoom()) !== z0, 'two fingers zoom', `${z0} to ${await zoom()}`);
  await page.getByRole('button', { name: 'Encajar' }).tap();
  await settle(page, 900);
  await box(page, 'api').tap();
  await settle(page, 900);
  check((await page.locator('.dl-card').count()) === 1, 'a tap opens the card');
  check(
    /se hace en el escritorio/.test(await page.locator('.dl-card').textContent()),
    'and says what is done on the desk',
  );
  check((await page.locator('.dl-port, .dl-edit').count()) === 0, 'no moving or connecting');
  const spot = await placeOf(page, 'web');
  const p = await centre(box(page, 'web'));
  await touch('touchStart', [p]);
  // In steps, resting before lifting: one injected jump is a fling, and the next tap only stops it.
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove', [{ x: p.x + 5 * i, y: p.y + 4 * i }]);
    await settle(page, 30);
  }
  await settle(page, 300);
  await touch('touchEnd', []);
  await settle(page);
  check((await placeOf(page, 'web')) === spot, 'a finger dragged over a box pans, moves nothing');
  await page.getByRole('button', { name: 'Anotar' }).tap();
  await page.locator('.dl-composer textarea').fill('Que la API no guarde fotos.');
  await page.getByRole('button', { name: 'Guardar nota' }).tap();
  await settle(page);
  check((await bar(page)).startsWith('1 cambio'), 'a note from the phone', await bar(page));
  await page.getByRole('button', { name: 'Preguntar sobre esto' }).tap();
  await page.locator('.dl-composer textarea').fill('¿Cuánto aguanta?');
  await page.getByRole('button', { name: 'Enviar pregunta' }).tap();
  await settle(page);
  check(
    /sin respuesta todavía/.test(await page.locator('.dl-card').textContent()),
    'and a question',
  );
  await page.getByRole('button', { name: 'Cerrar la ficha' }).tap();
  await settle(page, 900);
  await page.screenshot({ path: join(out, '390-claro-nota.png') });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  check(wide <= 390, 'no sideways scroll', `${wide}px`);
  await page.context().close();
}

// ---- 200 boxes ----
for (const rate of [1, 4]) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const t0 = Date.now();
  await page.goto(`${page_}?theme=light&sample=big`);
  await page.waitForSelector('.dl-box');
  const first = Date.now() - t0;
  await settle(page, 2500);
  const count = await page.locator('.dl-box').count();
  const frames = async (gesture) => {
    await page.evaluate(() => {
      window.f = [];
      let last;
      const tick = (t) => {
        if (last !== undefined) window.f.push(t - last);
        last = t;
        window.raf = requestAnimationFrame(tick);
      };
      window.raf = requestAnimationFrame(tick);
    });
    await gesture();
    const f = await page.evaluate(() => {
      cancelAnimationFrame(window.raf);
      return window.f;
    });
    f.sort((a, b) => a - b);
    const q = (p) => f[Math.min(f.length - 1, Math.floor(p * f.length))] ?? 0;
    return { median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1) };
  };
  const step = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
  const zoomed = await frames(async () => {
    await page.mouse.move(683, 420);
    for (let i = 0; i < 30; i++) {
      await page.mouse.wheel(0, i < 15 ? -90 : 90);
      await step();
    }
  });
  const panned = await frames(async () => {
    await page.mouse.move(30, 120);
    await page.mouse.down();
    for (let i = 0; i < 30; i++) {
      await page.mouse.move(30 + i * 14, 120 + i * 6);
      await step();
    }
    await page.mouse.up();
  });
  await page.keyboard.press('0');
  await settle(page, 900);
  await page.locator('.dl-search input').fill('Servicio de conciliación');
  await page.keyboard.press('Enter');
  await settle(page, 1200);
  const held = page.locator('.dl-box[data-sel]').first();
  const at = await centre(held);
  const dragged = await frames(async () => {
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    for (let i = 1; i <= 30; i++) {
      await page.mouse.move(at.x + i * 6, at.y + i * 3);
      await step();
    }
    await page.mouse.up();
  });
  check(
    count === 200 && zoomed.median < 20 && panned.median < 20 && dragged.median < 34,
    `200 boxes at CPU /${rate}`,
    `first boxes ${first} ms; frame median/p95 ms: zoom ${zoomed.median}/${zoomed.p95}, pan ${panned.median}/${panned.p95}, drag ${dragged.median}/${dragged.p95}`,
  );
  await context.close();
}

// ---- pictures ----
const shot = (page, name) => page.screenshot({ path: join(out, `${name}.png`) });
for (const theme of ['light', 'dark']) {
  const word = theme === 'light' ? 'claro' : 'oscuro';
  for (const [w, h] of [
    [1366, 800],
    [1920, 1080],
  ]) {
    const page = await open(`?theme=${theme}`, { w, h });
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForSelector('.dl-box');
    await settle(page, 1700);
    await shot(page, `${w}-${word}-vuelta1`);
    await box(page, 'api').click();
    await settle(page, 900);
    await shot(page, `${w}-${word}-ficha`);
    await page.getByRole('radio', { name: 'Vuelta 2' }).click();
    await settle(page, 2200);
    await shot(page, `${w}-${word}-vuelta2`);
    await page.getByRole('radio', { name: '200 cajas' }).click();
    await page.getByRole('radio', { name: 'Vuelta 1' }).click();
    await settle(page, 2200);
    await shot(page, `${w}-${word}-200`);
    await page.locator('.dl-search input').fill('Servicio de conciliación');
    await page.keyboard.press('Enter');
    await settle(page, 1500);
    await shot(page, `${w}-${word}-200-cerca`);
    await page.context().close();
  }
  let page = await open(`?theme=${theme}`, { w: 390, h: 844, phone: true });
  await shot(page, `390-${word}-vuelta1`);
  await box(page, 'api').tap();
  await settle(page, 900);
  await shot(page, `390-${word}-ficha`);
  page = await open(`?theme=${theme}&round=2`, { w: 390, h: 844, phone: true });
  await shot(page, `390-${word}-vuelta2`);
  await page.locator('.dl-panel-pill').tap();
  await settle(page, 900);
  await shot(page, `390-${word}-cambios`);
  await page.context().close();
}

// ---- eight frames of the round change ----
{
  const page = await open('?theme=light');
  await page.evaluate(async () => {
    [...document.querySelectorAll('[role="radio"]')]
      .find((b) => b.textContent === 'Vuelta 2')
      .click();
    await new Promise((r) => setTimeout(r, 0));
    window.held = document.getAnimations();
    for (const a of window.held) a.pause();
  });
  // The camera glides on its own clock: let it arrive, so each frame shows one instant of the rest.
  await settle(page, 900);
  check(
    (await page.evaluate(() => window.held.filter((a) => a.playState === 'paused').length)) > 20,
    'the round change is animated',
  );
  const times = [0, 150, 300, 480, 660, 850, 1050, 1500];
  for (const [i, t] of times.entries()) {
    await page.evaluate((now) => {
      for (const a of window.held) a.currentTime = now;
      // A paused animation never finishes: the old strokes are taken away when their fade ends.
      if (now >= 420) for (const g of document.querySelectorAll('.dl-was-line')) g.remove();
    }, t);
    await shot(page, `cambio-de-vuelta-${i + 1}-${String(t).padStart(4, '0')}ms`);
  }
  await page.context().close();
}

check(problems.length === 0, 'console clean, nothing fetched', problems.slice(0, 5).join(' | '));
await browser.close();
console.log(failed ? `${failed} failed` : `all passed; pictures in ${out}`);
process.exit(failed ? 1 : 0);
