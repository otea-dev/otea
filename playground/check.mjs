// Drives the built page in a headless Chrome and fails if something it promises breaks. It leaves the
// example route as GIF and video, pictures of the page and the measured numbers.
//
//   node playground/check.mjs <built.html> <out dir>
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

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

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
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
  await page.goto(url);
  await page.locator('.dl-box').first().waitFor();
  await page.waitForTimeout(900);
  return { context, page };
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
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
  const json = await download(
    page,
    () => button(page, 'Archivo completo (JSON)').click(),
    'diagrama.json',
  );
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

  const exported = JSON.parse(readFileSync(json.path, 'utf8'));
  assert.deepEqual(exported, original);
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

await browser.close();
assert.deepEqual(fetched, [], 'the page asked nothing of any server');
assert.deepEqual(errors, [], 'the console stayed clean');
numbers.push(`page: ${statSync(resolve(built)).size} B`);
writeFileSync(join(out, 'numeros.txt'), `${numbers.join('\n')}\n`);
console.log(`\n${numbers.join('\n')}\n\nall checks passed`);
