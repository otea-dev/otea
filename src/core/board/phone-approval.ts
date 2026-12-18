import { changedLines } from './lines.ts';
import { type BoardDefinition, DONE, guardedBranch, stepById, type Target } from './model.ts';
import { type Change, type ItemEffects, skippingWays } from './plan.ts';

// What reading a board on the phone and publishing it from there rests on, in one place: when a
// change asks the person to say they understand it (and what it is about, for that very board),
// what the plan suggests for the items of a removed step, and the one-line sum of who does and who
// approves. The server decides with these (it refuses a phone's publish without the acknowledgement)
// and the page words them, so the two never disagree.
//
// The rule has no exceptions: any change to a board in use needs the tick, its words too. Words
// decide as much as settings do: an agent that swaps the names of two choices, two fields or two
// steps changes which items go past a review, and an instruction or a hint is what agents follow.
// What changed is read whole, line by line (lines.ts), beside the plan's sentences. A board nobody
// published needs the tick only when it guards a branch, or has a way past a step someone reviews.

// Why this publish asks for the tick, for that very board: each change that is not words (the page
// says it in the plan's own words), and what the plan holds back or moves, with numbers.
export type Reason =
  | { kind: 'change'; change: Change }
  // How many lines of the board differ in all (lines.ts): what the plan has no sentence for too.
  | { kind: 'lines'; count: number }
  // Open items change step: those of a removed step go where the plan suggests, and reviews the
  // draft no longer has go back to work.
  | { kind: 'items_move'; items: number; steps: string[] }
  // Items being worked on whose next handoff asks for more.
  | { kind: 'needs'; items: number; steps: string[]; parts: string[] }
  // Items being worked on that now wait for their parts or blockers.
  | { kind: 'waiting'; items: number; steps: string[] }
  // Items in a review whose branch freezes because the protected branch is now pushed there.
  | { kind: 'frozen'; items: number; steps: string[] }
  // A new board that guards a branch.
  | { kind: 'new_guard'; parts: string[] }
  // A new board with a way that skips a step someone reviews.
  | { kind: 'new_skip'; ways: Array<{ step: string; to: string; skips: string[]; lead: boolean }> };

const unique = (list: readonly string[]) => [...new Set(list)];

// The reasons a publish asks for the person's tick: for a board in use, none only when the draft
// says the very same.
export function approvalReasons(
  live: BoardDefinition | null,
  draft: BoardDefinition,
  changes: readonly Change[],
  effects: ItemEffects,
): Reason[] {
  if (!live) {
    const out: Reason[] = [];
    const guard = guardedBranch(draft);
    if (guard) out.push({ kind: 'new_guard', parts: [guard.name] });
    const ways = skippingWays(draft);
    if (ways.length > 0) out.push({ kind: 'new_skip', ways });
    return out;
  }
  const out: Reason[] = changes.map((change) => ({ kind: 'change', change }));
  const moved = [...effects.moves, ...effects.reopened];
  const movedItems = new Set(moved.flatMap(({ items }) => items));
  if (movedItems.size > 0)
    out.push({
      kind: 'items_move',
      items: movedItems.size,
      steps: unique(moved.map(({ name }) => name)),
    });
  const needs = new Set(effects.needs.flatMap(({ items }) => items));
  if (needs.size > 0)
    out.push({
      kind: 'needs',
      items: needs.size,
      steps: unique(effects.needs.map(({ name }) => name)),
      parts: unique(effects.needs.flatMap(({ parts }) => parts)),
    });
  const waiting = new Set(effects.waiting.flatMap(({ items }) => items));
  if (waiting.size > 0)
    out.push({
      kind: 'waiting',
      items: waiting.size,
      steps: unique(effects.waiting.map(({ name }) => name)),
    });
  const frozen = new Set(effects.frozen.flatMap(({ items }) => items));
  if (frozen.size > 0)
    out.push({
      kind: 'frozen',
      items: frozen.size,
      steps: unique(effects.frozen.map(({ name }) => name)),
    });
  const lines = changedLines(live, draft).length;
  if (lines > 0) out.push({ kind: 'lines', count: lines });
  return out;
}

// Whether a phone's publish must carry the person's «Entiendo qué cambia»: at least one reason.
export function needsAcknowledgement(reasons: readonly Reason[]): boolean {
  return reasons.length > 0;
}

// Where the items of each removed step go, as the plan suggests: sent explicitly by the phone and
// shown, never chosen there. A step whose suggestion the draft cannot receive (neither Hecho nor a
// step it has) comes back in `missing`, and the phone cannot publish it.
export function suggestedMoves(
  draft: BoardDefinition,
  effects: ItemEffects,
): { moves: Record<string, Target>; missing: string[] } {
  const moves: Record<string, Target> = {};
  const missing: string[] = [];
  for (const { step, name, suggested } of effects.moves) {
    if (suggested === DONE || stepById(draft, suggested)) moves[step] = suggested;
    else missing.push(name);
  }
  return { moves, missing };
}

// Whether a move a phone asked for is exactly what the plan suggests for every removed step that
// has items (no other place, none missing, none extra).
export function movesAreSuggested(
  asked: Readonly<Record<string, Target>>,
  suggested: Readonly<Record<string, Target>>,
): boolean {
  const keys = Object.keys(suggested);
  return (
    Object.keys(asked).length === keys.length &&
    keys.every((step) => asked[step] === suggested[step])
  );
}

// The one-line sum of a board: how many steps, which the person does and which they approve (1-based
// positions), and the reviewed steps some way skips. It is what the page words, so a sum is never a
// claim the steps do not make.
export type RouteSum = {
  steps: number;
  does: number[];
  approves: number[];
  // The last step is the only one the person approves.
  lastOnly: boolean;
  // The names of the steps someone reviews that a way or a lead goes past.
  skipped: string[];
};

export function routeSum(def: BoardDefinition): RouteSum {
  const at = (pick: (step: BoardDefinition['steps'][number]) => boolean) =>
    def.steps.flatMap((step, i) => (pick(step) ? [i + 1] : []));
  const does = at((step) => step.doer === 'you');
  const approves = at((step) => step.reviewer === 'you');
  return {
    steps: def.steps.length,
    does,
    approves,
    lastOnly: approves.length === 1 && approves[0] === def.steps.length,
    skipped: unique(skippingWays(def).flatMap(({ skips }) => skips)),
  };
}

// The steps the person does or approves after a change, by name (for «desde ahora apruebas…»).
export function approvedBy(def: BoardDefinition): string[] {
  return def.steps.filter((step) => step.reviewer === 'you').map(({ name }) => name);
}
