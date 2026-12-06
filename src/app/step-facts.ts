import { type BounceCause, bounceCauseAt } from '../core/board/bounce-cause.ts';
import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import { type MergeChecked, mergeCheckIn } from '../core/board/merge-check.ts';
import type { BoardDefinition } from '../core/board/model.ts';
import { requestChangedAfterApproval } from '../core/board/request-changed.ts';
import type { EventRecord } from '../store/queries.ts';

// Two things an approved item's card must say and did not (U1, field study 4): that approving is
// not landing («aprobado · falta integrar» until an agent has merged it), and that an item which
// came back to its doing step after it was approved came back because it conflicted with another
// change that landed first, once, in plain words, whatever surface shows it.
export type StepFacts = {
  // Approved by the person and waiting for an agent to land it in its base.
  landing?: true;
  // ...and its request was rewritten after they approved it (the assistant, on their change of
  // mind): what they approved is the earlier request, so the card must not read as approving this one
  // (field study rc18, t05 F5).
  changedAfterApproval?: { by: string; at: string };
  // It was on its way to land (or Done, unmerged) and an agent took it back to its doing step, and
  // why: a conflict with a change that landed first, the person's rewritten request, or a note.
  bounced?: { by: string; at: string; reason: string | null; cause: BounceCause };
  // An item approved together with overlapping ones, whose agent brings main into it before it
  // lands because they landed first (src/app/approval-wait.ts): not a bounce. Its merge comes back
  // to the person's review once.
  merging?: { after: string[] };
  // The approval is the person's, carried over a merge of main that Otea checked itself instead of
  // asking again (src/app/merge-check.ts): what it checked and when, read by every surface through
  // `mergeCheckIn` (core/board/merge-check.ts).
  mergeCheck?: MergeChecked;
};

const idsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];

// `landedAhead`: the items that landed ahead of an item still on its land step, which it merges
// main with first (src/app/approval-wait.ts landedAhead).
export function stepFactsOf(
  def: BoardDefinition | undefined,
  item: { state: string; turn: string },
  events: readonly Pick<EventRecord, 'type' | 'actor' | 'at' | 'data'>[],
  landedAhead: readonly string[] = [],
): StepFacts {
  if (!def || item.turn !== 'agent') return {};
  const here = positionOf(item.state);
  if (isClosed(here) || here.phase !== 'doing') return {};
  const isRequest = requestFieldsOf(def);
  if (isLandStep(def, here.step)) {
    const changed = requestChangedAfterApproval(events, isRequest);
    const check = mergeCheckIn(
      events.map((event, id) => ({ id, ...event })),
      item.state,
    );
    return {
      landing: true,
      ...(check?.carried ? { mergeCheck: check } : {}),
      ...(changed === undefined
        ? {}
        : { changedAfterApproval: { by: changed.by, at: changed.changedAt } }),
      ...(landedAhead.length > 0 ? { merging: { after: [...landedAhead] } } : {}),
    };
  }
  const last = events.findLast(({ type }) => type === 'transitioned');
  if (last?.actor.kind !== 'agent' || last.data.to !== item.state) return {};
  const from = typeof last.data.from === 'string' ? positionOf(last.data.from) : undefined;
  if (!from) return {};
  // From the land step, or from Done: taken back by an agent, never a handoff forward.
  const back = isClosed(from) || (from.phase === 'doing' && isLandStep(def, from.step));
  if (!back) return {};
  // Taken back to merge what landed ahead of it, which it waited for: no bounce.
  const waited = idsOf(last.data.waited);
  if (waited.length > 0) return { merging: { after: waited } };
  const reason = typeof last.data.reason === 'string' ? last.data.reason.trim() : '';
  const cause = bounceCauseAt(events, events.lastIndexOf(last), isRequest);
  return {
    bounced: { by: last.actor.name, at: last.at, reason: reason === '' ? null : reason, cause },
  };
}

// What the person asked for on a board: the title and its form (the rest is bookkeeping).
export const requestFieldsOf =
  (def: BoardDefinition) =>
  (field: string): boolean =>
    field === 'title' || def.form.some(({ ref }) => ref === field);
