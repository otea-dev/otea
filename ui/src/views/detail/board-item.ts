import type { LocalBehind } from '../../../../src/cli/local-behind.ts';
import type { MergedOutside } from '../../../../src/cli/merged-outside.ts';
import { type BounceCause, bounceCauseAt } from '../../../../src/core/board/bounce-cause.ts';
import type { ItemChoice } from '../../../../src/core/board/choices.ts';
import {
  type GateAnswer,
  gateAt,
  groupRef,
  groupStates,
  handoffCheck,
  isAsked,
  isClosed,
  isLandStep,
  type Linked,
  leadOf,
  NOTE_REF,
  type Position,
  positionOf,
  reopenedAt,
  roundsOf,
  type Transition,
  turnAt,
  whenHolds,
} from '../../../../src/core/board/engine.ts';
import { handoffNotes, historyOf, roundsOfStep } from '../../../../src/core/board/history.ts';
import { mergeReturnTimes } from '../../../../src/core/board/merge-round.ts';
import {
  type BoardDefinition,
  DONE,
  defaultWay,
  guardedBranch,
  isEvidence,
  LEVELS,
  type Part,
  type Step,
  stepById,
  stepIndex,
} from '../../../../src/core/board/model.ts';
import type { ItemNote } from '../../../../src/core/board/notes.ts';
import type { ItemQuestion } from '../../../../src/core/board/questions.ts';
import { isWaivable, type Waiver } from '../../../../src/core/board/waivers.ts';
import {
  type DefinitionRoute,
  definitionRoute,
  type RouteWords,
} from '../../board-studio/preview/route.ts';
import { type BoardSpeech, boardSpeech, capital } from '../../board-words.ts';
import { relayOf } from '../../format.ts';
import { listOf, listOr, quoted, t } from '../../i18n/i18n.ts';
import type { Look } from '../../lanes/looks.ts';
import type { AgentProfile } from '../../presence.ts';
import { keptStateWord } from '../../preset-words.ts';
import type { Evidence, ItemEvent, RelatedItem } from '../../types.ts';
import type { ProofChecklistView } from './proof-checklist.ts';

// An item on a published board, as the step engine reads it: the agent whose turn it is by the
// board (the step's own agent, or the reviewer's), the round of the step it is on, and its route
// drawn from the definition, the same route Studio's preview draws. The preset the board compiles
// to knows only "an agent" and a column per review, so the item page asks the board instead.

// `reopened`: while the step it was reopened to is being done, why and by whom it was reopened.
export type BoardItem = {
  agent: string | null;
  round: number;
  route: DefinitionRoute;
  reopened?: { why: string; by: string; person: boolean; at: string };
};

type ItemLike = {
  state: string;
  createdAt: string;
  events: readonly ItemEvent[];
  fields?: Readonly<Record<string, unknown>>;
  // Otea lands what is approved of it (the project has it do the paperwork): the server says so.
  landsBy?: 'otea' | undefined;
};

// The item's history as the engine replays it (core/board/history.ts, as the server reads it).
const historyFor = (def: BoardDefinition, events: readonly ItemEvent[], createdAt: string) =>
  historyOf(events, { initial: def.steps[0]?.id ?? '', createdAt });

// The board as the item's route draws it: a step whose lead holds for the item sends it past the
// steps between (Pendientes' «Tu parte» leads a to-do the person does straight to Hecho), so the
// steps it will not take, and never took, are left out (p4 leftover). From where it stands, or for
// a closed item from the first step; `entered`, the steps it was ever in.
function leadRoute(
  def: BoardDefinition,
  position: Position,
  fields: Readonly<Record<string, unknown>>,
  entered: Readonly<Record<string, number>>,
): BoardDefinition {
  if (!def.steps.some((step) => step.lead)) return def;
  const closed = isClosed(position);
  const ahead = new Set<string>();
  for (let at = closed ? def.steps[0]?.id : position.step; at && at !== DONE; ) {
    const step = stepById(def, at);
    if (!step || ahead.has(at)) break;
    ahead.add(at);
    at = leadOf(def, step, { fields }) ?? defaultWay(def, at);
  }
  const here = closed ? -1 : stepIndex(def, position.step);
  const steps = def.steps.filter(
    (step, i) => i <= here || ahead.has(step.id) || entered[step.id] !== undefined,
  );
  return steps.length === def.steps.length ? def : { ...def, steps };
}

// The moments of an agent's taking an item back after the person approved it (or after it was Done):
// from the land step or from Done to a step being done, a conflict with a change that landed first
// (D-38118a). It is no send-back, whether or not the item is still on its way back: the route and the
// rounds say it came back after the approval, as the board's card did while it was on its way
// (`item.bounced`, src/app/step-facts.ts, which only reads the last move). A merge round (it waited
// for the items that landed first) is the merge's, not this.
export function bounceTimes(
  def: BoardDefinition,
  events: readonly ItemEvent[],
  merges: ReadonlySet<string> = mergeReturnTimes(events),
): Map<string, BounceCause> {
  // The moment of each return, and what really caused it: a conflict, or the person's rewritten
  // request or note, which conflicted with nothing (rc18, t05 F2).
  const out = new Map<string, BounceCause>();
  const asked = (field: string) => field === 'title' || def.form.some(({ ref }) => ref === field);
  for (const [index, e] of events.entries()) {
    if (e.type !== 'transitioned' || e.actor.kind !== 'agent' || typeof e.data.via === 'string')
      continue;
    // A merge round is the merge's, and a reopening of a closed item says why it was reopened.
    if (merges.has(e.at) || e.data.reopened === true) continue;
    const from = positionOf(String(e.data.from ?? ''));
    const to = positionOf(String(e.data.to ?? ''));
    if (isClosed(to) || to.phase !== 'doing') continue;
    if (isClosed(from) || (from.phase === 'doing' && isLandStep(def, from.step)))
      out.set(e.at, bounceCauseAt(events, index, asked));
  }
  return out;
}

// Null when the item's state is not one of the board's (a collection still on a preset, or a
// dropped item, which the route has no stop for).
export function boardItemOf(
  def: BoardDefinition,
  item: ItemLike,
  words: RouteWords,
  // The agent's taking the item back after its approval (`item.bounced`): that loop is no send-back.
  bounced?: { at: string; cause?: BounceCause | undefined },
): BoardItem | null {
  const position = positionOf(item.state);
  if (isClosed(position) ? position.closed !== DONE : !stepById(def, position.step)) return null;
  const history = historyFor(def, item.events, item.createdAt);
  const rounds = roundsOf(def, history.initial, history.createdAt, history.moves);
  const turn = turnAt(def, position);
  const agent = null;
  const round = isClosed(position) ? 0 : (rounds.rounds[position.step] ?? 1);
  const at = isClosed(position) ? DONE : { step: position.step, phase: position.phase };
  const drawn = leadRoute(def, position, item.fields ?? {}, rounds.rounds);
  // An agent's return to merge main into approved work is no send-back, whether or not the item is
  // still on its way back (a merge round).
  const merges = mergeReturnTimes(item.events);
  const bounces = bounceTimes(def, item.events, merges);
  const dips = rounds.dips.map((dip) =>
    merges.has(dip.at)
      ? { ...dip, merged: true as const }
      : (bounced && dip.at === bounced.at) || bounces.has(dip.at)
        ? {
            ...dip,
            bounced: true as const,
            cause: (dip.at && bounces.get(dip.at)) || bounced?.cause || 'returned',
          }
        : dip,
  );
  const out: BoardItem = { agent, round, route: definitionRoute(drawn, at, dips, words) };
  if (!isClosed(position) && position.phase === 'doing') {
    const index = reopenedAt(history.moves, position.step);
    const move = history.moves[index];
    const said = history.said[index];
    if (move && said?.text)
      out.reopened = {
        why: said.text.trim(),
        by: said.relayedBy ?? said.by.name,
        person: said.by.kind === 'human' && said.relayedBy === undefined,
        at: move.at,
      };
  }
  return out;
}

// ---- what the item page reads of a board item (PLAN §9.1) ----

// The `board` block of a board item's JSON (GET /api/items/:id), as the agents slice sends it.
export type ItemBoardBlock = {
  parts: Linked[];
  partsBoard: string | null;
  blockers: Linked[];
  blocking: Linked[];
  notes: { step: string; round: number; note: string; at: string; by: string }[];
  gates: { push: GateAnswer; merge: GateAnswer } | null;
  branch: { value: string; repo?: string } | null;
  // While its step is being done: what the handoff still lacks (parts by ref, `note`, the waits).
  missing?: { ref: string; name: string; reason: string }[];
  // The files you waived for this round: its handoff does not lack them.
  waived?: Waiver[];
  // On a Pedido an agent drafts a board on: that board, and how the draft is handed in.
  request?: DraftRequest;
  // On a Pedido whose handed-in draft is no longer there (app/draft-request.ts).
  draftGone?: true;
  // The notes the person left on the item, every round's, oldest first (core/board/notes.ts).
  thread?: ItemNote[];
  // The questions agents asked you on the item, every round's, oldest first, and the one that
  // waits for your answer now (core/board/questions.ts).
  questions?: ItemQuestion[];
  asking?: ItemQuestion;
  // The option the person picked last, on an item that carries options (core/board/choices.ts).
  chosen?: ItemChoice;
  // While an agent does its step: that agent and its last sign of life.
  worker?: { name: string; lastSeen: string | null; holds: boolean };
  // Once closed: the agent that did the work and who approved it (app/next.ts closedByOf).
  closedBy?: {
    doer?: string;
    reviewer?: { kind: 'human' | 'agent'; name: string };
    // The agent that relayed the approval as the person's word (not the person's own).
    reviewerRelayedBy?: string;
    // The person did its last step's work, a step of theirs (P4-R3-3).
    doneByPerson?: true;
  };
  // Once Done: that its branch was merged (otea merged).
  merged?: { at: string; by: string; branch?: string; pr?: string; commit?: string };
  // Each checklist that asks for proof, point by point (app/next.ts provedChecklists).
  checklists?: ProofChecklistView[];
};

// The board a Pedido asks an agent to draft (app/draft-request.ts): `arrived` once it handed one in;
// `instructions`, how to hand it in, in English (agents read it as the step's instructions).
// `published` once publishing the board closed the Pedido.
export type DraftRequest = {
  board: string;
  name: string;
  arrived: boolean;
  published?: true;
  instructions: string;
};

// An item the page lists: where it stands (board and step by name, or closed) and, when the item's
// relations know it, its title, state and turn, to draw its node.
export type LinkedView = Linked & {
  title?: string;
  state?: string;
  turn?: RelatedItem['turn'];
  ended?: RelatedItem['closes'];
};

// The links that hold nothing back but say how two items stand, in any board: what it implements
// (an idea's tasks), duplicates or relates to. Kept by kind, in this order.
export const RELATED_KINDS = [
  'implements',
  'implemented_by',
  'duplicates',
  'duplicated_by',
  'relates',
] as const;
export type RelatedKind = (typeof RELATED_KINDS)[number];

export type ItemLinks = {
  parent: LinkedView | null;
  parts: LinkedView[];
  partsBoard: string | null;
  blockers: LinkedView[];
  blocking: LinkedView[];
  related: { kind: RelatedKind; items: LinkedView[] }[];
};

type Names = (related: RelatedItem) => { board: string; step?: string };

const viewOf = (related: RelatedItem, names: Names): LinkedView => {
  const { board, step } = names(related);
  return {
    id: related.id,
    board,
    ...(step === undefined ? {} : { step }),
    closed: related.closes !== undefined,
    title: related.title,
    state: related.state,
    turn: related.turn,
    ...(related.closes ? { ended: related.closes } : {}),
  };
};

// Its parts, its parent and what it holds back or is held back by: the server's board block when
// it sends one (the board and step names it read), else the item's own relations.
export function linksOf(
  item: { relations: readonly RelatedItem[]; board?: ItemBoardBlock | undefined },
  names: Names,
): ItemLinks {
  const of = (kind: RelatedItem['kind']) =>
    item.relations.filter((r) => r.kind === kind).map((r) => viewOf(r, names));
  const parentRel = item.relations.find((r) => r.kind === 'parent');
  const block = item.board;
  const known = new Map(item.relations.map((r) => [r.id, viewOf(r, names)]));
  // A blocker that is Done but not merged yet still holds the item: it says so where a step goes.
  const merged = (list: readonly Linked[]) =>
    list.map((linked) => ({
      ...known.get(linked.id),
      ...linked,
      ...(linked.unmerged ? { step: t('link.unmerged') } : {}),
    }));
  return {
    parent: parentRel ? viewOf(parentRel, names) : null,
    parts: block ? merged(block.parts) : of('child'),
    partsBoard: block?.partsBoard ?? null,
    blockers: block ? merged(block.blockers) : of('blocked_by'),
    blocking: block ? merged(block.blocking) : of('blocks'),
    related: RELATED_KINDS.map((kind) => ({ kind, items: of(kind) })).filter(
      ({ items }) => items.length > 0,
    ),
  };
}

export function partsCount(parts: readonly Linked[]): {
  total: number;
  open: number;
  ended: number;
} {
  const open = parts.filter((p) => !p.closed).length;
  return { total: parts.length, open, ended: parts.length - open };
}

// What a step waits for ("Algo que esperar"), in the step's order: the open parts or blockers.
export type WaitRow = { kind: 'parts' | 'blockers'; open: LinkedView[]; total: number };

export function waitRows(def: BoardDefinition, stepId: string, links: ItemLinks): WaitRow[] {
  const step = stepById(def, stepId);
  if (!step) return [];
  return (
    (['parts', 'blockers'] as const)
      .filter((kind) => step.waits.includes(kind))
      .map((kind) => {
        const all = kind === 'parts' ? links.parts : links.blockers;
        return { kind, open: all.filter((x) => !x.closed), total: all.length };
      })
      // An item with no parts has none to wait for: the row would only say so (IDEA3-7).
      .filter((row) => row.kind !== 'parts' || row.total > 0)
  );
}

// The refusal Aprobar answers in the page's words while a wait no longer holds (the engine's
// approve with the item's facts says the same to agents, in English).
export function approvalRefusal(id: string, rows: readonly WaitRow[]): string | null {
  const parts = rows.find((r) => r.kind === 'parts' && r.open.length);
  if (parts) {
    const list = listOf(
      parts.open.map((x) => (x.step ? `${x.id} (${x.unmerged ? x.step : quoted(x.step)})` : x.id)),
    );
    if (parts.open.every((x) => x.unmerged))
      return t('bi.refuse.partsUnmerged', {
        id,
        list: listOf(parts.open.map((x) => x.id)),
        count: parts.open.length,
      });
    return t('bi.refuse.parts', { id, list, count: parts.open.length });
  }
  const blockers = rows.find((r) => r.kind === 'blockers' && r.open.length);
  const first = blockers?.open[0];
  if (!first) return null;
  if (first.unmerged)
    return t('bi.refuse.blockersUnmerged', { id, other: first.id, board: quoted(first.board) });
  return first.step
    ? t('bi.refuse.blockers', {
        id,
        other: first.id,
        board: quoted(first.board),
        step: quoted(first.step),
      })
    : t('bi.refuse.blockersEnded', { id, other: first.id, board: quoted(first.board) });
}

// Aprobar on a review whose step waits for something still open stays off, saying what it waits
// for, as Entregar does on your own step: the engine refuses the approval too.
export function holdApproval<C extends { kind: string; blocked?: string }>(
  choice: C | null,
  rows: readonly WaitRow[],
): C | null {
  const held = waitBlock(rows);
  if (!choice || choice.kind !== 'approve' || !held) return choice;
  return { ...choice, blocked: held };
}

// Why Entregar waits on a step that waits for something still open, in the line under the
// buttons: the open parts first, else what holds it back. The engine refuses the handoff too.
export function waitBlock(rows: readonly WaitRow[]): string | undefined {
  const parts = rows.find((r) => r.kind === 'parts' && r.open.length);
  if (parts)
    return t('bi.block.parts', {
      list: listOf(parts.open.map((x) => x.id)),
      count: parts.open.length,
    });
  const blockers = rows.find((r) => r.kind === 'blockers' && r.open.length);
  if (blockers)
    return t('bi.block.blockers', {
      list: listOf(blockers.open.map((x) => x.id)),
      count: blockers.open.length,
    });
  return undefined;
}

// The protected branch in one line, after the buttons: may it be pushed, is it frozen in review,
// may it be merged (F10). The engine's gate answers, as otea check does.
export type BranchStrip = {
  tone: 'ok' | 'frozen' | 'off';
  key:
    | 'push'
    | 'frozen'
    | 'merge'
    | 'merged'
    | 'landed'
    | 'nothing'
    | 'landing'
    | 'closed'
    | 'noPush';
  value: string;
  repo?: string;
  step?: string;
  // In the land step: the base an agent merges it into and pushes now.
  base?: string;
  // Its branch is the base itself (a main-only board): an agent pushes it, nothing is merged.
  own?: true;
  // The repo has no remote: nothing is pushed, what lands is the person's own folder.
  local?: true;
  // Otea is the one that lands it.
  byOtea?: true;
  // Otea could not, and only the person can settle it: the line says it waits for them.
  person?: true;
};

// Whether the handoff the review approves was made in a repo with no remote.
export const noRemoteOf = (item: ItemLike): boolean => handedTip(item)?.local === true;

export function branchStrip(
  def: BoardDefinition,
  state: string,
  fields: Readonly<Record<string, string>>,
  // Whether its branch was marked merged once Done (otea merged), and whether the repo has no remote.
  o: {
    merged?: boolean;
    local?: boolean;
    nothing?: boolean;
    byOtea?: boolean;
    person?: boolean;
  } = {},
): BranchStrip | null {
  const branch = guardedBranch(def);
  const value = branch ? fields[branch.id]?.trim() : undefined;
  if (!branch || !value) return null;
  const repoValue = branch.guard.repo ? fields[branch.guard.repo]?.trim() : undefined;
  const repo = {
    ...(repoValue ? { repo: repoValue } : {}),
    ...(value === branch.guard.base ? { own: true as const } : {}),
  };
  const position = positionOf(state);
  if (isClosed(position)) {
    if (position.closed !== DONE)
      return { tone: 'off', key: 'closed', value, ...repo, ...(o.local ? { local: true } : {}) };
    // Closed by a land step that had nothing to merge: never said to have landed.
    if (o.nothing) {
      const step = def.steps.find((s) => isLandStep(def, s.id))?.name;
      return { tone: 'ok', key: 'nothing', value, ...repo, ...(step ? { step } : {}) };
    }
    if (o.merged) return { tone: 'ok', key: 'merged', value, ...repo };
    // A board with a land step reaches Done only once an agent merged it there.
    const land = def.steps.find((s) => isLandStep(def, s.id));
    return land
      ? {
          tone: 'ok',
          key: 'landed',
          value,
          ...repo,
          step: land.name,
          ...(o.local ? { local: true } : {}),
        }
      : { tone: 'ok', key: 'merge', value, ...repo };
  }
  const step = stepById(def, position.step)?.name ?? position.step;
  if (position.phase !== 'doing') return { tone: 'frozen', key: 'frozen', value, ...repo, step };
  // In the land step an agent merges it and pushes the base, which the page says before it does.
  if (isLandStep(def, position.step) && branch.guard.base)
    return {
      tone: 'ok',
      key: 'landing',
      value,
      ...repo,
      step,
      base: branch.guard.base,
      ...(o.local ? { local: true as const } : {}),
      ...(o.byOtea ? { byOtea: true as const } : {}),
      ...(o.person ? { person: true as const } : {}),
    };
  return gateAt(def, position, 'push').allowed
    ? { tone: 'ok', key: 'push', value, ...repo, step }
    : { tone: 'off', key: 'noPush', value, ...repo, step };
}

// A Done item whose work landed on the remote's base while the person's local one stayed behind
// (an agent pushed from a worktree): says so, with the way to catch up.
export function localBehindSaid(behind: LocalBehind): string {
  const { remote, base, checkout } = behind;
  const count = behind.behind;
  // No remote: the work landed in its branch, nothing was pushed.
  if (behind.local)
    return t(`bi.branch.behindLocal.${behind.state}`, {
      base,
      checkout,
      on: behind.on ?? '',
      paths: (behind.paths ?? []).join(', '),
    });
  if (behind.state === 'elsewhere')
    return t('bi.branch.behind.elsewhere', { count, remote, base, checkout, on: behind.on ?? '' });
  return t(`bi.branch.behind.${behind.state}`, {
    count,
    remote,
    base,
    checkout,
    paths: (behind.paths ?? []).join(', '),
  });
}

// The branch line's words after the branch: may it be pushed, is it held in review, how it lands
// (P5-15). A branch that is the base itself is pushed, never merged (P2S-R3-2). Landing names the
// land step, which may merge through the forge rather than push the base (P3C-R3-4); in review it
// says what holds: agents leave it alone, and a push by anyone else shows on the page (P3C-R3-1).
// `outside`: the PC saw the branch in the base already, merged outside Otea (P1-R3-9): nothing is
// left to land, only to close the step.
export function branchSaid(strip: BranchStrip, outside?: MergedOutside | null): string {
  const step = strip.step ?? '';
  // Only the local base holds it: it is to be pushed before the step closes (P6-R3-2).
  if (strip.key === 'landing' && outside?.local && !strip.own)
    return t('bi.branch.mergedLocal', { base: outside.base, push: outside.local.push });
  if (strip.key === 'landing' && outside && !strip.own)
    return t('bi.branch.mergedOutside', { base: outside.base, step: outside.land ?? step });
  // Said of who lands it: Otea, where the project has it do the paperwork, and an agent only if it cannot.
  if (strip.key === 'landing' && strip.person)
    return t('bi.branch.landingPerson', { base: strip.base ?? '' });
  if (strip.key === 'landing' && strip.byOtea)
    return strip.own
      ? t(strip.local ? 'bi.branch.landingOteaOwnLocal' : 'bi.branch.landingOteaOwn', {
          base: strip.base ?? '',
        })
      : t('bi.branch.landingOtea', { base: strip.base ?? '', step });
  if (strip.key === 'landing')
    return strip.own
      ? t(strip.local ? 'bi.branch.landingOwnLocal' : 'bi.branch.landingOwn', {
          base: strip.base ?? '',
        })
      : t('bi.branch.landing', { base: strip.base ?? '', step });
  // No remote: nothing was pushed, so neither a landed nor a dropped branch says it was.
  if (strip.local && strip.key === 'closed') return t('bi.branch.closedLocal');
  if (strip.local && strip.key === 'landed' && strip.own)
    return t('bi.branch.landedOwnLocal', { step });
  if (strip.key === 'landed' && strip.own) return t('bi.branch.landedOwn', { step });
  if (strip.key === 'noPush' || strip.key === 'landed')
    return t(`bi.branch.${strip.key}`, { step });
  return t(`bi.branch.${strip.key}` as 'bi.branch.push');
}

// Each round of a step with its notes (Rondas): the handoff's note ("Nota de la entrega", which
// the compiled board keeps as the handoff's reason) closes a round; the person's send-back reason,
// a way back into the step ("Devolver a Completar") or a migration's question opens the next.
// `person`: the person wrote it (a send-back, a Devolver, the question a migration carried); `by`
// is empty when nobody can be named (a migration).
// `reopened`: a `back` note that reopened the closed item, its reason.
export type RoundNote = {
  kind: 'handoff' | 'back';
  text: string;
  by: string;
  person: boolean;
  at: string;
  reopened?: true;
  // The agent that relayed it as the person's word: `person` is false, `by` is that agent.
  relayedBy?: string;
  // A `back` note that opened a round which only merges main into approved work: no send-back.
  merged?: true;
  // A `back` note that is an agent's taking the approved item back after a conflict: no send-back.
  bounced?: true;
};
// `doer`: the agent that did the round, with the profile it did it with (agents mock §5).
export type Round = {
  round: number;
  notes: RoundNote[];
  doer?: { name: string; profile?: AgentProfile };
};

// The agent that did each round of the step: its last own move off the step within the round,
// else, while the round is under way, its last claim since it began. Relayed decisions are yours.
function roundDoers(
  stepId: string,
  starts: readonly { at: string }[],
  events: readonly ItemEvent[],
): (Round['doer'] | undefined)[] {
  const sorted = [...events].sort((a, b) => a.id - b.id);
  // A handoff out of the step's doing: an agent moving it out of the review only reviewed it.
  const offStep = (e: ItemEvent) => {
    const from = positionOf(String(e.data.from ?? ''));
    return !isClosed(from) && from.step === stepId && from.phase === 'doing';
  };
  return starts.map(({ at }, i) => {
    const next = starts[i + 1]?.at;
    const own = sorted.filter(
      (e) =>
        e.actor.kind === 'agent' &&
        typeof e.data.via !== 'string' &&
        e.at >= at &&
        (next === undefined || e.at < next),
    );
    const pick =
      own.filter((e) => e.type === 'transitioned' && offStep(e)).at(-1) ??
      (next === undefined ? own.filter((e) => e.type === 'claimed').at(-1) : undefined);
    if (!pick) return undefined;
    return { name: pick.actor.name, ...(pick.profile ? { profile: pick.profile } : {}) };
  });
}

// The rounds of the step as the engine counts them, each with what the send-back that opened it
// said and the notes of the handoffs made in it, oldest first.
export function roundNotes(
  def: BoardDefinition,
  stepId: string,
  events: readonly ItemEvent[],
): Round[] {
  const created = events.find(({ type }) => type === 'created')?.at ?? '';
  const history = historyFor(def, events, created);
  const starts = roundsOfStep(def, history, stepId);
  const doers = roundDoers(stepId, starts, events);
  const merges = mergeReturnTimes(events);
  const bounces = bounceTimes(def, events, merges);
  const rounds: Round[] = starts.map(({ round, back }, i) => ({
    round,
    notes: back?.said.text
      ? [
          {
            kind: 'back',
            text: back.said.text.trim(),
            by: back.said.reading ? '' : (back.said.relayedBy ?? back.said.by.name),
            person: back.said.by.kind === 'human' && back.said.relayedBy === undefined,
            ...(back.said.relayedBy === undefined ? {} : { relayedBy: back.said.relayedBy }),
            at: back.at,
            ...(back.reopened ? { reopened: true as const } : {}),
            ...(merges.has(back.at) ? { merged: true as const } : {}),
            ...(bounces.has(back.at) ? { bounced: true as const } : {}),
          },
        ]
      : [],
    ...(doers[i] ? { doer: doers[i] } : {}),
  }));
  if (rounds.length === 0) rounds.push({ round: 1, notes: [] });
  for (const n of handoffNotes(def, history)) {
    // The question a reading carried is already the next round's note.
    if (n.step !== stepId || n.at === history.readAt) continue;
    const round = rounds.find(({ round: r }) => r === n.round) ?? rounds.at(-1);
    round?.notes.push({
      kind: 'handoff',
      text: n.note.trim(),
      by: n.relayedBy ?? n.by.name,
      person: n.by.kind === 'human' && n.relayedBy === undefined,
      ...(n.relayedBy === undefined ? {} : { relayedBy: n.relayedBy }),
      at: n.at,
    });
  }
  for (const r of rounds) r.notes.sort((a, b) => a.at.localeCompare(b.at));
  return rounds;
}

// How the item last left a step: moved on after a review (approved), moved on by its doer
// (handed), moved on after a send-back into it (reworked), back to an earlier step, or closed.
export type StepOutcome =
  | {
      kind:
        | 'approved'
        | 'handed'
        | 'reworked'
        | 'merged'
        | 'bounced'
        | 'done'
        | 'dropped'
        | 'relayed';
    }
  | { kind: 'back'; to: string };

// One step the item went through with its rounds (roundNotes). `current`: the step it is on;
// `open`: drawn unfolded, the current step, or the last one of a closed item.
export type StepRounds = {
  step: string;
  name: string;
  rounds: Round[];
  current: boolean;
  open: boolean;
  outcome?: StepOutcome;
};

// A step the item went through, by its name on the board today; one deleted since, by the name an
// event kept for it when it was written, else said to be gone, as the history reads it
// (sheet.h.goneStep): never its bare id.
function stepWord(def: BoardDefinition, id: string, events: readonly ItemEvent[]): string {
  const live = stepById(def, id)?.name;
  if (live) return live;
  const kept = (state: unknown, name: unknown) =>
    state === id && typeof name === 'string' && name !== '' ? name : undefined;
  for (const { data } of [...events].sort((a, b) => b.id - a.id)) {
    const name =
      kept(data.to, data.toName) ??
      kept(data.from, data.fromName) ??
      kept(data.state, data.stateName);
    if (name) return keptStateWord(name, boardSpeech(def));
  }
  return t('sheet.h.goneStep');
}

// Every step the item went through, as the engine counts its rounds, in the order each was last
// entered (so the step it is on comes last), each with how it last left it.
export function stepRounds(
  def: BoardDefinition,
  state: string,
  events: readonly ItemEvent[],
): StepRounds[] {
  const created = events.find(({ type }) => type === 'created')?.at ?? '';
  const history = historyFor(def, events, created);
  const engine = roundsOf(def, history.initial, history.createdAt, history.moves);
  const steps = Object.keys(engine.rounds).filter((id) => (engine.rounds[id] ?? 0) > 0);
  const order = (id: string) => engine.startedAt[id] ?? '';
  steps.sort((a, b) => order(a).localeCompare(order(b)) || stepIndex(def, a) - stepIndex(def, b));
  const position = positionOf(state);
  const left = new Map<string, Transition>();
  for (const move of history.moves) {
    if (move.quiet) continue;
    const from = positionOf(move.from);
    const to = positionOf(move.to);
    if (isClosed(from) || (!isClosed(to) && to.step === from.step)) continue;
    left.set(from.step, move);
  }
  const merges = mergeReturnTimes(events);
  const bounces = bounceTimes(def, events, merges);
  const closing = history.moves.findLast(({ to, quiet }) => !quiet && isClosed(positionOf(to)));
  const closingFrom = closing ? positionOf(closing.from) : undefined;
  // A closed item opens on the last step whose rounds said something (the step it closed from first),
  // never on an empty one: a person who dropped it in their own step left no round to read.
  const closedOn = closingFrom && !isClosed(closingFrom) ? closingFrom.step : steps.at(-1);
  const said = (id: string) => roundNotes(def, id, events).some(({ notes }) => notes.length > 0);
  const last = isClosed(position)
    ? ([closedOn, ...[...steps].reverse()].find((id) => id !== undefined && said(id)) ?? closedOn)
    : position.step;
  const outcomeOf = (id: string): StepOutcome | undefined => {
    if (!isClosed(position) && id === position.step) return undefined;
    const move = left.get(id);
    if (!move) return undefined;
    // An agent's word that the person decided it: never read as the person's own approval.
    const leaving = [...events]
      .sort((a, b) => a.id - b.id)
      .findLast((e) => {
        if (e.type !== 'transitioned') return false;
        const from = positionOf(String(e.data.from ?? ''));
        const next = positionOf(String(e.data.to ?? ''));
        return !isClosed(from) && from.step === id && (isClosed(next) || next.step !== from.step);
      });
    if (leaving && relayOf(leaving)) return { kind: 'relayed' };
    const to = positionOf(move.to);
    if (isClosed(to)) return { kind: to.closed === DONE ? 'done' : 'dropped' };
    if (stepIndex(def, to.step) < stepIndex(def, id))
      return { kind: 'back', to: stepWord(def, to.step, events) };
    const into = engine.dips.filter((dip) => dip.to === id);
    // Taken back only to merge main into it, never sent back: not «sent back and redone».
    if (into.length > 0 && into.every((dip) => merges.has(dip.at))) return { kind: 'merged' };
    // Taken back after the approval, by a conflict: it returned, it was not sent back (D-38118a).
    if (into.length > 0 && into.every((dip) => merges.has(dip.at) || bounces.has(dip.at)))
      return { kind: 'bounced' };
    if (into.length > 0) return { kind: 'reworked' };
    const from = positionOf(move.from);
    return { kind: !isClosed(from) && from.phase !== 'doing' ? 'approved' : 'handed' };
  };
  return steps.map((id) => {
    const outcome = outcomeOf(id);
    return {
      step: id,
      name: stepWord(def, id, events),
      rounds: roundNotes(def, id, events),
      current: !isClosed(position) && id === position.step,
      open: id === last,
      ...(outcome ? { outcome } : {}),
    };
  });
}

// The step whose rounds the compare rail under Rondas shows: the one the person unfolded last
// while it is one the item went through, else the one that stands open (the step it is on, or a
// closed item's last).
export function railStep(
  steps: readonly StepRounds[],
  chosen: string | undefined,
): string | undefined {
  if (chosen !== undefined && steps.some(({ step }) => step === chosen)) return chosen;
  return (steps.find(({ current }) => current) ?? steps.find(({ open }) => open))?.step;
}

// The rail's choice after a fold opens or closes `step`: unfolding a step shows its rounds;
// folding the one shown goes back to the default; folding another leaves the rail as it is.
export function selectOnFold(
  chosen: string | undefined,
  step: string,
  opening: boolean,
): string | undefined {
  if (opening) return step;
  return chosen === step ? undefined : chosen;
}

// On a board nothing waits by itself: a step that waits for its parts is the doer's to finish, and
// the wait is a check at the handoff (its checklist says what is still open). So open parts never
// make the item "waiting" there, the look an item on a preset took while its children were open.
export function sheetLook(look: Look, onBoard: boolean): Look {
  return onBoard && look === 'waiting' ? 'queued' : look;
}

// Where a way back (or a send-back) lands: the round it starts on that step, as the engine counts
// rounds, and the step's own agent (none when any agent may take it).
// `lands`: the step it lands on is the board's land step, where an agent merges the approved
// branch and pushes it, into the base it names (none when the board protects no base).
// `unmerged`: it closes as Done on a board with no land step, where nothing merges it on the way.
// `unpushed`: the branch the review approves was handed off never pushed to the remote (P7-8).
// `unchanged`: it was handed off with no commit, no code change, so nothing is pushed (P2S-R3-3).
export function backOf(
  def: BoardDefinition,
  item: ItemLike,
  to: string,
): {
  agent: string | null;
  round: number;
  lands?: string;
  // The land step's name: how it lands the branch is that step's (P3C-R3-4).
  landStep?: string;
  // The branch is the base itself: the land step pushes it, nothing is merged (P2S-R3-2).
  own?: true;
  // The land step pushes it to the remote (P5-R3-14).
  pushes?: true;
  unmerged?: true;
  unpushed?: string;
  unchanged?: true;
  // The repo has no remote: landing pushes nothing, and the footnote never says it does.
  local?: true;
  // Otea lands it, and an agent only if Otea cannot (the server's `landsBy`).
  byOtea?: true;
} {
  const target = positionOf(to);
  // Only an item that names its branch has one to merge (P5-R2-5, P4-R2-4): one that left it empty
  // is told nothing of merging or pushing.
  const guarded = guardedBranch(def);
  const named = guarded && String(item.fields?.[guarded.id] ?? '').trim() !== '';
  const branch = named ? guarded : undefined;
  const land = def.steps.find((s) => isLandStep(def, s.id));
  const unpushed = unpushedOf(item);
  const warn = {
    ...(unpushed === undefined ? {} : { unpushed }),
    ...(handedTip(item)?.unchanged === true ? { unchanged: true as const } : {}),
    ...(handedTip(item)?.local === true ? { local: true as const } : {}),
  };
  if (isClosed(target))
    return target.closed === DONE && branch && !land
      ? { agent: null, round: 0, unmerged: true, ...warn }
      : { agent: null, round: 0, ...warn };
  const history = historyFor(def, item.events, item.createdAt);
  const rounds = roundsOf(def, history.initial, history.createdAt, history.moves);
  const turn = turnAt(def, { step: target.step, phase: 'doing' });
  const agent = null;
  const round = (rounds.rounds[target.step] ?? 0) + 1;
  const own =
    branch && String(item.fields?.[branch.id] ?? '').trim() === branch.guard.base
      ? { own: true as const }
      : {};
  // The land step pushes the branch to the remote, as its guard lets it (P5-R3-14).
  const pushes = land && branch?.guard.push.includes(land.id) ? { pushes: true as const } : {};
  return branch && land?.id === target.step
    ? {
        agent,
        round,
        lands: branch.guard.base ?? '',
        landStep: land.name,
        ...own,
        ...pushes,
        ...warn,
        ...(item.landsBy === 'otea' ? { byOtea: true as const } : {}),
      }
    : { agent, round, ...warn };
}

// Whether the land step closed the item with nothing to merge (its approved handoff had no code
// change): the page then says nothing was merged, never that something landed.
export function nothingLandedOf(item: ItemLike): boolean {
  const closing = item.events.findLast(
    ({ type, data }) => type === 'transitioned' && isClosed(positionOf(String(data.to))),
  );
  return closing?.data.nothingLanded === true;
}

// The tip the last handoff into a review recorded of the protected branch.
function handedTip(
  item: ItemLike,
): { branch?: unknown; pushed?: unknown; unchanged?: unknown; local?: unknown } | undefined {
  const handed = item.events.findLast(({ type, data }) => {
    if (type !== 'transitioned') return false;
    const to = positionOf(String(data.to));
    return !isClosed(to) && to.phase !== 'doing';
  });
  return handed?.data.tip as { branch?: unknown; pushed?: unknown } | undefined;
}

// The branch the last handoff into a review recorded as never pushed, though the repo has a
// remote: what the person approves is not on the remote.
function unpushedOf(item: ItemLike): string | undefined {
  const tip = handedTip(item);
  return tip?.pushed === false && typeof tip.branch === 'string' ? tip.branch : undefined;
}

// The step the person does while it is being done (Propuesta, Triar): their own step, whoever
// handed it to them. Undefined on an agent's step, in a review and once closed.
export function ownStepOf(
  def: BoardDefinition,
  item: { state: string; turn: string },
): Step | undefined {
  const position = positionOf(item.state);
  if (isClosed(position) || position.phase !== 'doing' || item.turn !== 'human') return undefined;
  const step = stepById(def, position.step);
  return step?.doer === 'you' ? step : undefined;
}

// The button that ends your own step: the step's own name, the action you take ("Triar",
// "Decidir", "Aprobar el merge"), whatever it hands; Entregar only for a step with no name. While
// the step leads the item to Hecho (a to-do the person does, P4-R3-1), Marcar hecho.
export function deliverLabel(
  step: Step,
  on?: { def: BoardDefinition; fields: Record<string, unknown> },
): string {
  if (on && leadOf(on.def, step, { fields: on.fields }) === DONE) return t('sheet.move.own');
  return step.name.trim() || t('bi.move.deliver');
}

// The handoff checklist of the person's own step (the mock's itemChecklist): the note when the step
// asks for one, then each part it hands, done unless the engine still finds it missing.
export type HandRow = {
  ref: string;
  name: string;
  ok: boolean;
  required: boolean;
  // A field the page can fill in place ("Rellenar"), and how; evidence is attached by an agent.
  part?: Part;
  control?: FillControl;
  // A picture or recording the step asks for: the person may waive it for the item.
  file?: boolean;
  // You waived it: who, and why.
  waived?: { by: string; reason?: string };
};

function waivedRow(waiver: Waiver | undefined): Pick<HandRow, 'waived'> {
  if (!waiver) return {};
  return { waived: { by: waiver.by, ...(waiver.reason ? { reason: waiver.reason } : {}) } };
}

export function handRows(
  def: BoardDefinition,
  step: Step,
  missing: readonly { ref: string }[],
  // The item's fields: a deliverable asked only when a field holds a value is left out while it
  // does not (the engine neither asks for it nor counts it).
  fields?: Readonly<Record<string, unknown>>,
  // Whether a part holds something (a field's value, a file): an optional deliverable is done only
  // then, as the engine never counts it missing.
  filled?: (ref: string) => boolean,
  // The files you waived: their rows say so instead of "ready".
  waived: readonly Waiver[] = [],
): HandRow[] {
  const lacks = new Set(missing.map(({ ref }) => ref));
  const applies = (hand: Step['hand'][number]) =>
    hand.req !== 'when' ||
    fields === undefined ||
    (hand.when !== undefined && whenHolds(def, { fields }, hand.when.part, hand.when.value));
  const rows: HandRow[] = [];
  if (step.note.req === 'always') {
    rows.push({ ref: NOTE_REF, name: t('bi.hand.note'), ok: !lacks.has(NOTE_REF), required: true });
  }
  for (const hand of step.hand) {
    const part = def.parts[hand.ref];
    if (!part || !applies(hand)) continue;
    rows.push({
      ref: hand.ref,
      name: part.name,
      ok: hand.req === 'no' ? (filled?.(hand.ref) ?? false) : !lacks.has(hand.ref),
      required: hand.req !== 'no',
      ...(isEvidence(part)
        ? {
            ...(isWaivable(part) ? { file: true } : {}),
            ...waivedRow(waived.find((one) => one.part === part.id)),
          }
        : { part, control: fillControl(part, boardSpeech(def)) }),
    });
  }
  // «Al menos N de»: one row for each group, done when enough of its parts hold a file.
  for (const group of step.groups ?? []) {
    rows.push({
      ref: groupRef(group.id),
      name: t('bi.hand.group', {
        name: group.name,
        min: group.min,
        list: listOr(group.parts.map((ref) => quoted(def.parts[ref]?.name ?? ref))),
      }),
      ok: !lacks.has(groupRef(group.id)),
      required: true,
    });
  }
  return rows;
}

// How Rellenar fills a field in place: the values it may take, picked from a list (a choice, a
// level, a yes or no), or the kind of box to type it in.
export type FillControl =
  { choices: { id: string; name: string }[] } | { input: 'text' | 'long' | 'number' | 'date' };

// `speech`: the words of the board's language, the agent's, not the screen's.
export function fillControl(part: Part, speech: BoardSpeech): FillControl {
  if (part.kind === 'level')
    return {
      choices: LEVELS.map((level) => ({ id: level, name: capital(speech.level(level)) })),
    };
  if (part.kind === 'yesno')
    return {
      choices: [
        { id: 'yes', name: capital(speech.yes) },
        { id: 'no', name: capital(speech.no) },
      ],
    };
  if (part.options.length > 0)
    return { choices: part.options.map(({ id, name }) => ({ id, name })) };
  // A field of web addresses holds several (the sources of an answer): a box of lines, since a
  // native url input takes one and refuses a second.
  if (part.kind === 'url') return { input: 'long' };
  if (part.kind === 'long' || part.kind === 'number' || part.kind === 'date')
    return { input: part.kind };
  return { input: 'text' };
}

// Entregar on the person's own step, in the page's words, while a part it hands is missing (the
// note is asked for by the notes form instead).
export function handRefusal(
  id: string,
  missing: readonly { ref: string; name: string; reason: string }[],
): string | null {
  const parts = missing.filter(({ ref, reason }) => ref !== NOTE_REF && reason !== 'open');
  if (!parts.length) return null;
  return t('bi.refuse.missing', {
    id,
    list: listOf(parts.map(({ name }) => quoted(name))),
  });
}

// What approving says once when an "at least N of" group of the delivery is short (P5-F5): the
// groups, how many they hold of how many they ask, and that pressing the move again approves. Never
// a hold: the person decides. Null when no group is short.
export function shortGroupCaution(groups: EvidenceGaps['groups'], action: string): string | null {
  if (groups.length === 0) return null;
  const list = listOf(
    groups.map(({ name, have, min }) => t('bi.approve.shortOne', { name, have, min })),
  );
  return t('bi.approve.short', { list, action, count: groups.length });
}

// When the round of the step the item is on began (the engine's count): the pieces of evidence a
// note can be on are those attached from then on.
export function roundStartOf(def: BoardDefinition, item: ItemLike): string | undefined {
  const position = positionOf(item.state);
  if (isClosed(position)) return undefined;
  const history = historyFor(def, item.events, item.createdAt);
  return roundsOf(def, history.initial, history.createdAt, history.moves).startedAt[position.step];
}

// What the step the item stands on asks of its evidence, against what is attached, as the item page
// and the phone say it: the required parts still empty (drawn in red, `required`, by part id and
// name), the "at least N of" groups not met yet, and the optional parts nothing was attached to,
// listed once and quietly (`optional`, by name). Every other empty part of the board is left out of
// the review. A file with no bytes counts as nothing, as the handoff counts it.
export type EvidenceGaps = {
  required: { ref: string; name: string }[];
  groups: {
    id: string;
    name: string;
    min: number;
    have: number;
    parts: string[];
    // The parts that count only this round's files (GroupState.fresh).
    fresh?: string[];
  }[];
  optional: string[];
  // The evidence parts the step asks for here, met or not: a part met only by an earlier round is
  // still asked, and the page says this round brought none.
  asking?: string[];
};

export function evidenceGaps(
  def: BoardDefinition,
  item: ItemLike & { evidence: readonly Evidence[] },
): EvidenceGaps {
  const none: EvidenceGaps = { required: [], groups: [], optional: [] };
  const position = positionOf(item.state);
  if (isClosed(position)) return none;
  const step = stepById(def, position.step);
  if (!step) return none;
  const since = roundStartOf(def, item);
  const facts = {
    fields: item.fields ?? {},
    evidence: item.evidence.flatMap((entry) =>
      entry.module === null
        ? []
        : [{ part: entry.module, at: entry.createdAt, size: entry.size, sha256: entry.sha256 }],
    ),
    ...(since === undefined ? {} : { roundStartedAt: since }),
  };
  const held = (ref: string) => facts.evidence.some(({ part, size }) => part === ref && size !== 0);
  const missing = new Set(handoffCheck(def, step.id, facts).missing.map(({ ref }) => ref));
  const required: EvidenceGaps['required'] = [];
  const optional: string[] = [];
  const asking: string[] = [];
  for (const hand of step.hand) {
    const part = def.parts[hand.ref];
    if (!part || !isEvidence(part)) continue;
    if (isAsked(def, facts, hand)) {
      asking.push(part.id);
      if (missing.has(part.id)) required.push({ ref: part.id, name: part.name });
    } else if (!held(part.id)) optional.push(part.name);
  }
  const groups = groupStates(def, step, facts).flatMap(({ group, state }) =>
    state.have < state.min
      ? [
          {
            id: group.id,
            name: group.name,
            min: state.min,
            have: state.have,
            parts: state.parts,
            ...(state.fresh ? { fresh: state.fresh } : {}),
          },
        ]
      : [],
  );
  return { required, groups, optional, asking };
}
