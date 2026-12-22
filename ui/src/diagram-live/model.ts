// What the person adds to a diagram and what changed between rounds. Nothing here edits the
// agent's file: a change is a proposal laid over it until the agent hands in the next round.

import type { DiagramEdge, DiagramFile, DiagramNode, DiagramZone, EdgeStyle } from './format.ts';
import { kindWord } from './kinds.ts';

export type Point = { x: number; y: number };
export type Target = { node: string } | { edge: string };

// The proposal records of the format (src/core/note-place.ts), as the page sends them: ids and the
// person's own words. The names it shows the agent beside them are filled by the server.
export type Proposal =
  | { op: 'add-edge'; from: string; to: string; label?: string; style?: EdgeStyle }
  | { op: 'add-node'; id: string; label: string; nodeKind?: string; zone?: string }
  | { op: 'remove'; node?: string; edge?: string }
  | { op: 'rename'; node?: string; edge?: string; to: string }
  // No zone: out of all zones.
  | { op: 'move-zone'; node: string; zone?: string };

// A proposed arrow has no id in the format: the page knows it by its two ends.
export const newEdgeId = (p: { from: string; to: string }) => `new:${p.from}->${p.to}`;

export const targetOfProposal = (p: Proposal): Target => {
  if (p.op === 'add-node') return { node: p.id };
  if (p.op === 'add-edge') return { edge: newEdgeId(p) };
  if (p.op === 'move-zone') return { node: p.node };
  return p.node !== undefined ? { node: p.node } : { edge: p.edge ?? '' };
};

export const addedNode = (p: Extract<Proposal, { op: 'add-node' }>): DiagramNode => ({
  id: p.id,
  label: p.label,
  ...(p.nodeKind ? { kind: p.nodeKind } : {}),
  ...(p.zone ? { zone: p.zone } : {}),
});

export const addedEdge = (p: Extract<Proposal, { op: 'add-edge' }>): DiagramEdge => ({
  id: newEdgeId(p),
  from: p.from,
  to: p.to,
  ...(p.label ? { label: p.label } : {}),
  ...(p.style ? { style: p.style } : {}),
});

export type Change = { id: string; round: number; proposal: Proposal };
export type Note = { id: string; round: number; target: Target; text: string; reply?: string };
export type Question = {
  id: string;
  round: number;
  target: Target;
  text: string;
  answer?: string;
};

export type ReviewState = {
  // Where each box stands, by box and zone (`placeKey`): the person's layout, kept for every
  // round. A box that changed zone has no place there yet and finds one.
  positions: Record<string, Point>;
  changes: Change[];
  notes: Note[];
  questions: Question[];
  sent: number[];
  general: Record<number, string>;
};

export const emptyState = (): ReviewState => ({
  positions: {},
  changes: [],
  notes: [],
  questions: [],
  sent: [],
  general: {},
});

export const keyOf = (t: Target): string => ('node' in t ? `n:${t.node}` : `e:${t.edge}`);

export const targetOf = (key: string): Target =>
  key.startsWith('n:') ? { node: key.slice(2) } : { edge: key.slice(2) };

export const placeKey = (n: { id: string; zone?: string }): string => `${n.id}@${n.zone ?? ''}`;

// ---- between two rounds ----

export type Mark = 'added' | 'removed' | 'changed';

export type Comparison = {
  nodes: Map<string, Mark>;
  edges: Map<string, Mark>;
};

const NODE_FIELDS = ['label', 'kind', 'zone', 'status', 'description', 'files'] as const;
const EDGE_FIELDS = ['from', 'to', 'label', 'style'] as const;

const differs = <T>(a: T, b: T, fields: readonly (keyof T)[]) =>
  fields.some((f) => JSON.stringify(a[f] ?? null) !== JSON.stringify(b[f] ?? null));

export function fieldsChanged(a: DiagramNode, b: DiagramNode): (typeof NODE_FIELDS)[number][] {
  return NODE_FIELDS.filter((f) => differs(a, b, [f]));
}

function marks<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
  fields: readonly (keyof T)[],
): Map<string, Mark> {
  const was = new Map(before.map((x) => [x.id, x]));
  const now = new Set(after.map((x) => x.id));
  const out = new Map<string, Mark>();
  for (const x of after) {
    const old = was.get(x.id);
    if (!old) out.set(x.id, 'added');
    else if (differs(old, x, fields)) out.set(x.id, 'changed');
  }
  for (const x of before) if (!now.has(x.id)) out.set(x.id, 'removed');
  return out;
}

export function compare(before: DiagramFile | undefined, after: DiagramFile): Comparison {
  if (!before) return { nodes: new Map(), edges: new Map() };
  return {
    nodes: marks<DiagramNode>(before.nodes, after.nodes, NODE_FIELDS),
    edges: marks<DiagramEdge>(before.edges, after.edges, EDGE_FIELDS),
  };
}

// ---- what is drawn ----

export type Mine = 'new' | 'removed' | 'renamed' | 'moved';

export type DrawnNode = DiagramNode & {
  mark?: Mark;
  mine: Mine[];
  // The name it had, when a rename (the agent's or the person's) is being shown.
  was?: string;
};
export type DrawnEdge = DiagramEdge & { mark?: Mark; mine: Mine[]; was?: string };
export type Drawn = { nodes: DrawnNode[]; edges: DrawnEdge[]; zones: DiagramZone[] };

// The round as it stands: the agent's file, what the round before had and this one lacks (as
// ghosts), and the person's proposals of this round over both.
export function drawn(
  before: DiagramFile | undefined,
  after: DiagramFile,
  proposals: readonly Proposal[],
): Drawn {
  const c = compare(before, after);
  const nodes = new Map<string, DrawnNode>();
  const edges = new Map<string, DrawnEdge>();
  for (const n of after.nodes) {
    const mark = c.nodes.get(n.id);
    const old = before?.nodes.find((x) => x.id === n.id);
    nodes.set(n.id, {
      ...n,
      mine: [],
      ...(mark ? { mark } : {}),
      ...(old && old.label !== n.label ? { was: old.label } : {}),
    });
  }
  for (const e of after.edges) {
    const mark = c.edges.get(e.id);
    edges.set(e.id, { ...e, mine: [], ...(mark ? { mark } : {}) });
  }
  for (const n of before?.nodes ?? [])
    if (!nodes.has(n.id)) nodes.set(n.id, { ...n, mine: [], mark: 'removed' });
  for (const e of before?.edges ?? [])
    if (!edges.has(e.id)) edges.set(e.id, { ...e, mine: [], mark: 'removed' });

  for (const p of proposals) {
    if (p.op === 'add-node') nodes.set(p.id, { ...addedNode(p), mine: ['new'] });
    else if (p.op === 'add-edge') edges.set(newEdgeId(p), { ...addedEdge(p), mine: ['new'] });
    else if (p.op === 'move-zone') {
      const n = nodes.get(p.node);
      if (!n) continue;
      const { zone: _, ...rest } = n;
      nodes.set(p.node, {
        ...rest,
        ...(p.zone ? { zone: p.zone } : {}),
        mine: [...n.mine, 'moved'],
      });
    } else {
      const t = targetOfProposal(p);
      const x = 'node' in t ? nodes.get(t.node) : edges.get(t.edge);
      if (!x) continue;
      if (p.op === 'remove') x.mine = [...x.mine, 'removed'];
      else {
        x.was = x.was && x.mine.includes('renamed') ? x.was : (x.label ?? '');
        x.label = p.to;
        x.mine = x.mine.includes('renamed') ? x.mine : [...x.mine, 'renamed'];
      }
    }
  }
  const zones = [...after.zones];
  for (const z of before?.zones ?? []) if (!zones.some((x) => x.id === z.id)) zones.push(z);
  return { nodes: [...nodes.values()], edges: [...edges.values()], zones };
}

// ---- where a note or a proposal stands in the next round ----

export type Standing = 'attended' | 'moved' | 'open';

const has = (d: DiagramFile, t: Target) =>
  'node' in t ? d.nodes.some((n) => n.id === t.node) : d.edges.some((e) => e.id === t.edge);

export function noteStanding(note: Note, before: DiagramFile, after: DiagramFile): Standing {
  if (note.reply) return 'attended';
  if (!has(after, note.target)) return 'moved';
  const c = compare(before, after);
  const t = note.target;
  const mark = 'node' in t ? c.nodes.get(t.node) : c.edges.get(t.edge);
  // On a box the person proposed, now in the agent's file under the same id: there, not answered.
  return mark && mark !== 'added' ? 'moved' : 'open';
}

export function proposalStanding(p: Proposal, before: DiagramFile, after: DiagramFile): Standing {
  if (p.op === 'add-edge')
    return after.edges.some((e) => e.from === p.from && e.to === p.to) ? 'attended' : 'open';
  if (p.op === 'add-node') return after.nodes.some((n) => n.id === p.id) ? 'attended' : 'open';
  if (p.op === 'move-zone') {
    const n = after.nodes.find((x) => x.id === p.node);
    if (!n) return 'moved';
    if (n.zone === p.zone) return 'attended';
    return compare(before, after).nodes.get(p.node) ? 'moved' : 'open';
  }
  const t = targetOfProposal(p);
  if (p.op === 'remove') {
    if (!has(after, t)) return 'attended';
  } else {
    const x =
      'node' in t
        ? after.nodes.find((n) => n.id === t.node)
        : after.edges.find((e) => e.id === t.edge);
    if (!x) return 'moved';
    if (x.label === p.to) return 'attended';
  }
  const c = compare(before, after);
  return ('node' in t ? c.nodes.get(t.node) : c.edges.get(t.edge)) ? 'moved' : 'open';
}

// ---- in words ----

export function nameOf(
  files: readonly DiagramFile[],
  extra: readonly Proposal[],
  t: Target,
): string {
  const nodes: DiagramNode[] = files.flatMap((f) => f.nodes);
  const edges: DiagramEdge[] = files.flatMap((f) => f.edges);
  for (const p of extra) {
    if (p.op === 'add-node') nodes.push(addedNode(p));
    if (p.op === 'add-edge') edges.push(addedEdge(p));
  }
  const node = (id: string) => [...nodes].reverse().find((n) => n.id === id)?.label ?? id;
  if ('node' in t) return node(t.node);
  const e = [...edges].reverse().find((x) => x.id === t.edge);
  return e ? `${node(e.from)} → ${node(e.to)}` : t.edge;
}

// Each proposal as the agent reads it.
export function phrase(
  p: Proposal,
  files: readonly DiagramFile[],
  extra: readonly Proposal[],
): string {
  const name = (t: Target) => nameOf(files, extra, t);
  const zone = (id: string | null | undefined) =>
    files.flatMap((f) => f.zones).find((z) => z.id === id)?.label ?? 'ninguna zona';
  if (p.op === 'add-edge') {
    const style = p.style && p.style !== 'sync' ? ` (${p.style})` : '';
    const label = p.label ? ` «${p.label}»` : '';
    return `Nueva conexión: ${name({ node: p.from })} → ${name({ node: p.to })}${label}${style}`;
  }
  if (p.op === 'add-node')
    return `Caja nueva: «${p.label}» (${kindWord(p.nodeKind).toLowerCase()}) en ${zone(p.zone)}`;
  if (p.op === 'move-zone') {
    const was = [...files]
      .reverse()
      .flatMap((f) => f.nodes)
      .find((n) => n.id === p.node)?.zone;
    return `Mover «${name({ node: p.node })}» de ${zone(was)} a ${zone(p.zone)}`;
  }
  const t = targetOfProposal(p);
  const what = 'node' in t ? 'la caja' : 'la conexión';
  if (p.op === 'remove') return `Quitar ${what} «${name(t)}»`;
  if ('edge' in t) return `Cambiar el texto de ${name(t)} a «${p.to}»`;
  return `Renombrar «${name(t)}» a «${p.to}»`;
}

export const STYLE_WORD = {
  sync: 'Directa (espera respuesta)',
  async: 'Asíncrona (no espera)',
  secret: 'Con credenciales',
} as const;
