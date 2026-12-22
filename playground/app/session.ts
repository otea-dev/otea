// The diagram, its Mermaid text and what can be undone, as one value; and how it is kept in the
// browser. Pure but for the storage handed to it.

import { type Diagram, readDiagram, writeDiagram } from '../format/diagram.ts';
import { applyText, openMermaid } from '../format/mermaid-apply.ts';
import { META, type Problem } from '../format/mermaid-read.ts';
import { stripMeta, syncMermaid, writeMermaid } from '../format/mermaid-write.ts';
import { dress, placed } from './view.ts';

export type Now = {
  doc: Diagram;
  // Which diagram this is: another one opened is drawn anew, not as a change of the one before.
  sheet: number;
  // What the code panel holds, and the last of it that could be read: what the drawing shows.
  text: string;
  good: string;
  problems: Problem[];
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

const nowOf = ({ doc, sheet, text, good, problems }: Session): Now => ({
  doc,
  sheet,
  text,
  good,
  problems,
});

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
  return push(s, { doc: drawn, sheet: s.sheet, text, good, problems: s.problems }, kind, at);
}

// What is typed in the code panel.
export function typed(s: Session, text: string, at = Date.now()): Session {
  const applied = applyText(s.doc, s.good, text, dress);
  if (!applied.ok) return { ...s, text, problems: applied.problems };
  // Pasted with its `%% otea` lines: they are read, and not shown.
  const shown = text.split('\n').some((l) => META.test(l)) ? stripMeta(text) : text;
  const doc = placed(applied.diagram);
  return push(s, { doc, sheet: s.sheet, text: shown, good: shown, problems: [] }, 'type', at);
}

// Another diagram altogether; Undo brings the one before back.
export function opened(s: Session, doc: Diagram, source?: string, at = Date.now()): Session {
  const fresh = sessionOf(doc, source === undefined ? undefined : stripMeta(source));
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
