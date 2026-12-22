// The diagram as this page keeps it and as its file holds it. No import of the app, the server or
// any state: only the closed lists of looks, which are the format's vocabulary. Every file is
// hostile: what is read is checked, cut to limits and rebuilt field by field, never trusted whole.

import {
  type BoxShape,
  HUES,
  type Hue,
  ICONS,
  type IconName,
  LINES,
  type Line,
  SHAPES,
} from '../../src/core/diagram-look.ts';

export const FORMAT = 'otea-diagram';
export const VERSION = 1;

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
};

export type Zone = { id: string; label: string; parent?: string; color?: Hue };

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
  title: string;
  nodes: Box[];
  edges: Link[];
  zones: Zone[];
  positions: Record<string, Point>;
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

export type Read = { ok: true; diagram: Diagram } | { ok: false; why: string };

const over = (v: unknown, max: number) => Array.isArray(v) && v.length > max;

// An object already parsed from JSON, as a diagram.
export function diagramOf(raw: unknown): Read {
  if (!isEntry(raw)) return { ok: false, why: 'El archivo no tiene un diagrama.' };
  // Otea's own agent files say `"format": 1`; they open as they are.
  const agent = raw.format === 1;
  if (!agent) {
    if (raw.format !== FORMAT) return { ok: false, why: 'El archivo no tiene un diagrama.' };
    if (typeof raw.version !== 'number' || raw.version < 1)
      return { ok: false, why: 'El archivo no dice de qué versión es.' };
    if (raw.version > VERSION)
      return {
        ok: false,
        why: 'Lo hizo una versión más nueva de esta página y no se puede abrir.',
      };
  }
  if (over(raw.nodes, LIMITS.nodes))
    return { ok: false, why: `Tiene más de ${LIMITS.nodes} cajas.` };
  if (over(raw.edges, LIMITS.edges))
    return { ok: false, why: `Tiene más de ${LIMITS.edges} flechas.` };
  if (over(raw.zones, LIMITS.zones))
    return { ok: false, why: `Tiene más de ${LIMITS.zones} zonas.` };

  const doc = emptyDiagram();
  doc.title = clean(raw.title, LIMITS.label);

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
    set(box, 'color', oneOf(n.color, HUE_OR_NONE));
    set(box, 'icon', oneOf(n.icon, ICON_OR_NONE));
    doc.nodes.push(box);
  }
  if (!doc.nodes.length) return { ok: false, why: 'El diagrama no tiene ninguna caja.' };

  const edgeId = idMaker();
  for (const e of list(raw.edges, LIMITS.edges)) {
    const from = nodeNames.get(clean(e.from, LIMITS.id));
    const to = nodeNames.get(clean(e.to, LIMITS.id));
    if (!from || !to) continue;
    const link: Link = { id: edgeId(clean(e.id, LIMITS.id) || undefined, 'f'), from, to };
    set(link, 'label', clean(e.label, LIMITS.label) || undefined);
    set(link, 'style', oneOf(e.style, ['sync', 'async', 'secret'] as const));
    set(link, 'color', oneOf(e.color, HUE_OR_NONE));
    set(link, 'line', oneOf(e.line, LINES));
    if (e.width === 'thick') link.width = 'thick';
    if (e.headless === true || e.arrow === 'none') link.headless = true;
    doc.edges.push(link);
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

  if (isEntry(raw.style)) {
    for (const key of ['colour', 'kinds', 'icons'] as const)
      if (typeof raw.style[key] === 'boolean') doc.style[key] = raw.style[key] as boolean;
  }

  const routeId = idMaker();
  for (const r of list(raw.routes, LIMITS.routes)) {
    const route: Route = {
      id: routeId(clean(r.id, LIMITS.id) || undefined, 'r'),
      name: clean(r.name, LIMITS.label) || 'Recorrido',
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
  if (text.length > LIMITS.bytes) return { ok: false, why: 'El archivo es demasiado grande.' };
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, why: 'El archivo no se puede leer: no es JSON válido.' };
  }
  return diagramOf(raw);
}

// The file: everything, with its version, so that a later page opens it.
export function writeDiagram(doc: Diagram, space = 2): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, ...doc }, null, space);
}
