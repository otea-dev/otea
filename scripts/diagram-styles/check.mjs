// The prototype of the looks, checked in headless Chrome from the file the owner opens: a box, many
// boxes, an arrow and the whole diagram are restyled, undone and kept over a reload; then, over
// every sample in light and dark, what lies over what, whether arrows meet their shape's outline,
// whether names stay inside their shape, the contrast of every colour, and the frames of a drag
// with 40 boxes. The pictures are written to <pictures>.
//
//   node scripts/diagram-styles/check.mjs <ver.html> <pictures dir>
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const [page_, shots_] = process.argv.slice(2);
if (!page_ || !shots_) throw new Error('usage: check.mjs <ver.html> <pictures dir>');
const shots = resolve(shots_);
mkdirSync(shots, { recursive: true });
const url = pathToFileURL(resolve(page_)).href;

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const failed = [];
const report = [];
const say = (line) => {
  report.push(line);
  console.log(line);
};
const check = async (name, run) => {
  try {
    const note = await run();
    say(`ok   ${name}${note ? `  ${note}` : ''}`);
  } catch (error) {
    failed.push(name);
    say(`FAIL ${name}  ${String(error.message).split('\n').slice(0, 6).join(' | ')}`);
  }
};

async function open(viewport, more = {}) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    // A browser that does not speak Spanish: the page does all the same.
    locale: 'en-US',
    ...more,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return page;
}

const settle = (page, ms = 450) => page.waitForTimeout(ms);
const go = async (page, hash) => {
  await page.goto(`${url}#${hash}`);
  if (hash.startsWith('prototipo')) await page.locator('.dl-box').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await settle(page, 700);
};
const theme = async (page, name) => {
  await page.evaluate((n) => {
    document.documentElement.dataset.theme = n;
  }, name);
  await settle(page, 250);
};
const shot = (page, name, type = 'png') =>
  page.screenshot({
    path: join(shots, `${name}.${type}`),
    type: type === 'jpg' ? 'jpeg' : 'png',
    ...(type === 'jpg' ? { quality: 82 } : {}),
  });

const box = (page, id) => page.locator(`.dl-box[data-id="${id}"]`);
const attrs = (page, id) =>
  box(page, id).evaluate((el) => ({
    shape: el.dataset.shape,
    hue: el.dataset.hue ?? null,
    icon: el.querySelector(':scope > .dl-glyph path')?.getAttribute('d') ?? null,
  }));
const clickBox = (page, id, more) => box(page, id).click({ position: { x: 60, y: 20 }, ...more });
const pick = (page, group, name) =>
  page
    .locator('.dl-look')
    .getByRole('radiogroup', { name: group })
    .getByRole('radio', { name })
    .click();

// What is drawn over what, and whether every arrow ends on an outline and every name inside one.
const geometry = (page) =>
  page.evaluate(() => {
    const scale = (() => {
      const el = document.querySelector('.dl-box');
      return el.getBoundingClientRect().width / el.offsetWidth;
    })();
    const boxes = [...document.querySelectorAll('.dl-box')].map((el) => {
      const path = el.querySelector('.dl-outline');
      const m = path.getScreenCTM();
      const length = path.getTotalLength();
      const points = [];
      for (let l = 0; l <= length; l += 1) {
        const p = path.getPointAtLength(l);
        points.push([m.a * p.x + m.c * p.y + m.e, m.b * p.x + m.d * p.y + m.f]);
      }
      return { id: el.dataset.id, el, path, points, rect: path.getBoundingClientRect() };
    });
    const over = (a, b, slack = 0) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > slack &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > slack;
    const boxBox = [];
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1))
        if (over(a.rect, b.rect, 1)) boxBox.push(`${a.id}/${b.id}`);
    });
    const labels = [...document.querySelectorAll('.dl-label')].map((el) => ({
      text: el.textContent,
      rect: el.getBoundingClientRect(),
    }));
    const labelBox = [];
    const labelLabel = [];
    labels.forEach((l, i) => {
      for (const b of boxes) if (over(l.rect, b.rect, 2)) labelBox.push(`${l.text}/${b.id}`);
      for (const other of labels.slice(i + 1))
        if (over(l.rect, other.rect, 2)) labelLabel.push(`${l.text}/${other.text}`);
    });
    let worst = 0;
    let where = '';
    const nearest = (x, y) => {
      let best = Number.POSITIVE_INFINITY;
      for (const b of boxes)
        for (const [px, py] of b.points) best = Math.min(best, Math.hypot(px - x, py - y));
      return best / scale;
    };
    for (const g of document.querySelectorAll('.dl-edge[data-id]')) {
      const line = g.querySelector('.dl-line');
      if (!line) continue;
      const m = line.getScreenCTM();
      const at = (l) => {
        const p = line.getPointAtLength(l);
        return [m.a * p.x + m.c * p.y + m.e, m.b * p.x + m.d * p.y + m.f];
      };
      for (const l of [0, line.getTotalLength()]) {
        const gap = nearest(...at(l));
        if (gap > worst) {
          worst = gap;
          where = g.dataset.id;
        }
      }
    }
    // No word of a box over the face of its shape: a drum's lid, a note's fold.
    const onFace = [];
    for (const b of boxes) {
      const face = b.el.querySelector('.dl-face')?.getBoundingClientRect();
      if (!face) continue;
      for (const text of b.el.querySelectorAll('.dl-kind, .dl-title')) {
        const range = document.createRange();
        range.selectNodeContents(text);
        if ([...range.getClientRects()].some((r) => over(r, face, 2))) {
          onFace.push(b.id);
          break;
        }
      }
    }
    // Every line of a name, its corners inside the shape it is written on.
    const outside = [];
    const cut = [];
    for (const b of boxes) {
      const title = b.el.querySelector('.dl-title');
      if (!title) continue;
      if (title.scrollHeight > title.clientHeight + 1 || title.scrollWidth > title.clientWidth + 1)
        cut.push(b.id);
      const range = document.createRange();
      range.selectNodeContents(title);
      const inverse = b.path.getScreenCTM().inverse();
      const inside = (x, y) => {
        const p = new DOMPoint(x, y).matrixTransform(inverse);
        return b.path.isPointInFill(p);
      };
      for (const r of range.getClientRects()) {
        const y = r.top + r.height / 2;
        if (!inside(r.left + 1, y) || !inside(r.right - 1, y)) {
          outside.push(b.id);
          break;
        }
      }
    }
    return {
      boxes: boxes.length,
      arrows: document.querySelectorAll('.dl-hit').length,
      boxBox,
      labelBox,
      labelLabel,
      gap: Math.round(worst * 10) / 10,
      where,
      outside,
      onFace,
      cut,
    };
  });

// Contrast of every name and kind word on its box, and of each outline on the ground, as painted.
const contrast = (page) =>
  page.evaluate(() => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext(
      '2d',
      { willReadFrequently: true },
    );
    const paint = (...layers) => {
      ctx.clearRect(0, 0, 1, 1);
      for (const colour of ['#fff', ...layers]) {
        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, 1, 1);
      }
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const light = (rgb) => {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => {
      const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const ground = getComputedStyle(document.querySelector('.proto')).backgroundColor;
    const worst = { name: 99, word: 99, edge: 99 };
    const at = {};
    const note = (what, value, who) => {
      if (value < worst[what]) {
        worst[what] = value;
        at[what] = who;
      }
    };
    for (const el of document.querySelectorAll('.dl-box:not([data-mark="removed"])')) {
      const outline = getComputedStyle(el.querySelector('.dl-outline'));
      const fill = paint(ground, outline.fill);
      const who = `${el.dataset.id}:${el.dataset.hue ?? 'none'}`;
      for (const [what, selector] of [
        ['name', '.dl-title'],
        ['word', '.dl-kind'],
      ]) {
        const text = el.querySelector(selector);
        if (!text || !text.textContent.trim()) continue;
        note(what, ratio(paint(ground, outline.fill, getComputedStyle(text).color), fill), who);
      }
      if (el.dataset.hue) note('edge', ratio(paint(ground, outline.stroke), paint(ground)), who);
    }
    for (const k of Object.keys(worst)) worst[k] = Math.round(worst[k] * 100) / 100;
    return { ...worst, at };
  });

// ---- the desk ----
const desk = await open({ width: 1440, height: 900 });
await go(desk, 'prototipo/cobro');
await theme(desk, 'light');
await shot(desk, 'cobro-claro');

await check('a box changes shape, colour and icon', async () => {
  await clickBox(desk, 'api');
  await desk.locator('.dl-look').waitFor();
  const before = await attrs(desk, 'api');
  await pick(desk, 'forma', 'Hexágono');
  await pick(desk, 'color', 'Violeta');
  await desk.locator('.dl-icon-now').click();
  await desk.getByRole('searchbox', { name: 'Buscar un icono' }).fill('candado');
  await settle(desk);
  await shot(desk, 'selector-iconos');
  await desk.locator('.dl-icons li button').first().click();
  const after = await attrs(desk, 'api');
  assert.equal(after.shape, 'hexagon');
  assert.equal(after.hue, 'violet');
  assert.notEqual(after.icon, before.icon);
  await settle(desk);
  await shot(desk, 'una-caja');
});

await check('Ctrl+Z undoes one change at a time', async () => {
  const before = await attrs(desk, 'api');
  await desk.locator('.dl-box[data-id="api"]').focus();
  await desk.keyboard.press('Control+z');
  const after = await attrs(desk, 'api');
  assert.notEqual(after.icon, before.icon);
  assert.equal(after.hue, 'violet');
  await desk.keyboard.press('Control+z');
  assert.notEqual((await attrs(desk, 'api')).hue, 'violet');
});

await check('several boxes change at once', async () => {
  await desk.keyboard.press('Escape');
  await clickBox(desk, 'cobros');
  await clickBox(desk, 'avisos', { modifiers: ['Shift'] });
  await desk.locator('.dl-many-look').waitFor();
  await pick(desk, 'color', 'Rosa');
  await pick(desk, 'forma', 'Nota');
  for (const id of ['cobros', 'avisos'])
    assert.deepEqual(
      [(await attrs(desk, id)).shape, (await attrs(desk, id)).hue],
      ['note', 'rose'],
    );
  await settle(desk);
  await shot(desk, 'varias-cajas');
  await desk.keyboard.press('Escape');
});

await check('the keyboard alone changes a colour', async () => {
  await clickBox(desk, 'app');
  const group = desk.locator('.dl-look').getByRole('radiogroup', { name: 'color' });
  await group.locator('[tabindex="0"]').focus();
  const before = (await attrs(desk, 'app')).hue;
  await desk.keyboard.press('ArrowRight');
  assert.notEqual((await attrs(desk, 'app')).hue, before);
  await desk.keyboard.press('Escape');
});

await check('an arrow changes line, thickness and colour', async () => {
  const at = await desk.evaluate(() => {
    const path = document.querySelector('.dl-edge[data-id="e2"] .dl-hit');
    const p = path.getPointAtLength(path.getTotalLength() * 0.3);
    const q = new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM());
    return { x: q.x, y: q.y };
  });
  await desk.mouse.click(at.x, at.y);
  await pick(desk, 'línea', 'Puntos');
  await pick(desk, 'grosor', 'Gruesa');
  await pick(desk, 'color', 'Cobre');
  const edge = desk.locator('.dl-edge[data-id="e2"]').first();
  assert.equal(await edge.getAttribute('data-line'), 'dotted');
  assert.equal(await edge.getAttribute('data-thick'), 'true');
  assert.equal(await edge.getAttribute('data-hue'), 'copper');
  await settle(desk);
  await shot(desk, 'una-flecha');
  await desk.keyboard.press('Escape');
});

await check('the whole style silences the kinds and keeps what was chosen', async () => {
  await desk.getByRole('button', { name: 'Estilo', exact: true }).click();
  const panel = desk.locator('.dl-style');
  await panel.waitFor();
  await settle(desk);
  await shot(desk, 'estilo-abierto');
  await panel
    .getByRole('radio', { name: 'Sobrio' })
    .or(panel.getByRole('button', { name: 'Sobrio' }))
    .click();
  await panel
    .getByRole('radio', { name: 'Iguales' })
    .or(panel.getByRole('button', { name: 'Iguales' }))
    .click();
  assert.equal((await attrs(desk, 'pedidos')).hue, null);
  assert.equal((await attrs(desk, 'pedidos')).shape, 'rounded');
  assert.equal((await attrs(desk, 'cobros')).hue, 'rose');
  await settle(desk);
  await shot(desk, 'sobrio-iguales');
  await desk.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
});

await check('a reload keeps it', async () => {
  const before = await Promise.all(['cobros', 'pedidos', 'app'].map((id) => attrs(desk, id)));
  await desk.reload();
  await desk.locator('.dl-box').first().waitFor();
  await settle(desk, 700);
  const after = await Promise.all(['cobros', 'pedidos', 'app'].map((id) => attrs(desk, id)));
  assert.deepEqual(after, before);
});

await check('back to the original', async () => {
  await desk.getByRole('button', { name: 'Estilo', exact: true }).click();
  await desk.locator('.dl-style').getByRole('button', { name: 'Volver al original' }).click();
  assert.equal((await attrs(desk, 'cobros')).shape, 'kind');
  assert.equal((await attrs(desk, 'pedidos')).hue, 'teal');
  await desk.keyboard.press('Escape');
});

await desk.getByRole('button', { name: 'Empezar de cero' }).click();
const measured = {};
for (const sample of ['cobro', 'ronda', 'grande', 'formas']) {
  await go(desk, `prototipo/${sample}`);
  for (const mode of ['light', 'dark']) {
    await theme(desk, mode);
    const name = `${sample}-${mode === 'light' ? 'claro' : 'oscuro'}`;
    await shot(desk, name);
    await check(`${name}: nothing over anything, arrows on outlines, names inside`, async () => {
      const g = await geometry(desk);
      measured[name] = g;
      const note = `${g.boxes} boxes, ${g.arrows} arrows, widest gap ${g.gap}px (${g.where}), cut ${g.cut.length}`;
      assert.deepEqual(
        {
          boxBox: g.boxBox,
          labelBox: g.labelBox,
          labelLabel: g.labelLabel,
          outside: g.outside,
          onFace: g.onFace,
        },
        { boxBox: [], labelBox: [], labelLabel: [], outside: [], onFace: [] },
        note,
      );
      assert.ok(g.gap <= 7, note);
      return note;
    });
    await check(`${name}: contrast`, async () => {
      const c = await contrast(desk);
      const note = `name ${c.name}:1, kind word ${c.word}:1, coloured outline ${c.edge}:1`;
      assert.ok(c.name >= 4.5, `${note} ${c.at.name}`);
      assert.ok(c.word >= 4.5, `${note} ${c.at.word}`);
      return note;
    });
  }
}
await theme(desk, 'light');

// Every colour, on one box of each sample shape, in both themes.
await go(desk, 'prototipo/formas');
for (const mode of ['light', 'dark'])
  await check(`every colour reads in ${mode}`, async () => {
    await theme(desk, mode);
    let lowest = { name: 99, word: 99 };
    for (const hue of [
      'Ámbar',
      'Cobre',
      'Rosa',
      'Ciruela',
      'Violeta',
      'Turquesa',
      'Oliva',
      'Pizarra',
    ]) {
      await desk
        .locator('.dl-root')
        .focus()
        .catch(() => {});
      await clickBox(desk, 'rect', { position: { x: 100, y: 32 } });
      await desk.keyboard.press('Control+a');
      await pick(desk, 'color', hue);
      await settle(desk, 250);
      const c = await contrast(desk);
      lowest = { name: Math.min(lowest.name, c.name), word: Math.min(lowest.word, c.word) };
      if (hue === 'Violeta') await shot(desk, `todas-violeta-${mode}`);
      await desk.keyboard.press('Escape');
    }
    const note = `lowest name ${lowest.name}:1, lowest kind word ${lowest.word}:1`;
    assert.ok(lowest.name >= 4.5 && lowest.word >= 4.5, note);
    return note;
  });
await theme(desk, 'light');

await check('a drag with 40 boxes holds its frames', async () => {
  await go(desk, 'prototipo/grande');
  const target = box(desk, 'compra3');
  const r = await target.boundingBox();
  await desk.evaluate(() => {
    window.frames_ = [];
    let last = performance.now();
    const tick = (now) => {
      window.frames_.push(now - last);
      last = now;
      window.ticking = requestAnimationFrame(tick);
    };
    window.ticking = requestAnimationFrame(tick);
  });
  await desk.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await desk.mouse.down();
  for (let i = 1; i <= 90; i++) {
    await desk.mouse.move(r.x + r.width / 2 + i * 2, r.y + r.height / 2 + Math.sin(i / 9) * 60);
    await desk.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
  }
  const frames = await desk.evaluate(() => {
    cancelAnimationFrame(window.ticking);
    return window.frames_.slice(2);
  });
  await desk.mouse.up();
  const sorted = [...frames].sort((a, b) => a - b);
  const mean = frames.reduce((a, b) => a + b, 0) / frames.length;
  const note = `${(1000 / mean).toFixed(0)} fps, median ${sorted[frames.length >> 1].toFixed(1)}ms, p95 ${sorted[Math.floor(frames.length * 0.95)].toFixed(1)}ms, worst ${sorted.at(-1).toFixed(1)}ms`;
  assert.ok(1000 / mean >= 55, note);
  return note;
});
await desk.getByRole('button', { name: 'Empezar de cero' }).click();

// ---- the question, Preferences and the phone ----
const wide = await open({ width: 900, height: 760 });
await go(wide, 'pregunta');
await theme(wide, 'light');
await shot(wide, 'pregunta', 'jpg');
await check('the answer to the question is kept and the diagram follows it', async () => {
  await wide.locator('.dl-answers button').nth(1).click();
  await wide.locator('.proto-next').waitFor();
  await shot(wide, 'pregunta-contestada');
  await go(wide, 'prototipo/cobro');
  assert.equal((await attrs(wide, 'pedidos')).hue, null);
  await go(wide, 'preferencias');
  await shot(wide, 'preferencias', 'jpg');
});

const phone = await open({ width: 390, height: 844 }, { hasTouch: true, isMobile: true });
await go(phone, 'prototipo/cobro');
// The pictures are of Otea: the prototype's own bar is left out of them.
await phone.addStyleTag({ content: '.proto-head { display: none }' });
await settle(phone, 700);
await theme(phone, 'light');
await check('the phone shows the looks and changes the whole style', async () => {
  await shot(phone, 'movil', 'jpg');
  await phone.getByRole('button', { name: 'Estilo', exact: true }).tap();
  const panel = phone.locator('.dl-style');
  await panel.waitFor();
  await settle(phone);
  await shot(phone, 'movil-estilo', 'jpg');
  await panel
    .getByRole('radio', { name: 'Sobrio' })
    .or(panel.getByRole('button', { name: 'Sobrio' }))
    .tap();
  assert.equal((await attrs(phone, 'pedidos')).hue, null);
  const wider = await phone.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wider <= 390, `page is ${wider}px wide`);
  await theme(phone, 'dark');
  await shot(phone, 'movil-oscuro');
});

await check('no error on any page', async () => assert.deepEqual(errors, []));
await browser.close();
console.log(failed.length ? `\n${failed.length} failed` : '\nall passed');
process.exitCode = failed.length ? 1 : 0;
