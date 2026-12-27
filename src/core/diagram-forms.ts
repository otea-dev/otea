// The forms a diagram may take besides a flow (a sequence, a timeline, a comparison), why one was
// chosen, the frames of a sequence and the story that plays on any of them: read from Otea's format,
// compared between rounds, and said as short text to an agent.

import type { DiagramChange, DiagramDoc, DocEdge } from './diagram.ts';
import { DIAGRAM_LIMITS } from './diagram-limits.ts';
import { type Entry, entriesOf, fail, idOf, optional, textOf } from './diagram-read.ts';
import { quoteAgent } from './quote.ts';

export const VIEWS = ['flow', 'sequence', 'timeline', 'compare'] as const;
export type View = (typeof VIEWS)[number];
// `flow` is not kept in the model: a file that says it reads as one that says nothing.
export type OtherView = Exclude<View, 'flow'>;

export const FRAME_KINDS = ['loop', 'either', 'optional', 'together'] as const;
export type FrameKind = (typeof FRAME_KINDS)[number];

// A frame goes round the messages from `from` to `to` (edge ids). `branches`: the other ways of an
// `either` (else) or the other things of a `together` (and), each from its first message.
export type Frame = {
  id: string;
  label?: string;
  kind: FrameKind;
  from: string;
  to: string;
  branches?: { from: string; label?: string }[];
};

export type StoryStep = {
  id: string;
  say: string;
  nodes?: string[];
  edges?: string[];
  carries?: string;
  becomes?: string;
};

// A note of a Mermaid sequence: the participants it is over, the message it follows, the innermost
// frame it stands in (absent: outside any) and that frame's branch (from 0; absent: the first).
export type SeqNote = {
  text: string;
  over: string[];
  after?: string;
  frame?: string;
  branch?: number;
};

// `order` is the messages of a sequence, `boxes` those of a timeline or a comparison.
export type FormPart = 'view' | 'order' | 'boxes' | 'frames' | 'story' | 'notes';

export function framesOf(raw: Entry, edges: readonly DocEdge[]): Frame[] | undefined {
  const at = new Map(edges.map(({ id }, index) => [id, index]));
  const seen = new Set<string>();
  const spans: { id: string; from: number; to: number; branches: number[] }[] = [];
  const frames = entriesOf(raw, 'frames', 'frame', DIAGRAM_LIMITS.frames).map((entry, n): Frame => {
    const id = idOf(entry, 'frame', n, seen);
    const where = `frame ${id}`;
    const message = (of: Entry, key: string, place: string) => {
      const named = textOf(of, key, place, DIAGRAM_LIMITS.id);
      if (named === undefined) fail(`${place}: it needs "${key}", the id of a connection`);
      const index = at.get(named);
      if (index === undefined) fail(`${place}: "${key}" names ${named}, which is no connection`);
      return { named, index };
    };
    const kind = FRAME_KINDS.find((each) => each === entry.kind);
    if (!kind) fail(`${where}: "kind" must be one of ${FRAME_KINDS.join(', ')}`);
    const from = message(entry, 'from', where);
    const to = message(entry, 'to', where);
    if (to.index < from.index) fail(`${where}: "to" comes before "from" in the file`);
    const span = { id, from: from.index, to: to.index, branches: [] as number[] };
    spans.push(span);
    let last = from.index;
    const branches = entriesOf(entry, 'branches', `${where} branch`, DIAGRAM_LIMITS.edges).map(
      (branch, b) => {
        const place = `${where} branch ${b + 1}`;
        if (kind !== 'either' && kind !== 'together')
          fail(`${where}: only an either or a together has "branches"`);
        const start = message(branch, 'from', place);
        if (start.index <= last || start.index > to.index)
          fail(
            `${place}: "from" must come after the branch before it, inside the frame: the frame's "from" and "to" are its first and last message, and a branch starts at one in between`,
          );
        last = start.index;
        span.branches.push(start.index);
        return {
          from: start.named,
          ...optional('label', textOf(branch, 'label', place, DIAGRAM_LIMITS.label)),
        };
      },
    );
    return {
      id,
      ...optional('label', textOf(entry, 'label', where, DIAGRAM_LIMITS.label)),
      kind,
      from: from.named,
      to: to.named,
      ...(branches.length ? { branches } : {}),
    };
  });
  // One inside another or apart, never crossing: a drawing has no way to show two that cross.
  const open: typeof spans = [];
  for (const span of [...spans].sort((a, b) => a.from - b.from || b.to - a.to)) {
    while (open.length && (open.at(-1)?.to ?? 0) < span.from) open.pop();
    const around = open.at(-1);
    if (around && span.to > around.to)
      fail(`frame ${span.id}: it crosses frame ${around.id}; one goes inside the other, or apart`);
    open.push(span);
    if (open.length > DIAGRAM_LIMITS.depth)
      fail(`frame ${span.id}: at most ${DIAGRAM_LIMITS.depth} frames inside one another`);
  }
  // A branch starts between the frames inside its own, never in the middle of one. Of two over the
  // same messages, the one the file has later is the inner one.
  spans.forEach((outer, o) => {
    for (const [i, inner] of spans.entries()) {
      const same = inner.from === outer.from && inner.to === outer.to;
      if (inner.from < outer.from || inner.to > outer.to || (same ? i <= o : i === o)) continue;
      const cut = outer.branches.findIndex((at) => at > inner.from && at <= inner.to);
      if (cut >= 0)
        fail(
          `frame ${outer.id} branch ${cut + 1}: "from" is inside frame ${inner.id}, after it starts`,
        );
    }
  });
  return frames.length ? frames : undefined;
}

export function storyOf(
  raw: Entry,
  nodes: ReadonlySet<string>,
  edges: ReadonlySet<string>,
): StoryStep[] | undefined {
  const seen = new Set<string>();
  const story = entriesOf(raw, 'story', 'step', DIAGRAM_LIMITS.steps).map((entry, n): StoryStep => {
    const id = idOf(entry, 'step', n, seen);
    const where = `step ${id}`;
    const named = (
      key: 'nodes' | 'edges',
      known: ReadonlySet<string>,
      what: string,
      max: number,
    ) => {
      const list = entry[key];
      if (list === undefined || list === null) return undefined;
      if (!Array.isArray(list) || !list.every((each) => typeof each === 'string'))
        fail(`${where}: "${key}" must be a list of ids`);
      if (list.length > max) fail(`${where}: "${key}" names over ${max}`);
      for (const each of list as string[])
        if (!known.has(each))
          fail(`${where}: "${key}" names ${quoteAgent(each, 64)}, which is no ${what}`);
      return list.length ? (list as string[]) : undefined;
    };
    const say = textOf(entry, 'say', where, DIAGRAM_LIMITS.sentence);
    if (say === undefined) fail(`${where}: it needs "say", a sentence`);
    return {
      id,
      say,
      ...optional('nodes', named('nodes', nodes, 'box', DIAGRAM_LIMITS.nodes)),
      ...optional('edges', named('edges', edges, 'connection', DIAGRAM_LIMITS.edges)),
      ...optional('carries', textOf(entry, 'carries', where, DIAGRAM_LIMITS.word)),
      ...optional('becomes', textOf(entry, 'becomes', where, DIAGRAM_LIMITS.word)),
    };
  });
  return story.length ? story : undefined;
}

// --- What changed between two versions ----------------------------------------------------------

// The places, in `after`, of the ones that moved: those outside the longest run that kept its order.
function outOfOrder(places: readonly number[]): Set<number> {
  const tails: number[] = [];
  const back: number[] = [];
  places.forEach((value, n) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((places[tails[middle] as number] as number) < value) low = middle + 1;
      else high = middle;
    }
    back[n] = low > 0 ? (tails[low - 1] as number) : -1;
    tails[low] = n;
  });
  const kept = new Set<number>();
  for (let n = tails.at(-1) ?? -1; n >= 0; n = back[n] as number) kept.add(n);
  return new Set(places.filter((_, n) => !kept.has(n)));
}

// One change for each that stands elsewhere among those both versions have; `pairs`: the id each
// one of `before` has in `after`.
function moved(
  what: 'order' | 'boxes' | 'story',
  before: readonly string[],
  after: readonly string[],
  pairs: ReadonlyMap<string, string>,
): DiagramChange[] {
  const place = new Map(after.map((id, n) => [id, n]));
  const kept = before.flatMap((id, was) => {
    const now = pairs.get(id);
    const is = now === undefined ? undefined : place.get(now);
    return now === undefined || is === undefined ? [] : [{ id: now, was, is }];
  });
  const gone = outOfOrder(kept.map(({ is }) => is));
  return kept
    .filter(({ is }) => gone.has(is))
    .map(({ id, was, is }) => ({
      change: 'form',
      what,
      id,
      before: String(was + 1),
      after: String(is + 1),
      move: true,
    }));
}

type Said = { id: string; said: string };

// Parts with ids of their own are the same ones by id; those Otea numbers itself (read from Mermaid)
// by all they say, so one added before another does not make that other read as changed.
function parts(
  what: 'frames' | 'story' | 'notes',
  before: readonly Said[],
  after: readonly Said[],
  byId: boolean,
): DiagramChange[] {
  if (byId) {
    const was = new Map(before.map(({ id, said }) => [id, said]));
    const is = new Set(after.map(({ id }) => id));
    return [
      ...after.flatMap(({ id, said }): DiagramChange[] => {
        const then = was.get(id);
        if (then === said) return [];
        return [{ change: 'form', what, id, ...optional('before', then), after: said }];
      }),
      ...before
        .filter(({ id }) => !is.has(id))
        .map(({ id, said }): DiagramChange => ({ change: 'form', what, id, before: said })),
    ];
  }
  const left = new Map<string, number>();
  for (const { said } of before) left.set(said, (left.get(said) ?? 0) + 1);
  const added = after.filter(({ said }) => {
    const count = left.get(said) ?? 0;
    left.set(said, count - 1);
    return count <= 0;
  });
  const removed = before.filter(({ said }) => {
    const count = left.get(said) ?? 0;
    left.set(said, count - 1);
    return count > 0;
  });
  return [
    ...added.map(({ id, said }): DiagramChange => ({ change: 'form', what, id, after: said })),
    ...removed.map(({ id, said }): DiagramChange => ({ change: 'form', what, id, before: said })),
  ];
}

const frameSaid = (frame: Frame, message: (id: string) => string) =>
  [
    `${frame.kind}${frame.label === undefined ? '' : ` ${frame.label}`}`,
    `${message(frame.from)} to ${message(frame.to)}`,
    ...(frame.branches ?? []).map(
      (b) => `from ${message(b.from)}${b.label === undefined ? '' : ` or ${b.label}`}`,
    ),
  ].join(', ');

const stepSaid = (step: StoryStep, edge: (id: string) => string) =>
  [
    ...(step.carries === undefined ? [] : [`carries ${step.carries}`]),
    ...(step.becomes === undefined ? [] : [`becomes ${step.becomes}`]),
    ...(step.nodes === undefined ? [] : [`boxes ${step.nodes.join(' ')}`]),
    ...(step.edges === undefined ? [] : [`connections ${step.edges.map(edge).join(' ')}`]),
    step.say,
  ].join(', ');

// Its frame by what it is, never by the number Otea gave it.
const noteSaid = (
  { text, over, after, frame, branch }: SeqNote,
  message: (id: string) => string,
  frames: readonly Frame[],
) => {
  const around = frames.find(({ id }) => id === frame);
  const inside = around
    ? `, in ${around.kind}${around.label === undefined ? '' : ` ${around.label}`}${branch ? ` part ${branch + 1}` : ''}`
    : '';
  return `over ${over.join(' ')}${after === undefined ? ' first' : ` after ${message(after)}`}${inside}: ${text}`;
};

// What changed in how the diagram is told: its form, the order of a sequence's messages, its frames,
// notes and story. `pairs`: the connections of the two that are the same one.
export function formChanges(
  before: DiagramDoc,
  after: DiagramDoc,
  pairs: ReadonlyMap<DocEdge, DocEdge>,
): DiagramChange[] {
  const [was, is] = [before.view ?? 'flow', after.view ?? 'flow'];
  const ids = new Map([...pairs].map(([then, now]) => [then.id, now.id]));
  const counted = before.from === 'mermaid' || after.from === 'mermaid';
  // A Mermaid arrow's id only counts it: one with no pair must not read as another of that number.
  const then = (id: string) => ids.get(id) ?? (counted ? `removed ${id}` : id);
  const now = (id: string) => id;
  const said = <T extends { id: string }>(
    list: readonly T[] | undefined,
    say: (of: T) => string,
  ): Said[] => (list ?? []).map((each) => ({ id: each.id, said: say(each) }));
  const notes = (doc: DiagramDoc, message: (id: string) => string): Said[] =>
    (doc.notes ?? []).map((note, n) => ({
      id: `note${n + 1}`,
      said: noteSaid(note, message, doc.frames ?? []),
    }));
  return [
    ...(was === is
      ? []
      : [{ change: 'form' as const, what: 'view' as const, before: was, after: is }]),
    ...(was === 'sequence' && is === 'sequence'
      ? moved(
          'order',
          before.edges.map(({ id }) => id),
          after.edges.map(({ id }) => id),
          ids,
        )
      : []),
    // Where the order places the boxes, standing elsewhere in it says something else.
    ...(was === is && (is === 'timeline' || is === 'compare')
      ? moved(
          'boxes',
          before.nodes.map(({ id }) => id),
          after.nodes.map(({ id }) => id),
          new Map(before.nodes.map(({ id }) => [id, id])),
        )
      : []),
    ...parts(
      'frames',
      said(before.frames, (f) => frameSaid(f, then)),
      said(after.frames, (f) => frameSaid(f, now)),
      !counted,
    ),
    ...parts('notes', notes(before, then), notes(after, now), false),
    ...parts(
      'story',
      said(before.story, (s) => stepSaid(s, then)),
      said(after.story, (s) => stepSaid(s, now)),
      true,
    ),
    ...moved(
      'story',
      (before.story ?? []).map(({ id }) => id),
      (after.story ?? []).map(({ id }) => id),
      new Map((before.story ?? []).map(({ id }) => [id, id])),
    ),
  ];
}

// --- As text, for an agent ----------------------------------------------------------------------

// The messages of a sequence, numbered and in order, inside their frames, with their notes.
export function messageLines(doc: DiagramDoc, line: (edge: DocEdge) => string): string[] {
  const index = new Map(doc.edges.map(({ id }, n) => [id, n]));
  const frames = [...(doc.frames ?? [])]
    .map((frame) => ({
      frame,
      from: index.get(frame.from) ?? 0,
      to: index.get(frame.to) ?? 0,
    }))
    .sort((a, b) => a.from - b.from || b.to - a.to);
  const out: string[] = [];
  const open: ((typeof frames)[number] & { branch: number })[] = [];
  const pad = (depth: number) => '  '.repeat(depth + 1);
  const label = (text: string | undefined) => (text === undefined ? '' : ` ${quoteAgent(text)}`);
  // The notes that follow the last message said, each written once the text stands in its frame and
  // branch.
  let waiting: SeqNote[] = [];
  const follow = (after: string | undefined) => {
    waiting = (doc.notes ?? []).filter((note) => note.after === after);
  };
  const noteLines = () => {
    const top = open.at(-1);
    const here = (note: SeqNote) =>
      note.frame === top?.frame.id && (note.branch ?? 0) === (top?.branch ?? 0);
    for (const note of waiting.filter(here))
      out.push(`${pad(open.length)}note over ${note.over.join(', ')}: ${quoteAgent(note.text)}`);
    waiting = waiting.filter((note) => !here(note));
  };
  follow(undefined);
  noteLines();
  let next = 0;
  doc.edges.forEach((edge, n) => {
    open.forEach((each, depth) => {
      const at = each.frame.branches?.findIndex((b) => b.from === edge.id) ?? -1;
      if (at < 0) return;
      each.branch = at + 1;
      const word = each.frame.kind === 'either' ? 'or' : 'and';
      out.push(`${pad(depth)}${word}${label(each.frame.branches?.[at]?.label)}`);
      noteLines();
    });
    while (frames[next]?.from === n) {
      const span = frames[next++] as (typeof frames)[number];
      out.push(`${pad(open.length)}${span.frame.kind}${label(span.frame.label)}`);
      open.push({ ...span, branch: 0 });
      noteLines();
    }
    out.push(`${pad(open.length)}${n + 1}. ${line(edge)}`);
    follow(edge.id);
    noteLines();
    while (open.length && (open.at(-1)?.to ?? 0) <= n) {
      open.pop();
      out.push(`${pad(open.length)}end`);
      noteLines();
    }
  });
  return out;
}

// A comparison read by row: what each option (a zone) answers to it.
export function rowLines(doc: DiagramDoc): string[] {
  const rows = new Map<string, string[]>();
  const zones = new Map(doc.zones.map(({ id, label }) => [id, label]));
  for (const { id, label, zone, row } of doc.nodes) {
    if (row === undefined) continue;
    const option = zone === undefined ? 'no zone' : quoteAgent(zones.get(zone) ?? zone);
    const list = rows.get(row) ?? [];
    list.push(`${option} -> ${quoteAgent(label)} [${id}]`);
    rows.set(row, list);
  }
  return [...rows].map(([row, cells]) => `  ${quoteAgent(row)}: ${cells.join('; ')}`);
}

export function storyLines(story: readonly StoryStep[]): string[] {
  return story.map((step, n) => {
    const facts = [
      ...(step.nodes ? [`boxes: ${step.nodes.join(', ')}`] : []),
      ...(step.edges ? [`connections: ${step.edges.join(', ')}`] : []),
      ...(step.carries === undefined ? [] : [`carries ${quoteAgent(step.carries)}`]),
      ...(step.becomes === undefined ? [] : [`becomes ${quoteAgent(step.becomes)}`]),
    ];
    return `  ${n + 1}. ${step.id} ${quoteAgent(step.say)}${facts.map((f) => ` · ${f}`).join('')}`;
  });
}
