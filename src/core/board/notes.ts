import {
  type AnyPlace,
  diagramSaid,
  moment,
  noteWhere,
  parsePlace,
  proposedArrowId,
} from '../note-place.ts';
import type { Profile } from '../profile.ts';
import { timeText } from '../time.ts';

export { moment };

// Notes from the person while an agent does a step (in-flight notes): the person leaves one without
// moving the item (no new step, round or lease), optionally on a piece of evidence already attached
// in the round; the agent reads it in the answers it already asks for (heartbeat, show, next,
// attach) and answers it with otea reply. A handoff waits until every note of the round is
// answered. The thread is the item's note_left and note_answered events; this module reads it and
// writes what agents read of it, in English, as the rest of what agents read (core/board/next.ts).

export const NOTE_LEFT = 'note_left';
export const NOTE_ANSWERED = 'note_answered';
// A review comment the person changed or took back while the review was still open (P5-3).
export const NOTE_EDITED = 'note_edited';
export const NOTE_WITHDRAWN = 'note_withdrawn';

// The piece of evidence a note is on: the very file the person saw (its evidence id, so a later
// file attached in its place leaves the note on the one seen), its name and part then, and for a
// recording, the moment in it; in a text, the line (its number when the viewer numbers it, and its
// text as seen); in a diagram, the node by its label; in an image, a point (x, y) or a zone (x, y,
// w, h), in percent of the image from its top left corner, to a tenth.
export type NoteAnchor = {
  evidence: number;
  filename: string;
  part?: string;
  partName?: string;
  seconds?: number;
  line?: number;
  quote?: string;
  // The quote is a whole paragraph of a document, not a phrase of it (P5-R2-8).
  whole?: true;
  node?: string;
  // In a PDF, the page (from 1) the point or zone is on (P5-6).
  page?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  // Where in the file, as one typed place (core/note-place.ts); a note kept before it holds only the
  // fields above, which `placeOf` reads as the place they meant.
  place?: AnyPlace;
  // The round the note was drawn on, when two were compared.
  round?: number;
};

// `profile`: the one the agent had declared when it answered (every event keeps it).
export type NoteAnswer = { text: string; at: string; by: string; profile?: Profile };

// A note and the moment it was left in: the step (by id and by name then), its round, how many of
// the step's required handoff deliverables were in (the handoff note not counted), the agent
// working then (`to`), and the anchor. `answer` once the agent answered.
export type ItemNote = {
  note: number;
  text: string;
  at: string;
  by: string;
  step: string;
  stepName: string;
  round: number;
  delivered: { done: number; of: number };
  to?: string;
  anchor?: NoteAnchor;
  answer?: NoteAnswer;
  // The agent that wrote it for the person (the assistant telling a worker what the person changed,
  // otea update --tell): the words are the person's change, the hand is the agent's, and no surface
  // signs it as the person's. `byAssistant` when that agent was the project's assistant.
  relayedBy?: string;
  byAssistant?: boolean;
  // A comment left while the person reviewed the round: it goes with a send-back, as a note of the
  // round it starts (`for`, that step and round), which the agent answers like any other; when the
  // person approves, it stays a note of the round reviewed, and nobody has to answer it.
  review?: { for: { step: string; round: number } };
  // The id the device that wrote it gave it: sent again under it, with the same words, it is this
  // note and no other.
  client?: string;
};

export type NoteEvent = {
  type: string;
  actor: { kind: 'human' | 'agent' | 'otea'; name: string };
  at: string;
  data: Record<string, unknown>;
  profile?: Profile;
};

// A stored anchor as the note keeps it; undefined for what is no anchor.
export function anchorOf(value: unknown): NoteAnchor | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.evidence !== 'number' || typeof raw.filename !== 'string') return undefined;
  return {
    evidence: raw.evidence,
    filename: raw.filename,
    ...(typeof raw.part === 'string' ? { part: raw.part } : {}),
    ...(typeof raw.partName === 'string' ? { partName: raw.partName } : {}),
    ...(typeof raw.seconds === 'number' ? { seconds: raw.seconds } : {}),
    ...(typeof raw.line === 'number' ? { line: raw.line } : {}),
    ...(typeof raw.quote === 'string' ? { quote: raw.quote } : {}),
    ...(raw.whole === true ? { whole: true as const } : {}),
    ...(typeof raw.node === 'string' ? { node: raw.node } : {}),
    ...(typeof raw.page === 'number' ? { page: raw.page } : {}),
    ...(typeof raw.x === 'number' ? { x: raw.x } : {}),
    ...(typeof raw.y === 'number' ? { y: raw.y } : {}),
    ...(typeof raw.w === 'number' ? { w: raw.w } : {}),
    ...(typeof raw.h === 'number' ? { h: raw.h } : {}),
    ...placeOfRaw(raw.place),
    ...(typeof raw.round === 'number' ? { round: raw.round } : {}),
  };
}

function placeOfRaw(value: unknown): { place?: AnyPlace } {
  if (value === undefined) return {};
  const parsed = parsePlace(value);
  return 'place' in parsed ? { place: parsed.place } : {};
}

function reviewOf(value: unknown): { review?: { for: { step: string; round: number } } } {
  const step = (value as { for?: { step?: unknown } } | null)?.for?.step;
  const round = (value as { for?: { round?: unknown } } | null)?.for?.round;
  return typeof step === 'string' && typeof round === 'number'
    ? { review: { for: { step, round } } }
    : {};
}

// The notes of a step's round: those left in it and the review comments sent back into it.
export function notesOfRound(
  thread: readonly ItemNote[],
  step: string | undefined,
  round: number,
): ItemNote[] {
  return thread.filter(
    (note) =>
      (note.step === step && note.round === round) ||
      (note.review !== undefined &&
        note.review.for.step === step &&
        note.review.for.round === round),
  );
}

function deliveredOf(value: unknown): { done: number; of: number } {
  const raw = (value ?? {}) as Record<string, unknown>;
  return {
    done: typeof raw.done === 'number' ? raw.done : 0,
    of: typeof raw.of === 'number' ? raw.of : 0,
  };
}

// The item's notes, oldest first, each with its answer once there is one.
export function notesOf(events: readonly NoteEvent[]): ItemNote[] {
  const notes = new Map<number, ItemNote>();
  for (const { type, actor, at, data, profile } of events) {
    if (typeof data.note !== 'number') continue;
    if (type === NOTE_LEFT) {
      const anchor = anchorOf(data.anchor);
      notes.set(data.note, {
        note: data.note,
        text: String(data.text ?? ''),
        at,
        by: actor.name,
        step: String(data.step ?? ''),
        stepName: String(data.stepName ?? data.step ?? ''),
        round: typeof data.round === 'number' ? data.round : 1,
        delivered: deliveredOf(data.delivered),
        ...(typeof data.to === 'string' ? { to: data.to } : {}),
        ...(data.relayed === true
          ? { relayedBy: actor.name, byAssistant: data.role === 'assistant' }
          : {}),
        ...(anchor ? { anchor } : {}),
        ...reviewOf(data.review),
        ...(typeof data.client === 'string' ? { client: data.client } : {}),
      });
    } else if (type === NOTE_EDITED) {
      const left = notes.get(data.note);
      if (!left || left.answer) continue;
      left.text = String(data.text ?? left.text);
      // A proposed change of a diagram, changed where it is (its words are the place).
      const anchor = anchorOf(data.anchor);
      if (anchor) left.anchor = anchor;
    } else if (type === NOTE_WITHDRAWN) {
      notes.delete(data.note);
    } else if (type === NOTE_ANSWERED) {
      const left = notes.get(data.note);
      if (!left || left.answer) continue;
      left.answer = {
        text: String(data.text ?? ''),
        at,
        by: actor.name,
        ...(profile
          ? { profile: { harness: profile.harness, model: profile.model, effort: profile.effort } }
          : {}),
      };
    }
  }
  return nameNewBoxes([...notes.values()]);
}

// A proposed arrow to a box the person proposed too names it as the box is called now.
function nameNewBoxes(notes: ItemNote[]): ItemNote[] {
  const names = new Map<string, string>();
  for (const { anchor } of notes) {
    const place = anchor?.place;
    if (place?.kind === 'proposal' && place.op === 'add-node' && place.id !== undefined)
      names.set(`${anchor?.evidence}:${place.id}`, place.label);
  }
  for (const note of notes) {
    const { anchor } = note;
    const place = anchor?.place;
    if (!anchor || place?.kind !== 'proposal' || place.op !== 'add-edge') continue;
    const from = names.get(`${anchor.evidence}:${place.from}`);
    const to = names.get(`${anchor.evidence}:${place.to}`);
    if (from === undefined && to === undefined) continue;
    note.anchor = {
      ...anchor,
      place: {
        ...place,
        ...(from === undefined ? {} : { fromName: from }),
        ...(to === undefined ? {} : { toName: to }),
      },
    };
  }
  return notes;
}

// The numbers of the notes still unanswered.
export function unansweredOf(notes: readonly ItemNote[]): number[] {
  return notes.filter(({ answer }) => !answer).map(({ note }) => note);
}

// The notes of the same review that speak only of what this one proposes to add: for a new box,
// the arrows to and from it and what was pinned on it or on them; for a new arrow, what was pinned
// on it. They go with it when it is taken back: the server takes them, and the page asks first
// when the person wrote words in one.
export function hangingFrom(added: ItemNote, thread: readonly ItemNote[]): ItemNote[] {
  const place = added.anchor?.place;
  if (place?.kind !== 'proposal') return [];
  const box = place.op === 'add-node' ? place.id : undefined;
  if (box === undefined && place.op !== 'add-edge') return [];
  const mates = thread.filter(
    (note) =>
      note.note !== added.note &&
      !note.answer &&
      note.step === added.step &&
      note.round === added.round &&
      note.anchor?.evidence === added.anchor?.evidence,
  );
  const arrows = new Set(place.op === 'add-edge' ? [proposedArrowId(place)] : []);
  const joining = mates.filter((note) => {
    const on = note.anchor?.place;
    if (on?.kind !== 'proposal' || on.op !== 'add-edge') return false;
    if (box === undefined || (on.from !== box && on.to !== box)) return false;
    arrows.add(proposedArrowId(on));
    return true;
  });
  const pinned = mates.filter((note) => {
    const on = note.anchor?.place;
    if (on?.kind === 'node') return box !== undefined && on.node === box;
    return on?.kind === 'edge' && arrows.has(on.edge);
  });
  return [...joining, ...pinned];
}

function and(words: readonly string[]): string {
  if (words.length < 2) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

function numbered(ns: readonly number[]): string {
  return ns.length === 1 ? `note ${ns[0]}` : `notes ${and(ns.map(String))}`;
}

const ANSWER = '"<your short answer>"';

function replyCommand(id: string, n: number): string {
  return `otea reply ${id} --note ${n} ${ANSWER}`;
}

// The note as quoted: its first line opens the quote, later lines indented under it. Nothing for a
// change proposed on a diagram with no words: its place says it.
function quoted(text: string, indent: string): string[] {
  if (text.trim() === '') return [];
  const [first = '', ...rest] = text.trim().split(/\r?\n/);
  const lines = [`"${first}`, ...rest.map((line) => `${indent}${line}`)];
  lines[lines.length - 1] += '"';
  return lines;
}

// An answered note is said in one line, cut here.
const BRIEF = 60;

function brief(text: string): string {
  const first = text.trim().split(/\r?\n/)[0] ?? '';
  return first.length <= BRIEF ? first : `${first.slice(0, BRIEF - 1).trimEnd()}…`;
}

// What was in when the note was left: where, when, and how many deliverables.
function contextText(note: ItemNote): string {
  const said = [
    ...(note.anchor ? [noteWhere(note.anchor)] : []),
    timeText(note.at),
    ...(note.delivered.of > 0
      ? [`when you had ${note.delivered.done} of ${note.delivered.of} handoff deliverables`]
      : []),
  ];
  return said.join(', ');
}

// The file and the place a note is on, then its words: «ui/PauseMenu.tsx · line 12 · "..."»; a zone
// says the command that cuts it out. Just the words for a note on no file, and just the place for one
// with no words.
function headed(id: string, note: ItemNote, words: string): string {
  if (!note.anchor) return words;
  const where = noteWhere(note.anchor, { crop: `otea crop ${id} --note ${note.note}` });
  return words === '' ? where : `${where} · ${words}`;
}

// At most this many answered notes are listed in next and show; the rest are counted.
const ANSWERED_SHOWN = 3;

// next's and show's block, when the round has notes: every unanswered note whole, with the command
// that answers it, and the newest answered ones in a line each; newest first.
export function notesBlock(id: string, notes: readonly ItemNote[], me?: string): string[] {
  if (notes.length === 0) return [];
  const open = unansweredOf(notes).length;
  const head = `Notes from the person: ${notes.length}, ${open === 0 ? 'all answered' : `${open} unanswered`}`;
  const lines = [head];
  const newest = [...notes].reverse();
  let answeredShown = 0;
  for (const note of newest) {
    if (note.answer) {
      answeredShown += 1;
      if (answeredShown > ANSWERED_SHOWN) continue;
      const who = note.answer.by === me ? 'you' : note.answer.by;
      const words = note.text.trim() === '' ? '' : `"${brief(note.text)}"`;
      lines.push(
        `  ${note.note} · ${headed(id, note, words)}`,
        `      ${who} answered ${timeText(note.answer.at)}`,
      );
      continue;
    }
    const [first = '', ...rest] = quoted(note.text, '      ');
    lines.push(
      `  ${note.note} · ${headed(id, note, first)}`,
      ...rest,
      `      unanswered: ${replyCommand(id, note.note)}`,
    );
  }
  const hidden = answeredShown - ANSWERED_SHOWN;
  if (hidden > 0) lines.push(`  and ${hidden} earlier, answered`);
  return lines;
}

// What a heartbeat or an attach adds while notes wait for an answer: each with the moment it was
// left in, and the command that answers it. Empty when none waits.
export function newNotesText(id: string, notes: readonly ItemNote[]): string {
  const open = notes.filter(({ answer }) => !answer);
  const keep = 'the step, round and lease stay as they are:';
  if (open.length === 0) return '';
  if (open.length === 1) {
    const [note] = open as [ItemNote];
    return [
      `New note from the person (note ${note.note}, unanswered):`,
      ...quoted(note.text, '  ').map((line, index) => (index === 0 ? `  ${line}` : line)),
      `  ${contextText(note)}`,
      `Answer it before you hand off; ${keep}`,
      `  ${replyCommand(id, note.note)}`,
    ].join('\n');
  }
  return [
    `New notes from the person (${open.length} unanswered):`,
    ...open.flatMap((note) => {
      const words = quoted(note.text, '    ').map((line, index) =>
        index === 0 ? `  Note ${note.note}: ${line}` : line,
      );
      return [
        ...(words.length === 0 ? [`  Note ${note.note}:`] : words),
        `    ${contextText(note)}`,
      ];
    }),
    `Answer each before you hand off; ${keep}`,
    ...open.map((note) => `  ${replyCommand(id, note.note)}`),
  ].join('\n');
}

// The Handoff checklist's line for the notes of the round, when it has any.
export function notesHandLine(notes: readonly ItemNote[]): string[] {
  if (notes.length === 0) return [];
  const open = unansweredOf(notes);
  const line = '  Notes from the person answered: required';
  if (open.length === 0) return [`  ✓${line.slice(1)}`];
  const verb = open.length === 1 ? 'is' : 'are';
  return [`  ✗${line.slice(1)} (${numbered(open)} ${verb} not)`];
}

// The refusal of a handoff while notes wait for an answer: which, and the command for the first.
export function notesRefusal(id: string, open: readonly number[]): string[] {
  if (open.length === 0) return [];
  const [first = 0, ...rest] = open;
  if (rest.length === 0)
    return [
      `Not handed off ${id}: note ${first} from the person is unanswered.`,
      `Answer it first: ${replyCommand(id, first)}`,
    ];
  return [
    `Not handed off ${id}: ${numbered(open)} from the person are unanswered.`,
    `Answer each first: ${replyCommand(id, first)} (then ${rest.map((n) => `--note ${n}`).join(', ')})`,
  ];
}

// The refusal of a set-aside for later while notes wait for an answer (P7-R3-8): the person may
// have asked for the item now; the first note in brief, and the command that answers it.
export function laterNotesRefusal(id: string, open: readonly ItemNote[]): string {
  const [first, ...rest] = open;
  if (!first) return '';
  const which =
    rest.length === 0
      ? `note ${first.note} from the person is unanswered`
      : `${numbered(open.map(({ note }) => note))} from the person are unanswered`;
  const each = rest.length === 0 ? 'it' : 'each';
  const said =
    first.text.trim() === '' && first.anchor
      ? (diagramSaid(first.anchor) ?? '')
      : `"${brief(first.text)}"`;
  return `Not set aside ${id}: ${which} (${said}). Answer ${each} first: ${replyCommand(id, first.note)}`;
}

// The line after otea reply: what is still unanswered, or that the item may be handed off.
export function repliedText(id: string, n: number, open: readonly number[]): string {
  const head = `Answered note ${n} on ${id}.`;
  if (open.length === 0) return `${head} Nothing left unanswered: you may hand it off.`;
  const [first = 0] = open;
  return `${head} Still unanswered: ${numbered(open)} (${replyCommand(id, first)}).`;
}

// What otea wait says when a note wakes it: each note in the person's words too, as an agent woken
// by a number alone acted without reading it (P7-R3-8).
export function waitNoteText(id: string, open: readonly ItemNote[]): string {
  const one = open.length === 1;
  const ns = open.map(({ note }) => note);
  return [
    `${id}: new ${one ? 'note' : 'notes'} from the person (${numbered(ns)}). Read ${one ? 'it' : 'them'}: otea show ${id}`,
    ...toldNotes(open),
  ].join('\n');
}

// Each note on a line of its own, by its number. A box, an arrow or a proposed change says what the
// note is about: the words alone do not.
export function toldNotes(notes: readonly ItemNote[]): string[] {
  return notes.flatMap(({ note, text, anchor }) => {
    const [first = '', ...rest] = quoted(text, '      ');
    const on = anchor ? diagramSaid(anchor) : undefined;
    return [`  ${note} · ${[on, first].filter(Boolean).join(' · ')}`, ...rest];
  });
}
