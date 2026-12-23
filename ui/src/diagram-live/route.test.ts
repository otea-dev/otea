import { describe, expect, it } from 'vitest';
import { arrange, BOX, nameGround, type Positions, type Rect, zoneRects } from './layout.ts';
import { outlineOf } from './looks.ts';
import { groundOf, routeAll, type Shaped } from './route.ts';

// No arrow runs through a box that is not one of its ends, however the diagram is laid out.

type Zone = { id: string; label: string; parent?: string };
type Node = { id: string; zone?: string | undefined; kind?: string };
type Diagram = { zones: readonly Zone[]; nodes: readonly Node[]; edges: [string, string][] };

const node = (id: string, zone?: string, kind?: string) => ({
  id,
  ...(zone ? { zone } : {}),
  ...(kind ? { kind } : {}),
});

// Whether a run passes through a box.
const inside = (p: { x: number; y: number }, q: { x: number; y: number }, r: Rect) =>
  Math.max(p.x, q.x) > r.x &&
  Math.min(p.x, q.x) < r.x + r.w &&
  Math.max(p.y, q.y) > r.y &&
  Math.min(p.y, q.y) < r.y + r.h;

// What the arrows of a diagram run through, on a window of this shape.
function through(diagram: Diagram, aspect: number): string[] {
  const nodes = diagram.nodes.map((n) => ({ ...n, label: n.id, mine: [] }));
  const zones = [...diagram.zones];
  const edges = diagram.edges.map(([from, to], i) => ({ id: `e${i}`, from, to, mine: [] }));
  const at: Positions = arrange({ nodes, edges, zones } as never, {}, aspect);
  const boxes = new Map<string, Shaped>(
    nodes.map((n) => {
      const { edge, bleed } = outlineOf(n.kind, undefined);
      return [n.id, { ...(at[n.id] as { x: number; y: number }), ...BOX, edge, bleed }];
    }),
  );
  const rects = zoneRects(nodes as never, zones, at);
  const names = zones.flatMap((z) => {
    const r = rects.get(z.id);
    return r ? [nameGround(r, z.label)] : [];
  });
  const routes = routeAll(boxes, edges, undefined, names);
  return edges.flatMap((e) => {
    const points = routes.get(e.id)?.points ?? [];
    return [...boxes]
      .filter(([id]) => id !== e.from && id !== e.to)
      .filter(([, box]) =>
        points.slice(1).some((q, i) => inside(points[i] as never, q, groundOf(box))),
      )
      .map(([id]) => `${e.from}->${e.to} through ${id}`);
  });
}

// A name over the box below, and a box to the right of the way down.
const covered: Diagram = {
  zones: [
    { id: 'one', label: 'Uno' },
    { id: 'two', label: 'Dos' },
    { id: 'three', label: 'Procesamiento' },
  ],
  nodes: [node('a', 'one'), node('c', 'two'), node('d', 'two'), node('b', 'three')],
  edges: [
    ['a', 'c'],
    ['c', 'b'],
    ['a', 'b'],
  ],
};

const shop = [
  { id: 'cliente', label: 'Cliente' },
  { id: 'tienda', label: 'Tienda' },
  { id: 'datos', label: 'Datos' },
];
const charge: Diagram = {
  zones: shop,
  nodes: [
    node('app', 'cliente', 'client'),
    node('api', 'tienda', 'service'),
    node('cobros', 'tienda', 'service'),
    node('aprobado', 'tienda', 'service'),
    node('avisos', 'tienda', 'worker'),
    node('pedidos', 'datos', 'store'),
    node('pasarela', undefined, 'external'),
  ],
  edges: [
    ['app', 'api'],
    ['api', 'pedidos'],
    ['api', 'cobros'],
    ['cobros', 'pasarela'],
    ['cobros', 'aprobado'],
    ['aprobado', 'avisos'],
  ],
};
const order: Diagram = {
  zones: shop,
  nodes: [
    node('app', 'cliente', 'client'),
    node('api', 'tienda', 'service'),
    node('cobros', 'tienda', 'service'),
    node('avisos', 'tienda', 'worker'),
    node('pedidos', 'datos', 'store'),
    node('pasarela', undefined, 'external'),
  ],
  edges: [
    ['app', 'api'],
    ['api', 'pedidos'],
    ['api', 'cobros'],
    ['cobros', 'pasarela'],
    ['api', 'avisos'],
  ],
};
const queued: Diagram = {
  zones: shop,
  nodes: [...order.nodes, node('cola', 'tienda', 'queue')],
  edges: [...order.edges.slice(0, 4), ['api', 'cola'], ['cola', 'avisos']],
};

// Zones three deep with long names, and arrows that skip over them. The same every run.
function generated(seed: number): Diagram {
  let state = seed;
  const pick = (n: number) => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
  const words = ['Pagos', 'Procesamiento de los pagos', 'Datos', 'Avisos y correo', 'Borde'];
  const zones: Zone[] = Array.from({ length: 3 + pick(3) }, (_, i) => ({
    id: `z${i}`,
    label: words[pick(words.length)] as string,
    ...(i > 0 && pick(3) === 0 ? { parent: `z${pick(i)}` } : {}),
  }));
  const nodes = Array.from({ length: 6 + pick(6) }, (_, i) =>
    node(`n${i}`, pick(6) === 0 ? undefined : `z${pick(zones.length)}`),
  );
  const edges: [string, string][] = nodes
    .slice(1)
    .map((n, i) => [(nodes[Math.max(0, i - pick(4))] as Node).id, n.id]);
  return { zones, nodes, edges };
}

describe('an arrow and the boxes that are not its ends', () => {
  it('goes round the box beside the way, where a name lies over the box below', () => {
    expect(through(covered, 0.5)).toEqual([]);
  });

  // Placed by hand: two boxes one past another push the way out about 300 px, a third stands on it,
  // and the same on the other side.
  it('counts a box far from the two ends that stands on the way round', () => {
    const spots: [string, number, number][] = [
      ['from', 0, 0],
      ['to', 0, 600],
      ['first', 0, 150],
      ['second', 150, 300],
      ['third', 370, 450],
      ['left', -150, 300],
      ['further', -300, 450],
      ['furthest', -470, 150],
    ];
    const boxes = new Map(spots.map(([id, x, y]) => [id, { x, y, ...BOX }]));

    const points = routeAll(boxes, [{ id: 'e', from: 'from', to: 'to' }]).get('e')?.points ?? [];

    const crossed = [...boxes]
      .filter(([id]) => id !== 'from' && id !== 'to')
      .filter(([, box]) =>
        points.slice(1).some((q, i) => inside(points[i] as never, q, groundOf(box))),
      )
      .map(([id]) => id);
    expect(crossed).toEqual([]);
  });

  it.each([
    ['the covered name', covered],
    ['a charge', charge],
    ['an order', order],
    ['an order with its queue', queued],
  ])('crosses none in %s, on a phone nor on a desk', (_, diagram) => {
    expect(through(diagram, 0.5)).toEqual([]);
    expect(through(diagram, 1.8)).toEqual([]);
  });

  it('crosses none in diagrams of nested zones and long names', () => {
    const found = Array.from({ length: 60 }, (_, i) => i + 1).flatMap((seed) =>
      [0.5, 1.8].flatMap((aspect) =>
        through(generated(seed * 101), aspect).map((what) => `${seed} at ${aspect}: ${what}`),
      ),
    );
    expect(found).toEqual([]);
  });
});
