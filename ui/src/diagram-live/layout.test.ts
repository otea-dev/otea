import { describe, expect, it } from 'vitest';
import { docOfMermaid, parseDiagram } from '../../../src/core/diagram.ts';
import {
  arrange,
  arrangementShape,
  BOX,
  nameGround,
  type Positions,
  type Rect,
  zoneRects,
} from './layout.ts';
import { drawn } from './model.ts';
import { routeAll, spreadLabels, wordsWidth } from './route.ts';

// A round that adds more boxes than were there: each still stands on a spot of its own, and what
// was placed stays where it was.

const zones = [
  { id: 'a', label: 'A' },
  { id: 'b', label: 'B' },
];
const nodes = Array.from({ length: 121 }, (_, i) => ({
  id: `n${i}`,
  label: `n${i}`,
  ...(i % 3 === 2 ? {} : { zone: i % 3 === 0 ? 'a' : 'b' }),
  mine: [],
}));
const edges = Array.from({ length: 180 }, (_, i) => ({
  id: `e${i}`,
  from: `n${(i * 7) % 121}`,
  to: `n${(i * 13 + 3) % 121}`,
  mine: [],
}));

// A sequence has no drawing of its own yet: the canvas lays it out as a flow.
it('lays out a sequence, a message to oneself and its answers included', () => {
  const parsed = parseDiagram('sequenceDiagram\n  a->>b: ask\n  b->>b: think\n  b--xa: answer');
  if (!parsed.ok) throw new Error(parsed.message);
  const view = drawn(docOfMermaid(parsed.diagram), undefined, [], []);
  const at = arrange(view, {}, 1.5);
  const boxes = new Map(
    view.nodes.map((n) => [n.id, { ...(at[n.id] as { x: number; y: number }), ...BOX }]),
  );

  expect(routeAll(boxes, view.edges).size).toBe(3);
});

// On a phone a zone is two boxes wide, with too little ground between them for an arrow's words.
describe('on a tall, narrow window', () => {
  const box = (id: string) => ({ id, label: id, zone: 'a', mine: [] });
  const link = (from: string, to: string) => ({ id: `${from}-${to}`, from, to, mine: [] });
  const place = (label: string) => {
    const joined = { ...link('api', 'pay'), label };
    const view = {
      nodes: [box('api'), box('pay'), box('ok'), box('mail')],
      edges: [joined, link('pay', 'ok'), link('ok', 'mail')],
      zones,
    };
    const at = arrange(view, {}, 0.5);
    const boxes = new Map(
      view.nodes.map((n) => [n.id, { ...(at[n.id] as { x: number; y: number }), ...BOX }]),
    );
    const routes = routeAll(boxes, view.edges);
    const words = new Map([[joined.id, label]]);
    const word = spreadLabels(routes, words, [...boxes.values()]).get(joined.id);
    return { at, boxes: [...boxes.values()], word: word as { x: number; y: number } };
  };

  it('stands two joined boxes apart enough for their words to lie over neither', () => {
    const { boxes, word } = place('pide el cobro');

    // As wide as the words are drawn, with the ground painted around them.
    const half = ('pide el cobro'.length * 5.6 + 12) / 2;
    const under = boxes.filter(
      (b) =>
        word.x - half < b.x + b.w &&
        b.x < word.x + half &&
        word.y - 8 < b.y + b.h &&
        b.y < word.y + 7,
    );
    expect(under).toHaveLength(0);
  });

  it('keeps two boxes side by side when their words fit between them', () => {
    const { at } = place('sí');

    expect((at.api as { y: number }).y).toBe((at.pay as { y: number }).y);
  });
});

describe('zones inside zones on a tall, narrow window', () => {
  it('draws no box of another zone inside a zone', () => {
    const nested = [
      { id: 'cloud', label: 'Cloud' },
      { id: 'data', label: 'Data', parent: 'cloud' },
      { id: 'ext', label: 'External' },
    ];
    const held = [
      { id: 'api', label: 'API', zone: 'cloud', mine: [] },
      { id: 'db', label: 'DB', zone: 'data', mine: [] },
      { id: 'stripe', label: 'Stripe', zone: 'ext', mine: [] },
    ];
    // Only these two are joined, so the flow from the top gives api, stripe, db.
    const view = { nodes: held, edges: [{ id: 'e', from: 'api', to: 'db', mine: [] }] };

    const at = arrange({ ...view, zones: nested }, {}, 0.5);

    const rects = zoneRects(held, nested, at);
    const inside: Record<string, string[]> = {
      cloud: ['api', 'db'],
      data: ['db'],
      ext: ['stripe'],
    };
    const foreign = nested.flatMap((z) => {
      const r = rects.get(z.id) as { x: number; y: number; w: number; h: number };
      return held
        .filter((n) => !inside[z.id]?.includes(n.id))
        .filter((n) => {
          const p = at[n.id] as { x: number; y: number };
          return p.x < r.x + r.w && r.x < p.x + BOX.w && p.y < r.y + r.h && r.y < p.y + BOX.h;
        })
        .map((n) => `${n.id} in ${z.id}`);
    });
    expect(foreign).toEqual([]);
  });
});

// A zone's name is written over the arrows: a line through it strikes it out.
describe('arrows and the names of zones', () => {
  type R = { x: number; y: number; w: number; h: number };
  // Where the canvas writes a zone's name and count.
  const name = (r: R, label: string): R => ({
    x: r.x + 14,
    y: r.y + 12,
    w: label.length * 8 + 40,
    h: 26,
  });
  const struck = (points: readonly { x: number; y: number }[], r: R) =>
    points.slice(1).some((q, i) => {
      const p = points[i] as { x: number; y: number };
      return (
        Math.max(p.x, q.x) > r.x &&
        Math.min(p.x, q.x) < r.x + r.w &&
        Math.max(p.y, q.y) > r.y &&
        Math.min(p.y, q.y) < r.y + r.h
      );
    });
  const drawnOn = (
    held: { id: string; zone?: string }[],
    links: [string, string, string?][],
    named: { id: string; label: string }[],
    aspect: number,
  ) => {
    const nodes = held.map((n) => ({ ...n, label: n.id, mine: [] }));
    // In the order written: two arrows that leave a box for one place are set apart by their ids.
    const edges = links.map(([from, to, label], i) => ({
      id: `e${i}`,
      from,
      to,
      ...(label ? { label } : {}),
      mine: [],
    }));
    const at = arrange({ nodes, edges, zones: named }, {}, aspect);
    const boxes = new Map(
      nodes.map((n) => [n.id, { ...(at[n.id] as { x: number; y: number }), ...BOX }]),
    );
    const rects = zoneRects(nodes, named, at);
    const names = named.map((z) => name(rects.get(z.id) as R, z.label));
    const routes = routeAll(boxes, edges, undefined, names);
    return [...routes].flatMap(([id, route]) =>
      named.filter((_, i) => struck(route.points, names[i] as R)).map((z) => `${id} over ${z.id}`),
    );
  };
  const shop = [
    { id: 'client', label: 'Cliente' },
    { id: 'shop', label: 'Tienda' },
    { id: 'data', label: 'Datos' },
  ];
  const held = [
    { id: 'app', zone: 'client' },
    { id: 'api', zone: 'shop' },
    { id: 'charges', zone: 'shop' },
    { id: 'paid', zone: 'shop' },
    { id: 'mail', zone: 'shop' },
    { id: 'orders', zone: 'data' },
    { id: 'gateway' },
  ];
  const links: [string, string, string?][] = [
    ['app', 'api', 'envía el pedido'],
    ['api', 'orders', 'guarda'],
    ['api', 'charges', 'pide el cobro'],
    ['charges', 'gateway', 'cobra'],
    ['charges', 'paid', 'respuesta'],
    ['paid', 'mail', 'sí'],
  ];

  it('crosses none of them, on a phone nor on a desk', () => {
    expect(drawnOn(held, links, shop, 0.5)).toEqual([]);
    expect(drawnOn(held, links, shop, 1.8)).toEqual([]);
  });

  it('comes in from the side where the name lies over the top of the box', () => {
    const long = [
      { id: 'up', label: 'Up' },
      { id: 'down', label: 'Procesamiento de los pagos' },
    ];
    const two = [
      { id: 'a', zone: 'up' },
      { id: 'b', zone: 'down' },
    ];

    expect(drawnOn(two, [['a', 'b']], long, 0.5)).toEqual([]);
  });
});

// Two arrows on one side of a box leave it, or come into it, in the order of where they then go.
describe('arrows that share a side of a box', () => {
  type P = { x: number; y: number };
  const nodes = [
    ['app', 'client'],
    ['api', 'shop'],
    ['charges', 'shop'],
    ['paid', 'shop'],
    ['mail', 'shop'],
    ['orders', 'data'],
    ['gateway'],
  ].map(([id, zone]) => ({
    id: id as string,
    label: id as string,
    ...(zone ? { zone } : {}),
    mine: [],
  }));
  const zoned = [
    { id: 'client', label: 'Cliente' },
    { id: 'shop', label: 'Tienda' },
    { id: 'data', label: 'Datos' },
  ];
  const edges = [
    ['app', 'api', 'envía el pedido'],
    ['api', 'orders', 'guarda'],
    ['api', 'charges', 'pide el cobro'],
    ['charges', 'gateway', 'cobra'],
    ['charges', 'paid', 'respuesta'],
    ['paid', 'mail', 'sí'],
  ].map(([from, to, label], i) => ({
    id: `e${i}`,
    from: from as string,
    to: to as string,
    label: label as string,
    mine: [],
  }));
  const at = arrange({ nodes, edges, zones: zoned }, {}, 0.5);
  const boxes = new Map(nodes.map((n) => [n.id, { ...(at[n.id] as P), ...BOX }]));
  const rects = zoneRects(nodes, zoned, at);
  const names = zoned.map((z) => nameGround(rects.get(z.id) as Rect, z.label));
  const runs = (points: readonly P[]) =>
    points.slice(1).map((q, i) => [points[i] as P, q] as const);
  // One run level, the other upright, and each passing through the other.
  const cross = (a: readonly P[], b: readonly P[]) =>
    runs(a).some(([p, q]) =>
      runs(b).some(([r, s]) => {
        const level = p.y === q.y;
        if (level === (r.y === s.y)) return false;
        const [h1, h2, v1, v2] = level ? [p, q, r, s] : [r, s, p, q];
        return (
          v1.x > Math.min(h1.x, h2.x) &&
          v1.x < Math.max(h1.x, h2.x) &&
          h1.y > Math.min(v1.y, v2.y) &&
          h1.y < Math.max(v1.y, v2.y)
        );
      }),
    );
  const crossed = (links: typeof edges) => {
    const routes = routeAll(boxes, links, undefined, names);
    return links.flatMap((a, i) =>
      links
        .slice(i + 1)
        .filter((b) => [b.from, b.to].some((id) => id === a.from || id === a.to))
        .filter((b) => cross(routes.get(a.id)?.points ?? [], routes.get(b.id)?.points ?? []))
        .map((b) => `${a.label} x ${b.label}`),
    );
  };

  it('do not cross on their way out', () => {
    expect(crossed(edges)).toEqual([]);
  });

  it('do not cross on their way in', () => {
    expect(crossed(edges.map((e) => ({ ...e, from: e.to, to: e.from })))).toEqual([]);
  });

  it('keep their places while a box is held, and only its arrows are routed', () => {
    const drawn = routeAll(boxes, edges, undefined, names);
    const held = new Set(edges.filter((e) => [e.from, e.to].includes('charges')).map((e) => e.id));

    const dragged = routeAll(boxes, edges, held, names, drawn);

    const ports = (routes: typeof drawn) =>
      [...held].map((id) => {
        const points = routes.get(id)?.points ?? [];
        return [points[0], points[points.length - 1]];
      });
    expect([...dragged.keys()].sort()).toEqual([...held].sort());
    expect(ports(dragged)).toEqual(ports(drawn));
  });

  it('keep each other’s words off their lines', () => {
    const routes = routeAll(boxes, edges, undefined, names);
    const words = new Map(edges.map((e) => [e.id, e.label]));
    const placed = spreadLabels(routes, words, [...boxes.values(), ...names]);

    // The two that leave one box, which have room: «sí», in the gap another arrow runs down, has none.
    const struck = edges
      .filter((e) => e.from === 'api')
      .flatMap((e) => {
        const { x, y } = placed.get(e.id) as P;
        const half = wordsWidth(e.label) / 2;
        return edges
          .filter((o) => o.id !== e.id)
          .filter((o) =>
            runs(routes.get(o.id)?.points ?? []).some(
              ([p, q]) =>
                Math.max(p.x, q.x) > x - half &&
                Math.min(p.x, q.x) < x + half &&
                Math.max(p.y, q.y) > y - 8 &&
                Math.min(p.y, q.y) < y + 7,
            ),
          )
          .map((o) => `${e.label} on ${o.label}`);
      });
    expect(struck).toEqual([]);
  });
});

describe('a round with many new boxes', () => {
  it('puts none on another and moves none that was placed', () => {
    const held: Positions = { n0: { x: 40, y: 50 } };

    const at = arrange({ nodes, edges, zones }, held);

    const spots = nodes.map((n) => at[n.id] as { x: number; y: number });
    const stacked = spots.flatMap((a, i) =>
      spots.slice(i + 1).filter((b) => Math.abs(a.x - b.x) < BOX.w && Math.abs(a.y - b.y) < BOX.h),
    );
    expect(stacked).toHaveLength(0);
    expect(at.n0).toEqual({ x: 40, y: 50 });
  });
});

describe('a box just dropped on another', () => {
  it('stays where it was dropped, and the one under it makes way', () => {
    const two = [
      { id: 'a', label: 'A', mine: [] },
      { id: 'b', label: 'B', mine: [] },
    ];
    const held: Positions = { a: { x: 0, y: 0 }, b: { x: 20, y: 40 } };

    const at = arrange(
      { nodes: two, edges: [], zones: [] },
      held,
      1.8,
      new Set(['a', 'b']),
      new Set(['b']),
    );

    expect(at.b).toEqual({ x: 20, y: 40 });
    expect((at.a as { y: number }).y).toBeGreaterThanOrEqual(40 + BOX.h);
  });
});

describe('one rule for what the person placed and what Otea places', () => {
  const at = (id: string, zone?: string) => ({
    id,
    label: id,
    ...(zone ? { zone } : {}),
    mine: [],
  });
  const two = [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ];
  type Xy = { x: number; y: number };
  const frames = (nodes: ReturnType<typeof at>[], placed: Positions) => {
    const r = zoneRects(nodes, two, placed);
    return [r.get('a') as Rect, r.get('b') as Rect] as const;
  };
  const cross = (p: Rect, q: Rect) =>
    p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;

  it('moves nothing the person placed for a zone’s margin alone', () => {
    const nodes = [at('n', 'a'), at('m', 'b')];
    const held: Positions = { n: { x: 0, y: 0 }, m: { x: BOX.w + 20, y: 10 } };

    const placed = arrange({ nodes, edges: [], zones: two }, held, 1.8, new Set(['n', 'm']));

    expect(placed).toEqual(held);
  });

  it('never leaves one zone drawn over another when a box of Otea’s can give way', () => {
    const nodes = [at('n', 'a'), at('o', 'a'), at('m', 'b')];
    const held: Positions = { n: { x: 0, y: 0 }, o: { x: 0, y: 300 }, m: { x: 40, y: 150 } };

    const placed = arrange({ nodes, edges: [], zones: two }, held, 1.8, new Set(['n', 'o']));

    expect(placed.n).toEqual(held.n);
    expect(placed.o).toEqual(held.o);
    expect(cross(...frames(nodes, placed))).toBe(false);
  });

  it('leaves room for the words of the arrow under a box it pushes', () => {
    const nodes = [at('n'), at('m')];
    const edges = [{ id: 'e', from: 'n', to: 'm', label: 'allows', mine: [] }];
    const held: Positions = { n: { x: 0, y: 0 }, m: { x: 0, y: 20 } };

    const placed = arrange({ nodes, edges, zones: [] }, held, 1.8, new Set(['n']));

    expect((placed.m as Xy).y - BOX.h).toBeGreaterThanOrEqual(28);
  });

  it('stands the boxes nobody moved where they were before anything was saved', () => {
    const nodes = ['a', 'b', 'c', 'd', 'e'].map((id) => at(id));
    const edges = [
      { id: '1', from: 'a', to: 'b', mine: [] },
      { id: '2', from: 'b', to: 'c', mine: [] },
      { id: '3', from: 'c', to: 'd', mine: [] },
    ];
    const view = { nodes, edges, zones: [] };
    const first = arrange(view, {});
    const moves: Positions = {
      a: { x: 2000, y: 0 },
      b: { x: 2000, y: 200 },
      c: { x: 2000, y: 400 },
    };

    const reopened = arrange(view, moves, 1.8, new Set(['a', 'b', 'c']));

    expect(reopened.d).toEqual(first.d);
    expect(reopened.e).toEqual(first.e);
  });
});

// The whole of moving a box into another zone: where the person put it, whether that place hangs on
// a proposal still open, and what Otea places around it.
describe('a box moved into another zone', () => {
  const file = {
    format: 1 as const,
    zones: [
      { id: 'in', label: 'In' },
      { id: 'shop', label: 'Shop' },
      { id: 'out', label: 'Out' },
    ],
    nodes: [
      { id: 'call', label: 'Call', zone: 'in' },
      { id: 'check', label: 'Check', zone: 'shop' },
      { id: 'draw', label: 'Draw', zone: 'shop' },
      { id: 'pay', label: 'Pay', zone: 'out' },
      { id: 'send', label: 'Send', zone: 'out' },
      { id: 'copy', label: 'Copy', zone: 'out' },
    ],
    edges: [
      { id: 'a', from: 'call', to: 'check' },
      { id: 'b', from: 'check', to: 'draw', label: 'ok' },
      { id: 'c', from: 'draw', to: 'copy' },
      { id: 'd', from: 'copy', to: 'send' },
      { id: 'e', from: 'send', to: 'pay' },
    ],
  };
  const own = drawn(file, undefined, [], []);
  const asked = drawn(file, undefined, [], [{ op: 'move-zone', node: 'pay', zone: 'shop' }]);
  const untouched = arrange(own, {});
  const others = (at: Positions) => Object.entries(at).filter(([id]) => id !== 'pay');
  const apart = (view: typeof own, at: Positions) => {
    const rects = [...zoneRects(view.nodes, view.zones, at).values()];
    return rects.every((a, i) =>
      rects
        .slice(i + 1)
        .every((b) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h),
    );
  };
  // Dropped over the lower box of the shop, a little to the side.
  const at = untouched.draw as { x: number; y: number };
  const dropped = { x: at.x + 40, y: at.y + 30 };
  const pay = new Set(['pay']);
  const pending = arrange(asked, { ...untouched, pay: dropped }, 1.8, pay, pay);

  it('moves only what the dropped box lands on, and not the dropped one', () => {
    expect(pending.pay).toEqual(dropped);
    const moved = others(pending).filter(
      ([id, p]) => p.x !== untouched[id]?.x || p.y !== untouched[id]?.y,
    );
    expect(moved.map(([id]) => id)).toEqual(['draw']);
    expect(apart(asked, pending)).toBe(true);
  });

  it('reads the same once proposed and opened again, on a desk or a phone', () => {
    for (const phone of [false, true])
      expect(arrange(asked, { pay: dropped }, arrangementShape(phone, true), pay)).toEqual(pending);
  });

  it('stands in its own zone once the proposal is gone, the place notwithstanding', () => {
    for (const phone of [false, true]) {
      const shape = arrangementShape(phone, true);
      expect(arrange(own, { pay: dropped }, shape, pay)).toEqual(untouched);
    }
    expect(apart(own, untouched)).toBe(true);
  });

  it('is placed in the zone asked for, moving no other, when no place was given', () => {
    const placed = arrange(asked, {});
    expect(others(placed)).toEqual(others(untouched));
    const shop = zoneRects(asked.nodes, asked.zones, placed).get('shop') as Rect;
    const p = placed.pay as { x: number; y: number };
    expect(p.x >= shop.x && p.x < shop.x + shop.w && p.y >= shop.y && p.y < shop.y + shop.h).toBe(
      true,
    );
  });
});
