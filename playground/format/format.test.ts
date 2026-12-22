import { describe, expect, it } from 'vitest';
import { dress, placed } from '../app/view.ts';
import { EXAMPLES } from '../examples.ts';
import { type Diagram, diagramOf, LIMITS, readDiagram, writeDiagram } from './diagram.ts';
import { embedInPng, svgMetadata, textOfPng } from './embed.ts';
import { applyText, openMermaid } from './mermaid-apply.ts';
import { fullMermaid, syncMermaid, writeMermaid } from './mermaid-write.ts';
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
    expect(diagramOf({ format: 'otea-diagram', version: 2, nodes: [] })).toMatchObject({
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
