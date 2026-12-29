import {
  type BoardDefinition,
  isEvidence,
  partOf,
  stepById,
} from '../../../../src/core/board/model.ts';
import { markKey } from '../../../../src/core/hand-in.ts';
import { changeOf, marksOf, pairRounds } from '../../../../src/core/pairing.ts';
import { evidenceModules } from '../../../../src/core/placement.ts';
import { diffOrigin, latestFirst, pairIn } from '../../evidence.ts';
import { t } from '../../i18n/i18n.ts';
import type { Round } from '../../rounds.ts';
import type { Evidence, Layout } from '../../types.ts';

// Reviewing an item on the phone (mobile mock 2): the rounds of the step under review, newest
// first, each with what the agent delivered, its evidence and what you asked of it the round
// before. The rounds are read by rounds.ts, which numbers them as the step
// engine does (core/board/history.ts): nothing is counted here.

// How a round ended: still yours to judge, sent back, approved, closed, or decided by an agent that
// relayed your word (never read as yours); null while it is not.
export type RoundTag = 'yours' | 'sentBack' | 'approved' | 'closed' | 'relayed' | null;

export type PhoneRound = {
  n: number;
  by: string;
  at: string;
  // When it ended with a verdict (the send-back, the approval): `at` is its hand-off.
  verdictAt?: string;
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
        ...(r.verdict ? { verdictAt: r.verdict.at } : {}),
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

// From one round's files to the next, by the one pairing (src/core/pairing.ts): what came new, what
// changed, what stayed (the same bytes, under whatever name), what is gone.
export function compareFiles(older: readonly Evidence[], newer: readonly Evidence[]): FileChange[] {
  const of = (e: Evidence, change: FileChange['change']): FileChange => ({
    name: e.filename,
    kind: e.kind,
    change,
  });
  const pairs = pairRounds(older, newer);
  const marked = pairs.flatMap((pair) => (pair.after ? [of(pair.after, changeOf(pair))] : []));
  return [
    ...marked.filter((c) => c.change === 'new'),
    ...marked.filter((c) => c.change !== 'new'),
    ...pairs.flatMap((pair) => (pair.after ? [] : pair.before ? [of(pair.before, 'gone')] : [])),
  ];
}

// Each file of a round marked against the round before, by its id; nothing on a first round. The
// marks are the pairing's (src/core/pairing.ts, `marksOf`), the same the server's hand-in reads.
// `blind`: the compare parts judged blind, by module id (blindPartsOf).
export function fileMarks(
  older: readonly Evidence[],
  newer: readonly Evidence[],
  blind: ReadonlySet<string> = new Set(),
): Map<number, 'new' | 'changed' | 'same'> {
  return marksOf(older, newer, blind);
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
    const key = markKey({ id, sha256: sha256 ?? '' });
    contents.set(key, (contents.get(key) ?? false) || opened.has(id));
  }
  return {
    unopened: [...contents.values()].filter((read) => !read).length,
    total: contents.size,
  };
}

// How many files a set holds, counted as what was not opened is counted (the same bytes
// attached twice are one): the one number the evidence header, the fold of earlier rounds and the
// line beside Aprobar all say, so they never give two denominators for one reader.
export function distinctFiles(evidence: readonly { id: number; sha256?: string }[]): number {
  return unopenedOf(evidence, new Set()).total;
}

// What the delivery shows, one reading for the desk and the phone: after several rounds, the last one
// handed in apart from every other file. Null where there is no such split and every file is shown:
// one round or none, or, while the agent is at work or asks, files it attached since that round and
// has not handed in. `reviewing`: that round waits for the person's verdict.
export function deliveredOf(
  rounds: readonly PhoneRound[],
  evidence: readonly Evidence[],
  turn: 'human' | 'agent' | 'none',
  asking: boolean,
) {
  const [newest] = rounds;
  if (!newest || rounds.length < 2) return null;
  const since = (e: Evidence) => e.actor.kind !== 'human' && e.createdAt > newest.at;
  if ((turn === 'agent' || asking) && evidence.some(since)) return null;
  const reviewing = turn === 'human' && !asking;
  const current = new Set(newest.evidence.map(({ id }) => id));
  const here = new Set(newest.evidence.flatMap(({ sha256 }) => (sha256 ? [sha256] : [])));
  // The ones whose bytes this round holds already are not counted twice.
  const others = distinctFiles(
    evidence.filter(({ id, sha256 }) => !current.has(id) && !(sha256 && here.has(sha256))),
  );
  const fresh = distinctFiles(newest.evidence);
  return { n: newest.n, current, fresh, others, all: fresh + others, reviewing };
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
