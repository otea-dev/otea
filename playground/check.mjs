// Drives the built page in a headless Chrome and fails if something it promises breaks. It leaves the
// example route as GIF and video, pictures of the page and the measured numbers.
//
//   node playground/check.mjs <probar.html> <out dir>
//
// The mock of the site (mock.mjs) must stand beside it: the home, «Diagramas» and the guide.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { readDiagramDoc } from '../src/core/diagram.ts';
import { PAGES, WORDS } from './section/words.mjs';

const [built, outDir] = process.argv.slice(2);
if (!built || !outDir) throw new Error('usage: check.mjs <built.html> <out dir>');
const out = resolve(outDir);
mkdirSync(out, { recursive: true });
// What it downloads and the hostile files it makes: apart from what it leaves.
const files = mkdtempSync(join(tmpdir(), 'diagram-check-'));
console.log(`files of this run: ${files}`);
const url = pathToFileURL(resolve(built)).href;

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const fetched = [];
const numbers = [];
const said = (name) => console.log(`ok  ${name}`);

// What a page of the run may not do: complain, ask a server or open a dialog of the browser.
const listen = (page) => {
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (!/^(file|data|blob):/.test(r.url())) fetched.push(r.url());
  });
  page.on('dialog', (d) => {
    errors.push(`a dialog of the browser opened: ${d.message()}`);
    d.dismiss();
  });
};

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
  listen(page);
  await page.goto(url);
  await page.locator('.dl-box').first().waitFor();
  await page.waitForTimeout(900);
  return { context, page };
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
// A downloaded file as Otea's own parser reads it: taken, with no look it does not have.
const otea = (path) => {
  const read = readDiagramDoc(readFileSync(path, 'utf8'), 'file.diagram.json');
  assert.equal(read.ok, true, read.why);
  assert.equal(read.doc.looksDropped, undefined);
  return { ...read.doc, positions: JSON.parse(readFileSync(path, 'utf8')).positions };
};
const wait = (page, ms = 450) => page.waitForTimeout(ms);
const stored = async (page) => {
  await wait(page);
  return page.evaluate(() =>
    JSON.parse(JSON.parse(localStorage.getItem('otea-diagram-playground')).file),
  );
};

// What a diagram says, whatever the order of its parts and the names Mermaid gives no arrow.
const drawn = (d) => ({
  ...d,
  nodes: [...d.nodes].sort((a, b) => a.id.localeCompare(b.id)),
  edges: d.edges.map(({ id, ...e }) => e),
  paths: Object.fromEntries(
    Object.entries(d.paths).map(([id, hand]) => {
      const e = d.edges.find((x) => x.id === id);
      return [`${e.from}>${e.to}`, hand];
    }),
  ),
});

async function download(page, click, name) {
  const coming = page.waitForEvent('download', { timeout: 180_000 });
  const t0 = Date.now();
  await click();
  const got = await coming;
  const path = join(files, name ?? got.suggestedFilename());
  await got.saveAs(path);
  return { path, ms: Date.now() - t0, bytes: statSync(path).size };
}

const openFile = async (page, path) => {
  await button(page, 'Abrir').click();
  await page.locator('dialog input[type=file]').setInputFiles(path);
  await wait(page);
};
const blank = async (page) => {
  await button(page, 'Abrir').click();
  await button(page, 'En blanco').click();
  await wait(page);
};
const boxAt = async (page, id) => {
  const r = await page.locator(`.dl-box[data-id="${id}"]`).boundingBox();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
const tap = async (page, id) => {
  const p = await boxAt(page, id);
  await page.mouse.click(p.x, p.y);
  await wait(page, 200);
};
const drag = async (page, from, to) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await wait(page);
};

// ---- the drawing ----
{
  const { context, page } = await open();
  await page.screenshot({ path: join(out, 'pagina-claro.png') });
  const before = await stored(page).catch(() => undefined);
  assert.equal(await page.locator('.dl-box').count(), 8);
  assert.match(await page.locator('.pg-private').textContent(), /Nada se sube/);

  // Move.
  const from = await boxAt(page, 'banco');
  await drag(page, from, { x: from.x + 40, y: from.y + 110 });
  const moved = await stored(page);
  if (before) assert.notDeepEqual(moved.positions.banco, before.positions.banco);
  await page.keyboard.press('Control+z');
  const undone = await stored(page);
  assert.notDeepEqual(undone.positions.banco, moved.positions.banco);
  await page.keyboard.press('Control+y');
  assert.deepEqual((await stored(page)).positions.banco, moved.positions.banco);
  said('move, undo and redo');

  // Add and rename.
  await button(page, 'Caja').click();
  await page.locator('input.dl-rename').fill('Bodega');
  await page.keyboard.press('Enter');
  let doc = await stored(page);
  const added = doc.nodes.find((n) => n.label === 'Bodega');
  assert.ok(added, 'the new box took its name');
  // Connect from the card, then by dragging from a port.
  await page.locator('.pg-card select').last().selectOption('banco');
  doc = await stored(page);
  assert.ok(doc.edges.some((e) => e.from === added.id && e.to === 'banco'));
  await page.keyboard.press('Escape');
  await button(page, 'Encajar').click();
  await wait(page, 900);
  await tap(page, 'base');
  // The card opening makes the camera make room.
  await wait(page, 800);
  const port = await page.locator('.dl-box[data-id="base"] .dl-port[data-port="b"]').boundingBox();
  await drag(
    page,
    { x: port.x + port.width / 2, y: port.y + port.height / 2 },
    await boxAt(page, added.id),
  );
  doc = await stored(page);
  assert.ok(
    doc.edges.some((e) => e.from === 'base' && e.to === added.id),
    'connected by dragging',
  );
  said('add, rename and connect');

  // Style: one box, then the whole diagram.
  await page.keyboard.press('Escape');
  await tap(page, added.id);
  await page.locator('.pg-card [role=radio][data-value="hexagon"]').click();
  await page.locator('.pg-card [role=radio][data-value="teal"]').click();
  doc = await stored(page);
  assert.deepEqual(
    (({ shape, color }) => ({ shape, color }))(doc.nodes.find((n) => n.id === added.id)),
    { shape: 'hexagon', color: 'teal' },
  );
  await button(page, 'Estilo').click();
  await page.getByRole('radio', { name: 'Sobrio' }).click();
  await wait(page);
  assert.equal(await page.locator('.dl-box[data-id="cliente"][data-hue]').count(), 0);
  await page.getByRole('radio', { name: 'Con color' }).click();
  await button(page, 'Estilo').click();
  said('style a box and the diagram');

  // Remove.
  await tap(page, added.id);
  await page.keyboard.press('Delete');
  doc = await stored(page);
  assert.ok(!doc.nodes.some((n) => n.id === added.id));
  assert.ok(!doc.edges.some((e) => e.from === added.id || e.to === added.id));
  said('remove a box and its arrows');

  // Kept in this browser.
  await page.reload();
  await page.locator('.dl-box').first().waitFor();
  assert.deepEqual(drawn(await stored(page)), drawn(doc));
  said('kept after a reload');

  // Dark.
  await button(page, 'Ver en oscuro').click();
  await wait(page, 700);
  await page.screenshot({ path: join(out, 'pagina-oscuro.png') });
  await context.close();
}

// ---- routes ----
// Each animation frame: where the traveller is and how far from the nearest arrow.
const watch = (page, ms) =>
  page.evaluate(async (ms) => {
    const lines = [...document.querySelectorAll('.dl-edge path.dl-line')].map((path) => {
      const length = path.getTotalLength();
      const points = [];
      for (let at = 0; at <= length; at += 0.5) points.push(path.getPointAtLength(at));
      points.push(path.getPointAtLength(length));
      return { points, ends: [points[0], points[points.length - 1]] };
    });
    const near = (p, list) => Math.min(...list.map((q) => Math.hypot(p.x - q.x, p.y - q.y)));
    const seen = [];
    const begun = performance.now();
    while (performance.now() - begun < ms) {
      await new Promise((r) => requestAnimationFrame(r));
      const all = document.querySelectorAll('.pg-over [data-op="traveller"]');
      if (all.length > 1) return { error: 'more than one traveller' };
      const [icon] = all;
      if (!icon) continue;
      const [, x, y] = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(icon.getAttribute('transform'));
      const p = { x: Number(x), y: Number(y) };
      seen.push({
        ...p,
        off: near(
          p,
          lines.flatMap((l) => l.points),
        ),
        end: near(
          p,
          lines.flatMap((l) => l.ends),
        ),
        step: Number(document.querySelector('.pg-over').dataset.step),
      });
    }
    return { seen };
  }, ms);

{
  const { context, page } = await open();
  await button(page, 'Recorrido').click();
  await wait(page, 700);
  assert.equal(await page.locator('.pg-steps li').count(), 5);
  await button(page, 'Nuevo recorrido').click();
  await wait(page);
  await tap(page, 'cliente');
  await tap(page, 'base');
  // Two boxes that are not joined: the ones between come with them.
  assert.equal(await page.locator('.pg-steps li').count(), 4);
  await page.getByRole('textbox', { name: 'Texto del paso 1' }).fill('Empieza aquí');
  await page
    .getByRole('radio', { name: 'Rayo' })
    .click()
    .catch(async () => {
      await page.locator('.pg-travellers [data-icon="bolt"]').click();
    });
  const doc = await stored(page);
  const made = doc.routes[2];
  assert.deepEqual(
    made.steps.map((s) => s.box),
    ['cliente', 'web', 'pedidos', 'base'],
  );
  assert.equal(made.icon, 'bolt');
  assert.equal(made.steps[0].text, 'Empieza aquí');
  said('make a route by tapping, with the way found, an icon and words');

  await page.getByRole('radio', { name: 'El pago' }).first().click();
  await page.getByRole('radio', { name: '2×' }).click();
  await button(page, 'Reproducir').click();
  await wait(page, 100);
  const { seen, error } = await watch(page, 8500);
  assert.equal(error, undefined);
  assert.ok(seen.length > 100, `the traveller was seen ${seen.length} times`);
  const worst = Math.max(...seen.map((s) => s.off));
  assert.ok(worst < 1.5, `the traveller left its arrow by ${worst.toFixed(2)}`);
  assert.ok(
    seen.some((s) => s.end > 30),
    'it travels between the boxes',
  );
  assert.equal(Math.max(...seen.map((s) => s.step)), 4, 'it reaches the last step');
  assert.equal(await page.locator('.dl-root.playing').count(), 1);
  assert.equal(
    await page.locator('.dl-box[data-id="correo"]').evaluate((e) => getComputedStyle(e).opacity),
    '0.28',
  );
  numbers.push(`icon off the arrow, at most: ${worst.toFixed(2)} px over ${seen.length} frames`);
  said('the icon travels on the arrows and the rest goes quiet');

  await button(page, 'Pausar').click();
  const count = () => page.locator('.pg-count').textContent();
  await button(page, 'Paso siguiente').click();
  const a = await count();
  await button(page, 'Paso siguiente').click();
  const b = await count();
  await button(page, 'Paso anterior').click();
  assert.notEqual(a, b);
  assert.equal(await count(), a);
  await page.screenshot({ path: join(out, 'pagina-recorrido.png') });
  said('pause, next and previous');

  await page.getByRole('radio', { name: 'Solo pulso' }).click();
  await button(page, 'Reproducir').click();
  await wait(page, 500);
  assert.equal(await page.locator('.pg-over [data-op="traveller"]').count(), 0);
  said('the quiet way has no icon');
  await context.close();
}

{
  const { context, page } = await open({ reducedMotion: 'reduce' });
  await button(page, 'Recorrido').click();
  await page.getByRole('radio', { name: '2×' }).click();
  await button(page, 'Reproducir').click();
  const { seen } = await watch(page, 5000);
  assert.ok(seen.length > 20);
  const worst = Math.max(...seen.map((s) => s.end));
  assert.ok(worst < 1.5, `with reduced motion it was seen ${worst.toFixed(1)} px along the way`);
  assert.ok(Math.max(...seen.map((s) => s.step)) > 1);
  said('reduced motion: step by step with no travel');
  await context.close();
}

// ---- taking it away, and bringing it back ----
{
  const { context, page } = await open();
  await button(page, 'Descargar').click();
  const original = await stored(page);
  const json = await download(page, () => button(page, 'Archivo completo (JSON)').click());
  assert.match(json.path, /cobro-de-un-pedido\.diagram\.json$/);
  const mmd = await download(page, () => button(page, 'Mermaid (.mmd)').click(), 'diagrama.mmd');

  const sizes = {};
  for (const scale of [1, 2, 3]) {
    const png = await download(
      page,
      () => button(page, `PNG ${scale}x`).click(),
      `d@${scale}x.png`,
    );
    const head = readFileSync(png.path);
    sizes[scale] = [head.readUInt32BE(16), head.readUInt32BE(20)];
    numbers.push(`PNG ${scale}x: ${sizes[scale].join(' x ')}, ${png.bytes} B, ${png.ms} ms`);
    await wait(page, 100);
  }
  assert.ok(Math.abs(sizes[2][0] - 2 * sizes[1][0]) <= 2);
  assert.ok(Math.abs(sizes[3][0] - 3 * sizes[1][0]) <= 3);
  const svg = await download(page, () => button(page, 'SVG').click(), 'claro.svg');
  numbers.push(`SVG: ${svg.bytes} B, ${svg.ms} ms`);
  await page.getByRole('radio', { name: 'Oscuro' }).click();
  await page.getByRole('radio', { name: 'Sin fondo' }).click();
  const darkSvg = await download(page, () => button(page, 'SVG').click(), 'oscuro-sin-fondo.svg');
  const clear = await download(page, () => button(page, 'PNG 1x').click(), 'sin-fondo.png');
  assert.ok(!readFileSync(darkSvg.path, 'utf8').includes('url(#dots)'));
  assert.ok(readFileSync(svg.path, 'utf8').includes('url(#dots)'));

  // Each picture opens by itself, its words in the faces it carries, and a clear one is clear.
  const corner = (path, type) =>
    page.evaluate(
      async ({ base64, type }) => {
        const image = new Image();
        image.src = `data:${type};base64,${base64}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        return { alpha: ctx.getImageData(1, 1, 1, 1).data[3], data: canvas.toDataURL() };
      },
      { base64: readFileSync(path).toString('base64'), type },
    );
  const drawnSvg = await corner(svg.path, 'image/svg+xml');
  writeFileSync(join(out, 'export-svg.png'), Buffer.from(drawnSvg.data.split(',')[1], 'base64'));
  const drawnDark = await corner(darkSvg.path, 'image/svg+xml');
  writeFileSync(
    join(out, 'export-svg-oscuro.png'),
    Buffer.from(drawnDark.data.split(',')[1], 'base64'),
  );
  assert.equal(drawnSvg.alpha, 255);
  assert.equal(drawnDark.alpha, 0);
  assert.equal((await corner(clear.path, 'image/png')).alpha, 0);
  said('PNG at 1x, 2x and 3x and SVG, light and dark, with and without ground');

  otea(json.path);
  for (const [name, path] of [
    ['JSON', json.path],
    ['PNG', join(files, 'd@2x.png')],
    ['SVG', svg.path],
    ['SVG dark', darkSvg.path],
    ['Mermaid', mmd.path],
  ]) {
    await blank(page);
    assert.equal(await page.locator('.dl-box').count(), 1);
    await openFile(page, path);
    assert.deepEqual(drawn(await stored(page)), drawn(original), `round trip of ${name}`);
    said(`${name} opens again as the same diagram, positions and routes`);
  }

  // The route, moving.
  if (!(await page.locator('[data-film]').count())) await button(page, 'Descargar').click();
  await page.getByRole('radio', { name: 'Claro' }).click();
  await page.locator('[data-film="video"]', { hasText: 'cerca de' }).waitFor({ timeout: 90_000 });
  const estimates = await page.locator('[data-film]').allTextContents();
  numbers.push(`said before making: GIF ${estimates[0]}; video ${estimates[1]}`);
  const gif = await download(page, () => button(page, 'GIF').click(), 'recorrido.gif');
  const video = await download(page, () =>
    page.locator('[data-film="video"]').locator('..').getByRole('button').click(),
  );
  numbers.push(`GIF: ${gif.bytes} B, ${gif.ms} ms`);
  numbers.push(`video (${video.path.split('.').pop()}): ${video.bytes} B, ${video.ms} ms`);
  writeFileSync(join(out, 'recorrido-ejemplo.gif'), readFileSync(gif.path));
  writeFileSync(
    join(out, `recorrido-ejemplo.${video.path.split('.').pop()}`),
    readFileSync(video.path),
  );

  const film = await page.evaluate(
    async ({ gif, video, type }) => {
      const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const decoder = new ImageDecoder({ data: bytes(gif), type: 'image/gif' });
      await decoder.tracks.ready;
      await decoder.completed;
      const track = decoder.tracks.selectedTrack;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const read = async (i) => {
        const { image } = await decoder.decode({ frameIndex: i });
        canvas.width = image.displayWidth;
        canvas.height = image.displayHeight;
        ctx.drawImage(image, 0, 0);
        const ms = image.duration / 1000;
        image.close();
        return { ms, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
      };
      let total = 0;
      let first;
      let last;
      let before;
      let largest = 0;
      const kept = [];
      for (let i = 0; i < track.frameCount; i++) {
        const frame = await read(i);
        total += frame.ms;
        first ??= frame.data;
        last = frame.data;
        if (before) {
          let changed = 0;
          for (let p = 0; p < frame.data.length; p += 4)
            if (frame.data[p] !== before[p] || frame.data[p + 2] !== before[p + 2]) changed++;
          largest = Math.max(largest, changed);
        }
        before = frame.data;
        const n = track.frameCount;
        if ([0, Math.round(n * 0.1), Math.round(n * 0.45), Math.round(n * 0.75), n - 1].includes(i))
          kept.push(canvas.toDataURL());
      }
      let join = 0;
      for (let p = 0; p < first.length; p += 4)
        if (first[p] !== last[p] || first[p + 1] !== last[p + 1] || first[p + 2] !== last[p + 2])
          join++;
      const player = document.createElement('video');
      player.muted = true;
      player.src = URL.createObjectURL(new Blob([bytes(video)], { type }));
      await new Promise((res, rej) => {
        player.onloadeddata = res;
        player.onerror = () => rej(new Error(player.error?.message ?? 'video'));
      });
      return {
        frames: track.frameCount,
        repeat: track.repetitionCount === Number.POSITIVE_INFINITY,
        total,
        join,
        largest,
        size: [first.length / 4 / canvas.height, canvas.height],
        video: [player.videoWidth, player.videoHeight, player.duration],
        kept,
      };
    },
    {
      gif: readFileSync(gif.path).toString('base64'),
      video: readFileSync(video.path).toString('base64'),
      type: video.path.endsWith('webm') ? 'video/webm' : 'video/mp4',
    },
  );
  for (const [i, data] of film.kept.entries())
    writeFileSync(join(files, `gif-${i}.png`), Buffer.from(data.split(',')[1], 'base64'));
  assert.ok(film.repeat, 'the GIF loops for ever');
  assert.equal(film.join, 0, 'the last frame of the GIF is its first');
  assert.ok(Math.abs(film.video[2] - film.total / 1000) < 0.2, 'GIF and video last the same');
  numbers.push(
    `GIF ${film.size.join(' x ')}, ${film.frames} frames, ${(film.total / 1000).toFixed(2)} s; video ${film.video[0]} x ${film.video[1]}, ${film.video[2].toFixed(2)} s`,
  );
  said('the GIF loops and joins; the video plays');

  // Stopped half way.
  let came = false;
  const listen = () => {
    came = true;
  };
  page.on('download', listen);
  await button(page, 'GIF').click();
  await button(page, 'Cancelar').click();
  await page.getByText('Cancelado.').waitFor();
  await wait(page, 800);
  assert.equal(came, false);
  page.off('download', listen);
  said('a film being made can be cancelled');
  await context.close();
}

// ---- as code ----
{
  const { context, page } = await open();
  await button(page, 'Código').click();
  const area = page.getByRole('textbox', { name: 'Diagrama en formato Mermaid' });
  const start = await area.inputValue();
  assert.match(start, /^flowchart LR/);
  const own = start.replace('flowchart LR\n', 'flowchart LR\n  %% mi nota\n');
  await area.fill(own);
  await area.press('Control+End');
  await area.pressSequentially('  pagos --> bodega[Bodega]', { delay: 15 });
  await wait(page);
  let doc = await stored(page);
  assert.ok(doc.nodes.some((n) => n.id === 'bodega' && n.label === 'Bodega'));
  assert.equal(doc.nodes.length, 9, 'typing a name leaves no half boxes');
  assert.ok(doc.positions.web, 'the others stay');
  said('writing draws as you type');

  const written = await area.inputValue();
  const banco = await boxAt(page, 'banco');
  await drag(page, banco, { x: banco.x + 20, y: banco.y + 90 });
  assert.equal(await area.inputValue(), written, 'moving a box writes nothing');
  await tap(page, 'banco');
  await page.locator('.pg-card label', { hasText: 'Nombre' }).locator('input').fill('El banco');
  await page.keyboard.press('Enter');
  await wait(page);
  const renamed = (await area.inputValue()).split('\n');
  const was = written.split('\n');
  assert.equal(renamed.length, was.length);
  assert.equal(renamed.filter((l, i) => l !== was[i]).length, 1, 'only one line changed');
  assert.ok(renamed.includes('  %% mi nota'));
  said('the drawing changes only the lines it needs');

  doc = await stored(page);
  await area.press('Control+End');
  await area.pressSequentially('\n  --> nada (', { delay: 5 });
  await page.getByText(/^Línea \d+: .*El dibujo queda como estaba\.$/).waitFor();
  assert.equal((await stored(page)).nodes.length, doc.nodes.length);
  await page.screenshot({ path: join(out, 'pagina-codigo.png') });
  said('a line that does not read is pointed at and the drawing stays');
  await context.close();
}

// ---- arrows by hand ----
const shots = join(out, 'flechas');
mkdirSync(shots, { recursive: true });
const centre = async (locator) => {
  const r = await locator.boundingBox();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
const grip = (page, name) => page.locator(`.dl-grip[data-grip="${name}"]`);
const pull = async (page, name, dx, dy) => {
  const from = await centre(grip(page, name));
  await drag(page, from, { x: from.x + dx, y: from.y + dy });
};
// A point `f` of the way along an arrow, on the screen.
const onLine = (page, id, f) =>
  page.evaluate(
    ([id, f]) => {
      const path = document.querySelector(`.dl-edge[data-id="${id}"] path.dl-line`);
      const at = path.getPointAtLength(path.getTotalLength() * f);
      const m = path.getScreenCTM();
      return { x: at.x * m.a + m.e, y: at.y * m.d + m.f };
    },
    [id, f],
  );
const lineOf = (page, id) =>
  page.locator(`.dl-edge[data-id="${id}"] path.dl-line`).getAttribute('d');
const hand = async (page, id) => (await stored(page)).paths[id];
const dark = async (page, name) => {
  await button(page, 'Ver en oscuro').click();
  await wait(page, 700);
  await page.screenshot({ path: join(shots, name) });
  await button(page, 'Ver en claro').click();
  await wait(page, 700);
};
const ARROW = 'cliente_web';

{
  const { context, page } = await open();
  assert.equal(
    await page.locator('.dl-grips').count(),
    0,
    'nothing extra until an arrow is chosen',
  );
  const at = await onLine(page, ARROW, 0.12);
  await page.mouse.click(at.x, at.y);
  await wait(page, 900);
  const names = await page
    .locator('.dl-grip')
    .evaluateAll((all) => all.map((b) => [b.dataset.grip, b.getAttribute('aria-label')]));
  assert.ok(names.length >= 5, `handles: ${names.map(([g]) => g).join(' ')}`);
  for (const [g, name] of names) assert.ok(name?.length > 8 && !name.includes('live.'), g);
  assert.equal(await page.locator('.dl-grip-auto').count(), 0);
  await page.screenshot({ path: join(shots, '1-elegida.png') });
  await dark(page, '1-elegida-oscuro.png');
  said('choosing an arrow shows its handles, each with a name');

  const auto = await lineOf(page, ARROW);
  const stretch = await centre(grip(page, 'run:1'));
  await page.mouse.move(stretch.x, stretch.y);
  await page.mouse.down();
  await page.mouse.move(stretch.x - 70, stretch.y, { steps: 8 });
  await wait(page, 200);
  await page.screenshot({ path: join(shots, '2-arrastrando.png') });
  await page.mouse.up();
  await wait(page);
  const shifted = await hand(page, ARROW);
  assert.equal(shifted.path.via.length, 1);
  assert.notEqual(await lineOf(page, ARROW), auto);
  await page.screenshot({ path: join(shots, '2-tramo-movido.png') });
  await page.keyboard.press('Control+z');
  assert.equal(await hand(page, ARROW), undefined);
  assert.equal(await lineOf(page, ARROW), auto);
  await page.keyboard.press('Control+y');
  assert.deepEqual(await hand(page, ARROW), shifted);
  said('a stretch moves sideways, and undo and redo follow');

  // The line itself is a handle too.
  const level = await onLine(page, ARROW, 0.9);
  await drag(page, level, { x: level.x, y: level.y - 30 });
  assert.notDeepEqual((await hand(page, ARROW)).path, shifted.path);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await hand(page, ARROW), shifted);
  said('the line itself can be dragged');

  await pull(page, 'break:0', 0, -60);
  const broken = await hand(page, ARROW);
  assert.equal(broken.path.via.length, 3);
  await page.screenshot({ path: join(shots, '3-giro-nuevo.png') });
  await dark(page, '3-giro-nuevo-oscuro.png');
  await grip(page, 'turn:1').dblclick();
  await wait(page);
  assert.ok((await hand(page, ARROW)).path.via.length < 3, 'a double click takes a turn out');
  await page.keyboard.press('Control+z');
  await grip(page, 'turn:2').focus();
  await page.keyboard.press('Delete');
  await wait(page);
  assert.ok((await hand(page, ARROW)).path.via.length < 3, 'so does Delete');
  assert.ok(
    (await stored(page)).edges.some((e) => e.id === ARROW),
    'and the arrow stays',
  );
  await page.keyboard.press('Control+z');
  assert.deepEqual(await hand(page, ARROW), broken);
  said('a break is added, and removed with a double click or Delete');

  await page.locator('.dl-grip[data-kind="run"][data-lie="level"]').nth(1).focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  await wait(page);
  const keyed = await hand(page, ARROW);
  assert.notDeepEqual(keyed.path.via, broken.path.via);
  assert.deepEqual((await stored(page)).positions.web, { x: 278, y: 50 }, 'no box was nudged');
  said('the arrow keys move the chosen handle');

  await pull(page, 'end:from', 0, 14);
  const slid = await hand(page, ARROW);
  assert.equal(slid.path.from.side, 'l');
  assert.ok(slid.path.from.at > 3, `the end slid to ${slid.path.from.at}`);
  const client = await page.locator('.dl-box[data-id="cliente"]').boundingBox();
  const end = await centre(grip(page, 'end:from'));
  await drag(page, end, { x: client.x + client.width / 2, y: client.y - 6 });
  assert.equal((await hand(page, ARROW)).path.from.side, 't');
  await page.screenshot({ path: join(shots, '4-extremo-arriba.png') });
  await page.keyboard.press('Control+z');
  assert.deepEqual(await hand(page, ARROW), slid);
  said('an end slides along its side and goes to another');

  const to = await centre(grip(page, 'end:to'));
  await drag(page, to, await boxAt(page, 'base'));
  let doc = await stored(page);
  assert.equal(doc.edges.find((e) => e.id === ARROW).to, 'base');
  assert.equal(doc.paths[ARROW], undefined, 'the path was for the other box');
  await page.keyboard.press('Control+z');
  const back = await centre(grip(page, 'end:to'));
  await drag(page, back, await boxAt(page, 'cliente'));
  assert.equal((await stored(page)).edges.find((e) => e.id === ARROW).to, 'web');
  await page.keyboard.press('Control+z');
  doc = await stored(page);
  assert.equal(doc.edges.find((e) => e.id === ARROW).to, 'web');
  said('an end dragged onto another box reconnects the arrow, when that makes sense');

  const words = await centre(grip(page, 'label'));
  await drag(page, words, { x: words.x - 140, y: words.y });
  const placedAt = (await hand(page, ARROW)).label;
  assert.ok(placedAt !== undefined && placedAt !== 0.5, `the words are at ${placedAt}`);
  said('the words slide along their arrow');

  // A box moves: what was placed stays, the stretches next to it adapt.
  await page.locator('.pg-toast').waitFor({ state: 'detached' });
  const before = await hand(page, ARROW);
  const web = await boxAt(page, 'web');
  await drag(page, web, { x: web.x - 40, y: web.y - 50 });
  assert.deepEqual(await hand(page, ARROW), before);
  const d = await lineOf(page, ARROW);
  const joints = [...d.matchAll(/[ML]\s*([-\d.]+)[ ,]([-\d.]+)/g)];
  assert.ok(joints.length >= 2);
  await page.screenshot({ path: join(shots, '5-caja-movida.png') });
  await dark(page, '5-caja-movida-oscuro.png');
  said('a box moves and the turns stay where they were put');

  // Back to the automatic path.
  await page.locator('.dl-grip-auto').click();
  await wait(page);
  assert.equal(await hand(page, ARROW), undefined);
  assert.equal(await page.locator('.dl-grip-auto').count(), 0);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await hand(page, ARROW), before);
  said('back to the automatic path, and undone');

  // Deleting and renaming other boxes leaves it be.
  await page.keyboard.press('Escape');
  await tap(page, 'banco');
  await page.keyboard.press('Delete');
  await wait(page);
  assert.deepEqual(await hand(page, ARROW), before);
  await page.keyboard.press('Control+z');

  // A route walks the shaped arrow.
  await button(page, 'Recorrido').click();
  await wait(page, 700);
  await page.getByRole('radio', { name: '2×' }).click();
  await button(page, 'Reproducir').click();
  const walked = await watch(page, 3500);
  assert.equal(walked.error, undefined);
  const astray = Math.max(...walked.seen.map((s) => s.off));
  assert.ok(astray < 1.5, `the traveller left the shaped arrow by ${astray.toFixed(2)}`);
  const top = Math.min(...walked.seen.filter((s) => s.step === 0).map((s) => s.y));
  assert.ok(top < before.path.via[1] + 2, 'and it goes up through the new bend');
  await page.screenshot({ path: join(shots, '6-recorrido.png') });
  await button(page, 'Recorrido').click();
  said('the icon of a route follows the shaped arrow');

  // Round trip in every format.
  await button(page, 'Descargar').click();
  const original = await stored(page);
  const files_ = [
    await download(page, () => button(page, 'Archivo completo (JSON)').click(), 'mano.json'),
    await download(page, () => button(page, 'Mermaid (.mmd)').click(), 'mano.mmd'),
    await download(page, () => button(page, 'PNG 1x').click(), 'mano.png'),
    await download(page, () => button(page, 'SVG').click(), 'mano.svg'),
  ];
  assert.ok(otea(files_[0].path).positions.web);
  for (const { path } of files_) {
    await blank(page);
    await openFile(page, path);
    assert.deepEqual(drawn(await stored(page)), drawn(original), `round trip of ${path}`);
  }
  assert.match(readFileSync(files_[1].path, 'utf8'), /^%% otea\.path \["cliente","web",1,/m);
  said('JSON, Mermaid, PNG and SVG bring back the same shape');
  await context.close();
}

// ---- the full file, for an agent and for Otea ----
// An agent's file with what this page renames or does not draw, dressed, moved and shaped here,
// goes out as Otea's format 1 under the same ids and comes back as the same drawing.
{
  const theirs = {
    format: 1,
    title: 'Alta de una cuenta',
    zones: [
      { id: 'our-side', label: 'Lo nuestro', color: 'plum' },
      { id: 'in.side', label: 'Dentro', parent: 'our-side' },
    ],
    nodes: [
      { id: 'sign-up', label: 'Formulario', kind: 'client' },
      {
        id: 'api.accounts',
        label: 'Cuentas',
        kind: 'service',
        zone: 'in.side',
        status: 'new',
        description: 'Crea la cuenta y avisa.',
        files: ['src/accounts.ts'],
      },
      {
        id: 'db',
        label: 'Base',
        kind: 'store',
        zone: 'our-side',
        color: 'olive',
        shape: 'hexagon',
        icon: 'lock',
      },
      { id: 'mail', label: 'Correo', kind: 'external' },
    ],
    edges: [
      { id: 'sign-up->api', from: 'sign-up', to: 'api.accounts', label: 'envía' },
      {
        id: 'e2',
        from: 'api.accounts',
        to: 'db',
        style: 'secret',
        line: 'dotted',
        color: 'rose',
      },
      { id: 'e3', from: 'api.accounts', to: 'mail', style: 'async' },
    ],
  };
  const given = join(files, 'alta.diagram.json');
  writeFileSync(given, JSON.stringify(theirs));
  const { context, page } = await open();
  await openFile(page, given);
  await button(page, 'Encajar').click();
  await wait(page, 900);
  const db = await boxAt(page, 'db');
  await drag(page, db, { x: db.x + 40, y: db.y + 90 });
  await page.keyboard.press('Escape');
  await button(page, 'Encajar').click();
  await wait(page, 900);
  // An arrow shaped by hand: its level stretch, on one with no words over its handles.
  const along = await onLine(page, 'e2', 0.2);
  await page.mouse.click(along.x, along.y);
  await wait(page, 900);
  await pull(page, 'run:1', 0, -40);
  await wait(page, 900);
  await page.keyboard.press('Escape');
  // The other looks an arrow and a box take, one of them to none at all.
  const at = await onLine(page, 'sign_up__api', 0.3);
  await page.mouse.click(at.x, at.y);
  await wait(page, 900);
  await page.locator('.pg-card [role=radio][data-value="thick"]').click();
  await page.keyboard.press('Escape');
  await tap(page, 'mail');
  await wait(page, 900);
  await page.locator('.pg-card [role=radio][data-value="none"]').first().click();
  await page.keyboard.press('Escape');
  await button(page, 'Recorrido').click();
  await wait(page, 900);
  await tap(page, 'sign_up');
  await tap(page, 'api_accounts');
  await button(page, 'Recorrido').click();
  await button(page, 'Estilo').click();
  await page.getByRole('radio', { name: 'Iguales' }).click();
  await button(page, 'Estilo').click();
  const made = await stored(page);
  assert.equal(made.paths.e2?.path?.via.length, 1, 'an arrow is shaped by hand');
  assert.equal(made.nodes.find((n) => n.id === 'mail').color, 'none');
  assert.equal(made.edges[0].width, 'thick');
  assert.equal(made.routes[0].steps.length, 2);
  assert.equal(made.style.kinds, false);
  await page.screenshot({ path: join(out, 'archivo-completo-dibujo.png') });

  await button(page, 'Descargar').click();
  assert.equal(
    await page.locator('.pg-card .pg-hint').last().textContent(),
    'Otea lee cajas, flechas y zonas; los lugares, las flechas a mano, el recorrido y parte del estilo solo se ven al abrirlo aquí.',
  );
  await wait(page, 700);
  await page.screenshot({ path: join(out, 'archivo-completo-descarga.png') });
  const got = await download(page, () => button(page, 'Archivo completo (JSON)').click());
  assert.match(got.path, /alta-de-una-cuenta\.diagram\.json$/);
  writeFileSync(join(out, 'archivo-completo.diagram.json'), readFileSync(got.path));
  const read = otea(got.path);
  const file = JSON.parse(readFileSync(got.path, 'utf8'));
  const ids = (list) => list.map((x) => x.id);
  assert.deepEqual(ids(read.zones), ids(theirs.zones));
  assert.deepEqual(ids(read.nodes), ids(theirs.nodes));
  assert.deepEqual(ids(read.edges), ids(theirs.edges));
  assert.deepEqual(read.nodes[1], theirs.nodes[1]);
  assert.deepEqual(read.nodes[2], theirs.nodes[2]);
  assert.deepEqual(read.edges[1], theirs.edges[1]);
  assert.deepEqual(Object.keys(file.positions).sort(), ids(theirs.nodes).sort());
  assert.deepEqual(file.paths, { e2: made.paths.e2 });
  assert.deepEqual(
    file.routes[0].steps.map((s) => s.box),
    ['sign-up', 'api.accounts'],
  );
  await blank(page);
  await openFile(page, got.path);
  assert.deepEqual(drawn(await stored(page)), drawn(made), 'the same drawing');
  // A line of positions touched in the code keeps what Mermaid has no words for.
  await button(page, 'Código').click();
  await page.getByRole('checkbox').check();
  const code = page.getByRole('textbox', { name: 'Diagrama en formato Mermaid' });
  await code.fill((await code.inputValue()).replace(/(%% otea\.pos \["db",)\d+/, '$1777'));
  await wait(page);
  const moved = await stored(page);
  assert.equal(moved.positions.db.x, 777);
  assert.deepEqual(moved.nodes.find((n) => n.id === 'api_accounts').files, ['src/accounts.ts']);
  assert.equal(moved.nodes.find((n) => n.id === 'api_accounts').said, 'api.accounts');
  said('the full file is Otea’s format 1, keeps ids and opens as the same drawing');
  await context.close();
}

// ---- the positions in the code ----
{
  const { context, page } = await open();
  const clear = (panel) =>
    page.evaluate((panel) => {
      const p = document.querySelector(panel).getBoundingClientRect();
      return [...document.querySelectorAll('.dl-box')].filter((b) => {
        const r = b.getBoundingClientRect();
        return r.left < p.right && r.right > p.left && r.top < p.bottom && r.bottom > p.top;
      }).length;
    }, panel);
  await button(page, 'Código').click();
  await wait(page, 900);
  assert.equal(await clear('.pg-code'), 0, 'no box under the code panel');
  await button(page, 'Descargar').click();
  await wait(page, 900);
  assert.equal((await clear('.pg-code')) + (await clear('.pg-card')), 0, 'nor under two');
  await button(page, 'Descargar').click();
  await wait(page, 900);
  said('a panel opening leaves the drawing in the room left');

  // A view set by hand is not undone: the panel only brings what is chosen out from under it.
  await button(page, 'Código').click();
  await wait(page, 900);
  for (let i = 0; i < 2; i++) await button(page, 'Acercar').click();
  await wait(page, 900);
  const zoom = await page.locator('.dl-percent').textContent();
  const free = await boxAt(page, 'web');
  await drag(page, { x: 720, y: 820 }, { x: 720 - free.x + 200, y: 820 });
  await tap(page, 'web');
  await button(page, 'Código').click();
  await wait(page, 900);
  assert.equal(await page.locator('.dl-percent').textContent(), zoom, 'the zoom set stays');
  const chosen = await page.locator('.dl-box[data-id="web"]').boundingBox();
  const panel = await page.locator('.pg-code').boundingBox();
  assert.ok(chosen.x >= panel.x + panel.width - 1, 'the chosen box is out from under the panel');
  assert.ok(chosen.x - (panel.x + panel.width) < 40, 'and moved no further than that');
  said('a view set by hand only slides to show what is chosen');
  await page.keyboard.press('Escape');
  await button(page, 'Encajar').click();
  await wait(page, 900);

  const area = page.getByRole('textbox', { name: 'Diagrama en formato Mermaid' });
  const toggle = page.getByRole('checkbox', { name: 'Ver posiciones y recorridos' });
  assert.equal(await toggle.isChecked(), false);
  assert.doesNotMatch(await area.inputValue(), /%% otea/);
  await page.getByText('Al copiar o descargar van también las posiciones').waitFor();
  const at = await onLine(page, ARROW, 0.12);
  await page.mouse.click(at.x, at.y);
  await wait(page, 900);
  await pull(page, 'run:1', -40, 0);
  await page.keyboard.press('Escape');
  const shaped = await hand(page, ARROW);
  assert.ok(shaped);
  await toggle.check();
  await wait(page, 300);
  const text = await area.inputValue();
  assert.match(text, /^%% otea\.pos \["web",278,50\]$/m);
  assert.match(text, /^%% otea\.path \["cliente","web",1,/m);
  assert.ok(
    await page.evaluate(() => {
      const e = document.querySelector('.pg-editor');
      return e.scrollWidth <= e.clientWidth;
    }),
    'long lines fold inside the panel',
  );
  await page.screenshot({ path: join(shots, 'codigo-posiciones.png') });
  await dark(page, 'codigo-posiciones-oscuro.png');

  await area.fill(text.replace('["web",278,50]', '["web",278,10]'));
  assert.equal((await stored(page)).positions.web.y, 10);
  const via = `["via",[${shaped.path.via[0]}]]`;
  await area.fill((await area.inputValue()).replace(via, '["via",[600]]'));
  assert.deepEqual((await hand(page, ARROW)).path.via, [600]);
  const routed = (await area.inputValue()).replace('"El pago"', '"El cobro"');
  await area.fill(routed);
  assert.equal((await stored(page)).routes[0].name, 'El cobro');
  assert.equal(await area.inputValue(), routed, 'what is typed stays as typed');
  said('editing a line moves the box, the arrow or the route');

  const banco = await boxAt(page, 'banco');
  await drag(page, banco, { x: banco.x, y: banco.y + 80 });
  const after = (await area.inputValue()).split('\n');
  const was = routed.split('\n');
  assert.equal(after.length, was.length);
  const changed = after.filter((l, i) => l !== was[i]);
  assert.equal(changed.length, 1, `changed: ${changed.join(' | ')}`);
  assert.match(changed[0], /^%% otea\.pos \["banco",/);
  said('moving a box changes only its line');

  const full = await stored(page);
  await toggle.uncheck();
  assert.doesNotMatch(await area.inputValue(), /%% otea/);
  await area.press('Control+End');
  await area.pressSequentially('  pagos --> bodega[Bodega]', { delay: 10 });
  await wait(page);
  let doc = await stored(page);
  assert.deepEqual(doc.paths, full.paths, 'the shapes are kept');
  for (const id of Object.keys(full.positions))
    assert.deepEqual(doc.positions[id], full.positions[id], id);
  // A text pasted over, with no line of its own: the boxes that were there stay.
  await area.fill('flowchart LR\n  web["Tienda en línea"] --> banco[Banco]\n');
  await wait(page);
  doc = await stored(page);
  assert.deepEqual(doc.positions.web, full.positions.web);
  assert.deepEqual(doc.positions.banco, full.positions.banco);
  await toggle.check();
  await area.fill('flowchart LR\n  web["Tienda en línea"] --> banco[Banco]\n');
  await wait(page);
  assert.deepEqual((await stored(page)).positions.web, full.positions.web);
  // With them, it is drawn exactly the same.
  await area.fill(routed);
  await wait(page);
  doc = await stored(page);
  assert.deepEqual(doc.positions.web, { x: 278, y: 10 });
  assert.deepEqual(Object.values(doc.paths)[0].path.via, [600]);
  assert.equal(doc.nodes.length, 8);
  said('typing and pasting never lose the places, and pasted places are drawn');
  await context.close();
}

// ---- hostile files ----
{
  const { context, page } = await open();
  const paste = async (text) => {
    await button(page, 'Abrir').click();
    await page.getByRole('textbox', { name: 'Pega un diagrama Mermaid' }).fill(text);
    await button(page, 'Abrir lo pegado').click();
    await wait(page);
  };
  await paste(
    'flowchart LR\n  a["<img src=x onerror=alert(1)>"] --> b["</script><script>alert(2)"]',
  );
  assert.equal(await page.locator('.dl-root img, .dl-root script').count(), 0);
  for (const [name, body] of [
    ['mala.svg', '<svg><script>alert(3)</script></svg>'],
    ['rota.json', '{"format":"otea-diagram","version":1,'],
    ['enorme.json', `{"a":"${'x'.repeat(9 * 1024 * 1024)}"}`],
    ['cosa.png', 'MZ\0\0\0\0'],
  ]) {
    const path = join(files, name);
    writeFileSync(path, body);
    const boxes = await page.locator('.dl-box').count();
    await openFile(page, path);
    assert.equal(await page.locator('.dl-box').count(), boxes, `${name} changed nothing`);
    assert.ok((await page.locator('.pg-toast').textContent()).length > 3);
    if (await page.locator('dialog[open]').count()) await button(page, 'Cerrar').click();
    await page.locator('.pg-toast').waitFor({ state: 'detached' });
  }
  said('hostile files are refused and nothing in them runs');
  await context.close();
}

// ---- a phone ----
{
  const { context, page } = await open({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= 390);
  assert.ok(await fits());
  assert.equal(await button(page, 'Código').count(), 0);
  await page.screenshot({ path: join(out, 'pagina-telefono.png') });
  await button(page, 'Recorrido').tap();
  await button(page, 'Reproducir').tap();
  await wait(page, 2600);
  assert.ok(await page.locator('.pg-over [data-op="traveller"]').count());
  await page.screenshot({ path: join(out, 'pagina-telefono-recorrido.png') });
  // The camera follows: the icon does not travel out of the screen.
  const off = [];
  for (let i = 0; i < 24; i++) {
    const at = await page.evaluate(() => {
      const r = document.querySelector('.pg-over [data-op="traveller"]')?.getBoundingClientRect();
      return r?.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
    if (at && (at.x < 0 || at.x > 390 || at.y < 0 || at.y > 844)) off.push(at);
    await wait(page, 500);
  }
  assert.deepEqual(off, [], 'the icon stays on the screen of a phone');
  await button(page, 'Descargar').tap();
  await page.locator('[data-film="video"]', { hasText: 'cerca de' }).waitFor({ timeout: 90_000 });
  await page.screenshot({ path: join(out, 'pagina-telefono-descargar.png') });
  const png = await download(page, () => button(page, 'PNG 2x').tap(), 'telefono.png');
  assert.ok(png.bytes > 1000);
  assert.ok(await fits());
  // Every control that shows is big enough for a finger.
  const small = await page.$$eval('button', (all) =>
    all
      .map((b) => [b.textContent || b.getAttribute('aria-label'), b.getBoundingClientRect()])
      .filter(([, r]) => r.width && (r.height < 36 || r.width < 36))
      .map(([name, r]) => `${name} ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  assert.deepEqual(small, []);
  said('a phone looks, plays and downloads');
  await context.close();
}

// ---- an agent's answer pasted on the drawing, fence and all ----
{
  const { context, page } = await open();
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.setData('text', text);
    document.body.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true }),
    );
  }, 'Aquí va el cambio:\n\n```mermaid\nflowchart LR\n  a[Uno] --> b[Dos]\n```\n');
  await wait(page);
  assert.equal(await page.locator('.dl-box').count(), 2);
  said('an answer in a fence, pasted on the drawing, opens');
  await context.close();
}

// ---- from the site and back ----
// The mock of the site (mock.mjs) stands beside the page.
const beside = (name) => pathToFileURL(join(dirname(resolve(built)), name)).href;
const landing = beside('ver.html');
const guideOf = (lang) =>
  readFileSync(new URL(`./guide/guide.${lang}.md`, import.meta.url), 'utf8').replace(
    /\r\n?/g,
    '\n',
  );
const site = join(out, 'sitio');
mkdirSync(site, { recursive: true });
const themeNow = (page) => page.evaluate(() => document.documentElement.dataset.theme);
const onLanding = async (page) => {
  await page.waitForURL(/ver\.html$/);
  await page.locator('#hero').waitFor();
  await wait(page, 900);
};
const onPage = async (page) => {
  await page.waitForURL(/(probar|try\.en)\.html$/);
  await page.locator('.dl-box').first().waitFor();
  await wait(page, 900);
};
const onSection = async (page, name = /diagramas\.html(#.*)?$/) => {
  await page.waitForURL(name);
  await page.locator('.dg-fig .dl-box').first().waitFor();
  await wait(page, 700);
};
// What the page wrote to the clipboard is kept where the check can read it.
const clipboard = (page) =>
  page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      window.copied = text;
    };
  });
const copied = (page) => page.evaluate(() => window.copied);
// From the home to the playground: «Diagramas» in the bar, then its first button.
const toPlay = async (page) => {
  await page.getByRole('link', { name: 'Diagramas', exact: true }).click();
  await onSection(page);
  await page.locator('#acts a').click();
  await onPage(page);
};
const visit = async (options, address) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
    ...options,
  });
  const page = await context.newPage();
  listen(page);
  await page.goto(address);
  return { context, page };
};
const boxed = (page, selector) =>
  page.evaluate((s) => document.querySelector(s).getBoundingClientRect().toJSON(), selector);

// The landing's own opening plays to its end without a complaint.
{
  const { context, page } = await visit({ reducedMotion: 'no-preference' }, landing);
  await wait(page, 7000);
  await page.screenshot({ path: join(site, 'portada-con-movimiento.png') });
  await context.close();
  said("the landing's first screen plays as on the site");
}

{
  const { context, page } = await visit({}, landing);
  await onLanding(page);
  await page.screenshot({ path: join(site, 'portada-claro.png') });
  await page.locator('header.bar').screenshot({ path: join(site, 'barra-claro.png') });
  // The bar holds with its new entry: nothing runs into what stands beside it.
  await page.setViewportSize({ width: 1179, height: 900 });
  await wait(page, 300);
  assert.ok(await page.locator('#menu-btn').isVisible(), 'under 1180 the links are the menu');
  for (const width of [1180, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await wait(page, 300);
    const brand = await boxed(page, '.bar .brand');
    const first = await boxed(page, '.bar .links a');
    const last = await boxed(page, '.bar .links a[href="/docs/"]');
    const end = await boxed(page, '.bar .end');
    assert.ok(brand.right <= first.left, `the mark and the links collide at ${width}`);
    assert.ok(last.right <= end.left, `the links and the right group collide at ${width}`);
  }
  // Links the mock cannot follow do nothing.
  await page.getByRole('link', { name: 'Documentación', exact: true }).click();
  await page.getByRole('link', { name: 'Qué es', exact: true }).click();
  await page.locator('#download').click();
  await wait(page);
  assert.match(page.url(), /ver\.html$/);
  assert.equal(context.pages().length, 1);
  await page.locator('#theme').click();
  await wait(page, 900);
  assert.equal(await themeNow(page), 'dark');
  await page.screenshot({ path: join(site, 'portada-oscuro.png') });
  await page.locator('header.bar').screenshot({ path: join(site, 'barra-oscuro.png') });
  said('the bar has «Diagramas» and the links the mock lacks stay put');

  await toPlay(page);
  assert.equal(await themeNow(page), 'dark', 'the theme goes along');
  assert.match(await page.locator('.pg-about').textContent(), /Diagramas de Otea/);

  // Draw: a box moved and an arrow shaped by hand.
  const banco = await boxAt(page, 'banco');
  await drag(page, banco, { x: banco.x + 30, y: banco.y + 100 });
  assert.equal(await page.locator('.pg-about').count(), 0, 'gone once the drawing is touched');
  const at = await onLine(page, ARROW, 0.12);
  await page.mouse.click(at.x, at.y);
  await wait(page, 900);
  await pull(page, 'run:1', -70, 0);
  await page.keyboard.press('Escape');

  // What is copied for an agent: the rules, the code with its hand-made shapes, the place to ask.
  await button(page, 'Código').click();
  await clipboard(page);
  await button(page, 'Copiar para un agente').click();
  const forAgent = await copied(page);
  assert.match(forAgent, /^Este es un diagrama en Mermaid\./);
  assert.match(
    forAgent,
    /\n```mermaid\nflowchart LR\n[\s\S]*%% otea\.path [\s\S]*\n```\n\nCambio: $/,
  );
  writeFileSync(join(files, 'agente.txt'), forAgent);
  await wait(page);
  await page.screenshot({ path: join(site, 'codigo-copiar.png') });
  await button(page, 'Cerrar').click();
  said('the code is copied for an agent with what it must keep');

  const mid = await stored(page);
  assert.ok(mid.paths.cliente_web);
  // Add a box and leave while its name is still being written: nothing is lost.
  await button(page, 'Caja').click();
  await page.locator('input.dl-rename').fill('Bodega');
  await page.getByRole('link', { name: 'Otea, portada' }).click();
  await onLanding(page);
  assert.equal(await themeNow(page), 'dark', 'the theme comes back');
  await toPlay(page);
  const again = await stored(page);
  assert.ok(
    again.nodes.some((n) => n.label === 'Bodega'),
    'the last change before leaving is there',
  );
  assert.deepEqual(again.positions.banco, mid.positions.banco);
  assert.deepEqual(again.paths, mid.paths);
  assert.equal(await page.locator('.pg-about').count(), 0, 'said on the first visit only');
  said('go, draw, come back, go again: the diagram is as it was left');

  await page.goBack();
  await onSection(page);
  await page.goForward();
  await onPage(page);
  assert.deepEqual(drawn(await stored(page)), drawn(again));
  await button(page, 'Ver en claro').click();
  await page.goBack();
  await onSection(page);
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await page.goForward();
  await onPage(page);
  assert.equal(await themeNow(page), 'light');
  said("the browser's Back and Forward work, and the theme stays");

  await button(page, 'Descargar').click();
  await wait(page);
  await page.getByRole('link', { name: 'Ver qué es Otea' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(site, 'descargar-que-es-otea.png') });
  await page.getByRole('link', { name: 'Ver qué es Otea' }).click();
  await onLanding(page);
  said('the way to Otea is one line in Descargar, and it leads to the landing');
  await context.close();
}

// The page at three widths: the mark, the name and the actions share the top edge without touching.
for (const [width, lang] of [1440, 1024, 390].flatMap((w) => [
  [w, 'es'],
  [w, 'en'],
])) {
  for (const [scheme, word] of [
    ['light', 'claro'],
    ['dark', 'oscuro'],
  ]) {
    const phone = width === 390;
    const name_ = lang === 'es' ? 'probar' : 'try';
    const { context, page } = await visit(
      {
        viewport: { width, height: phone ? 844 : 900 },
        colorScheme: scheme,
        ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
      },
      beside(PAGES[lang].play),
    );
    await onPage(page);
    await page.screenshot({ path: join(site, `${name_}-${width}-${word}.png`) });
    const pill = await boxed(page, '.pg-name');
    const actions = await boxed(page, '.pg-actions');
    const name = await boxed(page, phone ? '.pg-title' : '.pg-name input');
    assert.ok(pill.right <= actions.left, `the top edge collides at ${width}`);
    assert.ok(actions.right <= width);
    assert.ok(name.width >= 60, `the diagram's name shows at ${width}: ${name.width}`);
    const whole = await page.evaluate(
      (s) => {
        const el = document.querySelector(s);
        return el.scrollWidth <= el.clientWidth;
      },
      phone ? '.pg-title span' : '.pg-name input',
    );
    assert.ok(whole, `the example's name is whole at ${width} in ${lang}`);
    if (phone) {
      // The actions are their icons, still named, and the example's name is whole.
      const actions_ = lang === 'es' ? ['Recorrido', 'Descargar'] : ['Walkthrough', 'Download'];
      for (const action of actions_) {
        const box = await button(page, action).boundingBox();
        assert.ok(box.width <= 46, `${action} is its icon: ${box.width}`);
      }
      const cut = () =>
        page.evaluate(() => {
          const words = document.querySelector('.pg-title span');
          return words.scrollWidth > words.clientWidth;
        });
      assert.equal(await cut(), false, "the example's name is whole");
      // A long name is cut, and a tap shows all of it; a tap elsewhere puts it away.
      const long = 'Cobro de un pedido con devoluciones, reintentos y aviso al almacén';
      await page.evaluate((long) => {
        const data = new DataTransfer();
        data.setData('text', `---\ntitle: ${long}\n---\nflowchart LR\n  a[Uno] --> b[Dos]\n`);
        document.body.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true }),
        );
      }, long);
      await wait(page);
      assert.equal(await cut(), true);
      await page.locator('.pg-title').tap();
      assert.equal(await page.locator('.pg-whole').textContent(), long);
      const shown = await boxed(page, '.pg-whole');
      assert.ok(shown.left >= 0 && shown.right <= width);
      await wait(page, 700);
      await page.screenshot({ path: join(site, `${name_}-390-nombre-${word}.png`) });
      await page.touchscreen.tap(195, 500);
      assert.equal(await page.locator('.pg-whole').count(), 0);
    }
    await context.close();
  }
}
said('the top edge holds the mark and the name at 1440, 1024 and 390, in both languages');

// The page in English: no Spanish left in anything it shows or names, panel by panel.
{
  const { context, page } = await visit({}, beside(PAGES.en.play));
  await onPage(page);
  await clipboard(page);
  const spanish =
    /[áéíóúñ¿¡«»]|\b(el|la|los|las|una|del|que|con|sin|caja|flecha|recorrido|descargar|abrir|cerrar|quitar|deshacer|estilo|paso|nombre)\b/i;
  const english = async (where) => {
    const seen = await page.evaluate(() => [
      document.title,
      // biome-ignore lint/performance/useDomNodeTextContent: what is seen, not the scripts
      document.body.innerText,
      ...[...document.querySelectorAll('[aria-label], [title], [placeholder]')].flatMap((el) =>
        ['aria-label', 'title', 'placeholder'].map((a) => el.getAttribute(a) ?? ''),
      ),
    ]);
    const left = seen.flatMap((s) => s.split('\n')).filter((s) => spanish.test(s));
    assert.deepEqual(left, [], `Spanish in English, ${where}`);
  };
  assert.equal(await page.locator('.pg-name input').inputValue(), 'Paying for an order');
  await english('the first screen');
  await button(page, 'Download').click();
  await page.locator('[data-film="video"]', { hasText: 'about' }).waitFor({ timeout: 90_000 });
  await english('Download');
  assert.equal(
    await page.locator('.pg-card .pg-hint').last().textContent(),
    'Otea reads boxes, arrows and zones; positions and walkthroughs only show when you open it here.',
  );
  const got = await download(page, () => button(page, 'Full file (JSON)').click());
  assert.match(got.path, /paying-for-an-order\.diagram\.json$/);
  otea(got.path);
  await page.screenshot({ path: join(site, 'try-download.png') });
  await button(page, 'Style').click();
  await english('Style');
  await button(page, 'Style').click();
  await tap(page, 'bank');
  await wait(page, 700);
  await english('a box chosen');
  await page.screenshot({ path: join(site, 'try-box.png') });
  await page.keyboard.press('Escape');
  const at = await onLine(page, 'customer_web', 0.5);
  await page.mouse.click(at.x, at.y);
  await wait(page, 900);
  await english('an arrow chosen');
  await page.keyboard.press('Escape');
  await button(page, 'Walkthrough').click();
  await wait(page, 900);
  await english('Walkthrough');
  await page.screenshot({ path: join(site, 'try-walkthrough.png') });
  await button(page, 'Walkthrough').click();
  await button(page, 'Code').click();
  await english('Code');
  await button(page, 'Copy for an agent').click();
  assert.match(await copied(page), /^This is a diagram in Mermaid\.[\s\S]*\n\nChange: $/);
  await english('after copying');
  const code = page.getByRole('textbox', { name: 'The diagram as Mermaid' });
  await code.fill('flowchart LR\n  a[One] --> ');
  await wait(page, 900);
  await english('a line that does not read');
  await page.screenshot({ path: join(site, 'try-code.png') });
  await button(page, 'Close').first().click();
  await button(page, 'Open').click();
  await english('Open');
  await button(page, 'Blank').click();
  await wait(page);
  await english('a blank sheet');
  await context.close();
  said('the page in English has no Spanish left');
}

// The switch between the two: an example left as it came is shown in the page's language; a
// diagram touched goes along, and so does the theme.
{
  const { context, page } = await visit({}, beside(PAGES.es.play));
  await onPage(page);
  const title = () => page.locator('.pg-name input').inputValue();
  const to = async (lang) => {
    await page.locator(`.pg-langs a[lang="${lang}"]`).click();
    await page.waitForURL(beside(PAGES[lang].play));
    await onPage(page);
  };
  await wait(page);
  await to('en');
  assert.equal(await title(), 'Paying for an order');
  await to('es');
  assert.equal(await title(), 'Cobro de un pedido');
  await button(page, 'Ver en oscuro').click();
  const banco = await boxAt(page, 'banco');
  await drag(page, banco, { x: banco.x + 30, y: banco.y + 100 });
  const moved = await stored(page);
  await to('en');
  assert.equal(await title(), 'Cobro de un pedido');
  assert.deepEqual((await stored(page)).positions, moved.positions);
  assert.equal(await themeNow(page), 'dark');
  await context.close();
  said('ES and EN lead to each other, with the theme and the diagram');
}

for (const [scheme, word] of [
  ['light', 'claro'],
  ['dark', 'oscuro'],
]) {
  const { context, page } = await visit(
    {
      viewport: { width: 390, height: 844 },
      colorScheme: scheme,
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
      // The hero reads it: a phone is offered no desktop download.
      userAgent:
        'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36',
    },
    landing,
  );
  await onLanding(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390));
  await page.screenshot({ path: join(site, `portada-telefono-${word}.png`) });
  await page.locator('#menu-btn').tap();
  await wait(page);
  await page.screenshot({ path: join(site, `barra-telefono-${word}.png`) });
  await page.getByRole('link', { name: 'Diagramas', exact: true }).tap();
  await onSection(page);
  await page.locator('#acts a').tap();
  await onPage(page);
  await clipboard(page);
  await page.locator('.pg-ways').getByRole('button', { name: 'Copiar la guía' }).tap();
  assert.equal(await copied(page), guideOf('es'), 'a phone copies the guide from the playground');
  await page.screenshot({ path: join(site, `probar-telefono-guia-${word}.png`) });
  await page.locator('.pg-ways').getByRole('link', { name: 'Diagramas' }).tap();
  await onSection(page);
  await page.getByRole('link', { name: 'Leer la guía' }).tap();
  await page.waitForURL(/guia\.html$/);
  await page.locator('.dg-nav').getByRole('link', { name: 'Cómo funciona' }).tap();
  await onSection(page);
  await page.getByRole('link', { name: 'Otea', exact: true }).tap();
  await onLanding(page);
  await context.close();
}
said('on a phone «Diagramas» is a row of the menu, and every part leads to the others and back');

// ---- «Diagramas» and the guide ----
for (const width of [1440, 1024, 390]) {
  for (const [scheme, word] of [
    ['light', 'claro'],
    ['dark', 'oscuro'],
  ]) {
    const phone = width === 390;
    const height = phone ? 844 : 900;
    for (const [file, name] of [
      ['diagramas.html', 'seccion'],
      ['diagrams.en.html', 'section'],
      ['guia.html', 'guia'],
      ['guide.en.html', 'guide'],
    ]) {
      const { context, page } = await visit(
        {
          viewport: { width, height },
          colorScheme: scheme,
          ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
        },
        beside(file),
      );
      await wait(page, 900);
      assert.ok(
        await page.evaluate((w) => document.documentElement.scrollWidth <= w, width),
        `${file} does not scroll sideways at ${width}`,
      );
      // Side by side, the drawing and the file beside it end together.
      if (width >= 1180 && name.startsWith('s')) {
        const stage = await boxed(page, '.dg-stage');
        const file = await boxed(page, '.dg-file');
        assert.ok(
          Math.abs(stage.bottom - file.bottom) <= 1,
          `${file} at ${width}: ${stage.bottom} and ${file.bottom}`,
        );
      }
      // The way into the playground is on the first screen.
      const play = await page.locator('#acts a').boundingBox();
      assert.ok(play && play.y + play.height <= height, `${file} at ${width}: the playground`);
      await page.screenshot({ path: join(site, `${name}-${width}-${word}.png`) });
      if (word === 'claro')
        await page.screenshot({
          path: join(site, `${name}-${width}-entera.png`),
          fullPage: true,
        });
      await context.close();
    }
  }
}
said('«Diagramas» and the guide at 1440, 1024 and 390, light and dark, in both languages');

// The drawing moves, its file says what it draws, and each beat can be chosen.
{
  const { context, page } = await visit(
    { reducedMotion: 'no-preference' },
    beside('diagramas.html'),
  );
  await onSection(page);
  assert.equal(await page.locator('.dg-fig .dl-box').count(), 5);
  await page.locator('.dg-fig .pg-over [data-op="traveller"]').first().waitFor({ timeout: 8000 });
  await page.screenshot({ path: join(site, 'seccion-paso-1.png') });
  const bank = () => boxed(page, '.dg-fig .dl-box[data-id="bank"]');
  const before = await bank();
  await page.locator('[data-go="1"]').click();
  await wait(page, 2200);
  assert.ok((await bank()).y < before.y - 40, 'the bank moves in the second beat');
  await page.screenshot({ path: join(site, 'seccion-paso-2.png') });
  await page.locator('[data-go="2"]').click();
  await wait(page, 1800);
  assert.equal(await page.locator('.dg-fig .dl-box').count(), 6);
  assert.equal(await page.locator('.dg-fig .dl-box[data-mark="added"]').count(), 1);
  const shown = page.locator('.dg-code[data-version="after"]');
  assert.ok(await shown.isVisible());
  assert.equal(await shown.locator('[data-mark="added"]').count(), 2);
  assert.equal(await shown.locator('[data-mark="changed"]').count(), 1);
  await page.screenshot({ path: join(site, 'seccion-paso-3.png') });
  // The file beside the drawing is one Otea's own reader takes.
  const text = await shown.locator('.dg-line').allTextContents();
  assert.equal(readDiagramDoc(text.join('\n'), 'pedido.diagram.json').ok, true);
  // Chosen by hand, it stays; the space bar scrolls the page as anywhere.
  await wait(page, 5000);
  assert.equal(await page.locator('#como').getAttribute('data-beat'), '2');
  await page.locator('.dg-hero p').click();
  await page.keyboard.press('Space');
  await wait(page, 900);
  assert.ok((await page.evaluate(() => scrollY)) > 200, 'the space bar scrolls');
  await context.close();
  said('the drawing moves, box by box, and its file says what it draws');
}

// The walk, in each language: home, «Diagramas», the guide, the playground, and back.
for (const lang of ['es', 'en']) {
  const w = WORDS[lang];
  const at = PAGES[lang];
  const { context, page } = await visit({}, beside(at.home));
  const url = (file) => beside(file);
  await page.locator('#hero').waitFor();
  await page.getByRole('link', { name: w.name, exact: true }).click();
  await page.waitForURL(url(at.section));
  await clipboard(page);
  await page.getByRole('button', { name: w.copyForAgent }).click();
  assert.equal(await copied(page), guideOf(lang), 'the first screen copies the guide whole');
  assert.equal(await page.locator('[data-said]').textContent(), w.copied);
  await page.evaluate(() => {
    window.copied = '';
  });
  await page.locator('#agente').getByRole('button', { name: w.copy }).click();
  assert.equal(await copied(page), guideOf(lang));
  await page.locator('#agente').getByRole('link', { name: w.read }).click();
  await page.waitForURL(url(at.guide));
  await clipboard(page);
  await page.locator('#acts').getByRole('button', { name: w.copy }).click();
  assert.equal(await copied(page), guideOf(lang));
  // Further down, the parts' bar offers the copy and the playground.
  await page.mouse.wheel(0, 1400);
  await wait(page, 700);
  assert.ok(await page.locator('.dg-nav .dg-try').isVisible());
  await page.locator('.dg-nav .dg-try').click();
  await onPage(page);
  await clipboard(page);
  await button(page, lang === 'es' ? 'Guía para tu agente' : 'Guide for your agent').click();
  assert.equal(await copied(page), guideOf(lang), 'the playground copies the guide too');
  await page.locator('.pg-section').click();
  await page.waitForURL(url(at.section));
  await page.locator('.dg-nav').getByRole('link', { name: w.agent }).click();
  await wait(page);
  assert.match(page.url(), /#agente$/);
  await page.getByRole('link', { name: 'Otea', exact: true }).click();
  await page.waitForURL(url(at.home));
  // The other language of a page is the same page.
  await page.goto(beside(at.section));
  const other = lang === 'es' ? 'en' : 'es';
  await page.locator(`.langs a[lang="${other}"]`).click();
  await page.waitForURL(url(PAGES[other].section));
  await context.close();
}
said('the walk goes round in Spanish and in English');

await browser.close();
assert.deepEqual(fetched, [], 'the page asked nothing of any server');
assert.deepEqual(errors, [], 'the console stayed clean');
numbers.push(`page: ${statSync(resolve(built)).size} B`);
writeFileSync(join(out, 'numeros.txt'), `${numbers.join('\n')}\n`);
console.log(`\n${numbers.join('\n')}\n\nall checks passed`);
