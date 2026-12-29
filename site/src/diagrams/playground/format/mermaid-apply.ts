// Mermaid into the drawing: a text opened or pasted, and a text being written beside the drawing.
// While it is written only what changed in the text changes the drawing, so what Mermaid cannot say
// (positions, icons, routes, a finer shape) stays with its box.

import { say } from '../seams/lang.ts';
import {
  type Box,
  clean,
  type Diagram,
  diagramOf,
  FORMAT,
  finite,
  framesLeft,
  idMaker,
  type Link,
  VERSION,
  validId,
} from './diagram.ts';
import { META, type Problem, readMermaid, type TextNode } from './mermaid-read.ts';
import {
  bracketOf,
  type Dress,
  kindOfLink,
  matchEdges,
  SHAPE_OF,
  stripMeta,
} from './mermaid-write.ts';

export type Applied = { ok: true; diagram: Diagram } | { ok: false; problems: Problem[] };

type Entry = Record<string, unknown>;

// What the `%% otea` comments say, as the parts of a diagram file. Lines that do not read are
// passed over: they are only comments.
function metaOf(text: string) {
  const nodes = new Map<string, Entry>();
  const positions: Entry = Object.create(null) as Entry;
  const edges = new Map<string, Entry>();
  const paths = new Map<string, Entry>();
  const zones = new Map<string, Entry>();
  const routes = new Map<string, Entry & { steps: Entry[] }>();
  let title: string | undefined;
  let style: Entry | undefined;
  const lines = text.split('\n').filter((l) => META.test(l));
  for (const line of lines.slice(0, 2000)) {
    const found = /^\s*%%\s*otea\.([a-z]+)\s+(\[.*\])\s*$/.exec(line);
    if (!found) continue;
    let value: unknown;
    try {
      value = JSON.parse(found[2] as string);
    } catch {
      continue;
    }
    if (!Array.isArray(value)) continue;
    const [first, ...rest] = value as unknown[];
    const id = typeof first === 'string' ? first : '';
    const fields = (list: unknown[]) =>
      Object.fromEntries(
        list.filter(
          (p): p is [string, unknown] =>
            Array.isArray(p) && typeof p[0] === 'string' && p[0] !== '__proto__',
        ),
      );
    if (found[1] === 'title') title = id;
    else if (found[1] === 'pos') positions[id] = { x: finite(rest[0]), y: finite(rest[1]) };
    else if (found[1] === 'box') nodes.set(id, fields(rest));
    else if (found[1] === 'edge') edges.set(`${id}>${rest[0]}#${rest[1]}`, fields(rest.slice(2)));
    else if (found[1] === 'path') paths.set(`${id}>${rest[0]}#${rest[1]}`, fields(rest.slice(2)));
    else if (found[1] === 'zone') zones.set(id, fields(rest));
    else if (found[1] === 'style') style = { colour: value[0], kinds: value[1], icons: value[2] };
    else if (found[1] === 'route')
      routes.set(id, { id, name: rest[0], icon: rest[1], mode: rest[2], steps: [] });
    else if (found[1] === 'step') routes.get(id)?.steps.push({ box: rest[0], text: rest[1] });
  }
  return { nodes, positions, edges, paths, zones, routes, title, style };
}

// A path line as a diagram file has it: what does not read there is judged with the rest.
function handSaid(said: Entry): Entry {
  const port = (v: unknown) => (Array.isArray(v) ? { side: v[0], at: v[1] } : undefined);
  const { from, to, via, label } = said;
  return { path: via ? { from: port(from), to: port(to), via } : undefined, label };
}

// A text pasted whole from here, comments and all: the first of them names the format.
export const WHOLE = /^\s*%%\s*otea\s+\d/m;

// A Mermaid text as a diagram of its own: what was opened or pasted.
export function openMermaid(text: string): Applied {
  const p = readMermaid(text);
  if (p.problems.length) return { ok: false, problems: p.problems };
  if (!p.nodes.size)
    return {
      ok: false,
      problems: [{ line: 1, text: say('no tiene ninguna caja', 'it has no box') }],
    };
  const meta = metaOf(text);
  const nth = new Map<string, number>();
  const hands: Entry = {};
  const raw = {
    format: FORMAT,
    version: VERSION,
    title: meta.title ?? p.title ?? '',
    zones: p.zones.map((z) => ({ ...z, ...meta.zones.get(z.id) })),
    nodes: [...p.nodes.values()].map((n) => {
      const more = meta.nodes.get(n.id) ?? {};
      // The bracket says the shape, and the class the colour, unless the comments say they were
      // only written for what the box is, or say a finer shape that writes the same way.
      const [bracket, hue] = Array.isArray(more.as) ? (more.as as unknown[]) : [];
      const shape = n.bracket === bracket ? undefined : SHAPE_OF[n.bracket];
      return {
        ...(shape ? { shape } : {}),
        ...(n.hue && n.hue !== hue && !('color' in more) ? { color: n.hue } : {}),
        ...more,
        id: n.id,
        label: n.label,
        zone: n.zone,
      };
    }),
    edges: p.edges.map((e, i) => {
      const key = `${e.from}>${e.to}`;
      const n = (nth.get(key) ?? 0) + 1;
      nth.set(key, n);
      const more = meta.edges.get(`${key}#${n}`) ?? {};
      const id = `f${i + 1}`;
      const hand = meta.paths.get(`${key}#${n}`);
      if (hand) hands[id] = handSaid(hand);
      // What the comments already draw is not said twice.
      const known = kindOfLink(more as Link);
      return {
        ...(e.kind.dashed && !known.dashed ? { line: 'dashed' } : {}),
        ...(e.kind.thick && !known.thick ? { width: 'thick' } : {}),
        ...(e.kind.headless ? { headless: true } : {}),
        ...more,
        id,
        from: e.from,
        to: e.to,
        label: e.label,
      };
    }),
    positions: meta.positions,
    paths: hands,
    ...(meta.style ? { style: meta.style } : {}),
    routes: [...meta.routes.values()],
  };
  // A name the format does not take (`end`, one with an accent) is renamed here, and the text is
  // then written again from the drawing.
  const read = diagramOf(raw);
  if (!read.ok) return { ok: false, problems: [{ line: 1, text: read.why }] };
  return { ok: true, diagram: read.diagram };
}

const nodeChanged = (a: TextNode | undefined, b: TextNode) =>
  !a || a.label !== b.label || a.bracket !== b.bracket || a.zone !== b.zone || a.hue !== b.hue;

// The text beside the drawing went from `prev` to `next`.
export function applyText(doc: Diagram, prev: string, next: string, dress: Dress): Applied {
  const b = readMermaid(next);
  if (b.problems.length) return { ok: false, problems: b.problems };
  const refused = [...b.nodes.keys()].find((id) => !validId(id));
  if (refused !== undefined) {
    const line = b.lines.findIndex(
      (l) => l.t === 'chain' && l.tokens.some((t) => t.id === refused),
    );
    return {
      ok: false,
      problems: [
        {
          line: line + 1,
          text: say(
            `«${clean(refused, 30)}» no sirve de nombre: usa letras sin tilde, números o _`,
            `“${clean(refused, 30)}” does not work as a name: use plain letters, digits or _`,
          ),
        },
      ],
    };
  }
  const a = readMermaid(prev);
  // A whole file pasted over, with its own comments, is that file.
  if (WHOLE.test(next)) return openMermaid(next);

  const has = new Map(doc.nodes.map((n) => [n.id, n]));
  const nodes: Box[] = [];
  for (const [id, now] of b.nodes) {
    const then = a.nodes.get(id);
    const kept = has.get(id);
    const box: Box = kept ? { ...kept } : { id, label: now.label };
    if (!kept || nodeChanged(then, now)) {
      if (!kept || then?.label !== now.label) box.label = now.label || id;
      if (!kept || then?.zone !== now.zone) {
        if (now.zone) box.zone = now.zone;
        else delete box.zone;
      }
      if (!kept || then?.bracket !== now.bracket) {
        if (bracketOf(dress(box, doc).shape) !== now.bracket) {
          const shape = SHAPE_OF[now.bracket];
          if (shape) box.shape = shape;
          else delete box.shape;
          if (bracketOf(dress(box, doc).shape) !== now.bracket) box.shape = 'rect';
        }
      }
      if ((!kept || then?.hue !== now.hue) && dress(box, doc).hue !== now.hue) {
        if (now.hue) box.color = now.hue;
        else if (kept) box.color = 'none';
      }
    }
    nodes.push(box);
  }

  // One box gone and one new with its name on it: its id was rewritten.
  const gone = doc.nodes.filter((n) => !b.nodes.has(n.id));
  const fresh = nodes.filter((n) => !has.has(n.id));
  const [old] = gone;
  const [young] = fresh;
  const renamed =
    gone.length === 1 && fresh.length === 1 && old && young && old.label === young.label
      ? { old, young }
      : undefined;
  const now_ = (id: string) => (renamed && id === renamed.old.id ? renamed.young.id : id);

  const drawn = (e: Link) => ({
    from: e.from,
    to: e.to,
    label: e.label ?? '',
    kind: kindOfLink(e),
  });
  const before = matchEdges(a.edges, doc.edges.map(drawn));
  // The arrows of the new text against those of the old one, then each to its arrow of the drawing.
  const same = matchEdges(
    b.edges,
    a.edges.map((e) => ({ ...e, from: now_(e.from), to: now_(e.to) })),
  );
  const newId = idMaker(doc.edges.map((e) => e.id));
  const edges: Link[] = b.edges.map((now, i) => {
    const old = same[i];
    const then = old === undefined ? undefined : a.edges[old];
    const at = old === undefined ? undefined : before[old];
    const kept = at === undefined ? undefined : doc.edges[at];
    const link: Link = kept
      ? { ...kept, from: now.from, to: now.to }
      : { id: newId(undefined, 'f'), from: now.from, to: now.to };
    if (!kept || then?.label !== now.label) {
      if (now.label) link.label = now.label;
      else delete link.label;
    }
    if (!kept || then?.kind.dashed !== now.kind.dashed) {
      if (kindOfLink(link).dashed !== now.kind.dashed) {
        link.line = now.kind.dashed ? 'dashed' : 'solid';
      }
    }
    if (!kept || then?.kind.thick !== now.kind.thick) {
      if (now.kind.thick) link.width = 'thick';
      else if (!now.kind.dashed) delete link.width;
    }
    if (!kept || then?.kind.headless !== now.kind.headless) {
      if (now.kind.headless) link.headless = true;
      else delete link.headless;
    }
    return link;
  });

  const positions = { ...doc.positions };
  let routes = doc.routes;
  // A box whose id was rewritten keeps its look, its place and its steps.
  if (renamed) {
    const { old, young } = renamed;
    const at = nodes.indexOf(young);
    const { said: _, ...look } = old;
    nodes[at] = { ...look, id: young.id, ...(young.zone ? { zone: young.zone } : {}) };
    if (!young.zone) delete nodes[at]?.zone;
    const p = positions[old.id];
    if (p) positions[young.id] = p;
    routes = routes.map((r) => ({
      ...r,
      steps: r.steps.map((s) => (s.box === old.id ? { ...s, box: young.id } : s)),
    }));
  }
  const ids = new Set(nodes.map((n) => n.id));
  for (const id of Object.keys(positions)) if (!ids.has(id)) delete positions[id];
  routes = routes.map((r) => ({ ...r, steps: r.steps.filter((s) => ids.has(s.box)) }));

  const zones = b.zones.map(({ parent, ...z }) => {
    const had = doc.zones.find((q) => q.id === z.id);
    return {
      ...z,
      ...(parent ? { parent } : {}),
      ...(had?.color ? { color: had.color } : {}),
      ...(had?.said ? { said: had.said } : {}),
    };
  });
  const { frames: had, ...rest } = doc;
  const frames = framesLeft(had, doc.edges, edges);
  return {
    ok: true,
    diagram: {
      ...rest,
      ...(frames ? { frames } : {}),
      title: b.title && b.title !== a.title ? b.title : doc.title,
      nodes,
      edges,
      zones,
      positions,
      paths: pathsOf(doc.paths, edges),
      routes,
    },
  };
}

// The paths of the arrows that are still there.
const pathsOf = (paths: Diagram['paths'], edges: readonly Link[]): Diagram['paths'] =>
  Object.fromEntries(
    edges.flatMap((e) => {
      const hand = Object.hasOwn(paths, e.id) ? paths[e.id] : undefined;
      return hand ? [[e.id, hand]] : [];
    }),
  );

// The first `%% otea` line that says nothing that can be read.
function unread(text: string): Problem | undefined {
  for (const [i, line] of text.split('\n').entries()) {
    if (!META.test(line) || /^\s*%%\s*otea\s+\d+\s*$/.test(line)) continue;
    const said = /^\s*%%\s*otea\.[a-z]+\s+(\[.*\])\s*$/.exec(line)?.[1];
    try {
      if (said !== undefined && Array.isArray(JSON.parse(said))) continue;
    } catch {
      // Said below.
    }
    return {
      line: i + 1,
      text: say('esa línea de posiciones no se entiende', 'that line of positions cannot be read'),
    };
  }
  return undefined;
}

// Arrows have no name in the text: those read again take the names they had.
function sameNames(read: Diagram, doc: Diagram): Diagram {
  const drawn = (e: Link) => ({
    from: e.from,
    to: e.to,
    label: e.label ?? '',
    kind: kindOfLink(e),
  });
  const match = matchEdges(read.edges.map(drawn), doc.edges.map(drawn));
  const newId = idMaker(doc.edges.map((e) => e.id));
  const paths: Diagram['paths'] = {};
  const edges = read.edges.map((e, i) => {
    const had = match[i] === undefined ? undefined : doc.edges[match[i]];
    const id = had?.id ?? newId(undefined, 'f');
    const hand = read.paths[e.id];
    if (hand) paths[id] = hand;
    return { ...e, id, ...(had?.said ? { said: had.said } : {}) };
  });
  // What Mermaid has no words for stays with its box and its zone.
  const boxes = new Map(doc.nodes.map((n) => [n.id, n]));
  const nodes = read.nodes.map((n) => {
    const { description, files, said, when, row } = boxes.get(n.id) ?? {};
    return {
      ...n,
      ...(description ? { description } : {}),
      ...(files ? { files } : {}),
      ...(when ? { when } : {}),
      ...(row ? { row } : {}),
      ...(said ? { said } : {}),
    };
  });
  const zones = read.zones.map((z) => {
    const said = doc.zones.find((q) => q.id === z.id)?.said;
    return said ? { ...z, said } : z;
  });
  return { ...read, nodes, zones, edges, paths };
}

const headOf = (text: string) => stripMeta(text).trimEnd();
const notesOf = (text: string) =>
  text
    .split('\n')
    .filter((l) => META.test(l))
    .join('\n');

// The text with its `%% otea` lines in sight went from `prev` to `next`. What changed says how it
// is read: the diagram's own lines as ever, the others as what they say of the drawing, and both at
// once as a text pasted over.
export function applyFull(doc: Diagram, prev: string, next: string, dress: Dress): Applied {
  const bad = unread(next);
  if (bad) return { ok: false, problems: [bad] };
  const head = headOf(next);
  const notes = notesOf(next);
  const sameHead = head === headOf(prev);
  // A text that brings no line of its own keeps the boxes where they are.
  if (!notes || notes === notesOf(prev)) return applyText(doc, headOf(prev), head, dress);
  const read = openMermaid(next);
  if (!read.ok) return read;
  // The text has no words for the form or its frames: they stay with the drawing.
  const named = sameNames(read.diagram, doc);
  const frames = framesLeft(doc.frames, doc.edges, named.edges);
  const diagram = {
    ...named,
    ...(doc.view ? { view: doc.view } : {}),
    ...(frames ? { frames } : {}),
  };
  if (!sameHead) return { ok: true, diagram };
  // Only a line of positions was touched: what it does not mention stays where it was.
  const kept = diagram.nodes.flatMap((n) => {
    const p = doc.positions[n.id];
    return p ? [[n.id, p] as const] : [];
  });
  return {
    ok: true,
    diagram: { ...diagram, positions: { ...Object.fromEntries(kept), ...diagram.positions } },
  };
}
