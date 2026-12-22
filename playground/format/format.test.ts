import { describe, expect, it } from 'vitest';
import { dress, placed } from '../app/view.ts';
import { EXAMPLES } from '../examples.ts';
import { type Diagram, diagramOf, LIMITS, readDiagram, writeDiagram } from './diagram.ts';
import { embedInPng, svgMetadata, textOfPng } from './embed.ts';
import { applyFull, applyText, openMermaid } from './mermaid-apply.ts';
import { fullMermaid, fullText, syncMermaid, writeMermaid } from './mermaid-write.ts';
import { openBytes, openText } from './open.ts';

// Arrows have no name in Mermaid and boxes are written zone by zone: neither is part of the drawing.
const drawn = (d: Diagram) => ({
  ...d,
  nodes: [...d.nodes].sort((a, b) => a.id.localeCompare(b.id)),
  edges: d.edges.map(({ id: _, ...e }) => e),
});

// Everything a box, an arrow or a route can carry, with words that could break a text format.
function rich(): Diagram {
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
  if (!made.ok) throw new Error(made.why);
  return placed(made.diagram);
}

const opened = (text: string): Diagram => {
  const applied = openMermaid(text);
  if (!applied.ok) throw new Error(JSON.stringify(applied.problems));
  return applied.diagram;
};

describe('the file', () => {
  it('gives back the same diagram, positions and routes', () => {
    for (const doc of [rich(), ...EXAMPLES]) {
      const read = readDiagram(writeDiagram(doc));
      expect(read).toEqual({ ok: true, diagram: doc });
    }
  });

  it('refuses what it cannot read and keeps only what it knows', () => {
    expect(readDiagram('{')).toMatchObject({ ok: false });
    expect(diagramOf({ format: 'otea-diagram', version: 3, nodes: [] })).toMatchObject({
      ok: false,
      why: expect.stringContaining('versión más nueva'),
    });
    const many = Array.from({ length: LIMITS.nodes + 1 }, (_, i) => ({ id: `n${i}` }));
    expect(diagramOf({ format: 'otea-diagram', version: 1, nodes: many })).toMatchObject({
      ok: false,
    });
    const read = readDiagram(
      '{"format":"otea-diagram","version":1,"__proto__":{"x":1},"nodes":[{"id":"__proto__","label":"a\\u0000b","onclick":"x","icon":"<script>"}],"positions":{"__proto__":{"x":1,"y":1e999}}}',
    );
    if (!read.ok) throw new Error(read.why);
    const [box] = read.diagram.nodes;
    expect(box).toEqual({ id: '__proto___1', label: 'a b' });
    expect(Object.getPrototypeOf(read.diagram.positions)).toBe(Object.prototype);
    expect(read.diagram.positions).toEqual({});
  });
});

describe('Mermaid', () => {
  it('gives back the same diagram, positions and routes, braces and all', () => {
    for (const doc of [rich(), ...EXAMPLES.map((d) => placed(d))]) {
      const text = fullMermaid(writeMermaid(doc, dress), doc, dress);
      expect(drawn(opened(text))).toEqual(drawn(doc));
    }
  });

  it('keeps sober and plain styles through the comments', () => {
    const doc = { ...rich(), style: { colour: false, kinds: false, icons: false } };
    expect(drawn(opened(fullMermaid(writeMermaid(doc, dress), doc, dress)))).toEqual(drawn(doc));
  });

  it('keeps what it cannot hold only in comments', () => {
    const doc = rich();
    const said = fullMermaid(writeMermaid(doc, dress), doc, dress);
    for (const line of said.split('\n').filter((l) => l.includes('otea')))
      expect(line).toMatch(/^%% otea(\.[a-z]+)? [^{}%]*$/);
  });

  it('takes a class or a bracket changed by hand over what the comments kept', () => {
    const doc = rich();
    const text = fullMermaid(writeMermaid(doc, dress), doc, dress)
      .replace(/^(\s*)e\(\[(.*)\]\)$/m, '$1e{$2}')
      .replace(/^(\s*)class e amber$/m, '$1class e teal')
      .replace(/^(\s*)class ((?:\w+,)*)e,/m, '$1class $2')
      .concat('  class e teal\n');
    const box = opened(text).nodes.find((n) => n.id === 'e');
    expect(box).toMatchObject({ shape: 'diamond', color: 'teal' });
  });

  it('changes only the lines a change on the drawing needs', () => {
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
    expect(syncMermaid(own, moved, dress)).toBe(own);
    const renamed = {
      ...doc,
      nodes: doc.nodes.map((n) => (n.id === 'a' ? { ...n, label: 'Otro' } : n)),
    };
    expect(syncMermaid(own, renamed, dress).split('\n')).toEqual([
      'flowchart LR',
      '  %% mi nota',
      '  b[Segundo]',
      expect.stringMatching(/^ {2}a\["?Otro"?\] --> b$/),
      '',
      '  %% al final',
      '',
    ]);
  });

  it('points at the line it cannot read and keeps the drawing', () => {
    const doc = placed(opened('flowchart LR\n  a --> b\n'));
    const applied = applyText(
      doc,
      'flowchart LR\n  a --> b\n',
      'flowchart LR\n  a --> b\n  ???\n',
      dress,
    );
    expect(applied).toMatchObject({ ok: false, problems: [{ line: 3 }] });
  });

  it('keeps a box in its place and on its routes when its name in the text changes', () => {
    const prev = 'flowchart LR\n  a[Uno] --> b[Dos]\n';
    const start = placed(opened(prev));
    const doc: Diagram = {
      ...start,
      positions: { ...start.positions, a: { x: 5, y: 7 } },
      routes: [{ id: 'r', name: 'r', icon: 'box', mode: 'icon', steps: [{ box: 'a' }] }],
    };
    const applied = applyText(doc, prev, prev.replace('a[Uno]', 'z[Uno]'), dress);
    if (!applied.ok) throw new Error('not applied');
    expect(applied.diagram.positions.z).toEqual({ x: 5, y: 7 });
    expect(applied.diagram.routes[0]?.steps).toEqual([{ box: 'z' }]);
  });
});

// The same diagram with two arrows shaped by hand.
function shaped(): Diagram {
  const doc = rich();
  const [x, y] = doc.edges;
  if (!x || !y) throw new Error('no arrows');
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
const handed = (d: Diagram) =>
  Object.entries(d.paths).map(([id, hand]) => {
    const e = d.edges.find((q) => q.id === id);
    return [e?.from, e?.to, hand];
  });

describe('arrows shaped by hand', () => {
  it('come back from the file, and a file of the version before still opens', () => {
    const doc = shaped();
    expect(JSON.parse(writeDiagram(doc)).version).toBe(2);
    expect(readDiagram(writeDiagram(doc))).toEqual({ ok: true, diagram: doc });
    const old = { format: 'otea-diagram', version: 1, nodes: [{ id: 'a', label: 'a' }] };
    expect(diagramOf(old)).toMatchObject({ ok: true, diagram: { paths: {} } });
  });

  it('come back from the Mermaid comments with the same shape', () => {
    const doc = shaped();
    const text = fullMermaid(writeMermaid(doc, dress), doc, dress);
    expect(handed(opened(text))).toEqual(handed(doc));
  });

  it('are left out when their points make no sense, and the rest still opens', () => {
    const port = { side: 'r', at: 0 };
    const good = { from: port, to: { side: 'l', at: 0 }, via: [100] };
    const read = (path: unknown, label?: unknown) => {
      const got = diagramOf({
        format: 'otea-diagram',
        version: 2,
        nodes: [{ id: 'a' }, { id: 'b' }],
        edges: [{ id: 'e', from: 'a', to: 'b' }],
        positions: { a: { x: 0, y: 0 }, b: { x: 400, y: 0 } },
        paths: { e: { path, label }, ghost: { path: good } },
      });
      if (!got.ok) throw new Error(got.why);
      return got.diagram.paths;
    };
    expect(read(good, 0.5)).toEqual({ e: { path: good, label: 0.5 } });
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
      expect(read(path)).toEqual({});
    expect(read(good, 7)).toEqual({ e: { path: good } });
  });

  it('stay through a change of the text, and go with their arrow', () => {
    const prev = 'flowchart LR\n  a[Uno] --> b[Dos]\n  b --> c\n';
    const start = placed(opened(prev));
    const [first, second] = start.edges;
    if (!first || !second) throw new Error('no arrows');
    const hand = { label: 0.2 };
    const doc = { ...start, paths: { [first.id]: hand, [second.id]: hand } };
    const applied = (next: string) => {
      const got = applyText(doc, prev, next, dress);
      if (!got.ok) throw new Error('not applied');
      return handed(got.diagram);
    };
    expect(applied(prev.replace('b --> c', 'b -->|dice| c'))).toEqual(handed(doc));
    expect(applied('flowchart LR\n  a[Uno] --> b[Dos]\n')).toEqual([['a', 'b', hand]]);
    expect(applied(prev.replace('a[Uno]', 'z[Uno]'))).toEqual([
      ['z', 'b', hand],
      ['b', 'c', hand],
    ]);
  });
});

describe('the text with its positions shown', () => {
  const start = () => {
    const doc = shaped();
    return { doc, text: fullText('', writeMermaid(doc, dress), doc, dress) };
  };
  const changedLines = (a: string, b: string) => {
    const now = b.split('\n');
    return a.split('\n').filter((line) => !now.includes(line));
  };

  it('changes only the line of a box that moves', () => {
    const { doc, text } = start();
    const moved = { ...doc, positions: { ...doc.positions, c: { x: 700, y: 80 } } };
    const after = fullText(text, writeMermaid(doc, dress), moved, dress);
    expect(changedLines(text, after)).toEqual(['%% otea.pos ["c",600,60]']);
    expect(after).toContain('%% otea.pos ["c",700,80]');
  });

  it('moves the box, the arrow and the route as its lines are edited', () => {
    const { doc, text } = start();
    const next = text
      .replace('["c",600,60]', '["c",640,90]')
      .replace('["via",[262.25]]', '["via",[280]]')
      .replace('"El \\u007bpedido\\u007d"', '"La vuelta"');
    const got = applyFull(doc, text, next, dress);
    if (!got.ok) throw new Error(JSON.stringify(got.problems));
    expect(got.diagram.positions.c).toEqual({ x: 640, y: 90 });
    expect(got.diagram.routes[0]?.name).toBe('La vuelta');
    // The arrows keep their names, so what was chosen stays chosen.
    const [x] = doc.edges;
    expect(got.diagram.paths[x?.id ?? '']?.path?.via).toEqual([280]);
    expect(got.diagram.edges.map((e) => e.id)).toEqual(doc.edges.map((e) => e.id));
  });

  it('points at a line of positions it cannot read and keeps the drawing', () => {
    const { doc, text } = start();
    const next = text.replace('["c",600,60]', '["c",600,');
    const line = next.split('\n').findIndex((l) => l.endsWith('["c",600,')) + 1;
    expect(applyFull(doc, text, next, dress)).toMatchObject({ ok: false, problems: [{ line }] });
  });

  it('draws a pasted text exactly, and keeps the places of boxes when it brings none', () => {
    const { doc, text } = start();
    const other = shaped();
    const full = fullText(
      '',
      writeMermaid(other, dress),
      { ...other, positions: { ...other.positions, a: { x: 1, y: 2 } } },
      dress,
    ).replace('c ', 'c  ');
    const exact = applyFull(doc, text, full, dress);
    expect(exact.ok && exact.diagram.positions.a).toEqual({ x: 1, y: 2 });
    const bare = applyFull(doc, text, 'flowchart LR\n  a --> b\n  b --> nueva\n', dress);
    if (!bare.ok) throw new Error(JSON.stringify(bare.problems));
    expect(bare.diagram.positions.a).toEqual(doc.positions.a);
    expect(bare.diagram.positions.b).toEqual(doc.positions.b);
  });
});

const PNG = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

describe('a picture with the diagram inside', () => {
  const doc = rich();

  it('opens again from a PNG and from an SVG', () => {
    const png = embedInPng(PNG, writeDiagram(doc, 0));
    expect(textOfPng(png)).toBe(writeDiagram(doc, 0));
    expect(openBytes(png)).toEqual({ ok: true, diagram: doc });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">${svgMetadata(writeDiagram(doc, 0))}<path/></svg>`;
    expect(openBytes(new TextEncoder().encode(svg))).toEqual({ ok: true, diagram: doc });
  });

  it('refuses a picture without one, a cut one and a program', () => {
    expect(openBytes(PNG)).toMatchObject({ ok: false });
    expect(openBytes(embedInPng(PNG, writeDiagram(doc)).subarray(0, 60))).toMatchObject({
      ok: false,
    });
    expect(openText('<svg><script>alert(1)</script></svg>')).toMatchObject({ ok: false });
    expect(openBytes(Uint8Array.from([77, 90, 0, 0, 1]))).toMatchObject({ ok: false });
    expect(openText('x'.repeat(LIMITS.bytes + 1))).toMatchObject({ ok: false });
  });

  it('opens the Mermaid block of a Markdown text', () => {
    const got = openText('# Nota\n\n```mermaid\nflowchart LR\n  a --> b\n```\n');
    expect(got.ok && got.diagram.edges).toHaveLength(1);
  });
});
