import { isClosed, positionOf } from '../core/board/engine.ts';
import {
  type CheckEvidence,
  DEFAULT_LIMIT_MS,
  MERGE_CHECK_STARTED,
  MERGE_CHECKED,
  type MergeCheck,
  type MergeChecked,
  mergeCheckWords,
  pendingRound,
} from '../core/board/merge-check.ts';
import { guardedBranch } from '../core/board/model.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { transaction } from '../store/database.ts';
import {
  appendEvent,
  findItem,
  type ItemRecord,
  selectEvents,
  selectItems,
} from '../store/queries.ts';
import { systemClock } from './items.ts';
import {
  type PendingLanding,
  pendingLanding,
  recordVerified,
  returnToReview,
} from './landing-check.ts';
import { checkLanding, checkMergeRound, mergeCheckSetting } from './merge-check.ts';
import { mergedOf } from './merged.ts';
import { carryApproval, liveBoardOf } from './next.ts';
import type { Project } from './project.ts';

// An approval carries over a merge of main that Otea checked (docs/specs/2026-12-06-approval-carries-
// over-merge.md). At the handoff of a round that only merges main into approved work, the item waits
// as «Otea is checking the merge» (core/waiting.ts: no wait of the person's). The desk's server takes
// the check in the background (server/merge-checker.ts runs `runMergeChecks`), never the agent's call
// that handed the round off, and either carries the person's approval over the merge, signed `otea`,
// or leaves the item in their review with the cause and the evidence. Never on the agent's word, and
// never for a round Otea did not record as a merge only.
//
// The same runner checks the landing of an approved item when the push gate asked for it (main moved
// ahead of what was approved or checked, app/landing-check.ts).

export type CheckReport = {
  carried: boolean;
  check: MergeChecked;
  // What the agent that handed the round off would be told.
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

// What a check of a merge round is about: the item, the handoff that made the round (the one move a
// verdict belongs to), the commit it handed off and the commit the person approved.
export type RoundJob = { id: string; handoff: number; tip: string; since: string };

// Records that Otea checked the round and did not carry the approval over it; read back by
// `mergeCheckIn`. One verdict per handoff: not written twice for it, nor once the person acted on
// the item (they are on it) or another handoff replaced it.
function recordWarning(
  project: Project,
  job: RoundJob,
  cause: string,
  evidence: CheckEvidence,
): boolean {
  return transaction(project.db, () => {
    const item = findItem(project.db, job.id);
    if (!item) return false;
    const at = positionOf(item.state);
    if (isClosed(at) || at.phase === 'doing') return false;
    const pending = pendingRound(selectEvents(project.db, job.id), item.state);
    if (pending?.handoff.id !== job.handoff) return false;
    appendEvent(project.db, {
      itemId: job.id,
      type: MERGE_CHECKED,
      actor: OTEA_ACTOR,
      at: systemClock(),
      data: { tip: job.tip, handoff: job.handoff, carried: false, cause, evidence },
    });
    return true;
  });
}

// The check of the merge round the item was handed off as, and what it came to. Undefined when the
// round is no longer the item's (another handoff, a verdict already, the person's own move or note).
export async function checkAndCarry(
  project: Project,
  job: RoundJob,
): Promise<CheckReport | undefined> {
  const { id, tip } = job;
  const item = findItem(project.db, id);
  const board = item && liveBoardOf(project, item.collection);
  const base = board && guardedBranch(board.def)?.guard.base;
  if (!item || base === undefined) return undefined;
  const input = { id, since: job.since, tip, base };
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
      handoff: job.handoff,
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
  if (!recordWarning(project, job, found.cause, found.evidence)) return undefined;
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

// ---- the runner: what the desk's server does, in the background ----

// A check is begun at most this many times for one round or landing: the first, and one more when
// the server restarted while it ran. A third is never begun: Otea says it could not finish.
const MAX_ATTEMPTS = 2;

export type RunOptions = {
  // This run of the server: a check begun by another one was interrupted when the server stopped.
  boot: string;
  // The checks running now (the caller keeps it between runs, so none begins twice).
  running?: Set<string>;
};

function begin(project: Project, id: string, data: Record<string, unknown>, boot: string): void {
  appendEvent(project.db, {
    itemId: id,
    type: MERGE_CHECK_STARTED,
    actor: OTEA_ACTOR,
    at: systemClock(),
    data: {
      ...data,
      boot,
      limitMs: mergeCheckSetting(project.db)?.timeoutMs ?? DEFAULT_LIMIT_MS,
    },
  });
}

// A round or a landing whose check could not be finished is said, never left to wait.
function giveUpOnRound(project: Project, job: RoundJob): void {
  recordWarning(project, job, 'unchecked', { since: job.since, tip: job.tip });
}

function giveUpOnLanding(project: Project, item: ItemRecord, pending: PendingLanding): void {
  returnToReview(project, item.id, pending, {
    carried: false,
    cause: 'unchecked',
    evidence: { since: pending.tip, tip: pending.tip },
  });
}

// Runs every check that is waiting: the rounds of merges of main handed off (an item in review that
// Otea records as only merging main, with no verdict), then the landings asked for. One after the
// other, so a project's checks never compete. A check that was begun by an earlier run of the server
// and has no verdict is begun again, once; after that Otea says it could not finish checking. Resolves
// when none is left to run.
export async function runMergeChecks(project: Project, options: RunOptions): Promise<number> {
  const running = options.running ?? new Set<string>();
  const items = selectItems(project.db, {});
  let done = 0;
  for (const item of items) {
    if (running.has(item.id)) continue;
    const at = positionOf(item.state);
    if (isClosed(at)) continue;
    const events = selectEvents(project.db, item.id);
    running.add(item.id);
    try {
      if (at.phase !== 'doing') {
        const round = pendingRound(events, item.state);
        if (!round) continue;
        const job: RoundJob = {
          id: item.id,
          handoff: round.handoff.id,
          tip: round.tip,
          since: round.since,
        };
        done++;
        if (round.started.length >= MAX_ATTEMPTS) giveUpOnRound(project, job);
        else {
          begin(
            project,
            item.id,
            {
              job: 'round',
              tip: round.tip,
              handoff: job.handoff,
              attempt: round.started.length + 1,
            },
            options.boot,
          );
          await checkAndCarry(project, job);
        }
        continue;
      }
      const landing = pendingLanding(project, item, events);
      if (!landing) continue;
      done++;
      if (landing.started >= MAX_ATTEMPTS) {
        giveUpOnLanding(project, item, landing);
        continue;
      }
      begin(
        project,
        item.id,
        { job: 'landing', tip: landing.tip, attempt: landing.started + 1 },
        options.boot,
      );
      await checkLandingOf(project, item, landing);
    } finally {
      running.delete(item.id);
    }
  }
  return done;
}

// The landing check of an approved item: passes (kept for the gate) or the item goes back to review.
async function checkLandingOf(
  project: Project,
  item: ItemRecord,
  pending: PendingLanding,
): Promise<void> {
  const board = liveBoardOf(project, item.collection);
  const base = board && guardedBranch(board.def)?.guard.base;
  if (base === undefined) return;
  let found: MergeCheck;
  try {
    found = withItems(project, item.id, await checkLanding(project, { tip: pending.tip, base }));
  } catch {
    found = {
      carried: false,
      cause: 'unchecked',
      evidence: { since: pending.tip, tip: pending.tip },
    };
  }
  if (found.carried) recordVerified(project, item.id, pending, found);
  else returnToReview(project, item.id, pending, found);
}
