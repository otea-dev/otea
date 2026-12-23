// The live diagram of a hand-in, end to end, on a served desk: an agent hands in a diagram; the
// person opens the review, moves a box, notes another, proposes to take one out, asks about one and
// sends back; `otea show` prints the note and the proposal; the agent answers and hands in a second
// round, and the canvas shows what changed, the box where it was left and the note of before. The
// same round trip is run on a `.diagram.json`, on a Mermaid flowchart and on a diagram of a real size
// (40 boxes, 60 arrows, 6 zones), with what each takes to open, how a drag holds its frames, how
// large the names open and what lies over what.
//
//   node scripts/toast-check/diagram-e2e.mjs [--out <dir>]
//
// Everything runs in a throwaway folder with its own OTEA_HOME and a free port: never your own Otea
// or port 4400. Needs a built UI (npm run build:ui) and Playwright's Chromium.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const exec = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? resolve(args[outAt + 1]) : undefined;
if (out) mkdirSync(out, { recursive: true });

const run = mkdtempSync(join(tmpdir(), 'otea-diagram-e2e-'));
const home = join(run, 'home');
const project = join(run, 'tienda');
for (const dir of [home, project]) mkdirSync(dir, { recursive: true });

const env = {
  ...process.env,
  OTEA_HOME: home,
  LC_ALL: 'en_US.UTF-8',
  LANG: 'en_US.UTF-8',
  OTEA_SESSION_READ_MS: '60000',
};
delete env.LC_MESSAGES;
delete env.OTEA_AGENT;
const otea = async (argv, as) => {
  const full = [join(repo, 'bin', 'otea.mjs'), ...(as ? ['--as', as] : []), ...argv];
  try {
    return (await exec(process.execPath, full, { cwd: project, env, windowsHide: true })).stdout;
  } catch (error) {
    throw new Error(`otea ${argv.join(' ')} failed: ${error.stderr || error.message}`);
  }
};

// ---- the three diagrams ----

const zones = [
  { id: 'cliente', label: 'Cliente' },
  { id: 'tienda', label: 'Tienda' },
  { id: 'datos', label: 'Datos' },
];
const box = (id, label, kind, zone, more = {}) => ({ id, label, kind, zone, ...more });
const link = (id, from, to, label, style = 'sync') => ({ id, from, to, label, style });
const json = (doc) => `${JSON.stringify(doc, null, 2)}\n`;

const small = {
  format: 1,
  title: 'Cobro de un pedido',
  zones,
  nodes: [
    box('app', 'App de la tienda', 'client', 'cliente'),
    box('api', 'API de pedidos', 'service', 'tienda', {
      description: 'Toma el pedido y pide el cobro.',
      files: ['src/api/pedidos.ts'],
    }),
    box('cobros', 'Cobros', 'service', 'tienda'),
    box('avisos', 'Avisos por correo', 'worker', 'tienda'),
    box('pedidos', 'Pedidos', 'store', 'datos'),
    box('pasarela', 'Pasarela de pago', 'external', undefined),
  ],
  edges: [
    link('e1', 'app', 'api', 'envía el pedido'),
    link('e2', 'api', 'pedidos', 'guarda'),
    link('e3', 'api', 'cobros', 'pide el cobro'),
    link('e4', 'cobros', 'pasarela', 'cobra', 'secret'),
    link('e5', 'api', 'avisos', 'pedido tomado', 'async'),
  ],
};
// Round 2: a queue between the API and the notices, and the database renamed.
const smallNext = {
  ...small,
  nodes: [
    ...small.nodes.map((n) => (n.id === 'pedidos' ? { ...n, label: 'Base de pedidos' } : n)),
    box('cola', 'Cola de avisos', 'queue', 'tienda'),
  ],
  edges: [
    ...small.edges.filter((e) => e.id !== 'e5'),
    link('e6', 'api', 'cola', 'pedido tomado', 'async'),
    link('e7', 'cola', 'avisos', 'de a uno', 'async'),
  ],
};

const mermaid = `flowchart LR
  subgraph cliente[Cliente]
    app[App de la tienda]
  end
  subgraph tienda[Tienda]
    api[API de pedidos]
    cobros[Cobros]
    avisos[Avisos por correo]
  end
  subgraph datos[Datos]
    pedidos[(Pedidos)]
  end
  pasarela[Pasarela de pago]
  app -->|envía el pedido| api
  api -->|guarda| pedidos
  api -->|pide el cobro| cobros
  cobros -->|cobra| pasarela
  api -.->|pedido tomado| avisos
`;
const mermaidNext = mermaid
  .replace('pedidos[(Pedidos)]', 'pedidos[(Base de pedidos)]')
  .replace('avisos[Avisos por correo]', 'avisos[Avisos por correo]\n    cola[Cola de avisos]')
  .replace(
    'api -.->|pedido tomado| avisos',
    'api -.->|pedido tomado| cola\n  cola -.->|de a uno| avisos',
  );

// 40 boxes in 6 zones (39 of them) and 60 arrows, the same every run.
function large() {
  const groups = [
    ['web', 'Web', 'client', ['Tienda web', 'App móvil', 'Panel', 'Mostrador', 'Kiosco']],
    [
      'entrada',
      'Entrada',
      'service',
      ['Puerta de enlace', 'Sesiones', 'Límites', 'Búsqueda', 'Catálogo', 'Precios'],
    ],
    [
      'compra',
      'Compra',
      'service',
      [
        'Carrito',
        'Pedidos',
        'Cupones',
        'Stock',
        'Envíos',
        'Devoluciones',
        'Facturas',
        'Impuestos',
        'Reservas',
      ],
    ],
    [
      'pagos',
      'Pagos',
      'service',
      ['Cobros', 'Reembolsos', 'Antifraude', 'Conciliación', 'Billetera', 'Cuotas', 'Comisiones'],
    ],
    [
      'datos',
      'Datos',
      'store',
      [
        'Base de pedidos',
        'Base de clientes',
        'Base de pagos',
        'Caché',
        'Índice de búsqueda',
        'Archivo',
      ],
    ],
    [
      'avisos',
      'Avisos',
      'worker',
      ['Cola de avisos', 'Correo', 'Mensajes', 'Notificaciones', 'Plantillas', 'Reintentos'],
    ],
  ];
  const nodes = [];
  for (const [zone, , kind, names] of groups)
    nodes.push(...names.map((name, i) => box(`${zone}${i + 1}`, name, kind, zone)));
  nodes.push(box('banco', 'Banco', 'external', undefined));
  let seed = 7;
  const pick = (n) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const words = ['pide', 'guarda', 'lee', 'avisa', 'consulta', 'envía'];
  const edges = [];
  const joined = new Set();
  const join_ = (from, to) => {
    if (from === to || joined.has(`${from}>${to}`) || joined.has(`${to}>${from}`)) return false;
    joined.add(`${from}>${to}`);
    const n = edges.length + 1;
    edges.push(link(`a${n}`, from, to, n % 3 === 0 ? words[pick(words.length)] : undefined));
    return true;
  };
  // Every box hangs from one a little before it, then arrows forward until there are 60.
  nodes.slice(1).forEach((n, i) => {
    join_(nodes[Math.max(0, i - pick(7))].id, n.id);
  });
  while (edges.length < 60) {
    const a = pick(nodes.length - 1);
    join_(nodes[a].id, nodes[Math.min(nodes.length - 1, a + 1 + pick(9))].id);
  }
  return {
    format: 1,
    title: 'La tienda entera',
    zones: groups.map(([id, label]) => ({ id, label })),
    nodes,
    edges,
  };
}
const big = large();
const bigNext = {
  ...big,
  nodes: [
    ...big.nodes.map((n) => (n.id === 'compra2' ? { ...n, label: 'Pedidos y ventas' } : n)),
    box('cola', 'Cola de pagos', 'queue', 'pagos'),
  ],
  edges: [
    ...big.edges.filter((e) => e.id !== 'a60'),
    link('n1', 'pagos1', 'cola', 'encola'),
    link('n2', 'cola', 'pagos4', 'de a uno', 'async'),
  ],
};

const scenarios = [
  {
    prefix: '',
    title: 'Dibujar el cobro de un pedido',
    file: 'cobro.diagram.json',
    first: json(small),
    next: json(smallNext),
    boxes: 6,
    move: 'pasarela',
    note: 'api',
    remove: 'avisos',
    arrow: 'e4',
    added: 'cola',
    changed: 'pedidos',
  },
  {
    prefix: 'mmd-',
    title: 'Dibujar el cobro en Mermaid',
    file: 'cobro.mmd',
    first: mermaid,
    next: mermaidNext,
    boxes: 6,
    move: 'pasarela',
    note: 'api',
    remove: 'avisos',
    arrow: 'cobros->pasarela',
    added: 'cola',
    changed: 'pedidos',
  },
  {
    prefix: 'big-',
    title: 'Dibujar la tienda entera',
    file: 'tienda.diagram.json',
    first: json(big),
    next: json(bigNext),
    boxes: 40,
    move: 'banco',
    note: 'compra2',
    remove: 'avisos6',
    arrow: 'a3',
    added: 'cola',
    changed: 'compra2',
  },
];

const write = (name, text) => {
  const path = join(project, name);
  writeFileSync(path, text);
  return path;
};

// The phone reaches the desk by a name of its own, mapped to this computer, on a port chosen first.
const LAN = 'phone.localhost';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const freePort = () =>
  new Promise((ok) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => ok(port));
    });
  });

async function startDesk(port) {
  const server = spawn(
    process.execPath,
    [join(repo, 'site', 'scripts', 'throwaway-desk.mjs'), String(port), LAN],
    { cwd: project, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let log = '';
  const up = await new Promise((ok, fail) => {
    const feed = (data) => {
      log += data;
      const found = log.match(/\{.*\}/);
      if (found) ok(JSON.parse(found[0]));
    };
    server.stdout.on('data', feed);
    server.stderr.on('data', feed);
    server.once('exit', () => fail(new Error(`the desk stopped before serving: ${log}`)));
    setTimeout(() => fail(new Error('the desk did not start')), 30000);
  });
  const id = JSON.parse(await otea(['projects', 'current', '--json'])).id;
  const origin = `http://127.0.0.1:${up.port}`;
  return {
    link: `${origin}/auth?token=${up.token}&next=${encodeURIComponent(`/p/${id}/`)}`,
    lan: `${origin}/p/${id}/#/lan`,
    home: `http://${LAN}:${port}/p/${id}/`,
    // Ends the server this run started (it goes when its input does), and nothing else.
    stop: () => {
      server.stdin.end();
      server.kill();
    },
  };
}

async function pairPhone(browser, server, port) {
  const computer = await desk(browser, server.link, {});
  await computer.page.goto(server.lan);
  await computer.page.reload();
  await computer.page.locator('svg.qr').first().waitFor({ timeout: 20000 });
  const code = (await computer.page.locator('.lan-code').first().textContent()).match(
    /[A-Z0-9]{4}-[A-Z0-9]{4}/,
  )?.[0];
  assert.ok(code, 'no pairing code');
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: ANDROID,
    locale: 'es-AR',
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://${LAN}:${port}/pair#code=${code}`);
  await page.getByRole('button', { name: 'Emparejar este teléfono' }).tap();
  await page.getByRole('button', { name: 'Abrir Otea' }).tap();
  // The on-screen guide may tell a moment over the page at any time: put it away.
  const guide = page.locator('.gd-box');
  await page.addLocatorHandler(guide, async () => {
    await guide.getByRole('button', { name: 'Entendido' }).first().tap();
  });
  await page.locator('.app').waitFor();
  await sleep(1500);
  await computer.context.close();
  return { context, page };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const errors = [];

async function desk(browser, link_, { width = 1366, height = 820, scheme = 'light', title }) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: scheme,
    locale: 'es-AR',
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const scripts = [];
  page.on('request', (r) => r.resourceType() === 'script' && scripts.push(r.url()));
  await page.goto(link_);
  if (!title) return { context, page, scripts };
  await page.getByText(title).first().click();
  // Not «Revisar uno por uno», the list's own way through everything that waits.
  const open = page.getByRole('button', { name: /^(Leer uno a uno|Revisar la entrega)/ }).first();
  await open.waitFor();
  return { context, page, open, scripts };
}

const shot = async (page, name) => {
  if (out) await page.screenshot({ path: join(out, `${name}.png`) });
};

const canvas = (page) => page.locator('.dl-root');
const boxOf = (page, id) => page.locator(`.dl-box[data-id="${id}"]`);
const at = (locator) =>
  locator.evaluate((el) => {
    const found = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.style.transform);
    return { x: Number(found?.[1]), y: Number(found?.[2]) };
  });

// Opens the canvas and answers how long from the press to every box drawn.
async function openCanvas(session, boxes) {
  // The item's sheet arrives first: a click on a button still in flight is lost.
  await sleep(900);
  const from = Date.now();
  try {
    await session.open.click({ timeout: 15000 });
    await canvas(session.page).waitFor();
    await session.page.waitForFunction(
      (n) => document.querySelectorAll('.dl-box').length >= n,
      boxes,
      { polling: 'raf' },
    );
  } catch (error) {
    await shot(session.page, 'failed');
    throw new Error(
      `no canvas\n${errors.join('\n')}\n${(await session.page.locator('body').innerText()).slice(0, 1500)}\n${error.message}`,
    );
  }
  const took = Date.now() - from;
  await sleep(1400);
  return took;
}

// A box's name on the screen, in px: its size by the camera's zoom.
const nameSize = (page) =>
  page.evaluate(() => {
    const box_ = document.querySelector('.dl-box:not([data-mine~="removed"])');
    const k = box_.getBoundingClientRect().width / box_.offsetWidth;
    return (
      Math.round(parseFloat(getComputedStyle(box_.querySelector('.dl-title')).fontSize) * k * 10) /
      10
    );
  });

// What lies over what among the boxes, the words of the arrows, the zones and their names.
const overlaps = (page) =>
  page.evaluate(() => {
    const rects = (selector) =>
      [...document.querySelectorAll(selector)]
        .map((el) => ({ name: el.dataset.id ?? el.textContent, r: el.getBoundingClientRect() }))
        .filter((x) => x.r.width > 0 && x.r.height > 0);
    const cross = (a, b) =>
      a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const holds = (a, b) =>
      a.left <= b.left + 1 &&
      a.top <= b.top + 1 &&
      a.right >= b.right - 1 &&
      a.bottom >= b.bottom - 1;
    const between = (one, two, same) => {
      const found = [];
      one.forEach((a, i) => {
        two.forEach((b, j) => {
          if (same && j <= i) return;
          if (cross(a.r, b.r)) {
            const w = Math.round(Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left));
            const h = Math.round(Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top));
            found.push(`${a.name} / ${b.name} ${w}x${h}px`);
          }
        });
      });
      return found;
    };
    const boxes = rects('.dl-view .dl-box');
    const words = rects('.dl-view .dl-label');
    const names = rects('.dl-view .dl-zone-name');
    const pins = rects('.dl-view .dl-pin, .dl-view .dl-pin-svg circle');
    // The grounds alone: a zone's name is in a group of its own, checked against the boxes.
    const grounds = [...document.querySelectorAll('.dl-view .dl-under .dl-zone > rect')].map(
      (el) => ({ name: el.parentElement.getAttribute('data-zone'), r: el.getBoundingClientRect() }),
    );
    const zonesCrossed = [];
    grounds.forEach((a, i) => {
      grounds.forEach((b, j) => {
        if (j > i && cross(a.r, b.r) && !holds(a.r, b.r) && !holds(b.r, a.r))
          zonesCrossed.push(`${a.name} / ${b.name}`);
      });
    });
    return {
      boxes: between(boxes, boxes, true),
      zones: zonesCrossed,
      'words over boxes': between(words, boxes),
      'words over words': between(words, words, true),
      'zone names over boxes': between(names, boxes),
      // The numbers of notes and questions.
      'pins over zone names': between(pins, names),
      'pins over pins': between(pins, pins, true),
    };
  });
// Says what lies over what, and fails if anything does.
async function nothingOver(page, where) {
  const found = await overlaps(page);
  const said = Object.entries(found)
    .map(([what, list]) =>
      list.length ? `${what} ${list.length} (${list.slice(0, 4).join('; ')})` : `${what} 0`,
    )
    .join(', ');
  console.log(`${where} over: ${said}`);
  assert.deepEqual(Object.values(found).flat(), [], `${where}: something lies over something`);
  await mapTellsSomething(page, where);
}

// The small map, when it stands, frames what is in sight: never every box of it.
async function mapTellsSomething(page, where) {
  const all = await page.evaluate(() => {
    const map = document.querySelector('.dl-view .dl-map');
    if (!map || getComputedStyle(map).visibility === 'hidden') return false;
    const frame = map.querySelector('.dl-map-frame').getBoundingClientRect();
    return [...map.querySelectorAll('.dl-map-box')]
      .map((el) => el.getBoundingClientRect())
      .every(
        (r) =>
          r.left >= frame.left &&
          r.right <= frame.right &&
          r.top >= frame.top &&
          r.bottom <= frame.bottom,
      );
  });
  assert.equal(all, false, `${where}: the small map frames everything`);
}

// The still drawing on a phone's card: how large its names are, whether it says it is a part, and
// whether its numbers stand apart.
const cardDrawing = (card) =>
  card.evaluate((el) => {
    const img = el.querySelector('.rv-card-img img');
    const pins = [...el.querySelectorAll('.rv-card-pin b')].map((b) => b.getBoundingClientRect());
    const crossed = pins.filter((a, i) =>
      pins.some(
        (b, j) =>
          j > i &&
          a.left < b.right - 1 &&
          b.left < a.right - 1 &&
          a.top < b.bottom - 1 &&
          b.top < a.bottom - 1,
      ),
    ).length;
    return {
      name: Math.round(((16 * img.clientWidth) / img.naturalWidth) * 10) / 10,
      part: el.querySelector('.rv-card-said')?.textContent ?? '',
      crossed,
    };
  });

// Ground out of every zone, box and control, where a box can be dropped as layout only.
const emptyGround = (page) =>
  page.evaluate(() => {
    const view = document.querySelector('.dl-view').getBoundingClientRect();
    const taken = [
      ...document.querySelectorAll(
        '.dl-view .dl-box, .dl-view .dl-under .dl-zone, .dl-root .dl-float, .dl-root .dl-panel',
      ),
    ].map((el) => el.getBoundingClientRect());
    let best;
    for (let y = view.bottom - 90; y > view.top + 70; y -= 16) {
      for (let x = view.left + 90; x < view.right - 90; x += 16) {
        const free = !taken.some(
          (r) => x + 70 > r.left && x - 70 < r.right && y + 30 > r.top && y - 30 < r.bottom,
        );
        if (!free) continue;
        const far = Math.hypot(x - (view.left + view.right) / 2, y - view.bottom);
        if (!best || far < best.far) best = { x, y, far };
      }
    }
    return best;
  });

// Drags a box to empty ground in small steps, and says how the frames held meanwhile.
async function drag(page, id) {
  const spot = await boxOf(page, id).boundingBox();
  const to = await emptyGround(page);
  assert.ok(to, 'no empty ground to drop on');
  await page.evaluate(() => {
    const frames = [];
    window.__frames = frames;
    let last = performance.now();
    const tick = (now) => {
      frames.push(now - last);
      last = now;
      if (window.__frames === frames) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 90 });
  await page.mouse.up();
  const frames = await page.evaluate(() => {
    const taken = window.__frames.slice(1).sort((a, b) => a - b);
    window.__frames = null;
    return taken;
  });
  const of = (share) => Math.round(frames[Math.floor((frames.length - 1) * share)]);
  return { frames: frames.length, median: of(0.5), p95: of(0.95), worst: of(1) };
}

// The line of an arrow as it is drawn, in the world's own numbers.
const arrowPath = (page, id) =>
  page.locator(`.dl-wires .dl-edge[data-id="${id}"] .dl-line`).first().getAttribute('d');

// How the camera stands: a drag of a handle is measured on the screen.
const middleOf = async (locator) => {
  const r = await locator.boundingBox();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
const pull = async (page, from, by) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 12 });
  await page.mouse.up();
  await sleep(500);
};

// The handle nearest the middle of the list with nothing floating over it (the map, a card).
async function reachable(page, handles) {
  const count = await handles.count();
  const order = Array.from({ length: count }, (_, i) => i).sort(
    (a, b) => Math.abs(a - (count - 1) / 2) - Math.abs(b - (count - 1) / 2),
  );
  for (const i of order) {
    const handle = handles.nth(i);
    const free = await handle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
    });
    if (free) return handle;
  }
  await shot(page, 'failed');
  throw new Error('no handle in reach');
}

// Of a big diagram: the longest arrow whose middle has nothing floating over it.
const longArrow = (page) =>
  page.evaluate(() => {
    const found = [...document.querySelectorAll('.dl-wires .dl-edge[role="button"]')]
      .map((el) => {
        const line = el.querySelector('.dl-hit');
        const long = line.getTotalLength();
        const mid = line.getPointAtLength(long / 2).matrixTransform(line.getScreenCTM());
        const under = document.elementFromPoint(mid.x, mid.y);
        return { id: el.dataset.id, long, free: !!under?.closest('.dl-edge') };
      })
      .filter((x) => x.free)
      .sort((a, b) => b.long - a.long);
    return found[0]?.id;
  });

// The ground is dragged until the control stands where the small map is: it is still the thing
// under the pointer there.
async function neverUnderTheMap(page, selector) {
  const by = await page.evaluate((wanted) => {
    const centre = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    };
    const view = document.querySelector('.dl-view').getBoundingClientRect();
    const map = centre(document.querySelector('.dl-map'));
    const at = centre(document.querySelector(wanted));
    // A bare piece of the ground to drag from.
    for (let y = view.top + 60; y < view.bottom - 60; y += 37)
      for (let x = view.left + 60; x < view.right - 60; x += 41) {
        const under = document.elementFromPoint(x, y);
        if (!under?.closest('.dl-view')) continue;
        if (under.closest('.dl-box,.dl-edge,.dl-float,.dl-map,.dl-grips,input,button')) continue;
        return { from: { x, y }, by: { x: map.x - at.x, y: map.y - at.y }, map };
      }
    return null;
  }, selector);
  assert.ok(by, 'no bare ground to drag');
  await pull(page, by.from, by.by);
  const free = await page.evaluate((wanted) => {
    const el = document.querySelector(wanted);
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
  }, selector);
  if (!free) await shot(page, 'failed');
  assert.ok(free, `${selector} is covered where the small map stands`);
}

// The arrow is shaped by hand: a stretch moved, and (the first time round) a new turn made, taken
// out and given back. Answers the line as it was left.
async function shapeArrow(page, id, { turns, prefix }) {
  const automatic = await arrowPath(page, id);
  await page.locator(`.dl-edge[role="button"][data-id="${id}"]`).focus();
  await page.keyboard.press('Enter');
  const grips = page.locator('.dl-grips');
  await grips.locator('[data-kind="end"]').first().waitFor();
  await sleep(900);
  // A stretch, the middle one when the hand reaches it: across the way it lies.
  const run = await reachable(page, grips.locator('[data-kind="run"]:not([data-under])'));
  const level = (await run.getAttribute('data-lie')) === 'level';
  await pull(page, await middleOf(run), level ? { x: 0, y: 44 } : { x: 44, y: 0 });
  const moved = await arrowPath(page, id);
  assert.notEqual(moved, automatic, 'the stretch did not move');
  await page.locator('.dl-grip-auto').waitFor();

  if (turns) {
    const count = () => grips.locator('[data-kind="turn"]').count();
    const before = await count();
    const spot = await reachable(page, grips.locator('[data-kind="break"]'));
    const flat = (await spot.getAttribute('data-lie')) === 'level';
    await pull(page, await middleOf(spot), flat ? { x: 0, y: -40 } : { x: -40, y: 0 });
    assert.ok((await count()) > before, 'no new turn was made');
    const broken = await arrowPath(page, id);
    // A double click on a turn takes it out, the pointer's own way.
    for (let k = await count(); k > 0; k--) {
      const at = await middleOf(grips.locator(`[data-grip="turn:${k}"]`));
      await page.mouse.dblclick(at.x, at.y);
      await sleep(400);
      if ((await arrowPath(page, id)) !== broken) break;
    }
    assert.notEqual(await arrowPath(page, id), broken, 'no turn was taken out');
    await page.keyboard.press('Control+z');
    await sleep(500);
    assert.equal(await arrowPath(page, id), broken, 'undo did not give the turn back');
    console.log(`arrow ${id}: a stretch moved, a turn made, taken out and given back`);
  }
  const left = await arrowPath(page, id);
  // Escape in the middle of a drag puts the arrow back and leaves the review where it was.
  const held = await reachable(page, grips.locator('[data-kind="run"]:not([data-under])'));
  const from = await middleOf(held);
  const flat = (await held.getAttribute('data-lie')) === 'level';
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + (flat ? 0 : 36), from.y + (flat ? 36 : 0), { steps: 8 });
  await sleep(300);
  assert.notEqual(await arrowPath(page, id), left, 'the held stretch did not follow');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await sleep(500);
  assert.equal(await arrowPath(page, id), left, 'Escape kept the drag');
  await grips.locator('[data-kind="end"]').first().waitFor();
  await neverUnderTheMap(page, '[data-grip-auto]');
  await neverUnderTheMap(page, '[data-grip="end:to"]');
  // All of it in sight.
  await page.keyboard.press('0');
  await sleep(1100);
  await shot(page, `${prefix}flecha-1-handles-light`);
  await page.emulateMedia({ colorScheme: 'dark' });
  await sleep(700);
  await shot(page, `${prefix}flecha-1-handles-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
  await sleep(700);
  await page.keyboard.press('Escape');
  await sleep(500);
  return left;
}

async function roundTrip(browser, server, scenario, phone, first_) {
  const { prefix, title, file } = scenario;
  console.log(`\n=== ${file} ===`);
  const created = await otea(
    [
      'create',
      '--collection',
      'Tasks',
      '--title',
      title,
      '--field',
      'What is needed=Un diagrama de cómo se cobra un pedido',
    ],
    'lumen',
  );
  const item = created.match(/[A-Z]+-\d+/)?.[0];
  assert.ok(item, `no item id in: ${created}`);
  await otea(['next', '--claim'], 'quill');
  await otea(['attach', item, write(file, scenario.first)], 'quill');
  await otea(['update', item, '--field', 'What I did=Dibujé el cobro.'], 'quill');
  await otea(['handoff', item, '--note', 'Así se cobra hoy.'], 'quill');

  // ---- round 1: the person looks, moves, notes, proposes and sends back ----
  const main_ = await desk(browser, server.link, { title });
  const { page } = main_;
  await sleep(800);
  if (first_) {
    const early = main_.scripts.filter((url) => /DiagramLive/.test(url));
    assert.equal(early.length, 0, 'the canvas was in the first load');
  }
  const took = await openCanvas(main_, scenario.boxes);
  assert.ok(
    main_.scripts.some((url) => /DiagramLive/.test(url)),
    'the canvas did not come as its own chunk',
  );
  const size = await nameSize(page);
  assert.ok(size >= 10.8, `names open at ${size}px`);
  await shot(page, `${prefix}1-desk-round1`);
  console.log(
    `desk: open ${took} ms, ${await page.locator('.dl-box').count()} boxes, names ${size}px`,
  );
  await nothingOver(page, 'desk');
  await page.getByRole('button', { name: 'Encajar' }).click();
  await sleep(900);
  await shot(page, `${prefix}1-desk-all`);
  await nothingOver(page, 'desk, all in sight,');

  // Move a box by dragging it.
  const before = await at(boxOf(page, scenario.move));
  const held = await drag(page, scenario.move);
  await sleep(900);
  const moved = await at(boxOf(page, scenario.move));
  assert.notDeepEqual(moved, before, 'the box did not move');
  assert.equal(await page.locator('.dl-ask').count(), 0, 'the drop asked for a zone');
  console.log(
    `drag: ${held.frames} frames, median ${held.median} ms, p95 ${held.p95} ms, worst ${held.worst} ms`,
  );

  // An arrow shaped by hand: layout, like the places.
  const shapedId = scenario.boxes > 20 ? await longArrow(page) : scenario.arrow;
  const shaped = await shapeArrow(page, shapedId, { turns: first_, prefix });

  // A note on a box, through the review's own composer.
  await boxOf(page, scenario.note).focus();
  await page.keyboard.press('Enter');
  await page.locator('.dl-card').waitFor();
  await sleep(700);
  await shot(page, `${prefix}2-desk-card`);
  await page.locator('.dl-card').getByRole('button', { name: 'Anotar' }).click();
  await page.locator('.rv-composer textarea').fill('Si la pasarela tarda, ¿qué ve la persona?');
  await page.getByRole('button', { name: 'Guardar nota' }).click();
  await page.locator('.rv-composer').waitFor({ state: 'detached' });

  // A proposal: take a box out.
  await boxOf(page, scenario.remove).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Delete');
  await page.locator(`.dl-box[data-id="${scenario.remove}"][data-mine~="removed"]`).waitFor();
  await sleep(900);
  await shot(page, `${prefix}3-desk-proposed`);

  // A name half typed stays while the message of the proposal goes and the pointer crosses a box.
  if (first_) {
    const renamed = boxOf(page, scenario.move);
    const was = await renamed.locator('.dl-title').textContent();
    await renamed.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('F2');
    const field = renamed.locator('input.dl-rename');
    await field.waitFor();
    const message = page.locator('.dl-said-toast[data-on]');
    assert.equal(await message.count(), 1, 'no message to go while typing');
    await page.keyboard.type('Pasarela ');
    const over = await boxOf(page, scenario.note).boundingBox();
    await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2, { steps: 8 });
    await message.waitFor({ state: 'detached', timeout: 10000 });
    await page.mouse.move(over.x - 30, over.y - 30, { steps: 8 });
    await page.keyboard.type('nueva');
    assert.equal(await field.inputValue(), 'Pasarela nueva', 'the name being typed was lost');
    console.log('typing a name: kept as the message went and the pointer crossed a box');
    await page.keyboard.press('Escape');
    await field.waitFor({ state: 'detached' });
    assert.equal(await renamed.locator('.dl-title').textContent(), was, 'a name given up was kept');

    // Taking back a box of their own with a note on it asks first, over the review.
    await page.getByRole('button', { name: 'Caja', exact: true }).click();
    await page.locator('input.dl-rename').fill('Colchón');
    await page.keyboard.press('Enter');
    const added = page.locator('.dl-box[data-mine~="new"]');
    await added.waitFor();
    await sleep(700);
    await added.focus();
    await page.keyboard.press('Enter');
    await page.locator('.dl-card').getByRole('button', { name: 'Anotar' }).click();
    await page.locator('.rv-composer textarea').fill('Que sea chico.');
    await page.getByRole('button', { name: 'Guardar nota' }).click();
    await page.locator('.rv-composer').waitFor({ state: 'detached' });
    await sleep(700);
    await added.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Delete');
    const asks = page.locator('.dialog.take-back');
    await asks.waitFor();
    await sleep(900);
    await shot(page, `${prefix}3a-desk-take-back`);
    for (const name of ['Cancelar', 'Quitar']) {
      const inFront = await asks.getByRole('button', { name, exact: true }).evaluate((button) => {
        const box = button.getBoundingClientRect();
        const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return button.contains(at);
      });
      assert.ok(inFront, `«${name}» is under the review`);
    }
    await asks.getByRole('button', { name: 'Quitar', exact: true }).click();
    await added.waitFor({ state: 'detached' });
    console.log('take back: asked first, in front of the review');

    // A name the computer does not take stays in sight, with why.
    await page.route(
      '**/notes',
      (route) =>
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'invalid_transition',
              message: 'not reviewing',
              details: { kind: 'note', item, why: 'not_reviewing' },
            },
          }),
        }),
      { times: 1 },
    );
    await renamed.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('F2');
    await field.fill('Pasarela de pagos');
    await page.keyboard.press('Enter');
    const unsent = page.locator('.dl-unsent');
    await unsent.waitFor();
    assert.match(await message.innerText(), /ya no está en tu revisión/, 'no reason was said');
    await sleep(700);
    await shot(page, `${prefix}3b-desk-not-taken`);
    console.log(`not taken: ${await unsent.innerText()}`);
    await unsent.getByRole('button', { name: 'Descartar' }).click();
    await unsent.waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
  }

  // A question on an arrow, without a pointer.
  await page.locator(`.dl-edge[role="button"][data-id="${scenario.arrow}"]`).focus();
  await page.keyboard.press('Enter');
  await page.locator('.dl-card').getByRole('button', { name: 'Preguntar sobre esto' }).click();
  await page.locator('.dl-composer textarea').fill('¿Quién guarda la clave de la pasarela?');
  await shot(page, `${prefix}4-desk-ask`);
  await page.locator('.dl-composer').getByRole('button', { name: 'Enviar pregunta' }).click();
  await page.locator('.dl-composer').waitFor({ state: 'detached' });

  // The focus stays in the canvas after sending, so Escape there closes the card, not the review.
  await sleep(400);
  assert.ok(
    await page.evaluate(() => !!document.activeElement?.closest('.dl-root')),
    'the focus left the canvas after asking',
  );
  await page.keyboard.press('Escape');
  await sleep(400);
  await page.locator('.rv-sendback').click({ timeout: 5000 });
  await sleep(700);
  await shot(page, `${prefix}5-desk-send`);
  await page.locator('.rv-send').click();
  await sleep(2500);
  await main_.context.close();

  const shown = await otea(['show', item]);
  assert.match(shown, /qué ve la persona/, 'the note did not reach the agent');
  assert.doesNotMatch(shown, /"via"|diagram_path/, 'the shape of an arrow reached the agent');
  assert.match(
    shown,
    new RegExp(`remove[^\\n]*${scenario.remove}|${scenario.remove}[^\\n]*remove`, 'i'),
    'no proposal reached the agent',
  );
  // With no agent at work on it, the question went to the assistant, saying what it is about.
  const talk = await otea(['conversation'], 'sol');
  assert.match(talk, /clave de la pasarela/, 'the question was not sent');
  const about = `about «${file}[^»]*\\[${scenario.arrow}\\]`;
  assert.match(talk, new RegExp(about), 'the question lost its arrow');

  // ---- round 2 ----
  await otea(['next', '--claim'], 'quill');
  await otea(['attach', item, write(file, scenario.next)], 'quill');
  // While the agent is at work on it, no change is offered, and one line says when it is.
  if (first_) {
    const busy = await desk(browser, server.link, {});
    await busy.page.getByText(title).first().click();
    await sleep(900);
    await shot(busy.page, `${prefix}5a-desk-item-at-work`);
    await busy.page.getByText(file).filter({ visible: true }).first().click();
    await canvas(busy.page)
      .waitFor({ timeout: 15000 })
      .catch(async (error) => {
        await shot(busy.page, 'failed');
        throw error;
      });
    await sleep(1400);
    await shot(busy.page, `${prefix}5a-desk-at-work`);
    await busy.page.locator('.dl-held').waitFor();
    assert.equal(await busy.page.getByRole('button', { name: 'Caja', exact: true }).count(), 0);
    console.log(`at work: ${await busy.page.locator('.dl-held').innerText()}`);
    await busy.context.close();
  }
  for (const note of ['1', '2']) await otea(['reply', item, 'Hecho.', '--note', note], 'quill');
  await otea(['update', item, '--field', 'What I did=Puse una cola.'], 'quill');
  await otea(['handoff', item, '--note', 'Ahora pasa por una cola.'], 'quill');
  const said = (await otea(['show', item, '--diagram', file])).match(
    /Changed since the round before[^\n]*?(\d+) changes?:/,
  );
  assert.ok(said, 'otea show gives no count of what changed');
  const count = Number(said[1]);

  // The item's page on the desk draws the diagram still, where it has a module for it.
  const page_ = await desk(browser, server.link, { title });
  await sleep(2500);
  const stage = page_.page.locator('.dg-stage').first();
  if (await stage.count()) {
    await stage.scrollIntoViewIfNeeded();
    await sleep(600);
    await shot(page_.page, `${prefix}5b-desk-item`);
    const shown = await stage.evaluate((el) => {
      const svg = el.querySelector('svg');
      return {
        name:
          Math.round(((13 * svg.getBoundingClientRect().width) / svg.viewBox.baseVal.width) * 10) /
          10,
        over: el.scrollWidth > el.clientWidth + 1,
        said: el.parentElement.textContent.includes('cajas en total'),
      };
    });
    console.log(`desk item page: names ${shown.name}px, ${shown.over ? 'a part' : 'the whole'}`);
    assert.ok(shown.name >= 10.8, `names on the item page at ${shown.name}px`);
    assert.equal(shown.said, shown.over, 'a part said wrongly, or not said');
  } else console.log('desk item page: no still drawing');
  await page_.context.close();

  for (const scheme of first_ ? ['light', 'dark'] : ['light']) {
    const again = await desk(browser, server.link, { scheme, title });
    const later = await openCanvas(again, scenario.boxes + 1);
    assert.equal(await boxOf(again.page, scenario.added).getAttribute('data-mark'), 'added');
    assert.equal(await boxOf(again.page, scenario.changed).getAttribute('data-mark'), 'changed');
    assert.deepEqual(await at(boxOf(again.page, scenario.move)), moved, 'the box lost its place');
    assert.equal(await arrowPath(again.page, shapedId), shaped, 'the arrow lost its shape');
    await shot(again.page, `${prefix}flecha-2-round2-${scheme}`);
    const big_ = await nameSize(again.page);
    assert.ok(big_ >= 10.8, `names open at ${big_}px`);
    const panel = again.page.locator('.dl-panel');
    await panel.getByText('qué ve la persona').waitFor();
    await panel.getByText('ronda 1', { exact: false }).first().waitFor();
    assert.equal(await panel.locator('.dl-changed li').count(), count, 'the list counts apart');
    await again.page.getByText(`${count} cambios`).first().waitFor();
    await shot(again.page, `${prefix}6-desk-round2-${scheme}`);
    if (scheme === 'light') {
      console.log(`desk round 2: open ${later} ms, names ${big_}px, ${count} cambios`);
      await nothingOver(again.page, 'desk round 2');
      await again.page.getByRole('button', { name: 'Encajar' }).click();
      await sleep(900);
      await shot(again.page, `${prefix}6-desk-round2-all`);
      await boxOf(again.page, scenario.changed).focus();
      await again.page.keyboard.press('Enter');
      await sleep(900);
      await shot(again.page, `${prefix}7-desk-round2-card`);
    }
    await again.context.close();
  }

  await phone.page.goto(server.home);
  // A tap on a row still arriving is lost: once the list has settled.
  await phone.page.getByText(title).first().waitFor();
  await sleep(1500);
  await phone.page.getByText(title).first().tap();
  await sleep(1500);
  if (first_) await shot(phone.page, `${prefix}8-phone-item`);
  // Its row under what was handed in opens the review at its card: the still drawing, and the same
  // count as the canvas. «Abrir y comparar» is the canvas, over the whole screen.
  await phone.page
    .locator('.p-files')
    .getByText(file)
    .first()
    .tap()
    .catch(async (error) => {
      await shot(phone.page, 'failed');
      throw error;
    });
  const card = phone.page.locator('.rvp-card', { hasText: file });
  await card.getByText(`${count} cambios`).first().waitFor();
  await card.locator('img').first().waitFor();
  await sleep(1200);
  await shot(phone.page, `${prefix}8-phone-card-still`);
  const still = await cardDrawing(card);
  console.log(
    `phone card: names ${still.name}px, ${still.part || 'the whole'}, ${still.crossed} numbers over another`,
  );
  assert.ok(still.name >= 10.8, `names on the card at ${still.name}px`);
  assert.equal(still.crossed, 0, 'numbers over one another on the card');
  if (scenario.boxes > 20) assert.ok(still.part, 'a part of a big diagram, not said');
  assert.equal(await card.locator('.rv-diag-changes li[data-status]').count(), count);
  phone.open = card.getByRole('button', { name: 'Abrir y comparar' }).last();
  const onPhone = await openCanvas(phone, scenario.boxes + 1);
  const read = await nameSize(phone.page);
  assert.ok(read >= 10.8, `names open at ${read}px on the phone`);
  await shot(phone.page, `${prefix}8-phone-round2`);
  // The phone draws the shape and has no handles.
  assert.equal(await arrowPath(phone.page, shapedId), shaped, 'the phone lost the shape');
  await phone.page.locator(`.dl-edge[role="button"][data-id="${shapedId}"]`).focus();
  await phone.page.keyboard.press('Enter');
  await sleep(700);
  assert.equal(await phone.page.locator('[data-grip]').count(), 0, 'handles on the phone');
  await shot(phone.page, `${prefix}flecha-3-phone`);
  await phone.page.keyboard.press('Escape');
  await sleep(500);
  const gap = await phone.page.evaluate(
    () =>
      document.querySelector('.rvp-full-body').getBoundingClientRect().bottom -
      document.querySelector('.dl-view').getBoundingClientRect().bottom,
  );
  assert.ok(Math.abs(gap) < 2, `${gap}px under the canvas`);
  console.log(`phone: open ${onPhone} ms, names ${read}px, under the canvas ${gap}px`);
  await nothingOver(phone.page, 'phone');
  // What does not fit opens readable, at what changed; «Fit» shows all of it.
  await phone.page.getByRole('button', { name: 'Encajar' }).tap();
  await sleep(900);
  await shot(phone.page, `${prefix}8-phone-all`);
  await nothingOver(phone.page, 'phone, all in sight,');
  await boxOf(phone.page, scenario.added).focus();
  await phone.page.keyboard.press('Enter');
  await phone.page.locator('.dl-card').waitFor();
  await sleep(900);
  await shot(phone.page, `${prefix}9-phone-card`);
  assert.equal(await phone.page.getByRole('button', { name: 'Quitar' }).count(), 0);
  // Out of the card, the full screen and the review, for the next scenario.
  await phone.page.goto('about:blank');
}

async function main() {
  if (!existsSync(join(repo, 'ui', 'dist', 'index.html')))
    throw new Error('the UI is not built: run npm run build:ui first');
  const port = await freePort();
  const browser = await chromium.launch({
    headless: true,
    args: [`--host-resolver-rules=MAP ${LAN} 127.0.0.1`],
  });
  let server;
  try {
    await otea(['init']);
    await otea(['board', 'add', 'Tasks', '--template', 'todos']);
    await otea(
      ['profile', '--model', 'claude-opus-5-5', '--effort', 'high', '--harness', 'claude-code'],
      'quill',
    );
    await otea(['profile', '--role', 'assistant'], 'sol');
    server = await startDesk(port);
    const phone = await pairPhone(browser, server, port);
    for (const [i, scenario] of scenarios.entries())
      await roundTrip(browser, server, scenario, phone, i === 0);
    await phone.context.close();

    assert.deepEqual(errors, [], 'the page threw');
    console.log('\ndiagram end to end: ok');
    if (out) console.log(`pictures in ${out}`);
  } finally {
    server?.stop();
    await browser.close();
  }
}

await main();
