import { describe, expect, it } from 'vitest';
import { arrange, BOX, type Positions, zoneRects } from './layout.ts';
import { routeAll, spreadLabels } from './route.ts';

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
