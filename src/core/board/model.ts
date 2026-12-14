// A board as Studio edits it: a row of steps laid on the two lanes (agents above, you below), the
// parts each step hands off, the creation form, how the item page is arranged and the instructions
// agents read. Every name is free text a person typed; a hidden id sits under every board, step,
// part (field or evidence) and choice, so a rename never breaks history, mentions or items.
//
// This module is pure and browser-safe: the server, the CLI, MCP and the web UI import it.

import type { Analysis } from './analysis.ts';

export const FIELD_KINDS = [
  'text',
  'long',
  'check',
  'choice',
  'multi',
  'level',
  'number',
  'date',
  'yesno',
  'url',
  'branch',
] as const;

export type FieldKind = (typeof FIELD_KINDS)[number];

export const EVIDENCE_KINDS = [
  'images',
  'video',
  'audio',
  'code',
  'log',
  'diagram',
  'file',
] as const;

export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export type PartKind = FieldKind | EvidenceKind;

// How a piece of evidence shows on the item page, for the kinds that show in more than one way.
// The first is the default.
export const EVIDENCE_SHOWS: Readonly<Partial<Record<EvidenceKind, readonly string[]>>> = {
  // ab: A and B judged blind, never named before and after (P5-4).
  images: ['gallery', 'one', 'ba', 'ab'],
  video: ['strip', 'player'],
};

// The fixed scale of the level kind, from least to most severe (the severity module's keys).
export const LEVELS = ['low', 'medium', 'high', 'critical'] as const;

// The kinds a "required only when…" can read: a value the item already carries.
export const WHEN_KINDS: readonly FieldKind[] = ['choice', 'multi', 'level', 'yesno'];

// The kinds whose values are the part's own choices.
export const CHOICE_KINDS: readonly FieldKind[] = ['choice', 'multi', 'check'];

export function isEvidenceKind(kind: string): kind is EvidenceKind {
  return (EVIDENCE_KINDS as readonly string[]).includes(kind);
}

export function isFieldKind(kind: string): kind is FieldKind {
  return (FIELD_KINDS as readonly string[]).includes(kind);
}

// A word's text per language, and a board's words by place (localize.ts).
export type Said = Readonly<Record<string, string | readonly string[]>>;
export type Snapshot = Readonly<Record<string, Said>>;

// `key` is the stable name a template gave it, which agents may use in place of its name (`--way`),
// and which a rename never changes. A thing the person added has none.
export type Choice = { id: string; name: string; key?: string };

// A field (something to fill) or a piece of evidence (something to show). Both share the board's
// one name space. `hint` is "Qué va aquí", the line agents read. `options` hold the choices of a
// choice, multi or checklist field. `show` is how evidence shows (EVIDENCE_SHOWS).
export type Part = {
  id: string;
  key?: string;
  name: string;
  kind: PartKind;
  hint: string;
  options: Choice[];
  show?: string;
  // "Empieza en…": the value a new item starts with, on choice (a choice id), level (a LEVELS key)
  // and yes-or-no ('yes' | 'no') fields; on a branch field, a branch name (Código en main: main).
  initial?: string;
  // "Otea protege esta rama", on a branch field only: pushes are allowed only while one of `push`
  // (step ids) is being done, never during its review, and merging only at Hecho. `repo` is the
  // field (part id) the repository's name is read from. `base` names the base branch the board
  // protects too: an agent pushes or merges into it only to bring in an item that is Hecho.
  guard?: Guard;
  // "Pide prueba", on a checklist only: each ticked point needs a proof in the round (a file, a
  // log line or a passing test; core/board/proofs.ts) before the step that hands it is handed off.
  proof?: boolean;
};

// `commit`: the field (part id) where an agent writes the short hash of the commit that landed on
// `base`; a handoff that records one checks that it is a commit of the base (and on the remote's
// branch of it, where the repo has a remote), not any text (P8-F1).
export type Guard = { push: string[]; repo?: string; base?: string; commit?: string };

// How a long text shows on the item page: as text, or as options side by side (### A · Name).
export const LONG_SHOWS = ['text', 'options'] as const;

// The kinds a "Empieza en…" reads.
export const INITIAL_KINDS: readonly FieldKind[] = ['choice', 'level', 'yesno'];

// The title is the one field every item has. It is not stored in `parts`: its ref is TITLE and its
// name is the board's `title`.
export const TITLE = 'title';

// Who does a step: you (the person) or any agent. Who reviews it: you, any agent, or nobody. An
// agent never reviews a step it did in that round: another agent does (engine.ts mayReview).
export type Doer = 'you' | 'any';
export type Reviewer = 'none' | 'you' | 'any';

// Required: always; only when another part the item already carries has a value; or never.
export type Requirement = 'always' | 'when' | 'no';

// `when` says which part and value make it required: a choice id, a level key, yes or no.
export type When = { part: string; value: string };

// One thing a step hands off. `fresh`: new in each round (evidence only), so a send-back empties it.
export type Hand = { ref: string; req: Requirement; when?: When; fresh: boolean };

// "At least N of": a step asks for `min` of the evidence parts in `parts` (each handed by the step
// and not required on its own), and the agent picks what fits. Its id is hidden, like every id.
export type Group = { id: string; name: string; parts: string[]; min: number };

// Where a way leads: a later step's id, or DONE.
export const DONE = 'done';
export const DROPPED = 'dropped';
export type Target = string;

// The instructions agents read on a step: when they take it, before they hand it off, and when an
// agent reviews it.
export type StepInstructions = { take: string; before: string; review: string };

// What an Entrega waits for besides its parts: `parts`, that none of the item's parts (the items it
// divides into) is still open; `blockers`, that nothing open blocks it, on any board.
export const WAITS = ['parts', 'blockers'] as const;
export type Wait = (typeof WAITS)[number];

// "Nota de la entrega": a note the doer writes with each handoff, kept with the round. `hint` is
// "Qué va aquí".
export type Note = { req: 'no' | 'always'; hint: string };

// `ways` are the alternatives to the default way (the next step, or DONE after the last one), and
// the earlier steps the doer may take the item back to ("o regresarlo a…", always with a reason,
// with no review, starting that step's next round). `back` is where a send-back lands: SAME (this
// step) or an earlier step's id.
// `skipWhenReady` (first step only, nobody reviews it): an item created with everything its Entrega
// asks for starts at the next step. `doerMayDrop`: an agent doing it may drop the item, saying why.
export const SAME = 'same';

// `lead`: while the item's `when` part holds its value, the step's default way is `to` (a later
// step or DONE) instead of the next step, and the next step is a way only when `ways` lists it.
// Pendientes' «Tu parte» leads to Hecho for a to-do the person does («Lo hago yo»: sí), so its
// primary closes it and no agent is ever handed it.
export type Lead = { to: Target; when: When };

export type Step = {
  id: string;
  key?: string;
  name: string;
  doer: Doer;
  reviewer: Reviewer;
  hand: Hand[];
  // The "at least N of" groups of evidence the handoff asks for; none when left out.
  groups?: Group[];
  ways: Target[];
  back: string;
  instructions: StepInstructions;
  note: Note;
  waits: Wait[];
  skipWhenReady: boolean;
  doerMayDrop: boolean;
  lead?: Lead;
};

// A step's settings that every new step starts with.
export function stepDefaults(): Pick<Step, 'note' | 'waits' | 'skipWhenReady' | 'doerMayDrop'> {
  return { note: { req: 'no', hint: '' }, waits: [], skipWhenReady: false, doerMayDrop: false };
}

// Where a part shows on the item page (Acomodar). The list row is `row`, an ordered list of refs.
export const ZONES = ['top', 'main', 'side', 'hidden'] as const;
export type Zone = (typeof ZONES)[number];

// The cap on the agents' own items: they add items only while fewer than `n` wait for you.
export type Cap = { on: boolean; n: number };

// "Se divide en": the board each item's parts are on (a board's hidden id, or SAME for this board),
// and whether a part is always part of one (`always`: it is never created alone).
export type Split = { board: string; always: boolean };

// Who may discard ("Descartar lo haces tú, desde la página o pidiéndoselo a un agente / solo desde
// la página") and the motives a discard names (each one its own closed state).
export type Drop = { by: 'page' | 'anyone'; motives: Choice[] };

// How the published list shows its items, and what it groups them by: a part id (a choice, level
// or yes-or-no field), STEP or MOTIVE.
export type ListView = { as: 'list' | 'table'; group?: string };
export const STEP = 'step';
export const MOTIVE = 'motive';

// Two places Acomodar lays out besides the parts: the rounds of the review, and the item's parts.
export const ROUNDS = 'rounds';
export const PARTS = 'parts';
export const PLACES: readonly string[] = [ROUNDS, PARTS];

export const BOARD_SCHEMA = 2;

export type BoardDefinition = {
  schema: typeof BOARD_SCHEMA;
  name: string;
  // What each item is called ("Criatura").
  item: string;
  icon: string;
  // The name of the title field ("Título").
  title: string;
  parts: Record<string, Part>;
  // The creation form, besides the title, which it always asks for.
  form: { ref: string; required: boolean }[];
  steps: Step[];
  // Parts that can be filled at any time, whatever the step.
  anytime: string[];
  layout: Record<string, Zone>;
  row: string[];
  // "Sobre este tablero" and "Cuando no hay nada que hacer".
  about: string;
  idle: string;
  cap: Cap;
  // Titles of the sample items the previews draw; never items of the board.
  samples: string[];
  // The template it was copied from, for the record only: nothing reads it, so a later release that
  // changes or removes the template leaves this board as it is.
  template?: string;
  // The language the board was made in: what an agent, and any reader with no language of its own,
  // reads it in.
  // A plain string, not one of today's languages: a board made by a later release, in a language
  // this one does not speak, still reads (in the language asked, else the closest it has).
  lang?: string;
  // The words its template gave it, in every language, by where each lives (localize.ts). A word
  // the person changed has none: their text stands, in every language.
  snapshot?: Snapshot;
  split?: Split;
  drop: Drop;
  // Whether an agent may record, with `otea relay`, a decision the person gave in the chat. Off,
  // the agent asks the person (`otea ask`) and the person decides on the desk. Never verifiable:
  // the quote is the agent's word, so a relayed decision always reads as relayed.
  relay: boolean;
  list: ListView;
  // The other boards a template set made with this one (their hidden ids): Producto's two boards
  // open each other ("Abrir Errores"), and Studio's home says they were made together.
  madeWith?: string[];
  // Which of its fields plays each role of the analysis views (core/board/analysis.ts): effort,
  // risk, impact, area, due. A view shows only once the roles it needs are mapped.
  analysis?: Analysis;
};

// A board's settings that every new board starts with.
export function boardDefaults(): Pick<BoardDefinition, 'drop' | 'relay' | 'list'> {
  return { drop: { by: 'anyone', motives: [] }, relay: true, list: { as: 'list' } };
}

// A selection in the editor: what a problem, a change or a "¿por qué está aquí?" points at.
export type Selection =
  | { kind: 'step'; id: string }
  | { kind: 'part'; id: string; step?: string }
  | { kind: 'form' }
  | { kind: 'done' }
  | { kind: 'about' }
  | { kind: 'anytime' };

export function stepById(def: BoardDefinition, id: string): Step | undefined {
  return def.steps.find((step) => step.id === id);
}

export function stepIndex(def: BoardDefinition, id: string): number {
  return def.steps.findIndex((step) => step.id === id);
}

// A part by ref, the title included; undefined for a ref that names nothing.
export function partOf(def: BoardDefinition, ref: string): Part | undefined {
  if (ref === TITLE) return { id: TITLE, name: def.title, kind: 'text', hint: '', options: [] };
  return def.parts[ref];
}

export function isEvidence(part: Part): boolean {
  return isEvidenceKind(part.kind);
}

// The members of a group that count only files of the round (their hand is new each round), by ref.
// Counting discards the older files of exactly these, so these are what the group says are new.
export function freshMembers(step: Step, group: Group): string[] {
  return group.parts.filter((ref) => step.hand.find((hand) => hand.ref === ref)?.fresh === true);
}

// Whether every member is new in each round: a send-back then empties the whole group.
export function groupFresh(step: Step, group: Group): boolean {
  return group.parts.length > 0 && freshMembers(step, group).length === group.parts.length;
}

// The motive of a discard, by id.
export function motiveById(def: BoardDefinition, id: string): Choice | undefined {
  return def.drop.motives.find((motive) => motive.id === id);
}

// The protected branch field, with its guard, when the board has one. A part the board no longer
// uses (left in `parts` for undo and reuse, as when a step that handed it was removed or an agent's
// draft left it out) is no field of the board, and guards nothing (P5-R3-2): the board Studio shows
// with no branch field gates no push, and tells no agent it may push.
export function guardedBranch(def: BoardDefinition): (Part & { guard: Guard }) | undefined {
  const used = usedRefs(def);
  return Object.values(def.parts).find(
    (part): part is Part & { guard: Guard } =>
      part.kind === 'branch' && part.guard !== undefined && used.has(part.id),
  );
}

// The base a board works straight on, with no branches (Código en main): its protected branch
// starts at its base, so a push of the base is the item's own push and nothing is merged.
export function workedBase(def: BoardDefinition): string | undefined {
  const part = guardedBranch(def);
  const base = part?.guard.base;
  return base !== undefined && part?.initial === base ? base : undefined;
}

// Whether a board's items name a branch at all, protected or not: without one (To-dos, or a board of
// a person who handles git) there is no branch or worktree to tell an agent about.
export function namesBranch(def: BoardDefinition): boolean {
  const used = usedRefs(def);
  return Object.values(def.parts).some((part) => part.kind === 'branch' && used.has(part.id));
}

// Whether each item is done on a branch of its own, so in a worktree of its own.
export function worksOnBranches(def: BoardDefinition): boolean {
  return namesBranch(def) && workedBase(def) === undefined;
}

// The default way out of a step: the next step, or DONE after the last.
export function defaultWay(def: BoardDefinition, stepId: string): Target {
  const index = stepIndex(def, stepId);
  return def.steps[index + 1]?.id ?? DONE;
}

// Every part a draft uses: on the form, in a handoff or at any time. Unused parts stay in `parts`
// (so undo and reuse keep them) but are not part of the board's name space.
export function usedRefs(def: BoardDefinition): Set<string> {
  return new Set([
    ...def.form.map(({ ref }) => ref),
    ...def.steps.flatMap(({ hand }) => hand.map(({ ref }) => ref)),
    ...def.anytime,
  ]);
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}
