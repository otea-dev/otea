// The diagram as this page keeps it and as its file holds it. No import of the app, the server or
// any state: only the closed lists of looks, the shape of a path and the forms a diagram takes,
// which are the format's vocabulary. Every file is hostile: what is read is checked, cut to limits
// and rebuilt field by field, never trusted whole.

import { type Frame, framesOf, type OtherView } from '../../../../../src/core/diagram-forms.ts';
import { type Hand, MAX_VIA, type Port } from '../../../../../src/core/diagram-hand.ts';
import {
  type BoxShape,
  HUES,
  type Hue,
  ICONS,
  type IconName,
  LINES,
  type Line,
  SHAPES,
} from '../../../../../src/core/diagram-look.ts';
import { say } from '../seams/lang.ts';

export const FORMAT = 'otea-diagram';
// 2 adds `paths`: arrows shaped by hand. A file of version 1 opens as it is.
export const VERSION = 2;
// How far past the outermost box a stretch shaped by hand may run.
const AWAY = 20_000;

export const LIMITS = {
  // A file's text; a picture that carries one may weigh more (IMAGE_BYTES).
  bytes: 512 * 1024,
  nodes: 200,
  edges: 400,
  zones: 50,
  routes: 20,
  steps: 200,
  label: 120,
  words: 200,
  id: 64,
  // What a box says of itself for whoever reads the file: kept, not drawn.
  description: 1000,
  files: 20,
  path: 300,
} as const;
export const IMAGE_BYTES = 8 * 1024 * 1024;

export type Box = {
  id: string;
  label: string;
  kind?: string;
  zone?: string;
  status?: string;
  shape?: BoxShape;
  // 'none' takes away what the kind would give.
  color?: Hue | 'none';
  icon?: IconName | 'none';
  description?: string;
  files?: string[];
  // Its date in a timeline, and its row in a comparison.
  when?: string;
  row?: string;
  // The id it came with, when this page could not take that one.
  said?: string;
};

export type Link = {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: 'sync' | 'async' | 'secret';
  color?: Hue | 'none';
  line?: Line;
  width?: 'thick';
  headless?: true;
  said?: string;
};

export type Zone = { id: string; label: string; parent?: string; color?: Hue; said?: string };

export type Style = { colour: boolean; kinds: boolean; icons: boolean };

export type Step = { box: string; text?: string };
export type Route = {
  id: string;
  name: string;
  icon: IconName;
  mode: 'icon' | 'pulse';
  steps: Step[];
};

export type Point = { x: number; y: number };

export type Diagram = {
  // A sequence, a timeline or a comparison, where the order of the boxes and arrows places them
  // (none: a flow), and the frames of a sequence.
  view?: OtherView;
  frames?: Frame[];
  title: string;
  nodes: Box[];
  edges: Link[];
  zones: Zone[];
  positions: Record<string, Point>;
  // Arrows shaped by hand, by arrow id. Layout, like the positions.
  paths: Record<string, Hand>;
  style: Style;
  routes: Route[];
};

export const DEFAULT_STYLE: Style = { colour: true, kinds: true, icons: true };

export const emptyDiagram = (): Diagram => ({
  title: '',
  nodes: [],
  edges: [],
  zones: [],
  positions: {},
  paths: {},
  style: { ...DEFAULT_STYLE },
  routes: [],
});

// Words Mermaid keeps for itself, and names every object already has.
const TAKEN = new Set([
  'end',
  'graph',
  'flowchart',
  'subgraph',
  'style',
  'linkStyle',
  'classDef',
  'class',
  'click',
  'direction',
  'default',
  'call',
  'href',
  'interpolate',
  ...Object.getOwnPropertyNames(Object.prototype),
]);

export const validId = (id: string): boolean =>
  /^[A-Za-z0-9_]{1,64}$/.test(id) && !TAKEN.has(id) && !/^(?:end|class|style)$/i.test(id);

// One line of plain text: no control character, no newline, no direction override.
export function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .slice(0, max * 4)
    .replace(/[\p{Cc}\u200b\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// Ids as this page and Mermaid both take them: what does not fit is renamed, one name each.
export function idMaker(taken: Iterable<string> = []): (wanted: unknown, stem: string) => string {
  const used = new Set(taken);
  return (wanted, stem) => {
    let base = String(wanted ?? '')
      .replace(/[^A-Za-z0-9_]/g, '_')
      .slice(0, LIMITS.id - 4);
    if (!base) base = stem;
    if (!validId(base)) base = `${base}_1`;
    let id = base;
    for (let n = 2; used.has(id) || !validId(id); n++) id = `${base}_${n}`;
    used.add(id);
    return id;
  };
}

type Entry = Record<string, unknown>;
const isEntry = (v: unknown): v is Entry =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown, max: number): Entry[] =>
  Array.isArray(v) ? v.slice(0, max).filter(isEntry) : [];
const oneOf = <T extends string>(v: unknown, from: readonly T[]): T | undefined =>
  typeof v === 'string' && (from as readonly string[]).includes(v) ? (v as T) : undefined;
const HUE_OR_NONE = [...HUES, 'none'] as const;
const ICON_OR_NONE = [...ICONS, 'none'] as const;

const set = <T extends object, K extends keyof T>(to: T, key: K, value: T[K] | undefined) => {
  if (value !== undefined && value !== '') to[key] = value;
};

export const finite = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.round(Math.max(-100000, Math.min(100000, v)))
    : undefined;

const SIDES = ['l', 'r', 't', 'b'] as const;

// A number as a path keeps it, to the hundredth, when it is one and within `most` of `near`.
const decimal = (v: unknown, near: number, most: number): number | undefined =>
  typeof v === 'number' && Math.abs(v - near) <= most ? Math.round(v * 100) / 100 : undefined;

function portOf(v: unknown): Port | undefined {
  if (!isEntry(v)) return undefined;
  const side = oneOf(v.side, SIDES);
  const at = decimal(v.at, 0, 1000);
  return side && at !== undefined ? { side, at } : undefined;
}

// A hand on an arrow, or what of it makes sense. A path with one point that does not is left out
// whole: its arrow is drawn on its own again. `span` is where the boxes stand.
function handOf(v: unknown, span: Record<'x' | 'y', [number, number]>): Hand | undefined {
  if (!isEntry(v)) return undefined;
  const hand: Hand = {};
  const label = decimal(v.label, 0.5, 0.5);
  if (label !== undefined) hand.label = label;
  const path = v.path;
  if (isEntry(path) && Array.isArray(path.via) && path.via.length <= MAX_VIA) {
    const from = portOf(path.from);
    const to = portOf(path.to);
    const level = (side: string) => side === 'l' || side === 'r';
    if (from && to && path.via.length % 2 === (level(from.side) === level(to.side) ? 1 : 0)) {
      // Each stretch is an x or a y in turn, starting with the axis the arrow leaves by.
      const via = path.via.map((value, i) => {
        const [lo, hi] = span[level(from.side) === !(i % 2) ? 'x' : 'y'];
        return decimal(value, (lo + hi) / 2, (hi - lo) / 2 + AWAY);
      });
      if (via.every((value) => value !== undefined)) hand.path = { from, to, via: via as number[] };
    }
  }
  return hand.path || hand.label !== undefined ? hand : undefined;
}

// The frames of a sequence after its arrows changed: each stands round what is left of it, a way
// with no message left goes (the first one's place is taken by the next, under its name), and a
// frame round nothing goes. So the file never names an arrow that is not there.
export function framesLeft(
  frames: readonly Frame[] | undefined,
  before: readonly Link[],
  after: readonly Link[],
): Frame[] | undefined {
  const was = before.map((e) => e.id);
  const now = new Map(after.map((e, i) => [e.id, i]));
  const inOrder = (a: string, b: string) => (now.get(a) as number) - (now.get(b) as number);
  const kept: Frame[] = [];
  for (const frame of frames ?? []) {
    const starts = [frame.from, ...(frame.branches ?? []).map((b) => b.from)].map((id) =>
      was.indexOf(id),
    );
    starts.push(was.indexOf(frame.to) + 1);
    const ways = starts.slice(0, -1).flatMap((start, i) => {
      const left = was.slice(start, starts[i + 1]).filter((id) => now.has(id));
      const label = i ? frame.branches?.[i - 1]?.label : frame.label;
      return left.length ? [{ left: left.sort(inOrder), ...(label ? { label } : {}) }] : [];
    });
    const [first, ...rest] = ways;
    if (!first) continue;
    const all = ways.flatMap((w) => w.left).sort(inOrder);
    const { label: _, branches: __, ...same } = frame;
    const next: Frame = {
      ...same,
      ...(first.label ? { label: first.label } : {}),
      from: all[0] as string,
      to: all.at(-1) as string,
      ...(rest.length
        ? {
            branches: rest.map(({ left, label }) => ({
              from: left[0] as string,
              ...(label ? { label } : {}),
            })),
          }
        : {}),
    };
    // Messages put in another order may leave one the format does not take: it goes.
    try {
      framesOf(
        { frames: [...kept, next] },
        after.map(({ id, from, to }) => ({ id, from, to })),
      );
      kept.push(next);
    } catch {}
  }
  return kept.length ? kept : undefined;
}

export type Read = { ok: true; diagram: Diagram } | { ok: false; why: string };

const over = (v: unknown, max: number) => Array.isArray(v) && v.length > max;

// An object already parsed from JSON, as a diagram.
export function diagramOf(raw: unknown): Read {
  const nothing = () => say('El archivo no tiene un diagrama.', 'The file holds no diagram.');
  if (!isEntry(raw)) return { ok: false, why: nothing() };
  // Otea's own format says `"format": 1`: agents write it and so does «Archivo completo».
  const agent = raw.format === 1;
  if (!agent) {
    if (raw.format !== FORMAT) return { ok: false, why: nothing() };
    if (typeof raw.version !== 'number' || raw.version < 1)
      return {
        ok: false,
        why: say(
          'El archivo no dice de qué versión es.',
          'The file does not say what version it is.',
        ),
      };
    if (raw.version > VERSION)
      return {
        ok: false,
        why: say(
          'Lo hizo una versión más nueva de esta página y no se puede abrir.',
          'A newer version of this page made it and it cannot be opened.',
        ),
      };
  }
  const many = (max: number, es: string, en: string): Read => ({
    ok: false,
    why: say(`Tiene más de ${max} ${es}.`, `It has more than ${max} ${en}.`),
  });
  if (over(raw.nodes, LIMITS.nodes)) return many(LIMITS.nodes, 'cajas', 'boxes');
  if (over(raw.edges, LIMITS.edges)) return many(LIMITS.edges, 'flechas', 'arrows');
  if (over(raw.zones, LIMITS.zones)) return many(LIMITS.zones, 'zonas', 'zones');

  // The id a thing came with: the one an Otea file names it by, or the one kept from such a file.
  const cameAs = (entry: Entry, id: string): string | undefined => {
    const said = clean(agent ? entry.id : entry.said, LIMITS.id);
    return said !== id && /^[\p{L}\p{N}_.:#>-]+$/u.test(said) ? said : undefined;
  };
  // What Otea's format has no name for, said beside: see `writeShared`.
  const without = (entry: Entry, key: string): 'none' | undefined =>
    Array.isArray(entry.without) && entry.without.includes(key) ? 'none' : undefined;

  const doc = emptyDiagram();
  doc.title = clean(raw.title, LIMITS.label);
  const view = oneOf(raw.view, ['sequence', 'timeline', 'compare'] as const);
  if (view) doc.view = view;

  const zoneId = idMaker();
  const zoneNames = new Map<string, string>();
  for (const z of list(raw.zones, LIMITS.zones)) {
    const said = clean(z.id, LIMITS.id);
    if (!said || zoneNames.has(said)) continue;
    const id = zoneId(said, 'zona');
    zoneNames.set(said, id);
    const zone: Zone = { id, label: clean(z.label, LIMITS.label) || said };
    set(zone, 'color', oneOf(z.color, HUES));
    set(zone, 'parent', clean(z.parent, LIMITS.id) || undefined);
    set(zone, 'said', cameAs(z, id));
    doc.zones.push(zone);
  }
  // Parents by their new names; a circle or a stranger is left out.
  for (const z of doc.zones) {
    const parent = z.parent === undefined ? undefined : zoneNames.get(z.parent);
    if (parent && parent !== z.id) z.parent = parent;
    else delete z.parent;
  }
  for (const z of doc.zones) {
    const seen = new Set([z.id]);
    for (let at = z.parent; at; at = doc.zones.find((q) => q.id === at)?.parent) {
      if (seen.has(at)) {
        delete z.parent;
        break;
      }
      seen.add(at);
    }
  }

  const nodeId = idMaker(zoneNames.values());
  const nodeNames = new Map<string, string>();
  for (const n of list(raw.nodes, LIMITS.nodes)) {
    const said = clean(n.id, LIMITS.id);
    if (!said || nodeNames.has(said)) continue;
    const id = nodeId(said, 'caja');
    nodeNames.set(said, id);
    const box: Box = { id, label: clean(n.label, LIMITS.label) || said };
    set(box, 'kind', clean(n.kind, 40) || undefined);
    set(box, 'status', clean(n.status, 40) || undefined);
    set(box, 'zone', zoneNames.get(clean(n.zone, LIMITS.id)));
    set(box, 'shape', oneOf(n.shape, SHAPES));
    set(box, 'color', oneOf(n.color, HUE_OR_NONE) ?? without(n, 'color'));
    set(box, 'icon', oneOf(n.icon, ICON_OR_NONE) ?? without(n, 'icon'));
    set(box, 'description', clean(n.description, LIMITS.description) || undefined);
    const paths = Array.isArray(n.files)
      ? n.files
          .slice(0, LIMITS.files)
          .map((f) => clean(f, LIMITS.path))
          .filter(Boolean)
      : [];
    if (paths.length) box.files = paths;
    set(box, 'when', clean(n.when, 40) || undefined);
    set(box, 'row', clean(n.row, LIMITS.label) || undefined);
    set(box, 'said', cameAs(n, id));
    doc.nodes.push(box);
  }
  if (!doc.nodes.length)
    return {
      ok: false,
      why: say('El diagrama no tiene ninguna caja.', 'The diagram has no box.'),
    };

  const edgeId = idMaker();
  const edgeNames = new Map<string, Link>();
  for (const e of list(raw.edges, LIMITS.edges)) {
    const from = nodeNames.get(clean(e.from, LIMITS.id));
    const to = nodeNames.get(clean(e.to, LIMITS.id));
    if (!from || !to) continue;
    const said = clean(e.id, LIMITS.id);
    const link: Link = { id: edgeId(said || undefined, 'f'), from, to };
    if (said && !edgeNames.has(said)) edgeNames.set(said, link);
    set(link, 'label', clean(e.label, LIMITS.label) || undefined);
    set(link, 'style', oneOf(e.style, ['sync', 'async', 'secret'] as const));
    set(link, 'color', oneOf(e.color, HUE_OR_NONE) ?? without(e, 'color'));
    set(link, 'line', oneOf(e.line, LINES));
    if (e.width === 'thick') link.width = 'thick';
    if (e.headless === true || e.arrow === 'none') link.headless = true;
    set(link, 'said', cameAs(e, link.id));
    doc.edges.push(link);
  }

  // The frames name arrows by the ids they came with. Ones the format does not take are left out.
  const arrowNamed = (said: unknown) => edgeNames.get(clean(said, LIMITS.id))?.id ?? said;
  if (raw.frames !== undefined) {
    const named = list(raw.frames, LIMITS.edges).map((f) => ({
      ...f,
      from: arrowNamed(f.from),
      to: arrowNamed(f.to),
      ...(Array.isArray(f.branches)
        ? {
            branches: list(f.branches, LIMITS.edges).map((b) => ({
              ...b,
              from: arrowNamed(b.from),
            })),
          }
        : {}),
    }));
    try {
      const frames = framesOf(
        { frames: named },
        doc.edges.map(({ id, from, to }) => ({ id, from, to })),
      );
      if (frames) doc.frames = frames;
    } catch {}
  }

  if (isEntry(raw.positions)) {
    for (const [said, id] of nodeNames) {
      if (!Object.hasOwn(raw.positions, said)) continue;
      const p = raw.positions[said];
      if (!isEntry(p)) continue;
      const x = finite(p.x);
      const y = finite(p.y);
      if (x !== undefined && y !== undefined) doc.positions[id] = { x, y };
    }
  }

  const places = Object.values(doc.positions);
  if (isEntry(raw.paths) && places.length) {
    const xs = places.map((p) => p.x);
    const ys = places.map((p) => p.y);
    const span = {
      x: [Math.min(...xs), Math.max(...xs)] as [number, number],
      y: [Math.min(...ys), Math.max(...ys)] as [number, number],
    };
    for (const [said, link] of edgeNames) {
      // Without both its boxes placed, a path says nothing.
      if (!Object.hasOwn(raw.paths, said) || !doc.positions[link.from] || !doc.positions[link.to])
        continue;
      const hand = handOf(raw.paths[said], span);
      if (hand) doc.paths[link.id] = hand;
    }
  }

  if (isEntry(raw.style)) {
    for (const key of ['colour', 'kinds', 'icons'] as const)
      if (typeof raw.style[key] === 'boolean') doc.style[key] = raw.style[key] as boolean;
  }

  const routeId = idMaker();
  for (const r of list(raw.routes, LIMITS.routes)) {
    const route: Route = {
      id: routeId(clean(r.id, LIMITS.id) || undefined, 'r'),
      name: clean(r.name, LIMITS.label) || say('Recorrido', 'Walkthrough'),
      icon: oneOf(r.icon, ICONS) ?? 'package',
      mode: r.mode === 'pulse' ? 'pulse' : 'icon',
      steps: [],
    };
    for (const s of list(r.steps, LIMITS.steps)) {
      const box = nodeNames.get(clean(s.box, LIMITS.id));
      if (!box) continue;
      const step: Step = { box };
      set(step, 'text', clean(s.text, LIMITS.words) || undefined);
      route.steps.push(step);
    }
    doc.routes.push(route);
  }
  return { ok: true, diagram: doc };
}

export function readDiagram(text: string): Read {
  if (text.length > LIMITS.bytes)
    return {
      ok: false,
      why: say('El archivo es demasiado grande.', 'The file is too large.'),
    };
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return {
      ok: false,
      why: say(
        'El archivo no se puede leer: no es JSON válido.',
        'The file cannot be read: it is not valid JSON.',
      ),
    };
  }
  return diagramOf(raw);
}

// The page's own form of a diagram, with its version: what the browser and the pictures keep.
export function writeDiagram(doc: Diagram, space = 2): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, ...doc }, null, space);
}

// The id each thing goes out under: the one it came with, or its own; a newer thing that took the
// name of an older one gives way.
function namesOf(list: readonly { id: string; said?: string }[]): (id: string) => string {
  const used = new Set<string>();
  const names = new Map<string, string>();
  for (const x of list)
    if (x.said && !used.has(x.said)) {
      used.add(x.said);
      names.set(x.id, x.said);
    }
  for (const x of list) {
    if (names.has(x.id)) continue;
    let out = x.id;
    for (let n = 2; used.has(out); n++) out = `${x.id}_${n}`;
    used.add(out);
    names.set(x.id, out);
  }
  return (id) => names.get(id) ?? id;
}

const byName = <T>(record: Record<string, T>, name: (id: string) => string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).map(([id, value]) => [name(id), value]));

// 'none' is no name Otea has: the look is left out, and said beside under `without`.
function plainly<T extends { said?: string; color?: string; icon?: string }>(item: T) {
  const { said: _, color, icon, ...rest } = item;
  const gone = [...(color === 'none' ? ['color'] : []), ...(icon === 'none' ? ['icon'] : [])];
  return {
    ...rest,
    ...(color && color !== 'none' ? { color } : {}),
    ...(icon && icon !== 'none' ? { icon } : {}),
    ...(gone.length ? { without: gone } : {}),
  };
}

// The file handed to somebody else: Otea's format 1 (`*.diagram.json`), which agents and Otea
// read. What that format has no field for (places, shapes of arrows, walkthroughs, the style)
// goes beside, under names Otea leaves alone and this page reads back.
export function writeShared(doc: Diagram, space = 2): string {
  const zone = namesOf(doc.zones);
  const box = namesOf(doc.nodes);
  const arrow = namesOf(doc.edges);
  const restyled = (['colour', 'kinds', 'icons'] as const).some(
    (key) => doc.style[key] !== DEFAULT_STYLE[key],
  );
  return JSON.stringify(
    {
      format: 1,
      ...(doc.title ? { title: doc.title } : {}),
      ...(doc.view ? { view: doc.view } : {}),
      ...(doc.frames
        ? {
            frames: doc.frames.map((f) => ({
              ...f,
              from: arrow(f.from),
              to: arrow(f.to),
              ...(f.branches
                ? { branches: f.branches.map((b) => ({ ...b, from: arrow(b.from) })) }
                : {}),
            })),
          }
        : {}),
      zones: doc.zones.map(({ said: _, ...z }) => ({
        ...z,
        id: zone(z.id),
        ...(z.parent ? { parent: zone(z.parent) } : {}),
      })),
      nodes: doc.nodes.map((n) => ({
        ...plainly(n),
        id: box(n.id),
        ...(n.zone ? { zone: zone(n.zone) } : {}),
      })),
      edges: doc.edges.map((e) => ({
        ...plainly(e),
        id: arrow(e.id),
        from: box(e.from),
        to: box(e.to),
      })),
      positions: byName(doc.positions, box),
      ...(Object.keys(doc.paths).length ? { paths: byName(doc.paths, arrow) } : {}),
      ...(restyled ? { style: doc.style } : {}),
      ...(doc.routes.length
        ? {
            routes: doc.routes.map((r) => ({
              ...r,
              steps: r.steps.map((s) => ({ ...s, box: box(s.box) })),
            })),
          }
        : {}),
    },
    null,
    space,
  );
}
