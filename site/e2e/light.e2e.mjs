// The light that goes down the lanes with the scroll (scripts/spine/light.ts): the page is scrolled through, down and up, and at every
// step the light is ON a line that is drawn (within 1 px of the real SVG path, as far as the pen has drawn it) and where the reader is
// looking (inside the reading band of the viewport); at each stop (a node of the route, found from the plan) it is exactly on the node;
// where the road forks there are two lights, one on each side, and where it joins there is one again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLights } from './light-kit.mjs';
import { toStage, useSite, waitFrame } from './scene-kit.mjs';

const site = useSite();

const BAND = [0.03, 0.97]; // the light is inside these heights of the screen: where the reader looks
const ON_LINE = 1; // px
const ON_NODE = 1; // px

async function open(width, height) {
  const context = await site.newContext({
    viewport: { width, height },
    colorScheme: 'dark',
    locale: 'es-ES',
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(site.server.url);
  await page.waitForSelector('#stage');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.spine[data-ready]', { timeout: 15000 });
  // the lanes have left the conversation and the light is armed
  await page.waitForFunction(() => typeof window.__light === 'function' && window.__light(), null, {
    timeout: 15000,
  });
  await page.waitForTimeout(3500);
  return { page, problems };
}

// scrolls to y (the page's units) and waits for the light to be where the scroll says
async function at(page, y) {
  await page.evaluate((v) => scrollTo({ top: v, behavior: 'instant' }), y);
  await page.waitForFunction(
    () => {
      const l = window.__light();
      return l && Math.abs(l.sc - scrollY) < 0.6 && !l.swapping && l.settled;
    },
    null,
    { timeout: 4000, polling: 40 },
  );
  // (and a frame or two for what it has drawn)
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  return page.evaluate(readLights);
}

function checkLights(r, where) {
  for (const l of r.lights) {
    assert.ok(
      l.onLine <= ON_LINE,
      `${where}: the ${l.id} light is ${l.onLine.toFixed(1)} px from a drawn line at (${l.x.toFixed(0)}, ${l.y.toFixed(0)})`,
    );
    assert.ok(
      l.y >= BAND[0] * r.vh && l.y <= BAND[1] * r.vh,
      `${where}: the ${l.id} light is out of the reading band (y ${l.y.toFixed(0)} of ${r.vh})`,
    );
  }
}

const closeTo = (a, b, tolerance = ON_NODE) => Math.hypot(a.x - b.x, a.y - b.y) <= tolerance;

const SIZES = [
  [2560, 1300],
  [1440, 900],
  [390, 844],
];

for (const [width, height] of SIZES) {
  test(`the light is on a line, in the reading band, and on the node at each stop, down and up (${width} wide)`, async () => {
    const { page, problems } = await open(width, height);
    const plan = await page.evaluate(() => window.__light());
    const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    plan.max = max;
    const vh = await page.evaluate(() => innerHeight);
    const step = Math.round(vh / 7);
    const ys = [];
    for (let y = 0; y < max; y += step) ys.push(y);
    ys.push(max);
    let seen = 0;
    // down, then up: the same at every height
    for (const direction of ['down', 'up']) {
      const list = direction === 'down' ? ys : [...ys].reverse();
      for (const y of list) {
        const r = await at(page, y);
        checkLights(r, `${direction} at ${y}`);
        seen += r.lights.length;
      }
    }
    assert.ok(seen > ys.length, `the light is shown through the page (${seen} readings)`);
    // the stops: at the middle of each stay the light is exactly on its node (and on no other)
    // (from the last stop of the page the close plays: the lights go into the line that goes on to the logo)
    const lastTin = plan.lights.find((l) => l.id === 'main').keys.at(-1).tIn;
    const stays = [];
    for (const light of plan.lights)
      light.keys.forEach((k, i) => {
        // (the last stop of the page is where the close takes the light: its own light goes on from there)
        if (light.id === 'main' && i === light.keys.length - 1) return;
        const end = Math.min(light.keys[i + 1]?.tripFrom ?? max, max);
        if (end - k.tIn < 30) return;
        const y = Math.round(Math.min(k.tIn + Math.min(end - k.tIn, 160) / 2, lastTin - 8));
        if (y < k.tIn + 4) return;
        stays.push({ light: light.id, id: k.id, y });
      });
    let exact = 0;
    for (const direction of ['down', 'up']) {
      const list = direction === 'down' ? stays : [...stays].reverse();
      for (const s of list) {
        const r = await at(page, s.y);
        checkLights(r, `${direction} at the stay on ${s.id} (${s.y})`);
        const mine = r.lights.find((l) => l.id === s.light);
        const nodes = r.nodes.filter((n) => n.id === s.id);
        if (!nodes.length) continue;
        assert.ok(mine, `${direction}: the ${s.light} light is shown on ${s.id} at ${s.y}`);
        assert.ok(
          nodes.some((n) => closeTo(n, mine)),
          `${direction}: the ${s.light} light is not on ${s.id} (light ${mine.x.toFixed(1)},${mine.y.toFixed(1)}; node ${nodes.map((n) => `${n.x.toFixed(1)},${n.y.toFixed(1)}`).join(' | ')})`,
        );
        exact++;
      }
    }
    assert.ok(exact >= 14, `the light was checked on its nodes (${exact} stays)`);
    assert.deepEqual(problems, []);
  });
}

for (const [width, height] of SIZES) {
  test(`the light forks where the road does and joins where it joins (${width} wide)`, async () => {
    const { page, problems } = await open(width, height);
    const plan = await page.evaluate(() => window.__light());
    const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    const fork = plan.lights.find((l) => l.id === 'fork');
    assert.ok(fork, 'the road forks: there is a second light');
    const lastTin = plan.lights.find((l) => l.id === 'main').keys.at(-1).tIn;
    const tIn = (light, id) => light.keys.find((k) => k.id === id).tIn;
    const stay = (light, id) => {
      const i = light.keys.findIndex((k) => k.id === id);
      const k = light.keys[i];
      const end = Math.min(light.keys[i + 1]?.tripFrom ?? max, max);
      return Math.round(Math.min(k.tIn + Math.min(end - k.tIn, 120) / 2, lastTin - 8));
    };
    const main = plan.lights.find((l) => l.id === 'main');
    const ids = (r) => r.lights.map((l) => l.id).sort();
    const loop = fork.lives.length === 2;
    if (loop) {
      const [first, second] = fork.lives;
      // before the loop leaves the trunk there is one light; where it does there are two, on a node each, and in step
      let r = await at(page, Math.round(first.from - 120));
      assert.deepEqual(ids(r), ['main'], 'one light before the fork');
      for (const id of ['yes-1', 'yes-2', 'yes-3']) {
        // (the first entries of both columns, and the last, are walked together)
        const y =
          id === 'yes-1'
            ? Math.round(Math.max(tIn(fork, id), tIn(main, 'not-1')) + 10)
            : id === 'yes-3'
              ? Math.round(Math.max(tIn(fork, id), tIn(main, 'not-4')) + 10)
              : stay(fork, id);
        r = await at(page, y);
        checkLights(r, `the loop at ${id}`);
        assert.deepEqual(ids(r), ['fork', 'main'], `two lights at ${id}`);
        const b = r.lights.find((l) => l.id === 'fork');
        assert.ok(
          r.nodes.some((n) => n.id === id && closeTo(n, b)),
          `the loop's light is on ${id}`,
        );
        const a = r.lights.find((l) => l.id === 'main');
        if (id !== 'yes-2')
          assert.ok(
            r.nodes.some((n) => /^not-/.test(n.id) && closeTo(n, a)),
            "the trunk's light is on an entry of the other column",
          );
      }
      // the entries are walked in step: the n-th of the 4 and the n-th of the 3 share their moment's share of the hold
      const m = plan.lights.find((l) => l.id === 'main').keys.filter((k) => /^not-/.test(k.id));
      const yes = fork.keys.filter((k) => /^yes-/.test(k.id));
      assert.equal(m.length, 4);
      assert.equal(yes.length, 3);
      assert.ok(
        Math.abs(m[0].tIn - yes[0].tIn) <= 80 && Math.abs(m[3].tIn - yes[2].tIn) <= 80,
        'the columns start and end together',
      );
      // where it joins: the right branch's light goes into the other, which goes on alone
      r = await at(page, Math.round(second.from - 150));
      assert.equal(r.lights.length, 1, 'one light after the join');
      checkLights(r, 'after the join');
    }
    // the story at the foot: two lights, each on its lane, and the reader follows one at a time
    const tail = fork.keys.filter((k) => k.id.startsWith('story-'));
    assert.ok(tail.length, 'the story has a light of its own on the agents lane');
    for (const k of tail) {
      const y = stay(fork, k.id);
      const r = await at(page, y);
      checkLights(r, `the story at ${k.id}`);
      assert.deepEqual(ids(r), ['fork', 'main'], `two lights at ${k.id}`);
      const b = r.lights.find((l) => l.id === 'fork');
      assert.ok(
        r.nodes.some((n) => n.id === k.id && closeTo(n, b)),
        `the second light is on ${k.id}`,
      );
    }
    // the three of the story each get a stay of their own, before the close begins: the light on each, the close not played yet
    for (const id of ['story-done', 'story-working']) {
      const light = id === 'story-working' ? fork : main;
      const k = light.keys.find((x) => x.id === id);
      const r = await at(page, Math.round(k.tIn + 14));
      const state = await page.evaluate(() => document.querySelector('[data-close]').dataset.state);
      assert.equal(state, 'idle', `the close waits for the reader's light to settle on ${id}`);
      const mine = r.lights.find((x) => x.id === light.id);
      assert.ok(mine, `the light is shown on ${id}`);
      assert.ok(
        r.nodes.some((n) => n.id === id && closeTo(n, mine)),
        `the light is on ${id}`,
      );
    }
    for (const id of ['story-done']) {
      const y = stay(
        plan.lights.find((l) => l.id === 'main'),
        id,
      );
      const r = await at(page, y);
      const a = r.lights.find((l) => l.id === 'main');
      assert.ok(
        r.nodes.some((n) => n.id === id && closeTo(n, a)),
        `the first light is on ${id}`,
      );
      assert.ok(
        a.op > r.lights.find((l) => l.id === 'fork').op,
        'the one the reader follows is the brighter',
      );
    }
    assert.deepEqual(problems, []);
  });
}

// the first demo has no node of the page: its thread is the app's, in its frame. The light rests on the message the thread is at.
for (const [width, height] of [
  [2560, 1300],
  [1440, 900],
]) {
  test(`the light rests ON the message the first demo's thread is at (${width} wide)`, async () => {
    const { page, problems } = await open(width, height);
    await toStage(page, 'talk');
    for (const step of ['sent', 'replied', 'taken']) {
      await waitFrame(page, 'talk', 'sceneStep', step, 40000);
      // (the message is drawn a moment after the step, and the light goes to it)
      await page.waitForTimeout(1400);
      // (the app's row slides 4 px into its place as it comes, and may come again as it changes: it is read until it stands still under
      // the light, for 3 s at most; a light that is off the message stays off it)
      let r;
      let node;
      for (let i = 0; i < 15; i++) {
        r = await at(page, await page.evaluate(() => scrollY));
        node = await page.evaluate(() => {
          const f = document.querySelector('#talk iframe.scene-frame');
          const d = f.contentDocument;
          const n = [...d.querySelectorAll('svg.nd')]
            .filter((x) => x.getBoundingClientRect().width > 0)
            .at(-1);
          const fb = f.getBoundingClientRect();
          const k = d.documentElement.clientWidth ? fb.width / d.documentElement.clientWidth : 1;
          const nb = n.getBoundingClientRect();
          return {
            x: fb.left + (nb.left + nb.width / 2) * k,
            y: fb.top + (nb.top + nb.height / 2) * k,
          };
        });
        const l = r.lights.find((x) => x.id === 'main');
        if (l && closeTo(node, l, 2)) break;
        await page.waitForTimeout(200);
      }
      checkLights(r, `the first demo at ${step}`);
      const light = r.lights.find((l) => l.id === 'main');
      assert.ok(light, `the light is shown at ${step}`);
      // (the thread is the app's own page in a frame: its node stands on the lane to the pixel the frame is placed on, 1 px at most)
      assert.ok(
        closeTo(node, light, 2),
        `the light is on the thread's last message at ${step} (light ${light.x.toFixed(1)},${light.y.toFixed(1)}; node ${node.x.toFixed(1)},${node.y.toFixed(1)})`,
      );
    }
    assert.deepEqual(problems, []);
  });
}
