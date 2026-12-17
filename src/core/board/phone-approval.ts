import { type BoardDefinition, DONE, type Group, stepById, type Target } from './model.ts';
import type { Change, ItemEffects } from './plan.ts';

// What reading a board on the phone and publishing it from there rests on, in one place: when a
// change to a board in use asks the person to say they understand it (and what it is about, for
// that very board), what the plan suggests for the items of a removed step, and the one-line sum of
// who does and who approves. The server decides with these (it refuses a phone's publish without
// the acknowledgement) and the page words them, so the two never disagree.

// Why a change to a board in use is better read on the computer. Only what changes how the work in
// flight goes: wording, layout and the like never need it, and a board that was never published
// needs none (nothing is in use).
export type Reason =
  // Open items change step: those of a removed step go where the plan suggests, and reviews the
  // draft no longer has go back to work.
  | { kind: 'items_move'; items: number; steps: string[] }
  // Who does a step, or who approves it, changes (names of the steps, in the draft's order).
  | { kind: 'who_changes'; steps: string[] }
  // A step goes away.
  | { kind: 'step_removed'; steps: string[] }
  // A handoff asks for more than it did: a part now always required, a group that asks more, a wait
  // that is new. `items` counts those in flight it would hold at their next handoff (0: only the
  // ones to come).
  | { kind: 'handoff_more'; steps: string[]; parts: string[]; items: number }
  // The protected branch changes (where it is pushed, its repository or its base).
  | { kind: 'branch'; parts: string[]; items: number };

const unique = (list: readonly string[]) => [...new Set(list)];

function stricterGroup(before: Group | undefined, group: Group): boolean {
  if (!before) return true;
  return group.min > before.min || before.parts.some((ref) => !group.parts.includes(ref));
}

// What the handoff of each step asks for that it did not: the steps and the names of what is new.
function asksMore(live: BoardDefinition, draft: BoardDefinition) {
  const steps: string[] = [];
  const parts: string[] = [];
  for (const step of draft.steps) {
    const old = stepById(live, step.id);
    if (!old) continue;
    const was = new Set(old.hand.filter(({ req }) => req === 'always').map(({ ref }) => ref));
    const added = step.hand.filter(({ req, ref }) => req === 'always' && !was.has(ref));
    const groups = (step.groups ?? []).filter((group) =>
      stricterGroup(
        old.groups?.find(({ id }) => id === group.id),
        group,
      ),
    );
    const waits = step.waits.filter((wait) => !old.waits.includes(wait));
    if (added.length === 0 && groups.length === 0 && waits.length === 0) continue;
    steps.push(step.name);
    for (const { ref } of added) parts.push(draft.parts[ref]?.name ?? ref);
    for (const { name } of groups) parts.push(name);
  }
  return { steps: unique(steps), parts: unique(parts) };
}

// The reasons a change to `live` should be looked at on the computer, none for a board nobody
// published (`live` null) and none when the change is only words, layout or an addition.
export function approvalReasons(
  live: BoardDefinition | null,
  draft: BoardDefinition,
  changes: readonly Change[],
  effects: ItemEffects,
): Reason[] {
  if (!live) return [];
  const out: Reason[] = [];
  const moved = [...effects.moves, ...effects.reopened];
  const movedItems = new Set(moved.flatMap(({ items }) => items));
  if (movedItems.size > 0)
    out.push({
      kind: 'items_move',
      items: movedItems.size,
      steps: unique(moved.map(({ name }) => name)),
    });
  const who = unique(
    changes.flatMap((change) =>
      change.kind === 'step_doer' || change.kind === 'step_reviewer' ? [change.name] : [],
    ),
  );
  if (who.length > 0) out.push({ kind: 'who_changes', steps: who });
  const gone = changes.flatMap((change) => (change.kind === 'step_removed' ? [change.name] : []));
  if (gone.length > 0) out.push({ kind: 'step_removed', steps: unique(gone) });
  const more = asksMore(live, draft);
  const held = new Set([...effects.needs, ...effects.waiting].flatMap(({ items }) => items));
  if (more.steps.length > 0 || held.size > 0)
    out.push({
      kind: 'handoff_more',
      steps: unique([
        ...more.steps,
        ...effects.needs.map(({ name }) => name),
        ...effects.waiting.map(({ name }) => name),
      ]),
      parts: unique([...more.parts, ...effects.needs.flatMap(({ parts }) => parts)]),
      items: held.size,
    });
  const guards = changes.flatMap((change) => (change.kind === 'guard' ? [change.partName] : []));
  const frozen = new Set(effects.frozen.flatMap(({ items }) => items));
  if (guards.length > 0 || frozen.size > 0)
    out.push({ kind: 'branch', parts: unique(guards), items: frozen.size });
  return out;
}

// Whether a phone's publish must carry the person's «Entiendo qué cambia»: a board in use with
// at least one reason.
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
// positions). It is what the page words, so a sum is never a claim the steps do not make.
export type RouteSum = {
  steps: number;
  does: number[];
  approves: number[];
  // The last step is the only one the person approves.
  lastOnly: boolean;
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
  };
}

// The steps the person does or approves after a change, by name (for «desde ahora apruebas…»).
export function approvedBy(def: BoardDefinition): string[] {
  return def.steps.filter((step) => step.reviewer === 'you').map(({ name }) => name);
}
