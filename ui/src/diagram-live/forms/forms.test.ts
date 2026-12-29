// Where the three forms put things: the order of the file places them, nothing stands over
// anything else, and the rows of a comparison are read across.

import { describe, expect, it } from 'vitest';
import { compareDiagrams, type DiagramDoc, readDiagramDoc } from '../../../../src/core/diagram.ts';
import type { Rect } from '../layout.ts';
import { drawn, pictured } from '../model.ts';
import { formBoxes, formScene } from './form.ts';
import { boxRect, inReading, type Scene } from './scene.ts';

const read = (value: unknown, name = 'x.diagram.json'): DiagramDoc => {
  const out = readDiagramDoc(typeof value === 'string' ? value : JSON.stringify(value), name);
  if (!out.ok) throw new Error(out.why);
  return out.doc;
};

const scene = (doc: DiagramDoc, narrow = false) => {
  const view = formBoxes(drawn(doc, undefined, [], []), narrow);
  const made = formScene(view, narrow) as Scene;
  const boxes = view.nodes.map((n) => ({ id: n.id, ...boxRect(made.positions[n.id] as Rect, n) }));
  return { view, made, boxes };
};

const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

// The ground a message's words take.
const wordsOf = (made: Scene) =>
  [...(made.routes ?? [])].flatMap(([id, r]) => {
    if (!r.lines?.length) return [];
    const w = Math.max(...r.lines.map((l) => l.length)) * 6;
    const h = r.lines.length * (r.lineHeight ?? 16);
    const x = r.anchor ? r.label.x : r.label.x - w / 2;
    return [{ id, x, y: r.label.y - h / 2, w, h }];
  });

const collisions = (rects: (Rect & { id: string })[]) =>
  rects.flatMap((a, i) =>
    rects.slice(i + 1).flatMap((b) => (overlap(a, b) ? [`${a.id} x ${b.id}`] : [])),
  );

const talk = {
  format: 1,
  view: 'sequence',
  nodes: [
    { id: 'u', label: 'Persona' },
    { id: 'app', label: 'App', description: 'Lee la clave\nGuarda la sesión' },
    { id: 'db', label: 'Base' },
  ],
  edges: [
    { id: 'm1', from: 'u', to: 'app', label: 'Escribe su clave y pide entrar '.repeat(3).trim() },
    { id: 'm2', from: 'app', to: 'app', label: 'Revisa el formato de la clave antes de enviarla' },
    { id: 'm3', from: 'app', to: 'db', label: 'Busca la cuenta' },
    { id: 'm4', from: 'db', to: 'app', label: 'La cuenta', style: 'async' },
    { id: 'm5', from: 'app', to: 'u', label: 'Entra' },
  ],
  frames: [
    {
      id: 'f',
      kind: 'either',
      label: 'la clave',
      from: 'm3',
      to: 'm5',
      branches: [{ from: 'm5', label: 'no coincide' }],
    },
    { id: 'g', kind: 'loop', label: 'hasta que responda', from: 'm3', to: 'm4' },
  ],
};

describe('a sequence', () => {
  it('puts the participants across in file order and the messages down in file order', () => {
    for (const narrow of [false, true]) {
      const { made, boxes } = scene(read(talk), narrow);
      expect(boxes.map((b) => b.id)).toEqual(['u', 'app', 'db']);
      expect(boxes.map((b) => b.x)).toEqual([...boxes.map((b) => b.x)].sort((a, b) => a - b));
      // Feet in line, so the lifelines start together.
      expect(new Set(boxes.map((b) => b.y + b.h)).size).toBe(1);
      const ys = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => made.routes?.get(id)?.points[0]?.y);
      expect(ys).toEqual([...ys].sort((a, b) => (a as number) - (b as number)));
      expect(collisions(boxes)).toEqual([]);
      const written = [
        ...wordsOf(made),
        ...made.texts.map((t) => ({ id: t.key, ...t.rect })),
        ...boxes,
      ];
      expect(collisions(written)).toEqual([]);
    }
  });

  it('stands three participants whole on a phone, at the size its words read', () => {
    const { made } = scene(read(talk), true);
    // 390 px less the margins the canvas keeps.
    expect(made.bounds.w * made.least).toBeLessThanOrEqual(370);
  });

  it('draws a message to itself as a loop, and a frame round its own messages only', () => {
    const { made } = scene(read(talk));
    expect(made.routes?.get('m2')?.points).toHaveLength(4);
    const area = (id: string) => made.areas.find((a) => a.key === id)?.rect as Rect;
    const y = (id: string) => made.routes?.get(id)?.points[0]?.y as number;
    const holds = (frame: string, message: string) =>
      y(message) > area(frame).y && y(message) < area(frame).y + area(frame).h;
    expect(['m1', 'm2', 'm3', 'm4', 'm5'].filter((m) => holds('f', m))).toEqual(['m3', 'm4', 'm5']);
    expect(['m1', 'm2', 'm3', 'm4', 'm5'].filter((m) => holds('g', m))).toEqual(['m3', 'm4']);
    // The other part of an «either» starts under the message before it.
    const branch = made.lines.find((l) => l.kind === 'branch');
    expect(branch?.from.y).toBeGreaterThan(y('m4'));
    expect(branch?.from.y).toBeLessThan(y('m5'));
  });

  it('draws the ends a Mermaid message asks for', () => {
    const { made } = scene(read('sequenceDiagram\nA->>B: a\nA-xB: b\nA-)B: c\nA->B: d', 'x.mmd'));
    const heads = [...(made.routes?.values() ?? [])].map((r) => r.head);
    expect(heads[0]).toMatch(/Z$/);
    expect(heads[1]?.match(/M/g)).toHaveLength(2);
    expect(heads[2]).not.toMatch(/Z$/);
    expect(heads[3]).toBe('');
  });

  it('puts each note where it was written, over the participants it names', () => {
    const doc = read(
      'sequenceDiagram\nA->>B: one\nloop x\nA->>B: two\nend\nA->>B: three\nNote over A,B: last',
      'x.mmd',
    );
    const notes = (placed: object[]) => {
      const view = drawn(doc, undefined, [], []);
      const made = formScene({ ...view, notes: placed as never }, false) as Scene;
      const rect = made.texts.find((t) => t.kind === 'note')?.rect as Rect;
      const y = (n: number) => [...(made.routes?.values() ?? [])][n]?.points[0]?.y as number;
      return { rect, y, area: made.areas[0]?.rect as Rect };
    };
    // After the second message, which ends a frame: outside it, unless it says it is in.
    const outside = notes([{ text: 'n', over: ['A'], after: 'A->B#2' }]);
    expect(outside.rect.y).toBeGreaterThan(outside.area.y + outside.area.h);
    expect(outside.rect.y).toBeLessThan(outside.y(2));
    const inside = notes([{ text: 'n', over: ['A'], after: 'A->B#2', frame: 'f1', branch: 0 }]);
    expect(inside.rect.y + inside.rect.h).toBeLessThan(inside.area.y + inside.area.h);
    // Written in the frame before its first message.
    const first = notes([{ text: 'n', over: ['A'], after: 'A->B', frame: 'f1' }]);
    expect(first.rect.y).toBeGreaterThan(first.area.y);
    expect(first.rect.y).toBeLessThan(first.y(1));
  });
});

const history = (count: number) => ({
  format: 1,
  view: 'timeline',
  zones: [
    { id: 'a', label: 'Preparación' },
    { id: 'b', label: 'Lanzamiento' },
  ],
  nodes: Array.from({ length: count }, (_, i) => ({
    id: `n${i}`,
    label: `Hito ${i}`,
    zone: i < count / 2 ? 'a' : 'b',
    when: i % 3 ? `${i + 1} de marzo` : 'la primera semana de marzo',
    ...(i === 1 ? { description: 'Uno\nDos\nTres' } : {}),
  })),
});

describe('a timeline', () => {
  it('runs across on the desk and down on a phone, in file order, nothing over anything', () => {
    for (const [count, narrow, down] of [
      [4, false, false],
      [9, false, false],
      [24, false, true],
      [9, true, true],
    ] as const) {
      const { made, boxes } = scene(read(history(count)), narrow);
      const along = boxes.map((b) => (down ? b.y : b.x));
      expect(along).toEqual([...along].sort((a, b) => a - b));
      const words = made.texts.map((t) => ({ id: t.key, ...t.rect }));
      expect(collisions([...boxes, ...words])).toEqual([]);
    }
  });

  it('marks each period on the line over its own moments', () => {
    const { made, boxes } = scene(read(history(6)));
    expect(made.grounds.map((g) => g.zone)).toEqual(['a', 'b']);
    for (const [i, box] of boxes.entries()) {
      const ground = made.grounds[i < 3 ? 0 : 1]?.rect as Rect;
      expect(box.x + box.w / 2).toBeGreaterThan(ground.x);
      expect(box.x + box.w / 2).toBeLessThan(ground.x + ground.w);
    }
  });
});

const plans = {
  format: 1,
  view: 'compare',
  zones: [
    { id: 'a', label: 'Plan A' },
    { id: 'b', label: 'Plan B' },
  ],
  nodes: [
    { id: 'a1', zone: 'a', row: 'Precio', label: '10' },
    { id: 'a2', zone: 'a', row: 'Soporte', label: 'Correo', description: 'Uno\nDos\nTres\nCuatro' },
    { id: 'b1', zone: 'b', row: 'Soporte', label: 'Chat' },
    { id: 'b2', zone: 'b', row: 'Precio', label: '20' },
    { id: 'b3', zone: 'b', label: 'Regalo' },
  ],
};

describe('a comparison', () => {
  it('keeps a column for each option and reads each row across, on the desk and the phone', () => {
    for (const narrow of [false, true]) {
      const { made, boxes } = scene(read(plans), narrow);
      const at = Object.fromEntries(boxes.map((b) => [b.id, b]));
      expect(at.a1?.x).toBe(at.a2?.x);
      expect(at.b1?.x).toBe(at.b2?.x);
      expect(at.b1?.x).toBeGreaterThan(at.a1?.x as number);
      expect(at.a1?.y).toBe(at.b2?.y);
      expect(at.a2?.y).toBe(at.b1?.y);
      // What says no row comes after the rows.
      expect(at.b3?.y).toBeGreaterThan(at.b1?.y as number);
      const words = made.texts.map((t) => ({ id: t.key, ...t.rect }));
      expect(collisions([...boxes, ...words])).toEqual([]);
    }
  });

  it('stands two options whole on the smallest phone, at a size its words read', () => {
    const { made } = scene(read(plans), true);
    // 360 px less the margins the canvas keeps; words of 15 never under 10.9 px.
    expect(made.bounds.w * made.least).toBeLessThanOrEqual(336);
    expect(made.least * 15).toBeGreaterThan(10.9);
  });
});

describe('three options in a narrow message', () => {
  const three = {
    format: 1,
    view: 'compare',
    zones: ['a', 'b', 'c'].map((id) => ({ id, label: `Plan ${id}` })),
    nodes: ['a', 'b', 'c'].map((id) => ({ id, zone: id, row: 'Precio', label: '10' })),
  };

  it('stand side by side in less room than with the rows’ names beside them', () => {
    const view = formBoxes(drawn(read(three), undefined, [], []), false);
    const wide = formScene(view, false) as Scene;
    const tight = formScene(view, false, true) as Scene;
    const x = ['a', 'b', 'c'].map((id) => tight.positions[id]?.x as number);
    expect(x).toEqual([...new Set(x)].sort((p, q) => p - q));
    // The conversation's column on a desk, at the smallest size its words are read at.
    expect(tight.bounds.w * 0.8).toBeLessThan(560);
    expect(wide.bounds.w * 0.8).toBeGreaterThan(560);
  });
});

describe('a form', () => {
  it('keeps what was taken out where it stood, and marks what moved in the order', () => {
    const was = read(history(5));
    const now = read({ ...history(5), nodes: [3, 0, 1, 4].map((i) => history(5).nodes[i]) });
    const changes = compareDiagrams(was, now);
    const view = drawn(now, was, changes, []);
    expect(view.nodes.map((n) => [n.id, n.mark])).toEqual([
      ['n3', 'changed'],
      ['n0', undefined],
      ['n1', undefined],
      ['n2', 'removed'],
      ['n4', undefined],
    ]);
  });

  it('makes room for a picture the item has, and none for one it has not', () => {
    const doc = read({
      format: 1,
      view: 'compare',
      nodes: [{ id: 'a', image: 'a.png' }],
    });
    const view = drawn(doc, undefined, [], []);
    const tall = (pictures?: Record<string, number>) =>
      boxRect({ x: 0, y: 0 }, pictured(view, pictures).nodes[0] as never).h;
    expect(tall({ 'a.png': 7 })).toBeGreaterThan(tall({}));
    expect(tall({})).toBe(tall(undefined));
  });
});

describe('the order a form is read in', () => {
  const read_ = (doc: DiagramDoc, narrow: boolean) => {
    const { view, made } = scene(doc, narrow);
    return inReading(made, view.nodes).map((i) => ('text' in i ? i.text.text : i.node.id));
  };

  it('reads each date before its box, down a phone and across a desk', () => {
    const doc = read({
      format: 1,
      view: 'timeline',
      nodes: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `n${n}`, label: 'x', when: `día ${n}` })),
    });
    const said = [1, 2, 3, 4, 5, 6].flatMap((n) => [`día ${n}`, `n${n}`]);
    expect(read_(doc, false)).toEqual(said);
    expect(read_(doc, true)).toEqual(said);
  });

  it("reads each row's name before its cells", () => {
    const doc = read({
      format: 1,
      view: 'compare',
      zones: [{ id: 'a' }, { id: 'b' }],
      nodes: [
        { id: 'a1', zone: 'a', row: 'Costo' },
        { id: 'b1', zone: 'b', row: 'Costo' },
        { id: 'a2', zone: 'a', row: 'Trabajo' },
        { id: 'b2', zone: 'b', row: 'Trabajo' },
      ],
    });
    for (const narrow of [false, true])
      expect(read_(doc, narrow)).toEqual(['Costo', 'a1', 'b1', 'Trabajo', 'a2', 'b2']);
  });
});
