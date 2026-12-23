// The diagram, its Mermaid text and what can be undone, as one value; and how it is kept in the
// browser. Pure but for the storage handed to it.

import { type Diagram, readDiagram, writeDiagram } from '../format/diagram.ts';
import { applyFull, applyText, openMermaid, WHOLE } from '../format/mermaid-apply.ts';
import type { Problem } from '../format/mermaid-read.ts';
import { fullText, stripMeta, syncMermaid, writeMermaid } from '../format/mermaid-write.ts';
import { dress, placed } from './view.ts';

export type Now = {
  doc: Diagram;
  // Which diagram this is: another one opened is drawn anew, not as a change of the one before.
  sheet: number;
  // What the code panel holds, and the last of it that could be read: what the drawing shows.
  text: string;
  good: string;
  problems: Problem[];
  // The panel with its positions in sight: what was last typed there, and the last of it that could
  // be read. `live` while it is what was typed; once the drawing changes by hand it is written again,
  // each line that still holds where the person left it.
  notes?: { text: string; live: boolean; read: string };
};

export type Session = Now & {
  past: Now[];
  future: Now[];
  // The last kind of change and when, so that typing is one step back and not one per letter.
  last: { kind: string; at: number } | undefined;
};

const PAST = 100;
const TOGETHER = 1500;

export function sessionOf(doc: Diagram, text?: string): Session {
  const drawn = placed(doc);
  const said = text ?? writeMermaid(drawn, dress);
  return {
    doc: drawn,
    sheet: 0,
    text: said,
    good: said,
    problems: [],
    past: [],
    future: [],
    last: undefined,
  };
}

const nowOf = ({ doc, sheet, text, good, problems, notes }: Session): Now => ({
  doc,
  sheet,
  text,
  good,
  problems,
  ...(notes ? { notes } : {}),
});

// What the panel shows with the positions in sight.
export const withNotes = ({ notes, text, doc }: Now): string =>
  notes?.live ? notes.text : fullText(notes?.text ?? '', text, doc, dress);

// The lines kept from the panel stop being what was typed.
const settled = (notes: Now['notes']) => (notes ? { notes: { ...notes, live: false } } : {});

function push(s: Session, next: Now, kind: string | undefined, at: number): Session {
  const same = !!kind && s.last?.kind === kind && at - s.last.at < TOGETHER;
  return {
    ...next,
    past: same ? s.past : [...s.past, nowOf(s)].slice(-PAST),
    future: [],
    last: kind ? { kind, at } : undefined,
  };
}

// A change made on the drawing: the text follows, only where it must. `kind` groups what is one act.
export function changed(s: Session, doc: Diagram, kind?: string, at = Date.now()): Session {
  // A name written back as it was is no change, and leaves nothing to undo.
  if (doc === s.doc || writeDiagram(doc, 0) === writeDiagram(s.doc, 0)) return s;
  const drawn = placed(doc);
  const good = syncMermaid(s.good, drawn, dress);
  // A line being written that does not read yet is left as it is.
  const text = s.text === s.good ? good : syncMermaid(s.text, drawn, dress);
  const next = { doc: drawn, sheet: s.sheet, text, good, problems: s.problems };
  return push(s, { ...next, ...settled(s.notes) }, kind, at);
}

// What is typed in the code panel, with the positions in sight (`full`) or without.
export function typed(s: Session, text: string, full = false, at = Date.now()): Session {
  const read = s.notes?.live ? s.notes.read : withNotes(s);
  const applied = full
    ? applyFull(s.doc, read, text, dress)
    : applyText(s.doc, s.good, text, dress);
  // Pasted with its `%% otea` lines while they are out of sight: they are read, and not shown.
  const said = full || WHOLE.test(text) ? stripMeta(text) : text;
  const notes = full
    ? { notes: { text, live: true, read: applied.ok ? text : read } }
    : settled(s.notes);
  if (!applied.ok) return { ...s, text: said, problems: applied.problems, ...notes };
  const doc = placed(applied.diagram);
  const next = { doc, sheet: s.sheet, text: said, good: said, problems: [], ...notes };
  return push(s, next, 'type', at);
}

// A text that says nothing of places, pasted: the boxes already there, by the same name, stay where
// they were, and so do the shapes of the arrows between them.
function keeping(doc: Diagram, had: Diagram): Diagram {
  const before = new Map(had.nodes.map((n) => [n.id, n.label]));
  const same = new Set(doc.nodes.filter((n) => before.get(n.id) === n.label).map((n) => n.id));
  const positions = { ...doc.positions };
  for (const id of same) {
    const p = had.positions[id];
    if (p) positions[id] = p;
  }
  const paths = { ...doc.paths };
  for (const e of doc.edges) {
    if (!same.has(e.from) || !same.has(e.to)) continue;
    const old = had.edges.find((q) => q.from === e.from && q.to === e.to);
    const hand = old && had.paths[old.id];
    if (hand) paths[e.id] = hand;
  }
  return { ...doc, positions, paths };
}

// Another diagram altogether; Undo brings the one before back.
export function opened(s: Session, doc: Diagram, source?: string, at = Date.now()): Session {
  const bare = source !== undefined && !/^\s*%%\s*otea\.pos\s/m.test(source);
  const fresh = sessionOf(
    bare ? keeping(doc, s.doc) : doc,
    source === undefined ? undefined : stripMeta(source),
  );
  const highest = Math.max(s.sheet, ...[...s.past, ...s.future].map((n) => n.sheet));
  return push(s, { ...nowOf(fresh), sheet: highest + 1 }, undefined, at);
}

export function undo(s: Session): Session {
  const back = s.past[s.past.length - 1];
  if (!back) return s;
  return {
    ...back,
    past: s.past.slice(0, -1),
    future: [nowOf(s), ...s.future],
    last: undefined,
  };
}

export function redo(s: Session): Session {
  const [next, ...future] = s.future;
  if (!next) return s;
  return { ...next, past: [...s.past, nowOf(s)], future, last: undefined };
}

// ---- kept in this browser ----

export const KEY = 'otea-diagram-playground';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function keep(store: Store, s: Session): boolean {
  try {
    store.setItem(KEY, JSON.stringify({ file: writeDiagram(s.doc, 0), text: s.good }));
    return true;
  } catch {
    return false;
  }
}

// Whether this diagram is that one, not a thing of it touched.
export function untouched(doc: Diagram, example: Diagram): boolean {
  const came = readDiagram(writeDiagram(sessionOf(example).doc, 0));
  return came.ok && writeDiagram(came.diagram, 0) === writeDiagram(doc, 0);
}

export function kept(store: Store): Session | undefined {
  try {
    const raw = JSON.parse(store.getItem(KEY) ?? 'null') as { file?: unknown; text?: unknown };
    if (typeof raw?.file !== 'string') return undefined;
    const read = readDiagram(raw.file);
    if (!read.ok) return undefined;
    const text = typeof raw.text === 'string' && openMermaid(raw.text).ok ? raw.text : undefined;
    return sessionOf(read.diagram, text);
  } catch {
    return undefined;
  }
}
