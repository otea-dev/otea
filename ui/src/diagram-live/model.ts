// What is drawn: the agent's file, what the server says changed since the round before, and the
// changes the person proposes laid over it. The page compares nothing itself, and nothing here
// edits the agent's file.

import type { SeqNote } from '../../../src/core/diagram.ts';
import { proposedArrowId } from '../../../src/core/note-place.ts';
import type {
  DiagramChange,
  DiagramEdge,
  DiagramFile,
  DiagramNode,
  DiagramZone,
  Proposal,
} from './format.ts';
import { hanging } from './layout.ts';

export type Point = { x: number; y: number };
export type Target = { node: string } | { edge: string };

export const keyOf = (t: Target): string => ('node' in t ? `n:${t.node}` : `e:${t.edge}`);

export const targetOf = (key: string): Target =>
  key.startsWith('n:') ? { node: key.slice(2) } : { edge: key.slice(2) };

// A proposed arrow has no id in the format: the page knows it as its notes name it.
export const newEdgeId = proposedArrowId;

export const newNodeId = (p: { id?: string | undefined; label: string }) =>
  p.id ?? `new:${p.label}`;

// The box or arrow a proposed change is about; none for one about a zone.
export function targetOfProposal(p: Proposal): Target | undefined {
  if (p.op === 'add-node') return { node: newNodeId(p) };
  if (p.op === 'add-edge') return { edge: newEdgeId(p) };
  if (p.op === 'move-zone') return { node: p.node };
  if (p.node !== undefined) return { node: p.node };
  return p.edge === undefined ? undefined : { edge: p.edge };
}

export type Mark = 'added' | 'removed' | 'changed';
export type Mine = 'new' | 'removed' | 'renamed' | 'moved';

export type DrawnNode = DiagramNode & {
  mark?: Mark;
  mine: Mine[];
  // The name it had, when a rename (the agent's or the person's) is being shown.
  was?: string;
  // What the agent changed on it, by the format's field names.
  fields?: string[];
  // The box it hangs from, when it is only a detail of it (layout.ts `hanging`).
  under?: string;
  // Of a box an open proposal moves: the zone the file has it in.
  home?: { zone: string | undefined };
  // The evidence number of the picture its `image` names, when the item has it.
  // Drawn as a narrow head (box-size.ts): a sequence's participant on a phone.
  slim?: boolean;
  // Of a sequence, a timeline or a comparison: its name and details are written whole, the box
  // growing with them, and it is at least `tall`, as the others of its row (forms/form.ts).
  full?: boolean;
  // Of a still picture nobody arranged: its details are all written (box-size.ts).
  whole?: boolean;
  tall?: number;
  // A number of the item's evidence, or an address where there is no item (the conversation).
  picture?: number | string;
};
export type DrawnEdge = DiagramEdge & {
  mark?: Mark;
  mine: Mine[];
  was?: string;
  fields?: string[];
};
export type Drawn = {
  nodes: DrawnNode[];
  edges: DrawnEdge[];
  zones: DiagramZone[];
  // A sequence, a timeline or a comparison, where the order places the boxes (forms/).
  form?: DiagramFile['view'];
  frames?: NonNullable<DiagramFile['frames']>;
  notes?: SeqNote[];
  // What the drawing says, and why it has its form, in the agent's words.
  title?: string;
  why?: string;
  // It has a story, whose labels need room round the drawing.
  told?: true;
  // Read from Mermaid, whose dashed message is a reply.
  mermaid?: true;
};

// The pictures of the item by file name, as the server gives them; in the conversation, the address
// of each name that is a picture of the project.
export type Pictures = Readonly<Record<string, number | string>>;

// Each box with the picture it names: one that was taken out, with the earlier round's.
export function pictured(view: Drawn, now?: Pictures, was?: Pictures): Drawn {
  return {
    ...view,
    nodes: view.nodes.map((n) => {
      const from = n.mark === 'removed' ? was : now;
      const id = n.image && from && Object.hasOwn(from, n.image) ? from[n.image] : undefined;
      return id === undefined ? n : { ...n, picture: id };
    }),
  };
}

export function drawn(
  after: DiagramFile,
  // The version compared with, and the server's comparison: none in a first round.
  was: DiagramFile | undefined,
  changes: readonly DiagramChange[],
  proposals: readonly Proposal[],
): Drawn {
  const nodes = new Map<string, DrawnNode>(after.nodes.map((n) => [n.id, { ...n, mine: [] }]));
  const edges = new Map<string, DrawnEdge>(after.edges.map((e) => [e.id, { ...e, mine: [] }]));
  const zones = [...after.zones];
  const keepZone = (id: string | undefined) => {
    for (let z = was?.zones.find((x) => x.id === id); z; z = was?.zones.find((x) => x.id === id)) {
      if (zones.some((x) => x.id === z.id)) return;
      zones.push(z);
      id = z.parent;
    }
  };

  for (const c of changes) {
    // A message or a box that stands elsewhere in the order changed: said on it.
    if (c.change === 'form') {
      const x =
        c.what === 'order'
          ? edges.get(c.id ?? '')
          : c.what === 'boxes'
            ? nodes.get(c.id ?? '')
            : undefined;
      if (x) {
        x.mark ??= 'changed';
        x.fields = [...(x.fields ?? []), 'order'];
      }
      continue;
    }
    if (c.change === 'retitled' || c.what === 'zone') continue;
    const list: Map<string, DrawnNode | DrawnEdge> = c.what === 'box' ? nodes : edges;
    if (c.change === 'removed') {
      // The arrows of a Mermaid file are numbered anew: a gone one may share a number with another.
      if (c.what === 'box') {
        const ghost = was?.nodes.find((n) => n.id === c.id);
        if (!ghost) continue;
        nodes.set(ghost.id, { ...ghost, mine: [], mark: 'removed' });
        keepZone(ghost.zone);
      } else {
        const ghost = was?.edges.find((e) => e.id === c.id);
        if (!ghost) continue;
        const id = edges.has(c.id) ? `was:${c.id}` : c.id;
        edges.set(id, { ...ghost, id, mine: [], mark: 'removed' });
      }
      continue;
    }
    const x = list.get(c.id);
    if (!x) continue;
    if (c.change === 'added') {
      x.mark = 'added';
      continue;
    }
    x.mark ??= 'changed';
    const fields = c.change === 'changed' ? c.fields.map((f) => f.field) : ['zone'];
    x.fields = [...(x.fields ?? []), ...fields];
    if (c.change === 'changed') {
      const before = c.fields.find((f) => f.field === 'label')?.before;
      if (before !== undefined) x.was = before;
    }
  }

  // A gone box's arrows are part of its removal (the comparison counts them with it): drawn gone
  // beside it.
  for (const gone of was?.edges ?? []) {
    const lost = [gone.from, gone.to].some((id) => nodes.get(id)?.mark === 'removed');
    // An id names a line only among lines, and a file numbered anew gives a gone one's to another.
    const counted = changes.some(
      (c) => c.change === 'removed' && c.what === 'connection' && c.id === gone.id,
    );
    if (!lost || counted) continue;
    const id = edges.has(gone.id) ? `was:${gone.id}` : gone.id;
    edges.set(id, { ...gone, id, mine: [], mark: 'removed' });
  }

  for (const p of proposals) {
    if (p.op === 'add-node') {
      const id = newNodeId(p);
      nodes.set(id, {
        id,
        label: p.label,
        ...(p.nodeKind ? { kind: p.nodeKind } : {}),
        ...(p.zone ? { zone: p.zone } : {}),
        mine: ['new'],
      });
    } else if (p.op === 'add-edge') {
      const id = newEdgeId(p);
      edges.set(id, {
        id,
        from: p.from,
        to: p.to,
        ...(p.label ? { label: p.label } : {}),
        ...(p.style ? { style: p.style } : {}),
        mine: ['new'],
      });
    } else if (p.op === 'move-zone') {
      const n = nodes.get(p.node);
      if (!n) continue;
      const { zone: _, ...rest } = n;
      nodes.set(p.node, {
        ...rest,
        // Where the file has it: what Otea places around it is placed for there.
        home: n.home ?? { zone: n.zone },
        ...(p.zone ? { zone: p.zone } : {}),
        mine: [...n.mine, 'moved'],
      });
    } else {
      const t = targetOfProposal(p);
      const x = t && ('node' in t ? nodes.get(t.node) : edges.get(t.edge));
      if (!x) continue;
      if (p.op === 'remove') x.mine = [...x.mine, 'removed'];
      else {
        x.was = x.mine.includes('renamed') ? (x.was ?? '') : (x.label ?? '');
        x.label = p.to;
        x.mine = x.mine.includes('renamed') ? x.mine : [...x.mine, 'renamed'];
      }
    }
  }
  const view = { nodes: [...nodes.values()], edges: [...edges.values()], zones };
  const said = {
    ...(after.title === undefined ? {} : { title: after.title }),
    ...(after.why === undefined ? {} : { why: after.why }),
    ...(after.story?.length ? { told: true as const } : {}),
  };
  if (!after.view) return { ...hung(view), ...said };
  return {
    ...said,
    form: after.view,
    // What was taken out stands where it stood, not at the end.
    nodes: inPlace(view.nodes, was?.nodes ?? []),
    edges: inPlace(view.edges, was?.edges ?? []),
    zones,
    ...(after.frames ? { frames: after.frames } : {}),
    ...(after.notes ? { notes: after.notes } : {}),
    ...(after.from === 'mermaid' ? { mermaid: true as const } : {}),
  };
}

function inPlace<T extends { id: string; mark?: Mark }>(
  list: readonly T[],
  before: readonly { id: string }[],
): T[] {
  const out = list.filter((x) => x.mark !== 'removed');
  for (const gone of list.filter((x) => x.mark === 'removed')) {
    const was = before.findIndex((x) => x.id === gone.id.replace(/^was:/, ''));
    // After the nearest one before it that is still drawn.
    let at = -1;
    for (let i = was - 1; i >= 0 && at < 0; i--) at = out.findIndex((x) => x.id === before[i]?.id);
    out.splice(at + 1, 0, gone);
  }
  return out;
}

// The same drawing, each box that is only a detail of another saying which one it hangs from.
export function hung(view: Drawn): Drawn {
  const heads = hanging(view.nodes, view.edges, view.zones);
  return {
    ...view,
    nodes: view.nodes.map((n) => {
      const under = heads.get(n.id);
      return under === undefined ? n : { ...n, under };
    }),
  };
}
