// What the diagrams playground reads and writes (src/diagrams/playground/format and export): its file,
// the diagram inside a PNG or an SVG, Mermaid both ways, what a broken or hostile file gets, and the
// GIF, the MP4 and the fonts it gives away. No browser: what draws on a canvas is tried in e2e/.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { dress, placed } from '../src/diagrams/playground/app/view.ts';
import { EXAMPLES } from '../src/diagrams/playground/examples.ts';
import { facesFor, rangesOf } from '../src/diagrams/playground/export/faces.ts';
import { gifWriter, paletteOf } from '../src/diagrams/playground/export/gif.ts';
import { mp4 } from '../src/diagrams/playground/export/mp4.ts';
import {
  diagramOf,
  IMAGE_BYTES,
  LIMITS,
  readDiagram,
  writeDiagram,
} from '../src/diagrams/playground/format/diagram.ts';
import { embedInPng, svgMetadata, textOfPng } from '../src/diagrams/playground/format/embed.ts';
import {
  applyFull,
  applyText,
  openMermaid,
} from '../src/diagrams/playground/format/mermaid-apply.ts';
import {
  fullMermaid,
  fullText,
  syncMermaid,
  writeMermaid,
} from '../src/diagrams/playground/format/mermaid-write.ts';
import { openBytes, openText } from '../src/diagrams/playground/format/open.ts';

// Arrows have no name in Mermaid and boxes are written zone by zone: neither is part of the drawing.
const drawn = (d) => ({
  ...d,
  nodes: [...d.nodes].sort((a, b) => a.id.localeCompare(b.id)),
  edges: d.edges.map(({ id: _, ...e }) => e),
});

// Everything a box, an arrow or a route can carry, with words that could break a text format.
function rich() {
  const made = diagramOf({
    format: 'otea-diagram',
    version: 1,
    title: 'Con "comillas" y {llaves} %%{init}%%',
    zones: [
      { id: 'z1', label: 'Zona [1] | #2', color: 'teal' },
      { id: 'z2', label: 'Dentro', parent: 'z1' },
    ],
    nodes: [
      { id: 'a', label: 'Quien {compra} "ahora"', kind: 'person', zone: 'z2' },
      { id: 'b', label: 'Base <b>no es HTML</b> & más', kind: 'store', zone: 'z1' },
      { id: 'c', label: '100% --> seguro; fin', shape: 'document', color: 'rose', icon: 'bolt' },
      { id: 'd', label: 'Nota `x` #35; %7B', shape: 'note', color: 'none', icon: 'none' },
      { id: 'e', label: 'Cliente', kind: 'client' },
      { id: 'f', label: 'Cliente sobrio', kind: 'client', color: 'amber', status: 'nuevo' },
    ],
    edges: [
      { id: 'x', from: 'a', to: 'b', label: 'guarda {todo}', style: 'async' },
      { id: 'y', from: 'b', to: 'c', style: 'secret' },
      { id: 'w', from: 'c', to: 'd', color: 'plum', width: 'thick' },
      { id: 'v', from: 'd', to: 'e', line: 'dotted' },
      { id: 'u', from: 'e', to: 'f', headless: true },
      { id: 't', from: 'a', to: 'b', label: 'otra vez' },
    ],
    positions: { a: { x: 10, y: 20 }, b: { x: 300, y: 40 }, c: { x: 600, y: 60 } },
    routes: [
      {
        id: 'r',
        name: 'El {pedido}',
        icon: 'cart',
        mode: 'pulse',
        steps: [{ box: 'a', text: 'empieza "aquí" {ya}' }, { box: 'b' }, { box: 'c' }],
      },
    ],
  });
  assert.ok(made.ok, made.why);
  return placed(made.diagram);
}

// The same diagram with two arrows shaped by hand.
function shaped() {
  const doc = rich();
  const [x, y] = doc.edges;
  return {
    ...doc,
    paths: {
      [x.id]: {
        path: { from: { side: 'r', at: 0 }, to: { side: 'l', at: -4.5 }, via: [262.25] },
        label: 0.25,
      },
      [y.id]: { path: { from: { side: 'b', at: 12 }, to: { side: 'b', at: 0 }, via: [210] } },
    },
  };
}
// The hand paths by the boxes they join, since arrows have no name in Mermaid.
const handed = (d) =>
  Object.entries(d.paths).map(([id, hand]) => {
    const e = d.edges.find((q) => q.id === id);
    return [e?.from, e?.to, hand];
  });

const opened = (text) => {
  const applied = openMermaid(text);
  assert.ok(applied.ok, JSON.stringify(applied.problems));
  return applied.diagram;
};
const inMermaid = (doc) => fullMermaid(writeMermaid(doc, dress), doc, dress);
const bytesOf = (text) => new TextEncoder().encode(text);

describe('the file (JSON)', () => {
  test('gives back the same diagram, positions, routes and arrows shaped by hand', () => {
    for (const doc of [rich(), shaped(), ...EXAMPLES])
      assert.deepEqual(readDiagram(writeDiagram(doc)), { ok: true, diagram: doc });
  });

  test('of the version before still opens, and one of a newer version says so', () => {
    const old = { format: 'otea-diagram', version: 1, nodes: [{ id: 'a', label: 'a' }] };
    const read = diagramOf(old);
    assert.ok(read.ok);
    assert.deepEqual(read.diagram.paths, {});
    const newer = diagramOf({ ...old, version: 3 });
    assert.equal(newer.ok, false);
    assert.match(newer.why, /versión más nueva/);
  });

  test('broken, empty or past its limits is refused with a reason', () => {
    const many = Array.from({ length: LIMITS.nodes + 1 }, (_, i) => ({ id: `n${i}` }));
    for (const text of [
      '{',
      'null',
      '[]',
      '"otea-diagram"',
      '{"format":"other","version":1,"nodes":[{"id":"a"}]}',
      '{"format":"otea-diagram","version":1,"nodes":[]}',
      JSON.stringify({ format: 'otea-diagram', version: 1, nodes: many }),
      `{"format":"otea-diagram","version":1,"nodes":[{"id":"a"}]}${' '.repeat(LIMITS.bytes)}`,
    ]) {
      const read = readDiagram(text);
      assert.equal(read.ok, false, text.slice(0, 80));
      assert.ok(read.why);
    }
  });

  test('hostile keeps only what the page knows', () => {
    const read = readDiagram(
      '{"format":"otea-diagram","version":1,"__proto__":{"x":1},"nodes":[{"id":"__proto__","label":"a\\u0000b","onclick":"x","icon":"<script>"}],"positions":{"__proto__":{"x":1,"y":1e999}}}',
    );
    assert.ok(read.ok, read.why);
    assert.deepEqual(read.diagram.nodes, [{ id: '__proto___1', label: 'a b' }]);
    assert.equal(Object.getPrototypeOf(read.diagram.positions), Object.prototype);
    assert.deepEqual(read.diagram.positions, {});
    assert.equal({}.x, undefined);
  });

  test('hand-shaped arrows that make no sense are left out, and the rest still opens', () => {
    const port = { side: 'r', at: 0 };
    const good = { from: port, to: { side: 'l', at: 0 }, via: [100] };
    const read = (path, label) => {
      const got = diagramOf({
        format: 'otea-diagram',
        version: 2,
        nodes: [{ id: 'a' }, { id: 'b' }],
        edges: [{ id: 'e', from: 'a', to: 'b' }],
        positions: { a: { x: 0, y: 0 }, b: { x: 400, y: 0 } },
        paths: { e: { path, label }, ghost: { path: good } },
      });
      assert.ok(got.ok, got.why);
      return got.diagram.paths;
    };
    assert.deepEqual(read(good, 0.5), { e: { path: good, label: 0.5 } });
    for (const path of [
      { ...good, via: [1e12] },
      { ...good, via: ['100'] },
      { ...good, via: [null] },
      { ...good, via: [100, 100] },
      { ...good, via: Array.from({ length: 5001 }, () => 100) },
      { ...good, from: { side: 'x', at: 0 } },
      { ...good, to: { side: 'l', at: 1e9 } },
      'right then up',
    ])
      assert.deepEqual(read(path), {});
    assert.deepEqual(read(good, 7), { e: { path: good } });
  });
});

// The smallest PNG: its signature, its header and its end.
const PNG = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);
const svgWith = (inside) => `<svg xmlns="http://www.w3.org/2000/svg">${inside}<path/></svg>`;

describe('a picture with the diagram inside', () => {
  const doc = rich();

  test('opens again from a PNG and from an SVG', () => {
    const png = embedInPng(PNG, writeDiagram(doc, 0));
    assert.equal(textOfPng(png), writeDiagram(doc, 0));
    assert.deepEqual(openBytes(png), { ok: true, diagram: doc });
    const svg = svgWith(svgMetadata(writeDiagram(doc, 0)));
    assert.deepEqual(openBytes(bytesOf(svg)), { ok: true, diagram: doc });
  });

  test('without one, cut, lying, too big or not a picture is refused', () => {
    const png = embedInPng(PNG, writeDiagram(doc));
    // a chunk that says it is longer than the file
    const lying = png.slice();
    new DataView(lying.buffer).setUint32(33, 0xfffffff0);
    const huge = new Uint8Array(IMAGE_BYTES + 1);
    huge.set(PNG);
    for (const bytes of [
      PNG,
      png.subarray(0, 60),
      lying,
      huge,
      // a program
      Uint8Array.from([77, 90, 0, 0, 1]),
      bytesOf('<svg><script>alert(1)</script></svg>'),
      bytesOf(svgWith('<metadata><otea:diagram>not base64 ¿?</otea:diagram></metadata>')),
      bytesOf(svgWith('<metadata><otea:diagram>')),
      bytesOf(svgWith(svgMetadata('{"not":"a diagram"}'))),
    ]) {
      const got = openBytes(bytes);
      assert.equal(got.ok, false, new TextDecoder().decode(bytes.subarray(0, 60)));
      assert.ok(got.why);
    }
  });
});

describe('Mermaid', () => {
  test('gives back the same diagram, positions, routes and styles, braces and all', () => {
    const sober = { ...rich(), style: { colour: false, kinds: false, icons: false } };
    for (const doc of [rich(), sober, ...EXAMPLES.map((d) => placed(d))])
      assert.deepEqual(drawn(opened(inMermaid(doc))), drawn(doc));
  });

  test('gives back the arrows shaped by hand, with the same shape', () => {
    const doc = shaped();
    assert.deepEqual(handed(opened(inMermaid(doc))), handed(doc));
  });

  test('keeps what it cannot hold only in comments', () => {
    for (const line of inMermaid(rich())
      .split('\n')
      .filter((l) => l.includes('otea')))
      assert.match(line, /^%% otea(\.[a-z]+)? [^{}%]*$/);
  });

  test('takes a class or a bracket changed by hand over what the comments kept', () => {
    const text = inMermaid(rich())
      .replace(/^(\s*)e\(\[(.*)\]\)$/m, '$1e{$2}')
      .replace(/^(\s*)class e amber$/m, '$1class e teal')
      .replace(/^(\s*)class ((?:\w+,)*)e,/m, '$1class $2')
      .concat('  class e teal\n');
    const box = opened(text).nodes.find((n) => n.id === 'e');
    assert.equal(box.shape, 'diamond');
    assert.equal(box.color, 'teal');
  });

  test('changes only the lines a change on the drawing needs', () => {
    const own = [
      'flowchart LR',
      '  %% mi nota',
      '  b[Segundo]',
      '  a[Primero] --> b',
      '',
      '  %% al final',
      '',
    ].join('\n');
    const doc = placed(opened(own));
    const moved = { ...doc, positions: { ...doc.positions, a: { x: 999, y: 999 } } };
    assert.equal(syncMermaid(own, moved, dress), own);
    const renamed = {
      ...doc,
      nodes: doc.nodes.map((n) => (n.id === 'a' ? { ...n, label: 'Otro' } : n)),
    };
    const after = syncMermaid(own, renamed, dress).split('\n');
    const before = own.split('\n');
    assert.equal(after.length, before.length);
    assert.match(after[3], /^ {2}a\["?Otro"?\] --> b$/);
    assert.deepEqual(after.toSpliced(3, 1), before.toSpliced(3, 1));
  });

  test('broken points at the line, and the drawing stays', () => {
    const doc = placed(opened('flowchart LR\n  a --> b\n'));
    const applied = applyText(
      doc,
      'flowchart LR\n  a --> b\n',
      'flowchart LR\n  a --> b\n  ???\n',
      dress,
    );
    assert.equal(applied.ok, false);
    assert.equal(applied.problems[0].line, 3);
    for (const text of [
      'flowchart LR\n  a[Uno --> b\n',
      'flowchart LR\n  a --> \n',
      'flowchart LR\n  end\n',
      'flowchart LR\n  a -->|x b\n',
    ]) {
      const got = openText(text);
      assert.equal(got.ok, false, text);
      assert.match(got.why, /Línea \d+/);
    }
  });

  test('hostile is only words: nothing of it is run, and past its limits it is refused', () => {
    const got = openText(
      'flowchart LR\n  a["<img src=x onerror=alert(1)>"] --> __proto__\n  click a "javascript:alert(1)"\n',
    );
    if (got.ok) {
      assert.equal(Object.getPrototypeOf(got.diagram.positions), Object.prototype);
      assert.ok(!got.diagram.nodes.some((n) => n.id === '__proto__'));
      assert.ok(!JSON.stringify(got.diagram).includes('javascript:'));
    }
    const many = Array.from({ length: LIMITS.nodes + 1 }, (_, i) => `  n${i}`).join('\n');
    assert.equal(openText(`flowchart LR\n${many}\n`).ok, false);
    assert.equal(openText(`flowchart LR\n  a --> b\n${'%'.repeat(LIMITS.bytes)}`).ok, false);
    assert.equal(openText('').ok, false);
    assert.equal(openText('hello').ok, false);
    assert.equal(openText('x'.repeat(LIMITS.bytes + 1)).ok, false);
  });

  test('is opened from the block of a Markdown text', () => {
    const got = openText('# Nota\n\n```mermaid\nflowchart LR\n  a --> b\n```\n');
    assert.equal(got.ok && got.diagram.edges.length, 1);
  });

  test('keeps a box in its place and on its routes when its name in the text changes', () => {
    const prev = 'flowchart LR\n  a[Uno] --> b[Dos]\n';
    const start = placed(opened(prev));
    const doc = {
      ...start,
      positions: { ...start.positions, a: { x: 5, y: 7 } },
      paths: { [start.edges[0].id]: { label: 0.2 } },
      routes: [{ id: 'r', name: 'r', icon: 'box', mode: 'icon', steps: [{ box: 'a' }] }],
    };
    const applied = applyText(doc, prev, prev.replace('a[Uno]', 'z[Uno]'), dress);
    assert.ok(applied.ok);
    assert.deepEqual(applied.diagram.positions.z, { x: 5, y: 7 });
    assert.deepEqual(applied.diagram.routes[0].steps, [{ box: 'z' }]);
    assert.deepEqual(handed(applied.diagram), [['z', 'b', { label: 0.2 }]]);
  });

  test('with positions shown, moves the box, the arrow and the route as its lines are edited', () => {
    const doc = shaped();
    const text = fullText('', writeMermaid(doc, dress), doc, dress);
    const next = text
      .replace('["c",600,60]', '["c",640,90]')
      .replace('["via",[262.25]]', '["via",[280]]')
      .replace('"El \\u007bpedido\\u007d"', '"La vuelta"');
    const got = applyFull(doc, text, next, dress);
    assert.ok(got.ok, JSON.stringify(got.problems));
    assert.deepEqual(got.diagram.positions.c, { x: 640, y: 90 });
    assert.equal(got.diagram.routes[0].name, 'La vuelta');
    assert.deepEqual(got.diagram.paths[doc.edges[0].id].path.via, [280]);
    assert.deepEqual(
      got.diagram.edges.map((e) => e.id),
      doc.edges.map((e) => e.id),
    );
    const cut = text.replace('["c",600,60]', '["c",600,');
    const line = cut.split('\n').findIndex((l) => l.endsWith('["c",600,')) + 1;
    const refused = applyFull(doc, text, cut, dress);
    assert.equal(refused.ok, false);
    assert.equal(refused.problems[0].line, line);
  });
});

// The frames of a GIF as they would be seen: its own LZW read back, each rectangle drawn over the last.
function framesOf(gif) {
  const short = (at) => gif[at] | (gif[at + 1] << 8);
  const width = short(6);
  const screen = new Array(width * short(8)).fill(undefined);
  const table = 13;
  const colour = (i) =>
    gif[table + i * 3] | (gif[table + i * 3 + 1] << 8) | (gif[table + i * 3 + 2] << 16);
  const frames = [];
  let at = table + 768;
  let delay = 0;
  let clearOne = -1;
  const blocks = () => {
    const data = [];
    while (gif[at]) {
      data.push(...gif.subarray(at + 1, at + 1 + gif[at]));
      at += 1 + gif[at];
    }
    at++;
    return data;
  };
  while (gif[at] !== 0x3b) {
    if (gif[at] === 0x21) {
      if (gif[at + 1] === 0xf9) {
        delay = short(at + 4);
        clearOne = gif[at + 3] & 1 ? gif[at + 6] : -1;
      }
      at += 2;
      blocks();
      continue;
    }
    assert.equal(gif[at], 0x2c);
    const [x, y, w, h] = [short(at + 1), short(at + 3), short(at + 5), short(at + 7)];
    at += 11;
    const data = blocks();
    let [bits, held, next, size] = [0, 0, 0, 9];
    const read = () => {
      while (bits < size) {
        held |= data[next++] << bits;
        bits += 8;
      }
      const code = held & ((1 << size) - 1);
      held >>>= size;
      bits -= size;
      return code;
    };
    let words = [];
    let last;
    const out = [];
    for (let code = read(); code !== 257; code = read()) {
      if (code === 256) {
        words = Array.from({ length: 258 }, (_, i) => [i]);
        size = 9;
        last = undefined;
        continue;
      }
      const word = words[code] ?? [...last, last[0]];
      out.push(...word);
      if (last && words.length < 4096) words.push([...last, word[0]]);
      if (words.length === 1 << size && size < 12) size++;
      last = word;
    }
    assert.equal(out.length, w * h);
    for (let i = 0; i < out.length; i++)
      if (out[i] !== clearOne)
        screen[(y + Math.floor(i / w)) * width + x + (i % w)] = colour(out[i]);
    frames.push({ delay, pixels: [...screen] });
  }
  return { width, height: screen.length / width, frames };
}

describe('the moving picture', () => {
  test('the GIF shows each frame as it was drawn, and one that does not change stays longer', () => {
    const [width, height] = [120, 90];
    // noise of four colours: long enough for the LZW codes to grow past their first size
    const colours = [0x101010, 0x2080f0, 0xf0f0f0, 0x30c060];
    const picture = (seed) =>
      Uint32Array.from({ length: width * height }, (_, i) => {
        const n = Math.imul(i + seed, 2654435761) >>> 0;
        return 0xff000000 | colours[n >>> 30];
      });
    const first = picture(1);
    const second = first.slice();
    second.set(picture(7).subarray(0, width * 10), width * 20);
    const writer = gifWriter(width, height, paletteOf([first, second]));
    writer.add(first, 100);
    writer.add(first, 100);
    writer.add(second, 40);
    writer.hold(60);
    const gif = framesOf(writer.done());
    assert.deepEqual([gif.width, gif.height], [width, height]);
    assert.deepEqual(
      gif.frames.map((f) => f.delay),
      [20, 10],
    );
    for (const [i, drawnAs] of [first, second].entries())
      assert.deepEqual(
        gif.frames[i].pixels,
        Array.from(drawnAs, (p) => p & 0xffffff),
      );
  });

  test('the MP4 holds every sample where its index says', () => {
    const samples = [
      { data: Uint8Array.of(1, 1, 1, 1), key: true },
      { data: Uint8Array.of(2, 2), key: false },
      { data: Uint8Array.of(3, 3, 3), key: true },
    ];
    const file = mp4({ width: 640, height: 360, fps: 30, avcc: Uint8Array.of(9, 9), samples });
    const view = new DataView(file.buffer);
    const name = (at) => String.fromCharCode(...file.subarray(at, at + 4));
    const top = [];
    for (let at = 0; at < file.length; at += view.getUint32(at)) top.push(name(at + 4));
    assert.deepEqual(top, ['ftyp', 'mdat', 'moov']);
    // the body of the first box of a name, wherever it is
    const body = (type) => {
      for (let at = 4; at < file.length; at++) if (name(at) === type) return at + 4;
      assert.fail(`no ${type}`);
    };
    const words = (at, n) => Array.from({ length: n }, (_, i) => view.getUint32(at + i * 4));
    assert.deepEqual(words(body('stsz') + 4, 5), [0, 3, 4, 2, 3]);
    assert.deepEqual(words(body('stss') + 4, 3), [2, 1, 3]);
    const [, , from] = words(body('stco'), 3);
    assert.deepEqual([...file.subarray(from, from + 9)], [1, 1, 1, 1, 2, 2, 3, 3, 3]);
  });
});

describe('the fonts an SVG carries', () => {
  const face = (name, more = {}) => ({
    name,
    family: 'A',
    italic: false,
    weight: [400, 700],
    ranges: rangesOf('U+0-FF'),
    ...more,
  });
  const faces = [
    face('latin'),
    face('ext', { ranges: rangesOf('U+100-24F, U+1E??') }),
    face('italic', { italic: true }),
    face('other', { family: 'B' }),
    face('bold', { weight: [800, 800] }),
  ];
  const names = (written) => facesFor(faces, written).map((f) => f.name);
  const word = (text, more = {}) => ({ family: 'A', italic: false, weight: 400, text, ...more });

  test('are only those that hold a character written, in its style and weight', () => {
    assert.deepEqual(names([word('Caja')]), ['latin']);
    assert.deepEqual(names([word('Łódź')]), ['latin', 'ext']);
    assert.deepEqual(names([word('ỳ')]), ['ext']);
    assert.deepEqual(names([word('a', { italic: true })]), ['italic']);
    assert.deepEqual(names([word('a', { weight: 800 })]), ['bold']);
    assert.deepEqual(names([word('a', { family: 'B', italic: true })]), ['other']);
    assert.deepEqual(names([word('中')]), []);
    assert.deepEqual(names([]), []);
  });

  test('of two that hold one character, the one declared last', () => {
    const cut = face('cut', { ranges: rangesOf('U+0041-005A') });
    const got = facesFor([face('latin'), cut], [word('AB')]);
    assert.deepEqual(
      got.map((f) => f.name),
      ['cut'],
    );
  });
});
