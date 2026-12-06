import { isClosed, positionOf } from '../core/board/engine.ts';
import {
  type CheckEvidence,
  MERGE_CHECKED,
  type MergeCheck,
  type MergeChecked,
  mergeCheckWords,
} from '../core/board/merge-check.ts';
import { guardedBranch } from '../core/board/model.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { transaction } from '../store/database.ts';
import { appendEvent, findItem, selectEvents } from '../store/queries.ts';
import { requireItem, systemClock } from './items.ts';
import { checkMergeRound } from './merge-check.ts';
import { mergedOf } from './merged.ts';
import { carryApproval, liveBoardOf } from './next.ts';
import type { Project } from './project.ts';
import { lastHandoff, recordedWith } from './tips.ts';

// An approval carries over a merge of main that Otea checked (docs/specs/2026-12-06-approval-carries-
// over-merge.md). At the handoff of a round that only merges main into approved work, once the round
// is recorded, Otea checks it itself (app/merge-check.ts) and either carries the person's approval
// over the merge, signed `otea`, or leaves the item in their review with the cause and the evidence.
// Never on the agent's word, and never for a round Otea did not record as a merge only.

export type CheckReport = {
  carried: boolean;
  check: MergeChecked;
  // What the agent that handed the round off is told.
  text: string;
};

const COMMIT = /\b[0-9a-f]{7,64}\b/gi;

// The items an agent's return to merge main named as landed first, the last such return.
function landedFirst(project: Project, id: string): string[] {
  const back = selectEvents(project.db, id).findLast(
    ({ type, data }) =>
      type === 'transitioned' && Array.isArray(data.waited) && data.waited.length > 0,
  );
  const waited = back?.data.waited;
  return Array.isArray(waited)
    ? waited.filter((each): each is string => typeof each === 'string')
    : [];
}

// The item among `ahead` that wrote `commit` on main: the commit a field of it, or its merge record,
// names (a landed item says its commit).
function landedBy(project: Project, ahead: readonly string[], commit: string): string | undefined {
  const full = commit.toLowerCase();
  return ahead.find((id) => {
    const item = findItem(project.db, id);
    if (!item) return false;
    const named = [...Object.values(item.fields), mergedOf(project, id)?.commit].flatMap((value) =>
      typeof value === 'string' ? (value.match(COMMIT) ?? []) : [],
    );
    return named.some((hash) => full.startsWith(hash.toLowerCase()));
  });
}

function withItems(project: Project, id: string, check: MergeCheck): MergeCheck {
  const ahead = landedFirst(project, id);
  const evidence: CheckEvidence = {
    ...check.evidence,
    ...(ahead.length > 0 ? { ahead } : {}),
    ...(check.evidence.others
      ? {
          others: check.evidence.others.map((other) => {
            const item = landedBy(project, ahead, other.commit);
            return item === undefined ? other : { ...other, item };
          }),
        }
      : {}),
  };
  return check.carried ? { carried: true, evidence } : { ...check, evidence };
}

// Records that Otea checked the round and did not carry the approval over it; read back by
// `mergeCheckIn`. Not written twice for the same handoff.
function recordWarning(
  project: Project,
  id: string,
  tip: string,
  cause: string,
  evidence: CheckEvidence,
): boolean {
  return transaction(project.db, () => {
    const here = requireItem(project.db, id);
    const at = positionOf(here.state);
    if (isClosed(at) || at.phase === 'doing') return false;
    if (recordedWith(project, id)?.tip.commit !== tip) return false;
    appendEvent(project.db, {
      itemId: id,
      type: MERGE_CHECKED,
      actor: OTEA_ACTOR,
      at: systemClock(),
      data: { tip, carried: false, cause, evidence },
    });
    return true;
  });
}

// The check of the merge round the item was just handed off as, and what it came to. Undefined when
// the item's last handoff is no merge round Otea recorded (nothing is checked then, and the review is
// as it always was).
export async function checkAndCarry(
  project: Project,
  id: string,
): Promise<CheckReport | undefined> {
  const item = requireItem(project.db, id);
  const at = positionOf(item.state);
  if (isClosed(at) || at.phase === 'doing') return undefined;
  const recorded = recordedWith(project, id);
  const handed = lastHandoff(project, id);
  const board = liveBoardOf(project, item.collection);
  const base = board && guardedBranch(board.def)?.guard.base;
  if (!recorded?.merge || !handed || base === undefined) return undefined;
  const tip = recorded.tip.commit;
  const input = { id, since: recorded.merge.since, tip, base };
  let found: MergeCheck;
  try {
    found = withItems(project, id, await checkMergeRound(project, input));
  } catch {
    found = { carried: false, cause: 'unchecked', evidence: { since: input.since, tip } };
  }
  const now = systemClock();
  if (found.carried) {
    const carry = carryApproval(project, {
      id,
      handoff: handed.id,
      tip,
      evidence: { ...found.evidence },
    });
    if (carry === undefined) return undefined;
    if ('moved' in carry) {
      const check: MergeChecked = {
        carried: true,
        evidence: found.evidence,
        at: now,
        approvedBy: carry.approvedBy,
      };
      return {
        carried: true,
        check,
        text: `${id}: ${mergeCheckWords(check)} ${id} is approved: land it as for any approval (otea claim ${id}); nobody reviews it again.`,
      };
    }
    found = { carried: false, cause: 'blocked', evidence: found.evidence };
  }
  if (found.carried) return undefined;
  if (!recordWarning(project, id, tip, found.cause, found.evidence)) return undefined;
  const check: MergeChecked = {
    carried: false,
    cause: found.cause,
    evidence: found.evidence,
    at: now,
  };
  return {
    carried: false,
    check,
    text: `${id}: ${mergeCheckWords(check)} It waits for the person's review; they are told why.`,
  };
}
