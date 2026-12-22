// What a person does to a diagram, each as one pure change of the document. Nothing here proposes:
// the change is the diagram.

import type { IconName } from '../../src/core/diagram-look.ts';
import type { ArrowLook, BoxLook } from '../../ui/src/diagram-live/looks.ts';
import {
  type Box,
  clean,
  type Diagram,
  idMaker,
  LIMITS,
  type Link,
  type Point,
  type Route,
} from '../format/diagram.ts';
import { extend, hop } from '../play/route.ts';

const whole = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });

export function move(doc: Diagram, moves: Record<string, Point>): Diagram {
  const positions = { ...doc.positions };
  for (const [id, p] of Object.entries(moves)) positions[id] = whole(p);
  return { ...doc, positions };
}

export function intoZone(doc: Diagram, box: string, zone: string, at: Point): Diagram {
  return move(
    { ...doc, nodes: doc.nodes.map((n) => (n.id === box ? { ...n, zone } : n)) },
    { [box]: at },
  );
}

export function addBox(doc: Diagram, at: Point, label: string): { doc: Diagram; id: string } {
  if (doc.nodes.length >= LIMITS.nodes) return { doc, id: '' };
  const id = idMaker([...doc.nodes, ...doc.zones].map((x) => x.id))(undefined, 'caja');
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
  return {
    ...doc,
    edges: doc.edges.map((e) => (e.id === edge ? { ...e, from: e.to, to: e.from } : e)),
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
  return {
    ...doc,
    positions,
    nodes: doc.nodes.filter((n) => !boxes.has(n.id)),
    edges: doc.edges.filter((e) => !edges.has(e.id) && !boxes.has(e.from) && !boxes.has(e.to)),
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
