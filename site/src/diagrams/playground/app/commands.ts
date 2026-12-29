// What a person does to a diagram, each as one pure change of the document. Nothing here proposes:
// the change is the diagram.

import type { Hand } from '../../../../../src/core/diagram-hand.ts';
import type { IconName } from '../../../../../src/core/diagram-look.ts';
import { carried } from '../../../../../ui/src/diagram-live/hand.ts';
import type { ArrowLook, BoxLook } from '../../../../../ui/src/diagram-live/looks.ts';
import {
  type Box,
  clean,
  type Diagram,
  framesLeft,
  idMaker,
  LIMITS,
  type Link,
  type Point,
  type Route,
} from '../format/diagram.ts';
import { extend, hop } from '../play/route.ts';
import { say } from '../seams/lang.ts';

const whole = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });

// An arrow shaped by hand whose two boxes go the same way goes along with them whole.
export function move(doc: Diagram, moves: Record<string, Point>): Diagram {
  const positions = { ...doc.positions };
  for (const [id, p] of Object.entries(moves)) positions[id] = whole(p);
  const gone = carried(doc.edges, new Map(Object.entries(doc.paths)), (id) => {
    const from = doc.positions[id];
    const to = positions[id];
    return from && to ? { x: to.x - from.x, y: to.y - from.y } : undefined;
  });
  return { ...doc, positions, paths: { ...doc.paths, ...Object.fromEntries(gone) } };
}

// The same shape walked the other way, for an arrow turned around.
const reversed = ({ path, label }: Hand): Hand => ({
  ...(path ? { path: { from: path.to, to: path.from, via: [...path.via].reverse() } } : {}),
  ...(label === undefined ? {} : { label: 1 - label }),
});

const only = (paths: Diagram['paths'], edge: string): Diagram['paths'] => {
  const { [edge]: _, ...rest } = paths;
  return rest;
};

// What a person sets on an arrow by hand: its path, where its words sit, or neither.
export function setPath(doc: Diagram, edge: string, hand: Hand | undefined): Diagram {
  const kept: Hand = {
    ...(hand?.path ? { path: hand.path } : {}),
    // As the file keeps it.
    ...(hand?.label === undefined ? {} : { label: Math.round(hand.label * 100) / 100 }),
  };
  const rest = only(doc.paths, edge);
  const nothing = !kept.path && kept.label === undefined;
  return { ...doc, paths: nothing ? rest : { ...rest, [edge]: kept } };
}

// An arrow's end taken to another box. Its path was for the other box and goes; its words stay.
export function reconnect(
  doc: Diagram,
  edge: string,
  end: 'from' | 'to',
  box: string,
): { doc: Diagram; why?: string } {
  const now = doc.edges.find((e) => e.id === edge);
  if (!now || now[end] === box) return { doc };
  const next = { ...now, [end]: box };
  if (next.from === next.to)
    return {
      doc,
      why: say(
        'Una flecha no puede empezar y terminar en la misma caja.',
        'An arrow cannot start and end in the same box.',
      ),
    };
  if (doc.edges.some((e) => e.id !== edge && e.from === next.from && e.to === next.to))
    return {
      doc,
      why: say('Esas dos cajas ya están unidas así.', 'Those two boxes are already joined so.'),
    };
  const label = doc.paths[edge]?.label;
  return {
    doc: setPath(
      { ...doc, edges: doc.edges.map((e) => (e.id === edge ? next : e)) },
      edge,
      label === undefined ? undefined : { label },
    ),
  };
}

export function intoZone(doc: Diagram, box: string, zone: string, at: Point): Diagram {
  return move(
    { ...doc, nodes: doc.nodes.map((n) => (n.id === box ? { ...n, zone } : n)) },
    { [box]: at },
  );
}

export function addBox(doc: Diagram, at: Point, label: string): { doc: Diagram; id: string } {
  if (doc.nodes.length >= LIMITS.nodes) return { doc, id: '' };
  const id = idMaker([...doc.nodes, ...doc.zones].map((x) => x.id))(undefined, say('caja', 'box'));
  return {
    id,
    doc: {
      ...doc,
      nodes: [...doc.nodes, { id, label }],
      positions: { ...doc.positions, [id]: whole(at) },
    },
  };
}

export function connect(doc: Diagram, from: string, to: string): Diagram {
  if (from === to || doc.edges.length >= LIMITS.edges) return doc;
  if (doc.edges.some((e) => e.from === from && e.to === to)) return doc;
  const id = idMaker(doc.edges.map((e) => e.id))(undefined, 'f');
  return { ...doc, edges: [...doc.edges, { id, from, to }] };
}

export function rename(doc: Diagram, box: string, label: string): Diagram {
  const said = clean(label, LIMITS.label);
  if (!said) return doc;
  return { ...doc, nodes: doc.nodes.map((n) => (n.id === box ? { ...n, label: said } : n)) };
}

export function relabel(doc: Diagram, edge: string, label: string): Diagram {
  const said = clean(label, LIMITS.label);
  return {
    ...doc,
    edges: doc.edges.map((e) => {
      if (e.id !== edge) return e;
      const { label: _, ...rest } = e;
      return said ? { ...rest, label: said } : rest;
    }),
  };
}

export function setKind(doc: Diagram, box: string, kind: string): Diagram {
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (n.id !== box) return n;
      const { kind: _, ...rest } = n;
      return kind ? { ...rest, kind } : rest;
    }),
  };
}

export function reverse(doc: Diagram, edge: string): Diagram {
  const hand = doc.paths[edge];
  return {
    ...doc,
    edges: doc.edges.map((e) => (e.id === edge ? { ...e, from: e.to, to: e.from } : e)),
    ...(hand ? { paths: { ...doc.paths, [edge]: reversed(hand) } } : {}),
  };
}

// The boxes and arrows chosen go, and with a box the arrows that touched it and its steps.
export function remove(
  doc: Diagram,
  boxes: ReadonlySet<string>,
  edges: ReadonlySet<string>,
): Diagram {
  const positions = Object.fromEntries(
    Object.entries(doc.positions).filter(([id]) => !boxes.has(id)),
  );
  const left = doc.edges.filter((e) => !edges.has(e.id) && !boxes.has(e.from) && !boxes.has(e.to));
  const paths = Object.fromEntries(
    left.flatMap((e) => (doc.paths[e.id] ? [[e.id, doc.paths[e.id] as Hand]] : [])),
  );
  const { frames: had, ...rest } = doc;
  const frames = framesLeft(had, doc.edges, left);
  return {
    ...rest,
    ...(frames ? { frames } : {}),
    positions,
    paths,
    nodes: doc.nodes.filter((n) => !boxes.has(n.id)),
    edges: left,
    routes: doc.routes.map((r) => ({ ...r, steps: r.steps.filter((s) => !boxes.has(s.box)) })),
  };
}

type Change<T> = { [K in keyof T]?: T[K] | undefined };

function lookOn<T extends Box | Link>(item: T, change: Record<string, unknown>): T {
  const next = { ...item } as Record<string, unknown>;
  for (const [key, value] of Object.entries(change)) {
    // A thin line is what an arrow is with nothing said.
    if (value === undefined || value === 'thin') delete next[key];
    else next[key] = value;
  }
  return next as T;
}

export function lookBoxes(
  doc: Diagram,
  ids: ReadonlySet<string>,
  change: Change<BoxLook>,
): Diagram {
  return { ...doc, nodes: doc.nodes.map((n) => (ids.has(n.id) ? lookOn(n, change) : n)) };
}

export function lookArrows(
  doc: Diagram,
  ids: ReadonlySet<string>,
  change: Change<ArrowLook>,
): Diagram {
  return { ...doc, edges: doc.edges.map((e) => (ids.has(e.id) ? lookOn(e, change) : e)) };
}

// Back to what the style and the kind give.
export function plain(doc: Diagram, boxes: ReadonlySet<string>, edges: ReadonlySet<string>) {
  return lookArrows(
    lookBoxes(doc, boxes, { shape: undefined, color: undefined, icon: undefined }),
    edges,
    { color: undefined, line: undefined, width: undefined },
  );
}

// ---- routes ----

const inRoutes = (doc: Diagram, id: string, change: (r: Route) => Route): Diagram => ({
  ...doc,
  routes: doc.routes.map((r) => (r.id === id ? change(r) : r)),
});

export function addRoute(doc: Diagram, name: string, icon: IconName): { doc: Diagram; id: string } {
  if (doc.routes.length >= LIMITS.routes) return { doc, id: '' };
  const id = idMaker(doc.routes.map((r) => r.id))(undefined, 'r');
  return {
    id,
    doc: { ...doc, routes: [...doc.routes, { id, name, icon, mode: 'icon', steps: [] }] },
  };
}

export const changeRoute = (
  doc: Diagram,
  id: string,
  change: Partial<Pick<Route, 'name' | 'icon' | 'mode'>>,
): Diagram => inRoutes(doc, id, (r) => ({ ...r, ...change }));

export const removeRoute = (doc: Diagram, id: string): Diagram => ({
  ...doc,
  routes: doc.routes.filter((r) => r.id !== id),
});

export type Stepped = { doc: Diagram; said: 'ok' | 'between' | 'apart'; between: number };

// The next box of a route: joined boxes follow at once, others by the shortest way.
export function addStep(doc: Diagram, id: string, box: string): Stepped {
  const route = doc.routes.find((r) => r.id === id);
  if (!route) return { doc, said: 'ok', between: 0 };
  const added = extend(
    doc.edges,
    route.steps.map((s) => s.box),
    box,
  );
  if (!added.ok) return { doc, said: 'apart', between: 0 };
  const steps = [
    ...route.steps,
    ...added.steps.slice(route.steps.length).map((b) => ({ box: b })),
  ].slice(0, LIMITS.steps);
  return {
    doc: inRoutes(doc, id, (r) => ({ ...r, steps })),
    said: added.between ? 'between' : 'ok',
    between: added.between,
  };
}

export const removeStep = (doc: Diagram, id: string, at: number): Diagram =>
  inRoutes(doc, id, (r) => ({ ...r, steps: r.steps.filter((_, i) => i !== at) }));

export const setStepText = (doc: Diagram, id: string, at: number, text: string): Diagram =>
  inRoutes(doc, id, (r) => ({
    ...r,
    steps: r.steps.map((s, i) => {
      if (i !== at) return s;
      // Kept as typed, its spaces too; the file and the exports clean it.
      const said = text.slice(0, LIMITS.words);
      return said ? { box: s.box, text: said } : { box: s.box };
    }),
  }));

// The steps that no arrow joins to the one before: the diagram changed under the route.
export const apartSteps = (doc: Diagram, route: Route): Set<number> =>
  new Set(
    route.steps.flatMap((s, i) => {
      const before = route.steps[i - 1];
      return before && before.box !== s.box && !hop(doc.edges, before.box, s.box) ? [i] : [];
    }),
  );
