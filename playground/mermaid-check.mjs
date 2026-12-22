// The page's Mermaid text, drawn by the real mermaid package: it parses, shows every name, and the
// `%% otea` comments change nothing. mermaid is not a dependency of the repository: give the path of
// each build to try, installed apart.
//
//   node playground/mermaid-check.mjs <mermaid.min.js> [...] [--also file.mmd]

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import { EXAMPLES } from './examples.ts';
import { diagramOf, FORMAT, VERSION, writeDiagram } from './format/diagram.ts';
import { openMermaid } from './format/mermaid-apply.ts';
import { fullMermaid, stripMeta, writeMermaid } from './format/mermaid-write.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--also');
const also = at < 0 ? [] : args.splice(at, 2).slice(1);
assert.ok(args.length, 'give at least one mermaid.min.js');

const SHAPES = [
  'rect',
  'rounded',
  'pill',
  'diamond',
  'ellipse',
  'hexagon',
  'drum',
  'queue',
  'document',
  'note',
];
const HUES = ['amber', 'teal', 'pink'];
const dress = (box) => ({ shape: box.shape, hue: box.color === 'none' ? undefined : box.color });

// Everything a comment or a name could be mistaken for.
const AWKWARD = [
  'Llaves { } y {{ }}',
  '}}%% fin',
  '%%{init: {"theme":"dark"}}%%',
  'Comillas "dobles" y | barra',
  '<b>no es HTML</b> # almohadilla',
];
const hostile = () => {
  const nodes = SHAPES.map((shape, i) => ({
    id: `n${i}`,
    label: `${AWKWARD[i % AWKWARD.length]} ${i}`,
    shape,
    color: HUES[i % HUES.length],
    icon: 'database',
    zone: i < 3 ? 'z1' : undefined,
  }));
  const read = diagramOf({
    format: FORMAT,
    version: VERSION,
    title: 'Título con }}%% y { llaves }',
    zones: [{ id: 'z1', label: 'Zona {con} llaves %%', color: 'teal' }],
    nodes,
    edges: nodes.slice(1).map((n, i) => ({
      id: `e${i}`,
      from: `n${i}`,
      to: n.id,
      label: i % 2 ? 'si {ok} | %%' : undefined,
      color: i % 3 ? 'pink' : undefined,
      line: i % 4 === 0 ? 'dashed' : undefined,
    })),
    positions: Object.fromEntries(nodes.map((n, i) => [n.id, { x: i * 260, y: (i % 3) * 140 }])),
    routes: [
      {
        id: 'r1',
        name: 'Camino }%%{ raro',
        icon: 'package',
        mode: 'icon',
        steps: [
          { box: 'n0', text: '%%{wrap}%% }}%%' },
          { box: 'n1', text: 'dos\nlíneas {x}' },
        ],
      },
    ],
  });
  assert.ok(read.ok, read.why);
  return read.diagram;
};

// Mermaid keeps neither the order of the boxes nor the names of the arrows.
const bare = (doc) => {
  const d = JSON.parse(writeDiagram(doc));
  d.nodes.sort((a, b) => a.id.localeCompare(b.id));
  for (const edge of d.edges) delete edge.id;
  return d;
};

const cases = [...EXAMPLES, hostile()].map((doc) => {
  const text = fullMermaid(writeMermaid(doc, dress), doc, dress);
  // The comments give the same diagram back.
  const back = openMermaid(text);
  assert.ok(back.ok, JSON.stringify(back.problems));
  assert.deepEqual(bare(back.diagram), bare(doc), doc.title);
  return { name: doc.title, text, labels: doc.nodes.map((n) => n.label) };
});
for (const file of also) cases.push({ name: file, text: readFileSync(file, 'utf8'), labels: [] });
for (const c of cases)
  for (const line of c.text.split('\n'))
    if (line.trim().startsWith('%%')) assert.doesNotMatch(line.trim().slice(2), /[{}%]/, line);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const build of args) {
    // The version is in the package beside the build.
    const version = JSON.parse(
      readFileSync(join(dirname(build), '..', 'package.json'), 'utf8'),
    ).version;
    const page = await browser.newPage();
    await page.setContent('<!doctype html><meta charset="utf-8"><body></body>');
    await page.addScriptTag({ path: build });
    const drawn = await page.evaluate(
      async ({ list, old }) => {
        const api = window.mermaid;
        api.initialize({ startOnLoad: false, securityLevel: 'strict' });
        let n = 0;
        const draw = async (text) => {
          try {
            const id = `m${n++}`;
            await api.parse(text);
            // Before 10 the drawing came to a callback.
            const made = old
              ? await new Promise((done) => api.mermaidAPI.render(id, text, done))
              : (await api.render(id, text)).svg;
            const host = document.createElement('div');
            host.innerHTML = made;
            for (const css of host.querySelectorAll('style')) css.remove();
            return {
              boxes: host.querySelectorAll('g.node').length,
              arrows: host.querySelectorAll('path.flowchart-link, .edgePath').length,
              words: host.textContent.replace(/\s+/g, ' ').trim(),
              failed: /Syntax error/i.test(host.textContent),
            };
          } catch (error) {
            return { error: String(error?.message ?? error).slice(0, 300) };
          }
        };
        const out = [];
        for (const c of list)
          out.push({ with: await draw(c.text), without: await draw(c.without) });
        out.push({ control: await draw('flowchart LR\n  a --> [ --> b') });
        return out;
      },
      {
        list: cases.map((c) => ({ text: c.text, without: stripMeta(c.text) })),
        old: Number(version.split('.')[0]) < 10,
      },
    );
    // A check that could not fail would say nothing.
    const { control } = drawn.pop();
    assert.ok(control.error || control.failed, `${build}: a broken text was not refused`);
    for (const [i, result] of drawn.entries()) {
      const c = cases[i];
      const said = `${build} · ${c.name}`;
      assert.ok(!result.with.error && !result.with.failed, `${said}: ${result.with.error}`);
      assert.deepEqual(result.with, result.without, `${said}: the comments changed the drawing`);
      assert.ok(result.with.boxes, `${said}: nothing drawn`);
      for (const label of c.labels)
        assert.ok(result.with.words.includes(label), `${said}: ${label} · ${result.with.words}`);
    }
    const total = drawn.reduce((sum, r) => sum + r.with.boxes, 0);
    console.log(
      `ok  mermaid ${version}: ${drawn.length} texts, ${total} boxes drawn, comments change nothing`,
    );
    await page.close();
  }
} finally {
  await browser.close();
}
