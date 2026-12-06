import type { Actor } from '../item.ts';

// What Otea itself checked of a merge of main into work the person approved, before that approval
// may carry over the merge (docs/specs/2026-12-06-approval-carries-over-merge.md). Nothing here is
// the agent's word: every field is what Otea read from git and from the project's own check command
// (src/app/merge-check.ts). The reading of an item's events is `mergeCheckIn` (below).

// Why an approval did not carry over the merge; each one is a reason to warn, never to land:
//  - changed:      the merge itself changed files by hand (a conflict resolved, or anything the
//                  automatic merge does not give), so the round is not just main joined in;
//  - variation:    the item's own change over main is not the one the person approved;
//  - conflict:     main moved again and does not merge with the round cleanly;
//  - failed:       the project's check command failed on the combined result;
//  - timeout:      it did not finish in time;
//  - unconfigured: the project has no check command, so nothing says the combination still works;
//  - unchecked:    Otea could not tell (git or the remote did not answer, the round is not a merge);
//  - blocked:      the check passed, but what the step waits for no longer holds, so it cannot be
//                  approved as it stands.
export type CheckCause =
  | 'changed'
  | 'variation'
  | 'conflict'
  | 'failed'
  | 'timeout'
  | 'unconfigured'
  | 'unchecked'
  | 'blocked';

// A commit main brought in since the approval, and the item that landed it when Otea knows it.
export type CheckOther = { commit: string; subject: string; item?: string };

export type CheckEvidence = {
  // The commit the person approved, the commit handed off now, the commit of main the round joins,
  // and the tip of main as the remote has it now.
  since: string;
  tip: string;
  joined?: string;
  onto?: string;
  // The tree of the combined result the check ran on: the only tree a carried approval may land
  // (the push gate holds the landing to it, and Otea checks again when main moved past `onto`).
  tree?: string;
  // The files the cause is about: those the merge changed by hand, or whose change over main is no
  // longer the approved one.
  files?: string[];
  // The commits main brought in, with the item that landed each (the warning's «who brought it»).
  others?: CheckOther[];
  // The items that landed ahead of this one, which its agent merged main for (the agent's return
  // names them, Otea's own record).
  ahead?: string[];
  // The project's check command, how it ended and how long it took; the end of its output.
  command?: string;
  exit?: number | null;
  ms?: number;
  timeoutMs?: number;
  tail?: string;
};

export type MergeCheck =
  | { carried: true; evidence: CheckEvidence }
  | { carried: false; cause: CheckCause; evidence: CheckEvidence };

// ---- reading it back: one fact for every surface ----

// The event Otea writes when it checked a merge and did not carry the approval over it. The carry
// itself is the move that approved the item, signed `otea`, with the evidence in `data.carried`.
export const MERGE_CHECKED = 'merge_checked';

// Otea's own events of a check on its way: a check began (`job`: the round of a merge of main handed
// off, or the landing of an approved item that main moved ahead of), and an approved item's landing
// was asked to be checked (by the push gate, when main is no longer what the approval was given on).
// The verdict of a landing check that passed is `landing_verified`, with the checked tree.
export const MERGE_CHECK_STARTED = 'merge_check_started';
export const MERGE_CHECK_WANTED = 'merge_check_wanted';
export const LANDING_VERIFIED = 'landing_verified';

// How long a check may be unclaimed (no desk server running to take it) and how long past its time
// limit a claimed one may be silent before it reads as interrupted: after either, the item is no
// longer «being checked» but waits for the person, saying Otea could not finish.
export const UNCLAIMED_MS = 30_000;
export const SILENT_MS = 120_000;
export const DEFAULT_LIMIT_MS = 10 * 60_000;

// What the item's own events say Otea checked of its merge: carried (the item is approved and goes on
// to land), warned (it waits for the person's review, with the cause), or still being checked
// (`checking`: Otea has the round and no verdict yet; the item is no wait of the person's, which
// core/waiting.ts says once for every surface).
export type MergeChecked = {
  carried: boolean;
  checking?: true;
  cause?: CheckCause;
  evidence: CheckEvidence;
  at: string;
  // Whose approval carried over (carried only).
  approvedBy?: string;
};

type Moved = { id: number; type: string; at: string; actor: Actor; data: Record<string, unknown> };

// The one rule for what an approval may carry over: the round is the agent's own return from the land
// step of work the person approved, and nothing of the person's happened since that approval: no
// move, note, comment or change of the request. `handoff` is the review the person approved, `approval`
// their move into the land step, `back` the agent's return. `before`: only the moves with a smaller
// id count (the handoff made after the return, once it is recorded). Undefined for a send-back by the
// person, a first review, or an approval they touched again.
export type ReturnedApproval = { handoff: Moved; approval: Moved; back: Moved };

export function approvedReturn(
  events: readonly Moved[],
  lands: (state: string) => boolean,
  inReview: (state: string) => boolean,
  before = Number.POSITIVE_INFINITY,
): ReturnedApproval | undefined {
  const moves = events.filter((e) => e.type === 'transitioned' && e.id < before);
  const back = moves.findLast((e) => lands(String(e.data.from)) && !lands(String(e.data.to)));
  if (back?.actor.kind !== 'agent') return undefined;
  const approval = moves.findLast((e) => e.id < back.id && lands(String(e.data.to)));
  if (approval?.actor.kind !== 'human') return undefined;
  const handoff = moves.findLast((e) => e.id < approval.id && inReview(String(e.data.to)));
  if (!handoff) return undefined;
  if (events.some((e) => e.id > approval.id && e.actor.kind === 'human')) return undefined;
  return { handoff, approval, back };
}

function isEvidence(value: unknown): value is CheckEvidence {
  if (value === null || typeof value !== 'object') return false;
  const { since, tip } = value as Record<string, unknown>;
  return typeof since === 'string' && typeof tip === 'string';
}

const CAUSES: readonly string[] = [
  'changed',
  'variation',
  'conflict',
  'failed',
  'timeout',
  'unconfigured',
  'unchecked',
  'blocked',
];

// The check of the round the item stands in (`state`): the approval that carried over its merge (the
// last move into `state` was Otea's own, with the evidence), or the warning recorded for the tip that
// move into `state` handed off. Null for any other round. The one reading of it: the server serves it
// as `item.mergeCheck`, and the desk reads it from the events for the pages that have them.
export function mergeCheckIn(
  events: readonly Moved[],
  state: string,
  now: number = Date.now(),
): MergeChecked | null {
  const moves = events.filter((e) => e.type === 'transitioned').sort((a, b) => a.id - b.id);
  const last = moves.findLast((e) => e.data.to === state);
  if (last === undefined) return null;
  const carried = last.data.carried;
  if (last.actor.kind === 'otea' && isEvidence(carried)) {
    const by = (carried as { approvedBy?: unknown }).approvedBy;
    return {
      carried: true,
      evidence: carried,
      at: last.at,
      ...(typeof by === 'string' ? { approvedBy: by } : {}),
    };
  }
  const handed = tipOf(last);
  if (handed === undefined) return null;
  const checked = events.findLast(
    (e) =>
      e.type === MERGE_CHECKED &&
      e.id > last.id &&
      e.data.tip === handed &&
      isEvidence(e.data.evidence) &&
      CAUSES.includes(String(e.data.cause)),
  );
  if (checked !== undefined)
    return {
      carried: false,
      cause: checked.data.cause as CheckCause,
      evidence: checked.data.evidence as CheckEvidence,
      at: checked.at,
    };
  // No verdict yet: a round Otea recorded as a merge of main is being checked, until it is not
  // (the check lapsed, or nobody took it).
  const pending = pendingRound(events, state);
  if (pending === null) return null;
  const evidence: CheckEvidence = { since: pending.since, tip: pending.tip };
  const claimed = pending.started.at(-1);
  const limit = Number(claimed?.data.limitMs);
  const lapse = claimed
    ? Date.parse(claimed.at) + (Number.isFinite(limit) ? limit : DEFAULT_LIMIT_MS) + SILENT_MS
    : Date.parse(last.at) + UNCLAIMED_MS;
  const at = (claimed ?? last).at;
  return now < lapse
    ? { carried: false, checking: true, evidence, at }
    : { carried: false, cause: 'unchecked', evidence, at };
}

const tipOf = (move: Moved): string | undefined => {
  const commit = (move.data.tip as { commit?: unknown } | undefined)?.commit;
  return typeof commit === 'string' ? commit : undefined;
};

// A round Otea recorded as only merging main into approved work (its handoff holds `merge`), that
// nothing has a verdict for yet and the person has not touched: what the checker still has to do, and
// what the surfaces call «Otea is checking». The handoff is the one move that made the round, so a
// verdict belongs to it and to no other, whatever commit a later handoff holds; `started` are the
// claims made for it, oldest first. Null for any other state of the item.
export type PendingRound = { handoff: Moved; tip: string; since: string; started: Moved[] };

export function pendingRound(events: readonly Moved[], state: string): PendingRound | null {
  const moves = events.filter((e) => e.type === 'transitioned').sort((a, b) => a.id - b.id);
  const last = moves.findLast((e) => e.data.to === state);
  if (last === undefined || last.actor.kind === 'otea') return null;
  const tip = tipOf(last);
  const merge = last.data.merge as { since?: unknown; tip?: unknown } | undefined;
  if (tip === undefined || typeof merge?.since !== 'string' || merge.tip !== tip) return null;
  const after = events.filter((e) => e.id > last.id);
  // A verdict for this handoff, or the person acting on the item meanwhile (a move, a note, a
  // comment, a change of the request): nothing is left to check.
  if (
    after.some((e) => (e.type === MERGE_CHECKED && e.data.tip === tip) || e.actor.kind === 'human')
  )
    return null;
  const started = after.filter((e) => e.type === MERGE_CHECK_STARTED && e.data.tip === tip);
  return { handoff: last, tip, since: merge.since, started };
}

const short = (commit: string): string => commit.slice(0, 7);

// The commits main brought in, as a person reads them: «a1b2c3d "subject" (CAM-1)».
export function othersWords(others: readonly CheckOther[] | undefined): string {
  return (others ?? [])
    .map(({ commit, subject, item }) => `${short(commit)} "${subject}"${item ? ` (${item})` : ''}`)
    .join(', ');
}

const filesWords = (files: readonly string[] | undefined): string =>
  (files ?? []).slice(0, 8).join(', ') + ((files?.length ?? 0) > 8 ? ', …' : '');

// The last lines of the command's output that say what failed, trimmed for a line of text.
const tailWords = (tail: string | undefined): string => {
  const lines = (tail ?? '').split(/\r?\n/).filter((line) => line.trim() !== '');
  return lines.slice(-6).join(' | ').slice(-500);
};

// What `otea pending`, `otea show`, the agent's reply and the assistant's wake say of it, in English,
// from the same fields every other surface reads. Every cause names what Otea found and what the
// person is asked to do: nothing is said of what it did not check.
export function mergeCheckWords(check: MergeChecked): string {
  const { evidence } = check;
  if (check.checking)
    return `Otea is checking the merge of main into this work itself, in the background (${short(evidence.since)} to ${short(evidence.tip)}): if what was approved is unchanged and the project's check passes on the combined result, the approval carries over it; otherwise it waits for the person's review, with why. Until then it is no wait of the person's.`;
  const seconds =
    evidence.ms === undefined ? '' : ` in ${Math.max(1, Math.round(evidence.ms / 1000))} s`;
  if (check.carried) {
    return `Otea checked the merge itself and carried ${check.approvedBy ?? 'their'}${check.approvedBy ? "'s" : ''} approval over it: what was approved is the same change over main (${short(evidence.since)} to ${short(evidence.tip)}) and the project's check (${evidence.command ?? 'none'}) passed on the combined result${seconds}.`;
  }
  const brought = othersWords(evidence.others);
  const first = evidence.ahead?.length ? ` Landed first: ${evidence.ahead.join(', ')}.` : '';
  const from = brought === '' ? first : ` Main brought in: ${brought}.${first}`;
  const lead = 'Otea did not carry the approval over this merge:';
  switch (check.cause) {
    case 'changed':
      return `${lead} the merge itself changed ${filesWords(evidence.files)} by hand (a conflict resolved, or more than the automatic merge gives).${from} Review what it changed.`;
    case 'variation':
      return `${lead} what was approved is not the same change over main any more: ${filesWords(evidence.files)}.${from} Review it again.`;
    case 'conflict':
      return `${lead} main moved again and does not merge cleanly with it${evidence.files?.length ? ` (${filesWords(evidence.files)})` : ''}.${from} An agent has to merge main in again.`;
    case 'failed':
      return `${lead} the project's check failed on the combined result (${evidence.command ?? ''} exited ${evidence.exit ?? 'abnormally'}${seconds}): ${tailWords(evidence.tail)}.${from} Review it, or send it back.`;
    case 'timeout':
      return `${lead} the project's check (${evidence.command ?? ''}) did not finish in ${Math.round((evidence.timeoutMs ?? 0) / 1000)} s.${from} Review it, or raise the limit in the desk's Settings.`;
    case 'unconfigured':
      return `${lead} the project has no check command, so nothing says the combination of main and this work still works. The person can set one in the desk's Settings so the next merge can carry over; review this one.${from}`;
    case 'blocked':
      return `${lead} what the step waits for no longer holds, so it cannot be approved as it stands. Review it.`;
    default:
      return `${lead} Otea could not finish checking the merge (git or the remote did not answer, or the desk's server stopped or restarted while it checked). Review it.`;
  }
}
