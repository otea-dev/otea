// What a drawing nobody arranged owes its first look: no word lost, no two arrows read as one, room
// for an arrow under its word, and every option of a comparison where a phone can scroll to it.

import { describe, expect, it } from 'vitest';
import { type DiagramDoc, readDiagramDoc } from '../../../src/core/diagram.ts';
import { boxHeight, boxWidth, detailLines, linesOf } from './box-size.ts';
import { formBoxes, formScene } from './forms/form.ts';
import type { Scene } from './forms/scene.ts';
import { arrange, ONE_COLUMN, type Positions, spotOf } from './layout.ts';
import { outlineOf } from './looks.ts';
import { DETAIL_FACE, textWidth } from './measure.ts';
import { drawn } from './model.ts';
import { routeAll, type Shaped } from './route.ts';

const read = (value: object): DiagramDoc => {
  const out = readDiagramDoc(JSON.stringify({ format: 1, ...value }), 'x.diagram.json');
  if (!out.ok) throw new Error(out.why);
  return out.doc;
};

const trip = read({
  nodes: [
    { id: 'asis', label: '¿Es un perro de asistencia?', shape: 'diamond', icon: 'shield' },
    { id: 'peso', label: '¿Pesa más de 8 kilos?', shape: 'diamond' },
    { id: 'cab1', label: 'Viaja con vos en cabina', description: 'Suelen pedir certificado.' },
    { id: 'cab', label: 'Cabina, en su bolso', description: 'Algunas cuentan el peso del bolso.' },
    { id: 'bod', label: 'Bodega, en jaula' },
    { id: 'aero', label: 'Antes, consultá a la aerolínea', description: 'Cupos y papeles.' },
  ],
  edges: [
    { id: 'e1', from: 'asis', to: 'cab1', label: 'sí' },
    { id: 'e2', from: 'asis', to: 'peso', label: 'no' },
    { id: 'e3', from: 'peso', to: 'cab', label: 'no' },
    { id: 'e4', from: 'peso', to: 'bod', label: 'sí' },
    { id: 'e5', from: 'cab1', to: 'aero', line: 'dashed' },
    { id: 'e6', from: 'cab', to: 'aero', line: 'dashed' },
    { id: 'e7', from: 'bod', to: 'aero', line: 'dashed' },
  ],
});

const laid = (doc: DiagramDoc, aspect: number) => {
  const view = drawn(doc, undefined, [], []);
  const at: Positions = arrange(view, {}, aspect);
  const boxes = new Map<string, Shaped>(
    view.nodes.map((n) => {
      const { edge, bleed } = outlineOf(n.kind, n.shape);
      const p = spotOf(at, n.id) as { x: number; y: number };
      return [n.id, { x: p.x, y: p.y, w: boxWidth(n), h: boxHeight(n), edge, bleed }];
    }),
  );
  return { view, boxes };
};

type Point = { x: number; y: number };
// How long two arrows that go to and come from different places run one over the other.
function shared(view: ReturnType<typeof laid>['view'], routes: Map<string, { points: Point[] }>) {
  const runs = view.edges.map((e) => {
    const points = routes.get(e.id)?.points ?? [];
    return { e, segs: points.slice(1).map((q, i) => [points[i] as Point, q] as const) };
  });
  const over = (a: readonly [Point, Point], b: readonly [Point, Point]) => {
    for (const [along, across] of [
      ['x', 'y'],
      ['y', 'x'],
    ] as const) {
      const flat = [a[0], a[1], b[0], b[1]].every((p) => Math.abs(p[across] - a[0][across]) < 4);
      if (!flat) continue;
      const lo = Math.max(Math.min(a[0][along], a[1][along]), Math.min(b[0][along], b[1][along]));
      const hi = Math.min(Math.max(a[0][along], a[1][along]), Math.max(b[0][along], b[1][along]));
      if (hi - lo > 12) return true;
    }
    return false;
  };
  return runs.flatMap((a, i) =>
    runs.slice(i + 1).flatMap((b) => {
      if (a.e.to === b.e.to || a.e.from === b.e.from) return [];
      return a.segs.some((s) => b.segs.some((t) => over(s, t))) ? [`${a.e.id} ${b.e.id}`] : [];
    }),
  );
}

describe('a detail on a box', () => {
  it('is wrapped by what the words take, losing none of them and cutting none', () => {
    const text = 'MMMMM WWWWW MOMENTO MÁXIMO WWWW MMMM antes de que estén anotados';
    const lines = detailLines(text, 29, 6);
    expect(lines.map((l) => l.text).join(' ')).toBe(text);
    for (const l of lines) expect(textWidth(l.text, DETAIL_FACE)).toBeLessThanOrEqual(184);
  });
});

describe('a still picture nobody arranged', () => {
  it('writes every word of a long detail, and no ellipsis', () => {
    const description = 'los mensajes de Instagram se confirman recién después de anotar. '.repeat(
      6,
    );
    const said = linesOf({ description, whole: true })
      .map((l) => l.text)
      .join(' ');
    expect(said).toBe(description.trim());
  });
});

describe('arrows of a drawing nobody arranged', () => {
  it('do not share a stretch of track between other ends', () => {
    for (const aspect of [1.8, ONE_COLUMN]) {
      const { view, boxes } = laid(trip, aspect);
      expect(shared(view, routeAll(boxes, view.edges)), `at ${aspect}`).toEqual([]);
    }
  });

  it('stand each of two boxes in a row on the side its arrow comes from, so none cross over', () => {
    const view = drawn(trip, undefined, [], []);
    const at = arrange(view, {}, 0.8);
    const x = (id: string) => spotOf(at, id)?.x ?? 0;
    expect(x('asis')).toBeLessThan(x('peso'));
    expect(x('cab1')).toBeLessThan(x('cab'));
  });

  it('leave a stroke in sight above and below the word between two stacked boxes', () => {
    const { view, boxes } = laid(trip, ONE_COLUMN);
    for (const e of view.edges.filter((edge) => edge.label)) {
      const a = boxes.get(e.from) as Shaped;
      const b = boxes.get(e.to) as Shaped;
      const apart = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
      const beside = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
      expect(Math.max(apart, beside), e.id).toBeGreaterThanOrEqual(46);
    }
  });
});

const compare = read({
  view: 'compare',
  zones: [
    { id: 'a', label: 'Tren' },
    { id: 'b', label: 'Avión' },
    { id: 'c', label: 'Coche' },
  ],
  nodes: ['a', 'b', 'c'].flatMap((z) => [
    { id: `${z}1`, zone: z, label: 'Tarda', row: 'Tiempo' },
    { id: `${z}2`, zone: z, label: 'Cuesta', row: 'Precio' },
  ]),
});

describe('a comparison of three options on a phone', () => {
  it('stands every option under the one before, row by row, in one width', () => {
    const view = formBoxes(drawn(compare, undefined, [], []), true);
    const scene = formScene(view, true) as Scene;
    const at = view.nodes.map((n) => ({ id: n.id, ...(scene.positions[n.id] as Point) }));
    expect(new Set(at.map((p) => p.x)).size).toBe(1);
    expect(at.sort((a, b) => a.y - b.y).map((p) => p.id)).toEqual([
      'a1',
      'b1',
      'c1',
      'a2',
      'b2',
      'c2',
    ]);
    expect(scene.bounds.w).toBeLessThanOrEqual(boxWidth(view.nodes[0] ?? {}) + 8);
  });
});

describe('a map on a phone', () => {
  it('keeps the order of the file', () => {
    const ids = ['z', 'b', 'm', 'a'];
    const view = drawn(
      read({ nodes: ids.map((id) => ({ id, label: id })), edges: [] }),
      undefined,
      [],
      [],
    );
    const at = arrange(view, {}, ONE_COLUMN);
    expect([...ids].sort((a, b) => (spotOf(at, a)?.y ?? 0) - (spotOf(at, b)?.y ?? 0))).toEqual(ids);
  });
});
