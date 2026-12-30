import { asksForDiagram } from '../diagram-asked.ts';
import { chooserLine } from '../diagram-guide.ts';
import { CHANGE_HUES, HUES, ICONS, LINES, type Liking, SHAPES } from '../diagram-look.ts';
import { type Actor, PERSON_READER } from '../item.ts';
import { plainLine } from '../quote.ts';
import { rulesSection, type TaskRules } from '../rules.ts';
import { timeText } from '../time.ts';
import { SHOTS_FOLDER } from '../width-lens.ts';
import { mappedScales, rolePart, viewsOf } from './analysis.ts';
import { choiceLines, type ItemChoice } from './choices.ts';
import {
  backTarget,
  backWaysOf,
  type GateAction,
  type GroupState,
  gateAt,
  groupRef,
  type ItemFacts,
  isClosed,
  isLandStep,
  type Linked,
  landStepOf,
  type Missing,
  NOTE_REF,
  NOTES_REF,
  type Position,
  reopenStep,
  startsWith,
  WAIT_BLOCKERS,
  WAIT_PARTS,
  waysOf,
  whenHolds,
} from './engine.ts';
import { mentionText } from './mentions.ts';
import {
  type BoardDefinition,
  DONE,
  freshMembers,
  type Group,
  guardedBranch,
  type Hand,
  isEvidence,
  LEVELS,
  motiveById,
  namesBranch,
  type Part,
  partOf,
  type Step,
  stepById,
  type Target,
  usedRefs,
} from './model.ts';
import { type ItemNote, notesBlock, notesHandLine, notesRefusal } from './notes.ts';
import { answersBlock, type ItemQuestion, waitingAnswerText } from './questions.ts';
import { langOf } from './reading.ts';
import {
  FIRST_SHOTS,
  type HandedIn,
  picturesOfPage,
  retakeLine,
  SHOTS_LOADED,
  type Sized,
} from './shots-advice.ts';
import { type Lang, LEVEL_SAID, TITLE_NAME, YES_NO_SAID, YES_NO_VALUE } from './template-words.ts';

// The one writer of what an agent reads: `next`'s answer for an item at a step, the refusal of a
// handoff and the line after one. Studio's "Lo que lee el agente" calls the same functions on the
// draft, so the preview is the real text. Agents read English, as the CLI and the API speak it; the
// board's own words (names, hints, instructions) appear as the person typed them.

export const DONE_NAME = 'Done';
export const DROPPED_NAME = 'Dropped';

// The send-back that started the round being done: the reviewer's note, who sent it (`by`) and
// when, and the review it came from (that step's name and round).
// `reopened`: the round began when the closed item was reopened (`step` is the closed state's name,
// `note` the reason), not with a send-back from a review.
export type SentBack = {
  note: string;
  by: Actor;
  at: string;
  step: string;
  round: number;
  reopened?: true;
  // The agent that relayed it as the person's word (otea relay): not the person's own decision.
  relayedBy?: string;
};

// Who a send-back or an approval came from, in the agent's words: the person, an agent, or an
// agent's word that the person said it.
function whoText(by: SentBack['by'], relayedBy: string | undefined): string {
  if (relayedBy !== undefined) return `relayed by ${relayedBy}`;
  return `by ${by.kind === 'human' ? 'the person' : by.name}`;
}

// The note's hint when the round was sent back and the step itself asks for no note.
export const SENT_BACK_HINT = 'what you changed since it was sent back';

export type NextInput = {
  id: string;
  title: string;
  position: Position;
  round: number;
  fields: Readonly<Record<string, unknown>>;
  // How many files each evidence part holds.
  evidence: Readonly<Record<string, number>>;
  // What the handoff still lacks (handoffCheck), for the ✗ marks.
  missing: readonly Missing[];
  // The item already holds a diagram of Otea's: its words are not asking for one again.
  hasDiagram?: true;
  // Where the person likes their diagrams to start; nothing said yet, the agent chooses.
  drawStyle?: Liking | undefined;
  // Where each "at least N of" group of the step stands, by the group's id (groupStates).
  groups?: Readonly<Record<string, GroupState>>;
  // The agent asking, when known.
  me?: string;
  // The agent started the new way (its first next --claim declared its profile: Otea noted it):
  // only it is given the one command that commits, hands in and waits.
  oneCommand?: true;
  // The Responsive check (Width Lens) the person accepted for this item's repository: its command as
  // accepted and whether it fails on faults (`fail`) or only informs. Otea never runs it: the
  // agent does, and hands in the folder it wrote (app/responsive.ts).
  responsive?: { run: string; mode: 'fail' | 'inform' };
  // What the item's waits read: its parts and what blocks it (names as people read them).
  parts?: readonly Linked[];
  blockers?: readonly Linked[];
  // Which of the open blockers an agent set aside for later.
  blockersAside?: readonly string[];
  // The board its parts are on, when the board divides (itself, for parts of the same kind).
  child?: BoardDefinition;
  // The person's rules that go with this item (app/rules.ts rulesFor); none when there is no rule.
  rules?: TaskRules;
  // The send-back that started this round, while the step is being done.
  sentBack?: SentBack;
  // The approval that started this round, when the reviewer said something with it (P6-11).
  approved?: SentBack;
  // The commit of the protected branch the person approved, as its handoff recorded it (short id).
  approvedTip?: string;
  // Otea tried to land the approved item and could not (app/landing.ts), and why: the land step is the
  // agent's, and this is what it is told first.
  oteaCouldNot?: string;
  // Otea lands the approved item (or waits for the remote, or for the person), so it is no agent's to
  // take (app/landing.ts `oteaLands`): said instead of a turn to do.
  oteaLands?: { state: string; why?: string };
  // The agent holding the item's live lease, and until when.
  // `ended`: its session is over, so nobody works the item although its lease still runs.
  holder?: { name: string; expiresAt: string; ended?: true };
  // The agent the person left a stuck item for (Reasignar), until an agent claims or moves it.
  leftFor?: string;
  // The notes the person left in this round of the step, oldest first.
  notes?: readonly ItemNote[];
  // The questions agents asked the person in this round of the step, oldest first.
  questions?: readonly ItemQuestion[];
  // The agents that did the step in this round, none of which may review it.
  did?: readonly string[];
  // The item that planned this one, while it still stands in the step it planned it in.
  plannedBy?: { id: string; step: string };
  // The item this one is part of (its parent), with its board and the step it stands on (none once
  // closed): what it decided is the context of this one.
  parent?: { id: string; title: string; board: string; step?: string };
  // What this one implements (an Idea a task was planned from), the same way: its decision is the
  // context of this one.
  implements?: { id: string; title: string; board: string; step?: string }[];
  // The note the doer handed this round off with, for its reviewer to read.
  handed?: { note: string; by: string };
  // Once Done: that its branch was merged, and the commit when given.
  merged?: { commit?: string };
  // Once Done by a land step that had nothing to merge: it was approved with no code change.
  nothingMerged?: true;
  // The option the person picked last, on an item that carries options.
  chosen?: ItemChoice;
  // The files the person waived this round: its handoff does not lack them.
  waived?: readonly { part: string; by: string; reason?: string }[];
  // The captures of the step's last round handed in, by part, with their sizes, after a send-back:
  // what to take again the same way (core/board/shots-advice.ts).
  earlier?: HandedIn & { parts: Readonly<Record<string, readonly Sized[]>> };
  // The diagrams of that round by part, each with its name and a path to open: what the new ones
  // start from.
  drawn?: Readonly<Record<string, readonly { path: string; name: string }[]>> | undefined;
  // Its place in the person's order (app/priority.ts): put on top (pin), or in the order they
  // fixed on the Matrix (rank); why next offers it before others.
  order?: { pin?: number; rank?: number };
  // A step whose work is handed in some other way than otea handoff (a board draft on its
  // Pedido): what comes after it and the command that hands it in, in place of the handoff's.
  handIn?: { after: string; command: string };
  // The line saying the person took the item up again after an agent set it aside (P5-R3-8).
  retaken?: string;
  // Without what an agent that read the item already knows: the board's words, the step's "Before
  // you hand it off" and the checklist lines that are met or not asked (otea board gives the
  // whole). Only when the reader asks for it (--brief): the whole is what every reading gives.
  brief?: true;
  // How Starts with gives the item's fields: one line each (the default), as one JSON object line
  // (what an MCP agent parses without reading `name: value` lines), not at all when the reader
  // sees the item's fields elsewhere, or the files alone when it sees the fields below (show).
  startsAs?: 'json' | 'none' | 'files';
  // Told, under `files`, of each field left out that an earlier step filled, and which step.
  onFrom?: (part: string, step: string) => void;
};

// Who holds the item and until when. A holder whose session ended works nothing: a reader who says
// someone is on it, from this line alone, would be wrong (field study 5, V7: «un trabajador lo tiene
// en marcha» about a worker that had died), so it says the session ended.
function heldLine(holder: NonNullable<NextInput['holder']>): string {
  const until = `Held by ${holder.name} until ${timeText(holder.expiresAt)}`;
  return holder.ended
    ? `${until}, but ${holder.name}'s session ended: nobody is working on it now, and any agent may take it over (otea claim).`
    : `${until}.`;
}

// Another agent's say on the item keeps the asking agent off it: a live lease it does not hold, or
// a stuck item the person left for someone else.
function heldElsewhere(input: NextInput): string | undefined {
  const { me, holder, leftFor, plannedBy } = input;
  if (me === undefined) return undefined;
  if (plannedBy)
    return `Waits for ${plannedBy.id}, which planned it, to leave ${plannedBy.step}: pick another item.`;
  if (holder && holder.name !== me) {
    return holder.ended
      ? heldLine(holder)
      : `Held by ${holder.name} until ${timeText(holder.expiresAt)}: pick another item.`;
  }
  if (!holder && leftFor !== undefined && leftFor !== me)
    return `Left for ${leftFor}: pick another item.`;
  return undefined;
}

// Whether the asking agent holds the item, and until when; or that it claims it before it starts,
// so no other agent takes it meanwhile.
function holdLine({ id, holder, me, brief }: NextInput): string {
  if (holder && holder.name === me && brief)
    return `You hold it until ${timeText(holder.expiresAt)}.`;
  if (holder && holder.name === me)
    return `You hold it until ${timeText(holder.expiresAt)}; your otea calls keep it; before a command that may take over 10 min: otea heartbeat ${id} --ttl 45m --doing "<what>".`;
  if (holder) return heldLine(holder);
  return `Claim it first: otea claim ${id} (otea next --claim takes and claims the next in one call).`;
}

function and(words: readonly string[], last = 'and'): string {
  if (words.length < 2) return words.join('');
  return `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`;
}

export function targetName(def: BoardDefinition, target: Target): string {
  if (target === DONE) return DONE_NAME;
  return stepById(def, target)?.name ?? target;
}

// The way an agent names (`--way "Animar"`, `--way Done`), as a target of the step; undefined when
// the step has no such way. A way is named by the step's name as `next` prints it, its id, or the
// stable key its template gave it (`land`, `doit`): the key stays the same when the board is read in
// another language or the step is renamed, so a command written once keeps working; the name an
// agent should copy is the one `next` prints.
export function wayByName(def: BoardDefinition, stepId: string, name: string): Target | undefined {
  const wanted = name.trim().toLocaleLowerCase();
  // Forward ways first, then the ways back to earlier steps (`--way "Triar"`).
  const ways = [...waysOf(def, stepId), ...backWaysOf(def, stepId)];
  const byName = ways.find((target) => {
    if (target === DONE) return ['done', 'hecho', DONE_NAME.toLowerCase()].includes(wanted);
    return target === name || targetName(def, target).trim().toLocaleLowerCase() === wanted;
  });
  return (
    byName ??
    ways.find((target) => target !== DONE && stepById(def, target)?.key?.toLowerCase() === wanted)
  );
}

function choiceNames(part: Part, value: unknown): string {
  const ids = Array.isArray(value)
    ? value.map(String)
    : typeof value === 'string' && value.startsWith('[')
      ? (JSON.parse(value) as unknown[]).map(String)
      : String(value)
          .split(',')
          .map((piece) => piece.trim());
  return ids.map((id) => part.options.find((choice) => choice.id === id)?.name ?? id).join(', ');
}

// "IDE-1 · Pantano vivo (Ideas, Planificar): what it decided is in otea show IDE-1".
function parentLine({ id, title, board, step }: NonNullable<NextInput['parent']>): string {
  const where = step ? `${board}, ${step}` : board;
  return `${id} · ${title} (${where}): what it decided is in otea show ${id}`;
}

function isEmpty(part: Part, input: NextInput): boolean {
  if (isEvidence(part)) return (input.evidence[part.id] ?? 0) === 0;
  const value = part.id === 'title' ? input.title : input.fields[part.id];
  if (value === undefined || value === null) return true;
  return Array.isArray(value) ? value.length === 0 : String(value).trim() === '';
}

function valueText(part: Part, input: NextInput, lang: Lang): string {
  if (isEvidence(part)) {
    const count = input.evidence[part.id] ?? 0;
    const waiver = input.waived?.find((each) => each.part === part.id);
    if (count === 0 && waiver)
      return `waived by ${waiver.by}${waiver.reason ? ` (${waiver.reason})` : ''}`;
    return count === 0 ? 'none yet' : count === 1 ? '1 file' : `${count} files`;
  }
  const value = part.id === 'title' ? input.title : input.fields[part.id];
  if (value === undefined || value === null || value === '') return '(empty)';
  // A level is stored as its key (low) and read as the board says it (baja), as show reads it.
  if (part.kind === 'level') return LEVEL_SAID[lang][String(value)] ?? String(value);
  if (part.kind === 'yesno') return YES_NO_VALUE[lang][String(value)] ?? String(value);
  if (['choice', 'multi', 'check'].includes(part.kind)) return choiceNames(part, value);
  const text = String(value).trimEnd();
  const most = input.brief ? VALUE_BRIEF : VALUE_WHOLE;
  const whole =
    text.length <= most
      ? text
      : `${text.slice(0, most - 1).trimEnd()}… (the whole of it: otea show ${input.id})`;
  // Every line of the value, the later ones indented under its name.
  return whole.split(/\r?\n/).join('\n    ');
}

// A value longer than this is given up to here in `Starts with`, and read whole with otea show. The
// one who takes the item needs what was asked: cut at the brief's length, a plain request cost a
// second command that printed the whole item and next's text again.
const VALUE_WHOLE = 2000;
const VALUE_BRIEF = 500;

const REASON: Readonly<Record<Missing['reason'], string>> = {
  group: 'not enough attached',
  missing: 'missing',
  not_new: 'only the one from an earlier round is attached',
  unchecked: 'boxes still open',
  unproved: 'points without proof',
  open: 'not finished',
};

// What a missing part says after its name: its reason, and for a checklist short of proof, the
// points that have none ("no proof yet: Paleta, Silueta").
function reasonText(missing: Missing): string {
  if (missing.reason === 'unproved' && missing.points?.length)
    return `no proof yet: ${missing.points.join(', ')}`;
  return REASON[missing.reason];
}

// How an agent proves a checklist point: a line of a log or a test of a report it attached, an
// evidence entry it attached, or a file it attaches for that point.
export function proveText(id: string): string {
  return `Prove each point with otea tick ${id} "<point>" --log <file>:<line> | --test "<test name>" | --evidence <n>, or otea attach ${id} <file> --point "<point>".`;
}

// "RT-4 in Implementar, RT-7 in Propuesta"
function inSteps(open: readonly Linked[]): string {
  return open.map(({ id, step }) => (step ? `${id} in ${step}` : id)).join(', ');
}

// "BUG-9 on Errores, in Arreglar, and BUG-11 on Errores, in Triar"
function onBoards(open: readonly Linked[]): string {
  const list = and(
    open.map(({ id, board, step }) => `${id} on ${board}${step ? `, in ${step}` : ''}`),
  );
  return open.at(-1)?.step ? `${list},` : list;
}

// What the note of the handoff says: the step's hint, or, on a round sent back where the step asks
// for no note and hints at none, what changed since.
function noteHint(step: Step, sentBack: boolean): string {
  const hint = step.note.hint.trim();
  if (hint || step.note.req === 'always') return hint;
  return sentBack ? SENT_BACK_HINT : '';
}

// Whether the handoff carries a note: the step asks for one, or the round was sent back.
function wantsNote(step: Step, input: NextInput): boolean {
  return step.note.req === 'always' || input.sentBack !== undefined;
}

// The note the handoff carries: always the first line of the Handoff when it needs one.
function noteLine(step: Step, input: NextInput): string[] {
  // Under review the note was handed already: the reviewer reads it above, it owes none.
  if (!isClosed(input.position) && input.position.phase !== 'doing') return [];
  if (!wantsNote(step, input)) return [];
  const missing = input.missing.some(({ ref }) => ref === NOTE_REF);
  const hint = noteHint(step, input.sentBack !== undefined);
  return [`  ${missing ? '✗' : '✓'} Note: required${hint ? ` (${hint})` : ''}`];
}

// The block a round sent back starts with: the note as the reviewer wrote it, then who, when and
// from which review.
// A reopened round starts with the reason it was reopened for, who reopened it and when.
function sentBackLines(sent: SentBack): string[] {
  const [first = '', ...rest] = sent.note.trim().split(/\r?\n/);
  const lead = sent.reopened ? 'Reopened' : 'Sent back to you';
  // A send-back with no words of its own went with the person's review comments (P4-7).
  const bare = first.trim() === '';
  const quoted = bare
    ? [`${lead} with the notes from the person above: answer each`]
    : [`${lead}: "${first}`, ...rest.map((line) => `  ${line}`)];
  if (!bare) quoted[quoted.length - 1] += '"';
  const who = whoText(sent.by, sent.relayedBy);
  const from = sent.reopened
    ? `after it was ${sent.step}`
    : `from the review of ${sent.step} round ${sent.round}`;
  return ['', ...quoted, `  ${who}, ${timeText(sent.at)}, ${from}`];
}

// The note an approval carried into this step: what the reviewer said, who and when.
function approvedLines(approved: SentBack): string[] {
  const [first = '', ...rest] = approved.note.trim().split(/\r?\n/);
  const quoted = [`Approved with a note: "${first}`, ...rest.map((line) => `  ${line}`)];
  quoted[quoted.length - 1] += '"';
  const who = whoText(approved.by, approved.relayedBy);
  return [
    '',
    ...quoted,
    `  ${who}, ${timeText(approved.at)}, from the review of ${approved.step} round ${approved.round}`,
  ];
}

// What the step waits for: the last lines of the Handoff.
function waitLines(step: Step, input: NextInput): string[] {
  const out: string[] = [];
  if (step.waits.includes('parts')) {
    const parts = input.parts ?? [];
    const open = parts.filter(({ closed }) => !closed);
    const name = input.child?.name ?? parts[0]?.board ?? 'Parts';
    out.push(
      parts.length === 0
        ? `  ✓ ${name} finished: none yet, so nothing holds the handoff; add them first if it has any`
        : open.length === 0
          ? `  ✓ ${name} finished: required`
          : `  ✗ ${name} finished: required (${open.length} of ${parts.length} open: ${inSteps(open)})`,
    );
  }
  if (step.waits.includes('blockers')) {
    const open = (input.blockers ?? []).filter(({ closed }) => !closed);
    const verb = open.length === 1 ? 'blocks' : 'block';
    out.push(
      open.length === 0
        ? '  ✓ Nothing open blocks it: required'
        : `  ✗ Nothing open blocks it: required (${onBoards(open)} ${verb} it)`,
    );
  }
  return out;
}

// The Parts section of a board that divides: how many are finished, and how to add one.
function partsLines(def: BoardDefinition, input: NextInput): string[] {
  const child = input.child ?? def;
  const parts = input.parts ?? [];
  const open = parts.filter(({ closed }) => !closed);
  const count =
    parts.length === 0
      ? `  ${child.name}: none yet`
      : `  ${child.name}: ${parts.length - open.length} of ${parts.length} finished${open.length > 0 ? ` (open: ${inSteps(open)})` : ''}`;
  const fields = child.form
    .filter(({ required }) => required)
    .flatMap(({ ref }) => {
      const part = partOf(child, ref);
      return part ? [` --field "${part.name}=…"`] : [];
    })
    .join('');
  return [
    count,
    `  Add one: otea create --collection "${child.name}" --parent ${input.id} --title "…"${fields}`,
  ];
}

// The protected branch of the item, by its value, and the repository it is in when the board says.
// `name` is the field's name; `named`, whether the item fills it. `unasked`, on an item that leaves
// it empty, is the condition under which the board asks for it, when the item does not meet it (a
// piece not in the repository): that item has no branch at all.
type ItemBranch = {
  value: string;
  name: string;
  named: boolean;
  repo?: string;
  push: string[];
  unasked?: string;
};

function branchOf(
  def: BoardDefinition,
  fields: Readonly<Record<string, unknown>>,
): ItemBranch | undefined {
  const branch = guardedBranch(def);
  if (!branch) return undefined;
  const value = String(fields[branch.id] ?? '').trim();
  const repo = branch.guard.repo ? String(fields[branch.guard.repo] ?? '').trim() : '';
  const unasked = value === '' ? unaskedWhen(def, branch.id, fields) : undefined;
  return {
    value,
    name: branch.name,
    named: value !== '',
    ...(repo ? { repo } : {}),
    push: branch.guard.push.flatMap((id) => stepById(def, id)?.name ?? []),
    ...(unasked === undefined ? {} : { unasked }),
  };
}

// When the board asks for a part only on conditions the item does not meet (every step that hands
// it asks for it "required only when…", and none of them holds): the first condition, in words.
// Undefined when the item takes the part: it is on the form or open at any time, a step asks for it
// always or leaves it optional, or a condition holds.
function unaskedWhen(
  def: BoardDefinition,
  ref: string,
  fields: Readonly<Record<string, unknown>>,
): string | undefined {
  if (def.form.some((entry) => entry.ref === ref) || def.anytime.includes(ref)) return undefined;
  const hands = def.steps.flatMap(({ hand }) => hand.filter((entry) => entry.ref === ref));
  const [first] = hands;
  if (!first?.when) return undefined;
  for (const hand of hands) {
    if (hand.req !== 'when' || !hand.when) return undefined;
    if (whenHolds(def, { fields }, hand.when.part, hand.when.value)) return undefined;
  }
  return whenWords(def, first.when);
}

function branchLines(
  def: BoardDefinition,
  step: Step,
  position: Position,
  input: NextInput,
): string[] {
  const branch = branchOf(def, input.fields);
  if (!branch) return [];
  // An item whose branch is empty has nothing to push or merge yet (P5-R3-2): never «you may push».
  if (!branch.named) return emptyBranchLines(input.id, step, position, def, branch);
  const base = guardedBranch(def)?.guard.base;
  const land = landStepOf(def);
  const landing = gateAt(def, position, 'merge').why === 'landing';
  // A forge merges the branch as its remote has it, which a clone without Otea's hook can push to
  // after the approval: the merge check, right before the merge, holds it to the approved tip
  // (P3C-R3-1).
  const at = input.approvedTip ? ` at ${input.approvedTip}` : '';
  const named = String(input.fields[guardedBranch(def)?.id ?? ''] ?? '').trim();
  const into = !base
    ? []
    : landing
      ? [
          `  ${base} is protected too: merge ${branch.value} into it now, in ${step.name}; the person approved ${input.id}${at}.`,
          ...(named === '' || named === base
            ? []
            : [
                `  Right before any merge, a forge's too (a script, a CLI or the PR's button), run otea check --gate merge --branch ${branch.value}; if it refuses, merge nothing and ask the person: otea ask ${input.id} "<question>".`,
              ]),
        ]
      : land
        ? [
            `  ${base} is protected too: push or merge ${branch.value} into it only in ${land.name}, once the person approved ${input.id}.`,
          ]
        : [
            `  ${base} is protected too: push or merge ${branch.value} into it only once ${input.id} is ${DONE_NAME}.`,
          ];
  // A round sent back is picked up by whoever is next, often in the main checkout: name the branch.
  // Only the doer is told (not a reviewer), and never to "continue on" the protected base itself.
  const resume =
    input.sentBack && 'phase' in position && position.phase === 'doing' && branch.value !== base
      ? [
          `  Continue on ${branch.value}${branch.repo ? ` in ${branch.repo}` : ''}: check it out (or its worktree) before editing; do not edit the main checkout.`,
        ]
      : [];
  return [
    ...resume,
    ...pushLines(def, step, position, branch),
    ...into,
    ...(landing && input.oteaCouldNot !== undefined
      ? [
          `  Otea tried to land ${input.id} and could not: ${input.oteaCouldNot} Landing it is yours now.`,
        ]
      : []),
    ...(landing ? landingRules(input.id, base) : []),
  ];
}

// How an approved item lands, said where it is the agent's to do (the worker text no longer carries
// it: it is read once an item lands, not on every claim): merge main into the branch first, push it
// normally, then main as the step says; with no remote nothing is pushed. Never force, never a rebase
// of a pushed branch, the worktree of an approved item is the item's own, and the person's approval
// already answered whether to integrate and to bring their folder up to date.
function landingRules(id: string, base: string | undefined): string[] {
  const into = base ?? 'the base';
  return [
    `  To land it: merge ${into} into the branch (git merge origin/${into}), push it normally, then push it to ${into} as the step says. With no remote (git remote prints nothing) there is nothing to push: git merge ${into} in the worktree and hand off with the branch's tip as the commit; Otea brings the person's ${into} up to it when that is safe, and when it is not the handoff says why and ${id} waits (otea ask). Never force push, never rebase a pushed branch.`,
    `  The worktree of an approved item (under .otea/worktrees/) is the item's, whichever agent made it: land from it as it is, and never ask for permission to use it. Once ${id} is Done: otea land sync ${id}; never git pull, merge or switch branches in the person's checkout yourself. The approval already answered whether to integrate or update their folder: never ask again; tell them only when land sync says it could not, with what it says.`,
  ];
}

// What is true of the push on an item that leaves its branch empty: with no branch the board asks
// of it, nothing is pushed at all; else nothing until it is set, then only that branch, while a step
// that pushes it is being done.
function emptyBranchLines(
  id: string,
  step: Step,
  position: Position,
  def: BoardDefinition,
  branch: ItemBranch,
): string[] {
  if (branch.unasked !== undefined)
    return [
      `  No branch: ${id} takes a ${branch.name} only when ${branch.unasked}, so push nothing for it.`,
    ];
  if (gateAt(def, position, 'push').why !== 'doing')
    return [`  ${branch.name} is empty: push nothing.`];
  return [
    `  ${branch.name} is empty: push nothing until it is set (otea update ${id} --field "${branch.name}=<branch>"); then push only that branch, while you do ${step.name}.`,
  ];
}

function pushLines(
  def: BoardDefinition,
  step: Step,
  position: Position,
  branch: ItemBranch,
): string[] {
  const where = `${branch.value}${branch.repo ? ` in ${branch.repo}` : ''}`;
  const land = landStepOf(def);
  const mergedWhen = land
    ? `once the person approves it, an agent merges it in ${land.name}`
    : `it can be merged only once it is ${DONE_NAME}`;
  const merge = `${mergedWhen.charAt(0).toUpperCase()}${mergedWhen.slice(1)}.`;
  const answer = gateAt(def, position, 'push');
  if (answer.why === 'doing') {
    // The land step itself is where the branch is merged; a step nobody reviews never freezes it.
    if (land?.id === step.id)
      return [
        `  ${where}: you may push while you do ${step.name}; it is merged here, in ${step.name}.`,
      ];
    if (step.reviewer === 'none')
      return [`  ${where}: you may push while you do ${step.name}; ${mergedWhen}.`];
    return [
      `  ${where}: you may push while you do ${step.name}. While it is reviewed it is frozen; ${mergedWhen}.`,
    ];
  }
  if (answer.why === 'review') {
    return [`  ${where} is frozen while ${reviewerName(step)} reviews it: do not push. ${merge}`];
  }
  const elsewhere = branch.push.length > 0 ? ` You may push in ${and(branch.push, 'or')}.` : '';
  return [`  ${where}: no pushes in ${step.name}.${elsewhere}`];
}

// How a closed item reads: Done, Dropped, or Dropped with its motive.
export function closedName(def: BoardDefinition, position: Position): string {
  if (!isClosed(position) || position.closed === DONE) return DONE_NAME;
  const motive = position.motive ? motiveById(def, position.motive) : undefined;
  return motive ? `${DROPPED_NAME} (${motive.name})` : DROPPED_NAME;
}

// ` --motive "Rechazado|Duplicado"` on a board with motives.
function motiveFlag(def: BoardDefinition): string {
  const names = def.drop.motives.map(({ name }) => name);
  return names.length === 0 ? '' : ` --motive "${names.join('|')}"`;
}

// The note flag a command shows: the hint as a <placeholder>, so it reads as what to write, never
// as the note itself.
function noteArg(hint: string): string {
  return `--note "<${hint}>"`;
}

// Where the note is the message to the person (saysMessage) the command has it, asked for or not:
// told to write one and given a command without it, an agent hands in with no message.
function noteFlag(def: BoardDefinition, step: Step, input: NextInput): string {
  if (!wantsNote(step, input))
    return saysMessage(def, step, input) ? ` ${noteArg(MESSAGE_HINT[langOf(def)])}` : '';
  return ` ${noteArg(noteHint(step, input.sentBack !== undefined) || 'what changed in this round')}`;
}

function whenText(def: BoardDefinition, hand: Hand): string {
  if (!hand.when) return 'required sometimes';
  return `required when ${whenWords(def, hand.when)}`;
}

// A "required only when…" as a sentence says it: «En el repositorio is yes».
function whenWords(def: BoardDefinition, when: NonNullable<Hand['when']>): string {
  const read = partOf(def, when.part);
  const value = read?.options.find(({ id }) => id === when.value)?.name ?? when.value;
  return `${read?.name ?? '…'} is ${value}`;
}

// What a group says of the files its counting discards: "each new this round" when it discards the
// older files of every part, "new this round: A, B" of some, nothing when it keeps them all.
// `fresh`: the names of the parts that count only this round's files (GroupState.fresh).
function freshWords(fresh: readonly string[] | undefined, parts: readonly string[]): string {
  if (!fresh || fresh.length === 0) return '';
  return fresh.length === parts.length
    ? ', each new this round'
    : `, new this round: ${fresh.join(', ')}`;
}

// "at least 1 of Screenshot, GIF, Video, Log": what a group asks of the handoff.
function groupWords(group: Group, def: BoardDefinition, step: Step): string {
  const name = (ref: string) => partOf(def, ref)?.name ?? ref;
  const names = group.parts.map(name);
  return `at least ${group.min} of ${names.join(', ')}${freshWords(freshMembers(step, group).map(name), names)}`;
}

// What "new this round" means, said once, to the one who hands off again after a send-back: the
// parts the step marks new need a file of this round, even an unchanged one; the rest carry over.
export const FRESH_RULE =
  'New this round means attached in this round: after a send-back, a file from an earlier round does not count, even when it did not change, so attach it again. Anything the step does not mark new this round carries over.';

// The step asks for evidence new in each round, alone or as a group.
function hasFresh(def: BoardDefinition, step: Step): boolean {
  return step.hand.some((hand) => {
    const part = partOf(def, hand.ref);
    return hand.fresh && part !== undefined && isEvidence(part);
  });
}

// Where a group stands: its state from the engine, or from what the handoff lacks.
function groupStateOf(group: Group, input: NextInput): GroupState | undefined {
  return (
    input.groups?.[group.id] ?? input.missing.find(({ ref }) => ref === groupRef(group.id))?.group
  );
}

// Each group's line, then its state once more as one JSON object line, `groups: {…}`, in the style
// of `fields: {…}`, for a reader that parses: by group name, how many it needs, how many hold a
// file, the parts it picks from and the ones that do.
function groupLines(def: BoardDefinition, step: Step, input: NextInput): string[] {
  const groups = step.groups ?? [];
  const states: Record<string, GroupState> = {};
  const lines = groups.map((group) => {
    const state = groupStateOf(group, input);
    const met = !input.missing.some(({ ref }) => ref === groupRef(group.id));
    if (state) states[group.name] = state;
    const have = state
      ? ` (${state.have} attached${state.held.length ? `: ${state.held.join(', ')}` : ''})`
      : '';
    return `  ${met ? '✓' : '✗'} ${group.name}: ${groupWords(group, def, step)}${have}`;
  });
  return Object.keys(states).length === 0
    ? lines
    : [...lines, `  groups: ${JSON.stringify(states)}`];
}

// What the step's "at least N of" groups mean for the one handing off, said once: pick what fits.
function groupRules(def: BoardDefinition, step: Step, input: NextInput): string[] {
  const groups = (step.groups ?? []).map(
    (group) =>
      `  ${group.name}: attach ${groupWords(group, def, step)} (the ones that fit this item; each with real content). Each one you attach counts once, and the handoff is refused while fewer than ${group.min} are attached.`,
  );
  // After a send-back, what the step marks new must be attached again; said once, where it applies.
  const again = input.sentBack !== undefined && hasFresh(def, step) ? [`  ${FRESH_RULE}`] : [];
  return [...groups, ...again];
}

function handLines(def: BoardDefinition, step: Step, input: NextInput): string[] {
  const lines = [
    ...noteLine(step, input),
    ...partLines(def, step, input),
    ...groupLines(def, step, input),
    ...notesHandLine(input.notes ?? []),
    ...waitLines(step, input),
  ];
  if (lines.length === 0) return ['  nothing required'];
  return input.brief ? lacking(lines) : lines;
}

// A brief checklist keeps what the handoff still lacks (a ✗ line and the hint under it): the lines
// met (✓), not asked (·) or optional are in the whole one.
function lacking(lines: readonly string[]): string[] {
  const kept: string[] = [];
  let keep = false;
  for (const line of lines) {
    if (/^ {2}\S/.test(line)) keep = line.startsWith('  ✗');
    if (keep) kept.push(line);
  }
  return kept.length === 0 ? ['  nothing lacks: hand it off'] : kept;
}

// How a diagram is handed in, and read back.
function diagramLine(lang: Lang, id: string): string {
  const read = `otea show ${id} --diagram all`;
  return lang === 'es'
    ? `como archivo .diagram.json o .mmd (Mermaid). Piensa qué debe entender la persona y elige (${chooserLine(lang)}); formato y ejemplo: otea diagram <forma>. La respuesta en title, por qué esa forma en why; viste cajas solo si ayuda. Mismos id entre rondas; detalles en description, no en más cajas; línea solo si hay relación real; grupos como zonas. Léelo: ${read}`
    : `as .diagram.json or .mmd (Mermaid). Think what the person has to understand, then choose (${chooserLine(lang)}); format and example: otea diagram <form>. The answer in title, why this form in why; dress boxes only if it helps. Same ids every round; details in description, not more boxes; a line only for a real relation; groups as zones. Read it: ${read}`;
}

// After a send-back: the diagram to start from, so one change asked is one change made. Said only
// where one was handed in, so no other reading carries it.
function startLine(lang: Lang, files: readonly { path: string; name: string }[]): string {
  const paths = files.map(({ path }) => path).join(', ');
  const names = files.map(({ name }) => plainLine(name)).join(', ');
  return lang === 'es'
    ? `parte del archivo ya entregado: copia ${paths} a tu trabajo, edita la copia y adjúntala con el mismo nombre de archivo (${names}). Cambia solo lo que piden las notas y conserva todos los id; dónde están las cajas y el aspecto que eligió la persona los guarda Otea por nombre de archivo e id, no van en el archivo`
    : `start from the file handed in: copy ${paths} into your work, edit the copy and attach it under the same file name (${names}). Change only what the notes ask and keep every id; where the boxes stand and the looks the person chose are kept by Otea by file name and id, not in the file`;
}

// The looks a .diagram.json may ask for, and the person's liking as a place to start, never a rule:
// what the file asks is drawn over it. With no answer of theirs nothing is said to be their liking.
const LIKED: Record<Liking | 'unsaid', Record<Lang, string>> = {
  unsaid: {
    en: 'the person has not said how they like them; you choose',
    es: 'la persona no dijo cómo le gustan; elige tú',
  },
  agent: { en: 'the person lets you choose the look', es: 'la persona te deja elegir el aspecto' },
  sober: {
    en: 'the person likes to start plain (not a rule): color what matters',
    es: 'a la persona le gusta partir sobrio (no es regla): colorea lo que importe',
  },
};

function looksLine(lang: Lang, liking: Liking | undefined): string {
  // Offered with their one rule: beside a previous version they mean added and removed.
  const only = lang === 'es' ? 'solo sin versión anterior' : 'only with no previous version';
  const own = HUES.filter((hue) => !CHANGE_HUES.includes(hue));
  const lists = [
    `shape: ${SHAPES.join(' ')}`,
    `color: ${own.join(' ')} ${CHANGE_HUES.join(' ')} (${only})`,
    `icon: ${ICONS.join(' ')}`,
    `line: ${LINES.join(' ')}`,
  ].join('; ');
  const said = LIKED[liking ?? 'unsaid'][lang];
  return lang === 'es'
    ? `${said}. Opcional en .diagram.json, solo estos nombres: ${lists}`
    : `${said}. Optional in .diagram.json, only these names: ${lists}`;
}

// Whether the item's own words ask for a diagram: its title, its request and the person's notes on
// it (a send-back's and an approval's too).
export function itemAsksDiagram(
  def: BoardDefinition,
  item: {
    title: string;
    fields: Readonly<Record<string, unknown>>;
    notes?: readonly string[];
  },
): boolean {
  const request = def.form.map(({ ref }) => item.fields[ref]);
  return asksForDiagram(
    [item.title, ...request, item.fields.description, ...(item.notes ?? [])].filter(
      (value): value is string => typeof value === 'string',
    ),
  );
}

// The item asks for a diagram on a step with no diagram part: said in Otea's voice, or the agent
// draws a picture. A step with such a part says how under the part.
function askedDiagramLines(def: BoardDefinition, step: Step, input: NextInput): string[] {
  if (step.hand.some(({ ref, req }) => req !== 'no' && partOf(def, ref)?.kind === 'diagram'))
    return [];
  const { position } = input;
  if (isClosed(position) || position.phase !== 'doing') return [];
  if (isLandStep(def, step.id)) return [];
  const notes = [
    ...(input.notes ?? []).map(({ text }) => text),
    input.sentBack?.note ?? '',
    input.approved?.note ?? '',
  ];
  // The item's own words ask of the step that makes what it asks for, the first an agent does;
  // a later one is told only when the person's note there asks.
  const first = def.steps.find(({ doer }) => doer !== 'you')?.id === step.id;
  // A diagram already handed in answers the item's words, not a note that asks for one.
  const asked =
    first && !input.hasDiagram
      ? itemAsksDiagram(def, { title: input.title, fields: input.fields, notes })
      : asksForDiagram(notes);
  if (!asked) return [];
  const lang = langOf(def);
  return [
    lang === 'es'
      ? '  El ítem pide un diagrama: Otea los dibuja desde un archivo, y así la persona comenta cada caja. Una imagen de un diagrama no es un diagrama de Otea.'
      : '  The item asks for a diagram: Otea draws them from a file, so the person comments on each box. A picture of a diagram is not one.',
    `  ${lang === 'es' ? 'Entrégalo' : 'Hand it in'} ${diagramLine(lang, input.id)}`,
    `  ${looksLine(lang, input.drawStyle)}`,
  ];
}

// What the doer is told of a part's captures: after a send-back the ones to take again, in the first
// round how to be able to.
function shotsAsked(
  def: BoardDefinition,
  step: Step,
  hand: Hand,
  part: Part,
  input: NextInput,
): string[] {
  const doing = !isClosed(input.position) && input.position.phase === 'doing';
  if (!doing || part.kind !== 'images' || part.show === 'ab') return [];
  const before = input.earlier?.parts[part.id] ?? [];
  if (input.earlier && before.length > 0)
    return [`      ${retakeLine(langOf(def), before, input.earlier)}`];
  const asked =
    hand.req !== 'no' || (step.groups ?? []).some(({ parts }) => parts.includes(hand.ref));
  const first = input.round <= 1 && input.sentBack === undefined;
  return first && asked && picturesOfPage(part) ? [`      ${FIRST_SHOTS[langOf(def)]}`] : [];
}

function partLines(def: BoardDefinition, step: Step, input: NextInput): string[] {
  const hands = step.hand;
  return hands.flatMap((hand) => {
    const part = partOf(def, hand.ref);
    if (!part) return [];
    const missing = input.missing.find(({ ref }) => ref === hand.ref);
    const fresh = hand.fresh && isEvidence(part) ? ', new this round' : '';
    const req =
      hand.req === 'always'
        ? `required${fresh}`
        : hand.req === 'when'
          ? whenText(def, hand)
          : `optional${fresh}`;
    const waiver = isEvidence(part)
      ? input.waived?.find(({ part: id }) => id === hand.ref)
      : undefined;
    const mark = missing ? '✗' : waiver || hand.req === 'always' ? '✓' : '·';
    const proof = part.kind === 'check' && part.proof ? ', each ticked point with its proof' : '';
    // A file the person waived: said with who and why, so the agent hands off without it.
    const waived = waiver
      ? `; waived by ${waiver.by}${waiver.reason ? ` (${waiver.reason})` : ''}: hand it off without it`
      : '';
    const line = `  ${mark} ${part.name}: ${req}${waived}${proof}${missing ? ` (${reasonText(missing)})` : ''}${choicesText(part, hand.req !== 'no', langOf(def))}`;
    // A part the item's own value rules out for now is said in one line: the text is read at every
    // turn that follows, and its hint comes with it the day it is asked.
    if (!missing && ruledOut(def, hand, hands, input)) return [line];
    const shots = waiver ? [] : shotsAsked(def, step, hand, part, input);
    if (hand.req === 'no') return [line, ...shots];
    // A before and after compare (screenshots): a before and an after that do not match say nothing, so the advice stands where the agent reads the part.
    const loaded =
      part.kind === 'images' && part.show === 'ba' && !waiver
        ? [`      ${SHOTS_LOADED[langOf(def)]}`]
        : [];
    // Said only by a board that asks for a diagram, so no other agent reads it.
    const handed = input.drawn?.[part.id] ?? [];
    const drawn =
      part.kind === 'diagram' && !waiver
        ? [
            ...(handed.length > 0 ? [`      ${startLine(langOf(def), handed)}`] : []),
            `      ${diagramLine(langOf(def), input.id)}`,
            `      ${looksLine(langOf(def), input.drawStyle)}`,
          ]
        : [];
    // A met part says no hint; one that asks for a new file each round keeps it.
    const said = part.hint && (mark !== '✓' || fresh !== '');
    return [
      line,
      ...(said ? [`      what goes here: ${part.hint}`] : []),
      ...loaded,
      ...drawn,
      ...shots,
    ];
  });
}

// Asked only on a condition that the value the item already has does not meet. With the value still
// empty the condition may yet hold, so nothing is ruled out; nor when this same step hands in the
// field it depends on, which the agent may still change.
function ruledOut(
  def: BoardDefinition,
  hand: Hand,
  hands: readonly Hand[],
  input: NextInput,
): boolean {
  if (hand.req !== 'when' || !hand.when) return false;
  const on = hand.when.part;
  if (hands.some(({ ref, req }) => ref === on && req !== 'no')) return false;
  const given = String(input.fields[hand.when.part] ?? '').trim();
  return given !== '' && !whenHolds(def, input, hand.when.part, hand.when.value);
}

// What a field takes, when it is a choice: the names an agent fills it with. A checklist the
// handoff asks for (`asked`) takes every box ticked, as the handoff checks.
function choicesText(part: Part, asked: boolean, lang: Lang): string {
  if (part.kind === 'level')
    return `; one of ${LEVELS.map((level) => LEVEL_SAID[lang][level]).join(', ')}`;
  if (part.kind === 'yesno') return `; ${YES_NO_SAID[lang]}`;
  if (part.options.length === 0 || isEvidence(part)) return '';
  const names = part.options.map(({ name }) => name).join(', ');
  if (part.kind === 'choice') return `; one of ${names}`;
  return part.kind === 'check' && asked ? `; tick every one of ${names}` : `; any of ${names}`;
}

// The analysis matrix weighs items by the fields the board maps to effort, risk and impact
// (core/board/analysis.ts): an agent doing a step estimates the ones still empty, and the person
// corrects them.
function unestimated(def: BoardDefinition, input: NextInput): Part[] {
  return mappedScales(def)
    .map((role) => rolePart(def, role))
    .filter((part): part is Part => part !== undefined)
    .filter((part) => {
      const value = input.fields[part.id];
      return value === undefined || value === null || value === '';
    });
}

// The one command takes the estimates as fields, so they cost no call of their own.
const estimatedInHandoff = (input: NextInput) => input.oneCommand === true && !input.handIn;

function estimateLines(def: BoardDefinition, input: NextInput): string[] {
  const empty = unestimated(def, input);
  if (empty.length === 0) return [];
  const names = empty.map(({ name }) => name).join(', ');
  const flags = empty.map(({ name }) => ` --field "${name}=…"`).join('');
  const how = estimatedInHandoff(input)
    ? 'estimate them in the hand-in below'
    : `estimate them (otea update ${input.id}${flags})`;
  // What each takes, so the agent never has to look for it elsewhere.
  const lang = langOf(def);
  const values = empty.flatMap((part) => {
    const takes = choicesText(part, false, lang).replace(/^; /, '');
    return takes ? [`    ${part.name}: ${takes}`] : [];
  });
  return [
    `  The person weighs items by ${names}: ${how}; they correct you.`,
    ...(input.brief ? [] : values),
  ];
}

// Why next offers it first: its place in the person's order.
function orderLine(order: { pin?: number; rank?: number }): string {
  if (order.pin !== undefined) return `The person put it on top (number ${order.pin}).`;
  return `It is number ${order.rank} in the order the person fixed on the Matrix.`;
}

// The one heading of a step's text that is the board's own words said back: the step's last
// instructions, in the language the board speaks (the others name Otea's own commands and fields).
export const BEFORE_HAND_IN = { en: 'Before you hand it off', es: 'Antes de entregarlo' } as const;

// Where the message to the person goes and what it says: Otea's own words, given only with a step that
// hands in something to read (handsInText). The message is the handoff note, which the person meets
// first on the item's page, whole; the text stays alone in its field or file. Nothing on how to write
// the text itself: told that, agents wrote it worse.
const MESSAGE = {
  en: [
    'The text and the note',
    '  The text (field or file) stands alone, ready to use, no notes in it. The handoff note is your message to the person, as in conversation, as long as needed: what you chose because of what they said, then what to check before using it and why, and end. Sources in one line (tables if asked), tool or session trouble only if something is left undone. Other fields: one line, not the note again.',
  ],
  es: [
    'El texto y la nota',
    '  El texto (campo o archivo) va solo, listo para usar, sin notas dentro. La nota de la entrega es tu mensaje a la persona, como en una charla, lo larga que haga falta: lo que elegiste por lo que dijo, luego qué revisar antes de usarlo y por qué, y termina. Fuentes en una línea (tablas si las pidió), tropiezos de herramientas o sesión solo si algo queda sin hacer. Otros campos: una línea, no la nota otra vez.',
  ],
} as const;

const MESSAGE_HINT = { en: 'your message to the person', es: 'tu mensaje a la persona' } as const;

// Whether `next` says it: the person reviews this hand-in (one that goes on to an agent has no message
// to them), it goes through an otea handoff, and the read is not a brief one.
function saysMessage(def: BoardDefinition, step: Step, input: NextInput): boolean {
  return !input.brief && !input.handIn && step.reviewer === 'you' && handsInText(def, step);
}

// Whether what a step hands in is something to read and not code: a board whose items name no branch,
// and a step that hands a long text or a file and no diff. It misses a document asked for on a board
// with branches, and takes a change of code made on a board without them when it hands a long field.
function handsInText(def: BoardDefinition, step: Step): boolean {
  if (namesBranch(def)) return false;
  const kinds = step.hand.map(({ ref }) => partOf(def, ref)?.kind);
  return !kinds.includes('code') && kinds.some((kind) => kind === 'long' || kind === 'file');
}

function section(title: string, lines: readonly string[]): string[] {
  return lines.length === 0 ? [] : ['', title, ...lines];
}

function indent(text: string): string[] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => `  ${line}`);
}

// A long board text (a playbook a preset carried) is read whole with otea board; next gives its
// first paragraph and says where the rest is, so every next stays short.
const ABOUT_BRIEF = 600;

function aboutBrief(def: BoardDefinition): string {
  const text = mentionText(def, def.about);
  if (text.length <= ABOUT_BRIEF) return text;
  const paragraphs = text.split(/\r?\n\s*\r?\n/).filter((p) => !/^\s*#/.test(p) && p.trim());
  const first = paragraphs[0]?.trim() ?? '';
  const brief = first.length > ABOUT_BRIEF ? `${first.slice(0, ABOUT_BRIEF - 1)}…` : first;
  return `${brief}\n(The whole of it: otea board "${def.name}")`;
}

export function nextText(def: BoardDefinition, input: NextInput): string {
  const { position, id } = input;
  if (isClosed(position)) {
    const branch = branchOf(def, input.fields);
    const said = input.merged?.commit ? ` (${input.merged.commit})` : '';
    // On a board with a land step, Done means an agent already merged it there.
    const land = landStepOf(def);
    // An item that names no branch has nothing to merge, whatever the board protects (P5-R2-6).
    const named = branch && String(input.fields[guardedBranch(def)?.id ?? ''] ?? '').trim() !== '';
    const merge =
      position.closed !== DONE || !branch || !named
        ? ''
        : input.nothingMerged
          ? ` Nothing was merged: it was approved with no code change, so ${branch.value} brought nothing in.`
          : input.merged
            ? ` Its branch ${branch.value} was merged${said}.`
            : land
              ? ` Its branch ${branch.value} was merged in ${land.name}.`
              : ` Its branch ${branch.value} may be merged now; once it is, otea merged ${id} --pr <url>.${reopenHint(def, id)}`;
    const chose = input.chosen
      ? ` The person chose ${input.chosen.option} · ${input.chosen.name}.`
      : '';
    return `${id} · ${def.item} · ${closedName(def, position)}\nClosed: nothing left to do.${chose}${merge}`;
  }
  const step = stepById(def, position.step);
  if (!step) return `${id} · ${def.item}\nThis item stands in a step the board no longer has.`;
  const head = `${id} · ${def.item} · ${step.name}, round ${input.round}`;
  const reviewing = position.phase !== 'doing';
  if (!reviewing && step.doer === 'you')
    return `${head}\nThe person does this step: pick another item.`;
  if (reviewing && step.reviewer !== 'any')
    return `${head}\nWaiting for the person to review it: pick another item.`;
  if (reviewing && input.me !== undefined && input.did?.includes(input.me))
    return `${head}\nYou did this step in this round: another agent reviews it. Pick another item.`;
  const elsewhere = heldElsewhere(input);
  if (elsewhere) return `${head}\n${elsewhere}`;
  // Something open that blocks it holds it back from every agent, whatever its step declares.
  const blocking =
    reviewing || step.waits.includes('blockers')
      ? []
      : (input.blockers ?? []).filter(({ closed, unmerged }) => !closed && !unmerged);
  // The agent holding it keeps working: a block added since applies to new claims only.
  const holding = input.holder !== undefined && input.holder.name === input.me;
  const ids = blocking.map(({ id }) => id);
  const many = ids.length > 1;
  const blockNote = `${and(ids)} ${many ? 'block' : 'blocks'} it and ${many ? 'are' : 'is'} not done`;
  const unlink = `otea unlink ${ids[0]} blocks ${id} drops the block`;
  const aside = input.blockersAside ?? [];
  const allAside = ids.length > 0 && ids.every((each) => aside.includes(each));
  const way = allAside
    ? `${and(ids)} ${many ? 'are' : 'is'} set aside for later, so nothing will close ${many ? 'them' : 'it'} soon: otea claim ${ids[0]} takes ${many ? 'one' : 'it'} up again, or ${unlink}`
    : `otea next offers it once ${many ? 'they close' : 'it closes'}; ${unlink}`;
  // The person approved it and Otea lands it: nothing of it is an agent's to do, whatever step it stands in.
  if (input.oteaLands !== undefined && !holding) {
    const { state, why } = input.oteaLands;
    const how =
      state === 'waiting-remote'
        ? ' It waits for the remote, which Otea asks again by itself.'
        : state === 'waiting-person'
          ? ' It could not, and waits for the person.'
          : '';
    return `${head}\nApproved: Otea lands it.${how}${why ? ` ${why.replace(/\s*\.?$/, '.')}` : ''} No agent takes it while it is so (an agent's otea next offers other work).`;
  }
  if (blocking.length > 0 && !holding)
    return `${head}\nNot yet: ${blockNote}. ${way}. Pick another item.`;
  const open = reviewing ? undefined : input.questions?.find(({ answer }) => !answer);
  if (open) return [head, ...waitingAnswerText(open, input.me)].join('\n');

  const ways = waysOf(def, step.id);
  const names = ways.map((way) => targetName(def, way));
  const doerName = input.did?.length
    ? and([...input.did], 'and')
    : step.doer === 'you'
      ? 'the person'
      : 'another agent';
  // The person reading at a terminal (no agent name) reads what the agent is told, as the agent's.
  const person = input.me === PERSON_READER.name;
  const turn = reviewing
    ? `review this step (${doerName} did it).`
    : person
      ? 'an agent does this step.'
      : 'do this step.';
  const lines = [head, `${person ? "An agent's turn" : 'Your turn'}: ${turn}`];
  if (!reviewing && input.retaken) lines.push(input.retaken);
  if (input.order) lines.push(orderLine(input.order));
  if (!input.holder && input.leftFor !== undefined && input.leftFor === input.me)
    lines.push('The person left it for you.');
  if (!person) lines.push(holdLine(input));
  else if (input.holder) lines.push(heldLine(input.holder));
  if (reviewing && input.handed?.note.trim())
    lines.push(
      '',
      `Handoff note from ${input.handed.by}:`,
      ...input.handed.note
        .trim()
        .split(/\r?\n/)
        .map((line) => `  ${line}`),
    );
  if (blocking.length > 0)
    lines.push(
      `${blockNote} (linked since you took it): finish it, or otea release ${id}; ${unlink}.`,
    );
  if (!reviewing) lines.push(...notesBlock(id, input.notes ?? [], input.me));
  if (!reviewing && input.sentBack) lines.push(...sentBackLines(input.sentBack));
  if (!reviewing && input.approved) lines.push(...approvedLines(input.approved));
  if (!reviewing) lines.push(...answersBlock(input.questions ?? [], input.me));
  if (!input.brief) lines.push(...section('About this board', indent(aboutBrief(def))));
  if (input.chosen) lines.push(...section('The person chose', choiceLines(input.chosen)));
  if (input.parent) lines.push(...section('Part of', [`  ${parentLine(input.parent)}`]));
  if (input.implements?.length)
    lines.push(
      ...section(
        'Implements',
        input.implements.map((it) => `  ${parentLine(it)}`),
      ),
    );
  if (input.startsAs !== 'none') {
    const starts = startsWith(def, step.id).flatMap(({ ref, from }) => {
      const part = partOf(def, ref);
      if (!part) return [];
      // What an earlier step left empty (a deliverable asked only sometimes) is not there to read.
      if (from && isEmpty(part, input)) return [];
      if (input.startsAs === 'files' && !isEvidence(part)) {
        if (from) input.onFrom?.(part.name, stepById(def, from)?.name ?? from);
        return [];
      }
      return [{ part, from }];
    });
    const given =
      input.startsAs === 'json'
        ? starts.length === 0
          ? []
          : [
              `  fields: ${JSON.stringify(Object.fromEntries(starts.map(({ part }) => [part.name, valueText(part, input, langOf(def))])))}`,
            ]
        : starts.map(({ part, from }) => {
            const origin = from ? ` (from ${stepById(def, from)?.name ?? from})` : '';
            return `  ${part.name}${origin}: ${valueText(part, input, langOf(def))}`;
          });
    lines.push(...section('Starts with', given));
  }
  if (def.split) lines.push(...section('Parts', partsLines(def, input)));
  const instruction = reviewing ? step.instructions.review : step.instructions.take;
  lines.push(
    ...section(
      reviewing ? 'When you review it' : 'When you take it',
      indent(mentionText(def, instruction)),
    ),
  );
  if (!reviewing && !input.handIn)
    lines.push(...section('Diagram', askedDiagramLines(def, step, input)));
  // Work handed in some other way carries nothing of an otea handoff.
  if (reviewing || !input.handIn) lines.push(...section('Handoff', handLines(def, step, input)));
  if (!reviewing) lines.push(...section('Estimate', estimateLines(def, input)));
  lines.push(...section('Branch', branchLines(def, step, position, input)));
  if (!reviewing && !input.brief)
    lines.push(
      ...section(BEFORE_HAND_IN[langOf(def)], [
        ...indent(mentionText(def, step.instructions.before)),
        ...groupRules(def, step, input),
      ]),
    );
  // Not on a draft of a board handed in another way, nor again on a brief read.
  if (!reviewing && saysMessage(def, step, input)) {
    const [heading, ...words] = MESSAGE[langOf(def)];
    lines.push(...section(heading, words));
  }

  let after: string;
  const several = ways.length > 1;
  if (reviewing) {
    const back = targetName(def, backTarget(def, step.id));
    const pick = several
      ? `${and(names, 'or')}: you pick with --way when approving`
      : `${names[0]}, once you approve it`;
    after = `${pick}; a send-back returns it to ${back}`;
  } else if (step.reviewer === 'none') {
    after = several ? `${and(names, 'or')}: you pick with --way and say why` : `${names[0]}`;
  } else {
    const who = reviewerName(step);
    after = several
      ? `${and(names, 'or')}: ${who} picks when approving it`
      : `${names[0]}, once ${who} approves it`;
  }
  const others: string[] = [];
  if (!reviewing && !input.brief) {
    for (const earlier of backWaysOf(def, step.id)) {
      const name = targetName(def, earlier);
      others.push(
        `  Or take it back to ${name} (no review; ${name} starts its next round):`,
        `    otea handoff ${id} --way "${name}" --reason "why"`,
      );
    }
    if (step.doerMayDrop && step.doer !== 'you')
      others.push(
        `  Or drop it if it is not worth doing: otea drop ${id} --reason "why"${motiveFlag(def)}`,
      );
  }
  const handIn = reviewing ? undefined : input.handIn;
  if (handIn) {
    lines.push(...section('Next', [`  ${handIn.after}`]));
    lines.push(...section('When you finish', [`  ${handIn.command}`]));
    lines.push(...rulesSection(input.rules));
    if (input.brief) lines.push('', briefPointer(def));
    return lines.join('\n');
  }
  lines.push(...section('Next', [`  ${after}`, ...others]));

  const choice = `"<${names.join('|')}>"`;
  const finish = reviewing
    ? [
        `  otea approve ${id}${several ? ` --way ${choice}` : ''}`,
        `  otea send-back ${id} --reason "what to change"`,
      ]
    : handoffLines(
        def,
        step,
        input,
        `${several && step.reviewer === 'none' ? ` --way ${choice} --reason "why"` : ''}${noteFlag(def, step, input)}`,
      );
  lines.push(...section('When you finish', finish));
  // After Otea's own lines, which stand whatever the person's rules say and however many they are.
  lines.push(...rulesSection(input.rules));
  if (input.brief) lines.push('', briefPointer(def));
  return lines.join('\n');
}

// The one command an agent hands in with: Otea commits what is in its copy and attaches the diff
// (--commit; --push when the step that hands the branch needs it pushed) and attaches what is given.
// It does not wait: told to hand in and wait at once, agents ran both in the background, said the item
// was handed in and ended, and a refusal of the first seconds reached nobody (a bench day: two items
// claimed for half an hour). It is run where its answer is read, and the answer gives the wait
// (keep-waiting.ts waitForItLine). What the board asks stays the board's: the
// Handoff section above says it, and a refusal says what is missing and the same command to run
// again. Where the step takes no branch there is nothing to commit.
function handoffLines(def: BoardDefinition, step: Step, input: NextInput, given: string): string[] {
  return [...responsiveLines(input), ...theHandoff(def, step, input, given)];
}

// What an agent is told of the Responsive check the person accepted: it runs it itself (it needs the
// page it is working on served, which Otea cannot start), reads its exit code, and hands the folder in.
function responsiveLines(input: NextInput): string[] {
  const { responsive } = input;
  if (!responsive) return [];
  const folder = SHOTS_FOLDER.replace('<id>', input.id);
  const run = responsive.run.replaceAll('<id>', input.id);
  return [
    `  Responsive check (Width Lens), accepted by the person. Otea does not run it: if ${input.id} changes what a page looks like, serve your page, run it with the page's address in place of <url>, and hand its folder in with --responsive ${folder}.`,
    `    ${run}`,
    responsive.mode === 'inform'
      ? '    It only informs: its faults are shown to the person and ask nothing of you. Exit 0: no fault; exit 1: faults; exit 2: it could not measure (say so, it is no pass).'
      : '    Exit 0: no fault, hand in. Exit 1: faults, fix the page and run it again; if you cannot, ask the person with otea ask. Exit 2: it could not measure (no browser, the page did not load): hand the folder in anyway, it is said as it is, and it is no pass. Otea reads the report and the captures in the folder, not only the exit code: a handoff is refused (nothing is handed in) when the report has exit 1, lists or counts a problem of a kind the check fails on (overflow, edge, cut, spill, overlap) whatever its exit code says, was run with a --fail-on that leaves any of them out, or is of a format Otea does not read; run the command exactly as it is written above.',
  ];
}

function theHandoff(def: BoardDefinition, step: Step, input: NextInput, given: string): string[] {
  // An agent that did not start the new way runs exactly what it ran before: the plain handoff,
  // whose answer gives the line that waits. Run in the foreground, the one command would block
  // it and commit what it did not ask Otea to commit.
  if (input.oneCommand !== true) return [`  otea handoff ${input.id}${given}`];
  const guard = guardedBranch(def);
  const code = guard !== undefined && branchOf(def, input.fields) !== undefined;
  const pushes = code && guard.guard.push.includes(step.id);
  const flags = `${code ? ' --commit' : ''}${pushes ? ' --push' : ''}`;
  const estimates = unestimated(def, input)
    .map(({ name }) => ` --field "${name}=<…>"`)
    .join('');
  const command = `  otea handoff ${input.id}${given}${flags}${estimates}`;
  if (input.brief) return [command];
  return [
    command,
    `  ${code ? '--commit ["<message>"] commits your work (never .otea/) and attaches the diff. ' : ''}Also here: --attach [<part>=]<file>[::<command that made it>], --shot <png>, --field "<name>=<value>", --reply <n>=<answer>. Run it in the foreground and read its answer: a refusal hands nothing in and says what to run again; once handed in, it gives the command that waits for the person.`,
  ];
}

// What a brief text ends with: where the words it left out are.
function briefPointer(def: BoardDefinition): string {
  return `Brief: the board's and the step's whole instructions are in otea board "${def.name}", or leave out --brief.`;
}

const MISSING_NOTE: Readonly<Record<Missing['reason'], string>> = {
  group: '',
  missing: '',
  not_new: 'new this round',
  unchecked: 'every box ticked',
  unproved: 'a proof for each ticked point',
  open: '',
};

// "RT-4 (Implementar), RT-7 (Propuesta)"; with `board`, "BUG-9 (Errores, Arreglar)".
function named(open: readonly Linked[], board = false): string[] {
  return open.map(({ id, board: on, step, unmerged }) => {
    const at = step ?? (unmerged ? `${DONE_NAME}, not merged yet` : '');
    const where = [board ? on : '', at].filter(Boolean).join(', ');
    return where ? `${id} (${where})` : id;
  });
}

// What holds a parent back while its parts are open, said of the item `id`.
// Parts that are Done but wait to be merged are said so: "not merged yet".
function partsHold(id: string, wait: Missing): string {
  const open = wait.open ?? [];
  const total = wait.total ?? open.length;
  const list = named(open).join(', ');
  const state =
    open.length > 0 && open.every((linked) => linked.unmerged) ? 'not merged yet' : 'not finished';
  if (total === 1 && open.length === 1) return `its part ${list} is ${state}`;
  if (open.length === total) return `its ${total} ${wait.name} are ${state}: ${list}`;
  const verb = open.length === 1 ? 'is' : 'are';
  return `${open.length} of its ${total} ${wait.name} ${verb} ${state}: ${list}`;
}

// `unmerged`: every one of them is Done and waits to be merged; `some`, at least one is.
function blockersHold(wait: Missing): {
  text: string;
  them: string;
  one: boolean;
  unmerged: boolean;
  some: boolean;
} {
  const open = wait.open ?? [];
  const one = open.length === 1;
  const unmerged = open.length > 0 && open.every((linked) => linked.unmerged);
  const some = open.some((linked) => linked.unmerged);
  const state = unmerged ? 'not merged yet' : 'not finished';
  const text = `${and(named(open, true))} ${one ? 'blocks it and is' : 'block it and are'} ${state}`;
  return { text, them: one ? (open[0]?.id ?? '') : 'they', one, unmerged, some };
}

// The exact refusal of a handoff that lacks something: the parts and the note lead; when only
// what it waits for holds it, that alone, with what to do.
export function refusalText(id: string, missing: readonly Missing[]): string {
  const asked = missing.find(({ ref }) => ref === NOTES_REF)?.notes ?? [];
  const rest = missing.filter(({ ref }) => ref !== NOTES_REF);
  const notes = notesRefusal(id, asked);
  if (rest.length === 0) return notes.join('\n');
  return [lackingText(id, rest), ...notes].join('\n');
}

function lackingText(id: string, missing: readonly Missing[]): string {
  const note = missing.find(({ ref }) => ref === NOTE_REF);
  const hint =
    note?.hint?.trim() || (note?.sentBack ? SENT_BACK_HINT : 'what changed in this round');
  const flag = note ? ` with ${noteArg(hint)}` : '';
  const parts = missing.filter(({ reason, ref }) => reason !== 'open' && ref !== NOTE_REF);
  if (parts.length > 0 || note) {
    const what = parts.map(({ name, reason, fresh, points, group }) => {
      const said =
        reason === 'group' && group
          ? `at least ${group.min} of ${group.parts.join(', ')}${freshWords(group.fresh, group.parts)}; ${group.have} attached`
          : reason === 'missing' && fresh
            ? 'new this round'
            : reason === 'unproved' && points?.length
              ? `a proof for ${and(points)}`
              : MISSING_NOTE[reason];
      return said ? `${name} (${said})` : name;
    });
    if (note)
      what.push(note.sentBack ? 'a note (it was sent back: say what you changed)' : 'a note');
    const then =
      parts.length === 0
        ? `Call handoff again${flag}.`
        : `Attach or fill them with otea attach ${id} / otea update ${id}, then call handoff again${flag}.`;
    const prove = parts.some(({ reason }) => reason === 'unproved') ? [proveText(id)] : [];
    // A part with only earlier files, or a group that counts only this round's files, says what
    // attaching it again means (P7-F8).
    const again = parts.some(
      ({ reason, group }) =>
        reason === 'not_new' || (reason === 'group' && group?.fresh !== undefined),
    )
      ? [FRESH_RULE]
      : [];
    return [`Not handed off ${id}: missing ${and(what)}.`, then, ...again, ...prove].join('\n');
  }
  const lines: string[] = [];
  const waitingParts = missing.find(({ ref }) => ref === WAIT_PARTS);
  const waitingBlockers = missing.find(({ ref }) => ref === WAIT_BLOCKERS);
  if (waitingParts) {
    const unmerged = (waitingParts.open ?? []).some((linked) => linked.unmerged);
    const until = unmerged ? `${DONE_NAME} and merged (otea merged)` : DONE_NAME;
    lines.push(
      `Not handed off ${id}: ${partsHold(id, waitingParts)}.`,
      `Nothing moves ${id} for them: hand it off again once they are ${until} or ${DROPPED_NAME}.`,
    );
  }
  if (waitingBlockers) {
    const hold = blockersHold(waitingBlockers);
    const record = hold.one ? ` (otea merged ${hold.them})` : '';
    const until = hold.unmerged
      ? `merged${record}`
      : hold.some
        ? `${DONE_NAME} and merged`
        : DONE_NAME;
    lines.push(
      `Not handed off ${id}: ${hold.text}.`,
      `Hand it off again once ${hold.them} ${hold.one ? 'is' : 'are'} ${until} or ${DROPPED_NAME}, or ask the person to remove the link.`,
    );
  }
  return lines.join('\n');
}

// The refusal of an approval whose waits do not hold: a part not finished (reopened, or never
// finished), or a blocker added. Parts are said as a handoff says them, and as the web UI does.
export function approvalRefusalText(id: string, missing: readonly Missing[]): string {
  const sentences = missing.flatMap((wait) => {
    if (wait.ref === WAIT_PARTS) return [partsHold(id, wait)];
    if (wait.ref === WAIT_BLOCKERS) return [blockersHold(wait).text];
    return [];
  });
  return `Not approved ${id}: ${sentences.join('; ')}.`;
}

// The refusal of a way back without a reason.
export const NOT_TAKEN_BACK = 'Not taken back: say why with --reason.';

// The refusal of a way the step does not have, with the ways it has: on to a later step (or Done)
// and, while it is being done, back to an earlier one with a reason.
export function noWayText(
  def: BoardDefinition,
  id: string,
  stepId: string,
  way: string,
  reviewing = false,
  // The item's facts: the ways it may take now (a lead that holds leaves the next step out).
  facts?: Pick<ItemFacts, 'fields'>,
): string {
  const name = targetName(def, stepId);
  const on = waysOf(def, stepId, facts).map((target) => targetName(def, target));
  const back = reviewing ? [] : backWaysOf(def, stepId).map((target) => targetName(def, target));
  const choice = back.length === 1 ? (back[0] ?? '') : `<${back.join('|')}>`;
  const backText =
    back.length === 0
      ? ''
      : `, or back to ${and(back, 'or')} (otea handoff ${id} --way "${choice}" --reason "why")`;
  return `${id} has no way "${way}" from ${name}. From ${name} it goes on to ${and(on, 'or')}${backText}.`;
}

// The line after the doer takes an item back to an earlier step.
export function takenBackText(
  def: BoardDefinition,
  id: string,
  stepId: string,
  round: number,
): string {
  return `Taken back. ${id} returns to ${targetName(def, stepId)}, round ${round}.`;
}

// The way to record the person's own decision to drop an item, where they may drop it through an
// agent: the exact relay, so an agent the person told in the chat never dead-ends (P1-R3-4).
function relayDropText(def: BoardDefinition, id: string): string {
  if (def.drop.by === 'page') return '';
  // A relay never drops (adversarial review of S): the person's own tap does, or the desk.
  return ` If the person may want it dropped, ask them with otea ask ${id} "<your question>"; the assistant offers them a card to tap (otea say --drop ${id}), and a relayed sentence never drops an item.`;
}

// Why a discard was refused (engine drop codes), in the agent's words.
export function dropRefusalText(
  def: BoardDefinition,
  id: string,
  code: 'not_open' | 'reason_required' | 'motive_required' | 'not_droppable' | 'not_relayable',
): string {
  switch (code) {
    case 'not_open':
      return `Not dropped ${id}: it is already closed.`;
    case 'reason_required':
      return `Not dropped ${id}: say why with --reason.`;
    case 'motive_required':
      return `Not dropped ${id}: say which with${motiveFlag(def)}.`;
    case 'not_droppable':
      return `Not dropped ${id}: only the person drops items here.${relayDropText(def, id)}`;
    case 'not_relayable':
      return `Not relayed: on ${def.name} the person drops items from the item's page.`;
  }
}

// The line after a discard.
export function droppedText(def: BoardDefinition, id: string, to: Position): string {
  return `Dropped. ${id} is ${closedName(def, to)}.`;
}

// The line after otea create: where the item starts, and why when the first step was skipped or
// still lacks something.
export function createdText(
  def: BoardDefinition,
  id: string,
  at: Position,
  missing: readonly Missing[],
): string {
  if (isClosed(at)) return `Created ${id}.`;
  const name = targetName(def, at.step);
  const first = def.steps[0];
  if (first && first.id !== at.step)
    return `Created ${id} in ${name}: it already had everything ${first.name} asks for.`;
  const lacking = missing.filter(({ reason }) => reason !== 'open' && reason !== undefined);
  if (first?.skipWhenReady && lacking.length > 0)
    return `Created ${id} in ${name}: missing ${and(lacking.map(({ name: part }) => part))}. Fill ${lacking.length === 1 ? 'it' : 'them'}, then otea handoff ${id}.`;
  return `Created ${id} in ${name}.`;
}

// The refusal of a part created alone on a board whose items are always part of another's.
export function parentRequiredText(child: BoardDefinition, parent: BoardDefinition): string {
  return `Not created: each ${child.item} is always part of one ${parent.item}. Create it with --parent <the id of that ${parent.item}>.`;
}

// The refusal of a part on a board the parent does not divide into.
export function parentTypeText(
  parent: BoardDefinition,
  child: BoardDefinition,
  other: string,
  otherBoard: string,
): string {
  return `Not linked: the parts of each ${parent.item} are on ${child.name}, and ${other} is on ${otherBoard}.`;
}

// A board that divides into nothing keeps an item's parts on itself: a part on another board is
// refused, and the links that are free between boards are named.
export function partsAtHomeText(
  parent: BoardDefinition,
  parentId: string,
  other: string,
  otherBoard: string,
): string {
  return `Not linked: a ${parent.item}'s parts stay on ${parent.name}, and ${other} is on ${otherBoard}. Link ${other} blocks ${parentId} to make ${parentId} wait, or ${other} implements ${parentId}.`;
}

// How an approved item gets its changes reviewed again: sent back from its land step to the step
// whose approval led there, or, once Done, reopened. The person does both; the agent asks.
export function reviewAgainText(def: BoardDefinition, id: string, position: Position): string {
  if (isClosed(position)) {
    const step = stepById(def, reopenStep(def) ?? '')?.name;
    return `ask the person (otea ask ${id}) to reopen ${id}${step ? ` to ${step}` : ''} so the change is reviewed again`;
  }
  const land = landStepOf(def);
  // A land step with a way back lets the agent take the item back itself (P1-R2-3).
  const back = land && stepById(def, backWaysOf(def, land.id).at(-1) ?? '');
  if (back) {
    return `take ${id} back to ${back.name} (otea handoff ${id} --way "${back.name}" --reason "<why>") so the change is reviewed again`;
  }
  const from = def.steps.find(
    (step) => land !== undefined && step.id !== land.id && waysOf(def, step.id).includes(land.id),
  );
  return `ask the person (otea ask ${id}) to send ${id} back${from ? ` to ${from.name}` : ''} so the change is reviewed again`;
}

// Where an item is, as a sentence says it after "is in": the step, or its review ("the review of
// Implementar"), so an item that waits for a review never reads as still being done.
export function placeText(def: BoardDefinition, position: Position): string {
  if (isClosed(position)) return position.closed === DONE ? DONE_NAME : DROPPED_NAME;
  const name = stepById(def, position.step)?.name ?? position.step;
  if (position.phase === 'review') return `the review of ${name}`;
  return name;
}

// The way back for a Done item whose branch is not merged yet: its PR may stop merging as it is
// (another branch merged first and now conflicts), and its frozen branch cannot be fixed while it
// stays Done. Empty on a board that protects no branch.
function reopenHint(def: BoardDefinition, id: string): string {
  const step = reopenStep(def);
  const name = step === undefined ? undefined : stepById(def, step)?.name;
  if (name === undefined) return '';
  return ` If its PR cannot merge as it is (a conflict), otea reopen ${id} --reason "…" takes it back to ${name}.`;
}

// The line after otea reopen: where the item stands again, and that it is reviewed again.
export function reopenedText(def: BoardDefinition, id: string, step: string): string {
  const name = stepById(def, step)?.name ?? step;
  return `Reopened ${id}: it is in ${name} again. Fix its branch there and hand it off: it goes through review again before it is ${DONE_NAME}.`;
}

// What otea check answers for one item, in the board's words. `merged`: whether a Done item's
// branch was marked merged; while it is not, a refused push says how to reopen it.
export function gateText(
  def: BoardDefinition,
  id: string,
  position: Position,
  action: GateAction,
  round: number,
  merged = true,
): string {
  const answer = gateAt(def, position, action);
  const push = and(
    (guardedBranch(def)?.guard.push ?? []).flatMap((s) => stepById(def, s)?.name ?? []),
    'or',
  );
  const step = isClosed(position) ? undefined : stepById(def, position.step);
  const name = step?.name ?? '';
  const where = placeText(def, position);
  switch (answer.why) {
    case 'unguarded':
      return `${action} allowed: ${def.name} protects no branch.`;
    case 'doing':
      return `push allowed: ${id} is being done in ${name}.`;
    case 'done':
      return `merge allowed: ${id} is ${DONE_NAME}.`;
    case 'landing':
      return `merge allowed: ${id} is being landed in ${name}, after the person's approval.`;
    case 'review': {
      const who = step ? reviewerName(step) : 'the person';
      return `push refused: ${id} waits for ${who} to review ${name}; its branch can be pushed only while ${push} is being done.`;
    }
    case 'not_push_step':
      return `push refused: ${id} is in ${where}; its branch can be pushed only while ${push} is being done.`;
    case 'closed': {
      const refused = `push refused: ${id} is ${closedName(def, position)}; nothing is pushed to a closed item's branch.`;
      const step = reopenStep(def);
      const name = step === undefined ? undefined : stepById(def, step)?.name;
      const done = isClosed(position) && position.closed === DONE;
      // On a board with a land step, a Done item was merged there: it never reopens.
      if (!done || merged || name === undefined || landStepOf(def)) return refused;
      return `${refused} If its PR cannot merge as it is (a conflict), reopen it: otea reopen ${id} --reason "…" takes it back to ${name}, and through review again.`;
    }
    case 'not_done':
      return isClosed(position)
        ? `merge refused: ${id} is ${closedName(def, position)}; its branch can be merged ${mergedOnlyWhen(def, id)}.`
        : `merge refused: ${id} is in ${where}, round ${round}; its branch can be merged ${mergedOnlyWhen(def, id)}.`;
  }
}

// When an item's branch may be merged: once it is Done, or on a board with a land step once the
// person approved it, while an agent lands it there.
function mergedOnlyWhen(def: BoardDefinition, id: string): string {
  const land = landStepOf(def);
  return land
    ? `only once the person approved ${id}: while it is being landed in ${land.name}, or once it is ${DONE_NAME}`
    : `only once ${id} is ${DONE_NAME}`;
}

// What otea check answers for one item whose branch a push or merge brings into the base branch
// the board protects: allowed only once the item is Hecho.
export function baseGateText(
  def: BoardDefinition,
  id: string,
  position: Position,
  action: GateAction,
  round: number,
  base: string,
): string {
  if (isClosed(position) && position.closed === DONE)
    return `${action} allowed: ${id} is ${DONE_NAME}; ${base} takes its branch.`;
  if (gateAt(def, position, 'merge').why === 'landing')
    return `${action} allowed: ${id} is being landed in ${placeText(def, position)}, after the person's approval; ${base} takes its branch.`;
  const where = isClosed(position)
    ? `is ${closedName(def, position)}`
    : `is in ${stepById(def, position.step)?.name ?? ''}, round ${round}`;
  return `${action} refused: ${id} ${where}; ${base} takes its branch ${mergedOnlyWhen(def, id)}.`;
}

// Why a push or merge into the protected base branch that brings in no item of the board is
// refused.
// Said once for every board that protects `base`, so a branch of any of them is named.
export function baseRefusal(
  all: readonly BoardDefinition[],
  action: GateAction,
  base: string,
): string {
  const { names, verb, items, when } = baseWords(all);
  return `${action} refused: ${base} is the base branch ${names} ${verb}; it takes only the branch of ${items} ${when}, and this ${action} brings in none.`;
}

// Why a push that rewinds the protected base branch (a force push of an older commit: it removes
// commits the remote has and brings in none) is refused (P8-R3-4): «brings in none» read as if it
// added nothing, when it takes commits away.
export function rewindRefusal(all: readonly BoardDefinition[], base: string): string {
  const { names, verb, items, when } = baseWords(all);
  return `push refused: this push removes commits from ${base}, the base branch ${names} ${verb}; ${base} only takes the branch of ${items} ${when}, added on top of what it has.`;
}

// The words both refusals of a protected base use: its boards, and the items it takes.
function baseWords(all: readonly BoardDefinition[]) {
  const names = all.map((def) => def.name).join(' and ');
  // Named by board, never "a <item>": an item's name is the board's language ("a Entrega").
  const items = `an item of ${all.map((def) => def.name).join(' or ')}`;
  const verb = all.length > 1 ? 'protect' : 'protects';
  const lands = all.flatMap((def) => landStepOf(def)?.name ?? []);
  const when =
    lands.length === all.length
      ? `the person approved (being landed in ${[...new Set(lands)].join(' or ')}, or ${DONE_NAME})`
      : `that is ${DONE_NAME}`;
  return { names, verb, items, when };
}

// What the person reads under a refused push into a protected base (P2S-R3-4): the hook shows the
// refusal to whoever pushes, and a person pushing a commit of their own got only the agents' words,
// with no way out. Said in the language of the first board that protects it; an agent is told the
// bypass is never its own.
const FOR_PERSON: Readonly<Record<Lang, string>> = {
  en: "For the person: if the commit is yours, put it through the board (ask your agent for an item and approve it in Otea) or push it yourself this once with git push --no-verify, which skips Otea's check. An agent never uses --no-verify.",
  es: 'Para la persona: si el commit es tuyo, pásalo por el tablero (pídele a tu agente un ítem y apruébalo en Otea) o súbelo tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.',
};

export function forPersonText(all: readonly BoardDefinition[]): string {
  const [first] = all;
  return FOR_PERSON[first?.title === TITLE_NAME.es ? 'es' : 'en'];
}

// Why a push of a branch no item names is refused, in a project where a board protects a base
// (P5-R3-2): there, a push takes only an item's branch, while its step allows it, or the base, as
// its board lets it. Said once for every board that protects a base; the field is the first
// board's protected branch, by name.
export function unnamedBranchRefusal(all: readonly BoardDefinition[], branch: string): string {
  const names = and(
    all.map((def) => def.name),
    'and',
  );
  const bases = and(
    [...new Set(all.flatMap((def) => guardedBranch(def)?.guard.base ?? []))],
    'and',
  );
  const verb = all.length > 1 ? 'protect' : 'protects';
  const field = all.map((def) => guardedBranch(def)?.name).find(Boolean) ?? 'branch';
  const lets = all.length > 1 ? 'as their boards let it' : 'as the board lets it';
  return `push refused: no item names the branch ${branch}, and ${names} ${verb} ${bases}: a push in this project takes only the branch of an item, while its step allows it, or ${bases}, ${lets}. Push the branch of the item you work on, as otea next shows it under Branch; to push ${branch} for an item, set it on that item first, in a step that pushes it: otea update <id> --field "${field}=${branch}". Once the person approved the item, its ${field} is frozen on its land step: take it back for review to change it.`;
}

// What the person reads under that refusal: the same way out as for the protected base, said of a
// branch, in the language of the first board that protects a base; never an agent's.
const BRANCH_FOR_PERSON: Readonly<Record<Lang, string>> = {
  en: "For the person: if the branch is yours, put it through the board (ask your agent for an item with that branch and approve it in Otea) or push it yourself this once with git push --no-verify, which skips Otea's check. An agent never uses --no-verify.",
  es: 'Para la persona: si la rama es tuya, pásala por el tablero (pídele a tu agente un ítem con esa rama y apruébalo en Otea) o súbela tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.',
};

export function branchForPersonText(all: readonly BoardDefinition[]): string {
  const [first] = all;
  return BRANCH_FOR_PERSON[first?.title === TITLE_NAME.es ? 'es' : 'en'];
}

// What the person reads under a refused push into a protected base that brings commits no approved
// item holds or records (P5-R3-3), for a person who is no programmer: what happened, by the
// commits' own words, then what to ask the agent or do in the desk, and the same way past it as
// under the other refusals of the base. In the language of the first board that protects it.
const COMMITS_FOR_PERSON: Readonly<
  Record<Lang, (base: string, count: number, shown: string) => string>
> = {
  en: (base, count, shown) =>
    `For the person: this push brings to ${base} ${count === 1 ? '1 change' : `${count} changes`} that no approved item claims as its own: ${shown}. Otea's check, run by its git hook, holds back what you did not approve. If it is the work of an item you approved, ask your agent to record that change on the item; if the item waits for your review, review it in Otea's desk; then push again. If the change is yours, push it yourself this once with git push --no-verify, which skips Otea's check. An agent never uses --no-verify.`,
  es: (base, count, shown) =>
    `Para la persona: esta subida lleva a ${base} ${count === 1 ? '1 cambio que ningún ítem aprobado reconoce como suyo' : `${count} cambios que ningún ítem aprobado reconoce como suyos`}: ${shown}. La revisión de Otea, que corre en su hook de git, frena lo que no aprobaste. Si es de un ítem que ya aprobaste, pídele a tu agente que anote ese cambio en el ítem; si el ítem espera tu revisión, revísalo en el escritorio de Otea; luego vuelve a subir. Si el cambio es tuyo, súbelo tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.`,
};

export function commitsForPersonText(
  all: readonly BoardDefinition[],
  base: string,
  commits: readonly { commit: string; subject: string }[],
): string {
  const [first] = all;
  const lang: Lang = first?.title === TITLE_NAME.es ? 'es' : 'en';
  const [open, close] = lang === 'es' ? ['«', '»'] : ['“', '”'];
  const shown =
    commits
      .slice(0, 5)
      .map(({ commit, subject }) =>
        subject ? `${commit.slice(0, 7)} ${open}${subject}${close}` : commit.slice(0, 7),
      )
      .join(', ') + (commits.length > 5 ? ', …' : '');
  return COMMITS_FOR_PERSON[lang](base, commits.length, shown);
}

// What the person reads under a refused push of an item's branch while its step is reviewed
// (P5-R3-13): why the branch holds still, where to act, and the same way past it as under the other
// refusals, in the board's language; never an agent's.
const REVIEW_FOR_PERSON: Readonly<Record<Lang, (id: string, step: string) => string>> = {
  en: (id, step) =>
    `For the person: ${id} waits for the review of ${step}, and its branch holds still while it is reviewed: so what you approve is what gets pushed. Review it in Otea's desk. If the change is yours, push it yourself this once with git push --no-verify, which skips Otea's check. An agent never uses --no-verify.`,
  es: (id, step) =>
    `Para la persona: ${id} espera la revisión de ${step}, y su rama no cambia mientras se revisa: así lo que apruebas es lo que se sube. Revísalo en el escritorio de Otea. Si el cambio es tuyo, súbelo tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.`,
};

export function reviewForPersonText(def: BoardDefinition, id: string, step: string): string {
  return REVIEW_FOR_PERSON[def.title === TITLE_NAME.es ? 'es' : 'en'](id, step);
}

// What the person reads under a refused push that rewrites an item's branch (P1-R3-3): the same
// way out as for the protected base, said in the board's language; never an agent's.
const REWRITE_FOR_PERSON: Readonly<Record<Lang, string>> = {
  en: "For the person: if you mean to rewrite the branch, push it yourself this once with git push --force-with-lease --no-verify, which skips Otea's check. An agent never uses --no-verify.",
  es: 'Para la persona: si quieres reescribir la rama, súbela tú esta vez con git push --force-with-lease --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.',
};

export function rewriteForPersonText(def: BoardDefinition): string {
  return REWRITE_FOR_PERSON[def.title === TITLE_NAME.es ? 'es' : 'en'];
}

// The line after a handoff or an approval: where the item stands now.
export function handedText(
  def: BoardDefinition,
  id: string,
  to: Position,
  said: 'Handed off' | 'Approved' = 'Handed off',
): string {
  if (isClosed(to)) return `${said}. ${id} is ${to.closed === DONE ? DONE_NAME : DROPPED_NAME}.`;
  const step = stepById(def, to.step);
  const name = step?.name ?? to.step;
  if (to.phase === 'doing') return `${said}. ${id} moves on to ${name}.`;
  const who = step ? reviewerName(step) : 'the person';
  return `${said}. ${id} waits for ${who} to review ${name}.`;
}

// The line after a send-back: the step it returns to, for its next round.
export function sentBackText(def: BoardDefinition, id: string, step: string, round: number) {
  return `Sent back. ${id} returns to ${targetName(def, step)}, round ${round}.`;
}

// `toMerge`: its Done items whose branch is not marked merged yet, on a board with no land step
// (there an agent merges what the person approved once it is Done).
export type IdleBoard = {
  def: BoardDefinition;
  waitingForYou: number;
  toMerge?: readonly { id: string; branch: string }[];
  // The agent asked for this board alone (otea next --collection): the wait its idle words name is
  // for this board too.
  scoped?: boolean;
};

// The board's own idle words name `otea wait --turn agent --unclaimed`: for a worker scoped to the
// board, the same wait for that board, so it never waits for every board and takes another one's
// work.
export function scopeWaitTo(text: string, board: string): string {
  return text.replace(
    /otea wait --turn agent --unclaimed(?! --collection)/g,
    (wait) => `${wait} --collection ${quoted(board)}`,
  );
}

// What `next` answers when nothing on the boards asked is the agent's: that, once, naming them; each
// board's own words for idle time and its cap on new items when it is on. next itself ends with how
// to wait for the next item.
export function idleText(boards: readonly IdleBoard[]): string {
  const names = boards.map(({ def }) => def.name);
  const lines = [`Nothing to do on ${and(names, 'or')} right now.`];
  const of = (title: string, def: BoardDefinition) =>
    boards.length > 1 ? `${title} on ${def.name}` : title;
  for (const { def, waitingForYou, scoped } of boards) {
    lines.push(
      ...section(
        boards.length > 1
          ? `On ${def.name}, when there is nothing to do`
          : 'When there is nothing to do',
        indent(mentionText(def, scoped ? scopeWaitTo(def.idle, def.name) : def.idle)),
      ),
    );
    if (def.cap.on) {
      const room = waitingForYou < def.cap.n;
      lines.push(
        ...section(of('New items', def), [
          room
            ? `  You may add items while fewer than ${def.cap.n} wait for the person (${waitingForYou} do).`
            : `  Do not add items: ${waitingForYou} already wait for the person (the cap is ${def.cap.n}).`,
        ]),
      );
    }
  }
  lines.push(...mergeLines(boards.flatMap(({ toMerge: done }) => done ?? [])));
  // How to wait for the next one is next's last line, with the agent's name (app/keep-waiting.ts).
  return lines.join('\n');
}

// The Done items whose branch waits to be merged, each with how to merge and record it.
export type ToMerge = { id: string; branch: string };

export function mergeLines(toMerge: readonly ToMerge[]): string[] {
  return section(
    'Waiting to be merged',
    toMerge.map(
      ({ id, branch }) =>
        `  ${id} (${branch}) is ${DONE_NAME}: merge its PR, then otea merged ${id} --pr <url>.`,
    ),
  );
}

// What next says when the item to take waits for parts still to be merged: merge them first.
export function mergeFirstText(id: string, toMerge: readonly ToMerge[]): string {
  return [
    `Merge first: ${id} waits for its parts to be merged.`,
    ...mergeLines(toMerge),
    '',
    'Then run otea next again.',
  ].join('\n');
}

// A name as a command line takes it: bare when it is one plain word, quoted otherwise.
export function quoted(name: string): string {
  return /^[\w.-]+$/.test(name) ? name : `"${name}"`;
}

// Who reviews a step, as a sentence names them: never the agent that did the round.
function reviewerName(step: Step): string {
  return step.reviewer === 'any' ? 'another agent' : 'the person';
}

function whoDoes(step: Step): string {
  return step.doer === 'you' ? 'the person does it' : 'any agent does it';
}

function whoReviews(step: Step): string {
  if (step.reviewer === 'none') return '';
  if (step.reviewer === 'you') return '; the person reviews it';
  return '; another agent reviews it, never the one that did it';
}

// What `otea board` prints: the board's own words for agents (about it, idle time, the cap) and
// each step's instructions, mentions read with today's names.
// The values each field the board uses takes, as the board says them, so an agent never has to
// look for them elsewhere (an agent once read otea.db for a choice's options).
function fieldValueLines(def: BoardDefinition): string[] {
  const used = usedRefs(def);
  const lang = langOf(def);
  return Object.values(def.parts).flatMap((part) => {
    const takes = used.has(part.id) ? choicesText(part, false, lang).replace(/^; /, '') : '';
    return takes ? [`  ${part.name}: ${takes}`] : [];
  });
}

// How to add an item: the fields of the board's own form, by name, so an agent never tries an
// option the board does not take (--description on a board with no description field). On a board
// with the Matrix, its fields the form leaves out come after: an agent estimates them as it
// creates the item (P4-R3-4).
function createLines(def: BoardDefinition): string[] {
  // A piece of evidence on the form is attached as a file, not given as a field.
  const fields = def.form.flatMap(({ ref, required }) => {
    const part = def.parts[ref];
    return part && !isEvidence(part) ? [{ name: part.name, required }] : [];
  });
  const attached = def.form.flatMap(({ ref }) => {
    const part = def.parts[ref];
    return part && isEvidence(part) ? [part.name] : [];
  });
  const formed = new Set(def.form.map(({ ref }) => ref));
  const scales = viewsOf(def).includes('matrix')
    ? mappedScales(def).flatMap((role) => {
        const part = rolePart(def, role);
        return part && !formed.has(part.id) ? [part.name] : [];
      })
    : [];
  const given = [...fields.map(({ name }) => name), ...scales]
    .map((name) => ` --field "${name}=…"`)
    .join('');
  const later = fields.filter(({ required }) => !required).map(({ name }) => name);
  const wait = later.length > 0 ? ` (${and(later)} may wait)` : '';
  const quoted = /\s/.test(def.name) ? `"${def.name}"` : def.name;
  return [
    `  otea create --collection ${quoted} --title "<title>"${given}${wait}`,
    ...attached.map((name) => `  otea attach <id> <file> --module "${name}"`),
  ];
}

// The Matrix, on a board that maps two scale roles (core/board/analysis.ts): what the person does
// there and what it asks of an agent. An agent told "use the Matrix" knows the word from here.
function matrixLines(def: BoardDefinition): string[] {
  if (!viewsOf(def).includes('matrix')) return [];
  const names = mappedScales(def)
    .map((role) => rolePart(def, role)?.name)
    .filter((name): name is string => name !== undefined);
  const [first = ''] = names;
  return [
    `  The person weighs this board’s items on the Matrix, ${names.join(' × ')}, and fixes the order you take them in: otea next offers them in that order. Estimate ${and(names, 'and')} on every item you create (otea create … --field "${first}=…"), the person’s own included, and on every item you take that lacks them (with the hand-in, or otea update <id> --field "${first}=…"); the person corrects you.`,
  ];
}

// What adding an item takes, and no more: what the board is for, what its fields take and the command.
export function boardBrief(def: BoardDefinition): { about: string; add: string[] } {
  const [about = ''] = mentionText(def, def.about).split('\n');
  return { about, add: [...fieldValueLines(def), ...createLines(def)] };
}

export function boardText(def: BoardDefinition): string {
  const lines = [`${def.name}: steps for each ${def.item}`];
  lines.push(...section('About this board', indent(mentionText(def, def.about))));
  lines.push(...section('When there is nothing to do', indent(mentionText(def, def.idle))));
  if (def.cap.on)
    lines.push(
      ...section('New items', [
        `  Add items only while fewer than ${def.cap.n} wait for the person.`,
      ]),
    );
  lines.push(...section('What its fields take', fieldValueLines(def)));
  lines.push(...section('To add one', createLines(def)));
  lines.push(...section('The Matrix', matrixLines(def)));
  def.steps.forEach((step, index) => {
    const say = (title: string, text: string) => {
      const body = indent(mentionText(def, text)).map((line) => `   ${line}`);
      return body.length === 0 ? [] : [`   ${title}`, ...body];
    };
    lines.push(
      '',
      `${index + 1}. ${step.name}: ${whoDoes(step)}${whoReviews(step)}`,
      ...say('When you take it', step.instructions.take),
      ...say(BEFORE_HAND_IN[langOf(def)], step.instructions.before),
      ...(step.reviewer === 'none' ? [] : say('When you review it', step.instructions.review)),
    );
  });
  lines.push('', 'Run otea next to get the item to take now.');
  return lines.join('\n');
}
