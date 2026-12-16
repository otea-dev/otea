import {
  type BoardDefinition,
  isEvidence,
  partOf,
  stepById,
} from '../../../../src/core/board/model.ts';
import { evidenceModules } from '../../../../src/core/placement.ts';
import { diffOrigin, latestFirst, pairIn } from '../../evidence.ts';
import { t } from '../../i18n/i18n.ts';
import { namePairs, type Round } from '../../rounds.ts';
import type { Evidence, Layout } from '../../types.ts';

// Reviewing an item on the phone (mobile mock 2): the rounds of the step under review as one
// segmented control, newest first, each with what the agent delivered, its evidence and what you
// asked of it the round before. The rounds are read by rounds.ts, which numbers them as the step
// engine does (core/board/history.ts): nothing is counted here.

// How a round ended: still yours to judge, sent back, approved, closed, or decided by an agent that
// relayed your word (never read as yours); null while it is not.
export type RoundTag = 'yours' | 'sentBack' | 'approved' | 'closed' | 'relayed' | null;

export type PhoneRound = {
  n: number;
  by: string;
  at: string;
  note?: string;
  evidence: Evidence[];
  tag: RoundTag;
  // Your note when you sent this round back.
  reason?: string;
  // What you asked of it: your note on the round before.
  asked?: { n: number; text: string };
  // On a board, the step it was handed off from.
  step?: string;
};

const TAG = { 'sent-back': 'sentBack', approved: 'approved', closed: 'closed' } as const;

// yours: the item is on your turn, so the last round waits for your verdict.
export function phoneRounds(rounds: readonly Round[], yours: boolean): PhoneRound[] {
  return rounds
    .map((r, i): PhoneRound => {
      const before = rounds[i - 1];
      const asked = before?.verdict?.kind === 'sent-back' ? before.verdict.reason : undefined;
      const last = i === rounds.length - 1;
      const tag: RoundTag = r.verdict
        ? r.verdict.relayedBy
          ? 'relayed'
          : TAG[r.verdict.kind]
        : last && yours
          ? 'yours'
          : null;
      const reason = r.verdict?.kind === 'sent-back' ? r.verdict.reason : undefined;
      return {
        n: r.n,
        by: r.by.name,
        at: r.endedAt,
        ...(r.note ? { note: r.note } : {}),
        evidence: r.evidence,
        ...(r.step ? { step: r.step } : {}),
        tag,
        ...(reason ? { reason } : {}),
        ...(asked && before ? { asked: { n: before.n, text: asked } } : {}),
      };
    })
    .reverse();
}

export function roundTagWord(tag: RoundTag): string {
  return tag ? t(`phone.r.${tag}`) : '';
}

export function splitEvidence(evidence: readonly Evidence[]): {
  images: Evidence[];
  files: Evidence[];
} {
  // The branch's own diff leads the files, the agent's diff file after it (D-492953).
  const lead = (e: Evidence) => (diffOrigin(e, evidence) === 'branch' ? 0 : 1);
  return {
    images: evidence.filter((e) => e.kind === 'image'),
    files: evidence.filter((e) => e.kind !== 'image').sort((a, b) => lead(a) - lead(b)),
  };
}

// A before and its after side by side in a list, where the first of them stood.
function pairedUp(files: readonly Evidence[]): Evidence[] {
  const out: Evidence[] = [];
  for (const e of files) {
    if (out.includes(e)) continue;
    const pair = pairIn(files, e);
    if (pair) out.push(pair.before, pair.after);
    else out.push(e);
  }
  return out;
}

export type FileChange = {
  name: string;
  kind: Evidence['kind'];
  change: 'new' | 'changed' | 'gone' | 'same';
};

// How a file of a round stands against the round before: new by name, changed when the name came
// again with other contents, the same when its contents did not change.
function changeOf(e: Evidence, was: ReadonlyMap<string, Evidence>): 'new' | 'changed' | 'same' {
  const old = was.get(e.filename);
  if (!old) return 'new';
  return old.sha256 === e.sha256 ? 'same' : 'changed';
}

// From one round's files to the next, by name: what came new, what changed, what stayed, what is
// gone.
export function compareFiles(older: readonly Evidence[], newer: readonly Evidence[]): FileChange[] {
  const was = new Map(older.map((e) => [e.filename, e]));
  const now = new Set(newer.map((e) => e.filename));
  const of = (e: Evidence, change: FileChange['change']): FileChange => ({
    name: e.filename,
    kind: e.kind,
    change,
  });
  const marked = newer.map((e) => of(e, changeOf(e, was)));
  return [
    ...marked.filter((c) => c.change === 'new'),
    ...marked.filter((c) => c.change !== 'new'),
    ...older.filter((e) => !now.has(e.filename)).map((e) => of(e, 'gone')),
  ];
}

// The pictures of two rounds, paired to be seen side by side (P5-5: Comparar listed file names only),
// by name, never by their place (P5-R3-1): namePairs, over the pictures alone.
export function imagePairs(
  older: readonly Evidence[],
  newer: readonly Evidence[],
): { before?: Evidence; after?: Evidence }[] {
  const images = (files: readonly Evidence[]) => files.filter((e) => e.kind === 'image');
  return namePairs(images(older), images(newer));
}

// Each file of a round marked against the round before, by its id; nothing on a first round.
// `blind`: the compare parts judged blind, by module id (blindPartsOf). Their files go unmarked: the
// old round's image read «igual» and gave away which was old (P5-R2-2).
export function fileMarks(
  older: readonly Evidence[],
  newer: readonly Evidence[],
  blind: ReadonlySet<string> = new Set(),
): Map<number, 'new' | 'changed' | 'same'> {
  if (older.length === 0) return new Map();
  const was = new Map(older.map((e) => [e.filename, e]));
  return new Map(
    newer
      .filter((e) => e.module === null || !blind.has(e.module))
      .map((e) => [e.id, changeOf(e, was)]),
  );
}

// Whether the phone docks "Dejar una nota" at the bottom: while an agent works on it, unless the
// item is stuck, where Retomar and Reasignar are what you need (a note to a gone agent waits).
export function notesDock(mode: string, canLeave: boolean): boolean {
  return canLeave && mode !== 'stuck';
}

// How many attachments of the round the person has not opened in the reader yet: Aprobar says so in
// one line, without holding the move. They are attachments, not files: the same content attached
// twice (an agent's diff and Otea's branch diff) is one, read once either of them is opened. An
// attachment with no hash is not known to be the same as another, so each counts.
export function unopenedOf(
  evidence: readonly { id: number; sha256?: string }[],
  opened: ReadonlySet<number>,
): { unopened: number; total: number } {
  const contents = new Map<string, boolean>();
  for (const { id, sha256 } of evidence) {
    const key = sha256 ? `sha:${sha256}` : `id:${id}`;
    contents.set(key, (contents.get(key) ?? false) || opened.has(id));
  }
  return {
    unopened: [...contents.values()].filter((read) => !read).length,
    total: contents.size,
  };
}

// How many files a set holds, counted as «not read one by one yet» counts them (the same bytes
// attached twice are one): the one number the evidence header, the fold of earlier rounds and the
// line beside Aprobar all say, so they never give two denominators for one reader.
export function distinctFiles(evidence: readonly { id: number; sha256?: string }[]): number {
  return unopenedOf(evidence, new Set()).total;
}

// The board part each evidence module is, by module id: the same file attached to two parts (a
// recording and its frames strip) then reads as two parts, not as a duplicate. A module without a
// part's name (a preset's) is left out, and its files read by their kind.
export function partNames(layout: Layout): Map<string, string> {
  const names = new Map<string, string>();
  for (const entry of evidenceModules(layout)) {
    if (entry.label !== undefined) names.set(entry.id, entry.label);
  }
  return names;
}

// What the reader reads, on the desk as on the phone: the newest round's files, images first, each
// marked against the round before; or, when no round was handed yet, every file of the item.
export function readerOf(
  rounds: readonly PhoneRound[],
  evidence: readonly Evidence[],
  blind: ReadonlySet<string> = new Set(),
): { files: Evidence[]; marks: Map<number, 'new' | 'changed' | 'same'> } {
  const [newest, prior] = rounds;
  const { images, files } = splitEvidence(newest ? newest.evidence : latestFirst(evidence));
  return {
    files: pairedUp([...images, ...files]),
    marks: newest && prior ? fileMarks(prior.evidence, newest.evidence, blind) : new Map(),
  };
}

// What a step handed off that is not a file (Commit en main): its fields that hold a value, by name,
// in the step's order. A step that hands off only fields still shows what it delivered.
// `long` marks a long-text field: its value is Markdown, drawn as such, never read raw (IDEA2-2).
// `options`: a long field the board shows as options (`show: 'options'`), drawn as the desk draws
// them, gains and costs apart (P7-R2-5).
export type HandedField = {
  ref: string;
  name: string;
  value: string;
  long: boolean;
  options?: boolean;
};

export function handedFields(
  def: BoardDefinition,
  step: string | null,
  fields: Readonly<Record<string, unknown>>,
): HandedField[] {
  const on = step ? stepById(def, step) : undefined;
  if (!on) return [];
  return on.hand.flatMap(({ ref }) => {
    const part = partOf(def, ref);
    const value = fields[ref];
    if (!part || isEvidence(part) || value === undefined || value === null || value === '')
      return [];
    return [
      {
        ref,
        name: part.name,
        value: typeof value === 'string' ? value : JSON.stringify(value),
        long: part.kind === 'long',
        ...(part.kind === 'long' && part.show === 'options' ? { options: true } : {}),
      },
    ];
  });
}

// One line of a Markdown value, for a folded summary (Lo pedido): its first line of prose, without
// its marks. A heading or a table is read only when the value holds nothing else (DR2-22: the fold
// showed «## Problema» and pipe tables raw).
export function requestLine(markdown: string): string {
  // Emphasis marks go, but an underscore inside a word (user_name) is not one, as in CommonMark,
  // and code keeps every character it holds (P7-10).
  const marks = (s: string) =>
    s
      .replace(/(\*\*|\*|~~)(\S(?:.*?\S)?)\1/g, '$2')
      .replace(/(?<![\p{L}\p{N}_])(__|_)(\S(?:.*?\S)?)\1(?![\p{L}\p{N}_])/gu, '$2');
  const inline = (s: string) =>
    s
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .split(/(`[^`]*`)/)
      .map((part, at) => (at % 2 ? part.slice(1, -1) : marks(part)))
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
  let fenced = false;
  let heading = '';
  let table = '';
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || line === '' || /^([-*_])(\s*\1){2,}$/.test(line)) continue;
    if (line.startsWith('|')) {
      if (!table && !/^\|[\s|:-]+\|?$/.test(line))
        table = line
          .split('|')
          .map((cell) => inline(cell))
          .filter(Boolean)
          .join(' · ');
      continue;
    }
    const head = /^#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (head) {
      heading ||= inline(head[1] ?? '');
      continue;
    }
    const prose = inline(
      line.replace(/^(>\s*)+/, '').replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, ''),
    );
    if (prose) return prose;
  }
  return heading || table;
}
