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

// What the item's own events say Otea checked of its merge: carried (the item is approved and goes on
// to land) or warned (it waits for the person's review, with the cause).
export type MergeChecked = {
  carried: boolean;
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
export function mergeCheckIn(events: readonly Moved[], state: string): MergeChecked | null {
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
  const handed = (last.data.tip as { commit?: unknown } | undefined)?.commit;
  if (typeof handed !== 'string') return null;
  const checked = events.findLast(
    (e) =>
      e.type === MERGE_CHECKED &&
      e.id > last.id &&
      e.data.tip === handed &&
      isEvidence(e.data.evidence) &&
      CAUSES.includes(String(e.data.cause)),
  );
  return checked === undefined
    ? null
    : {
        carried: false,
        cause: checked.data.cause as CheckCause,
        evidence: checked.data.evidence as CheckEvidence,
        at: checked.at,
      };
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
      return `${lead} the project's check (${evidence.command ?? ''}) did not finish in ${Math.round((evidence.timeoutMs ?? 0) / 1000)} s.${from} Review it, or raise the limit (otea projects check --timeout).`;
    case 'unconfigured':
      return `${lead} the project has no check command, so nothing says the combination of main and this work still works. Set one (otea projects check "<command>") so the next merge can carry over; review this one.${from}`;
    case 'blocked':
      return `${lead} what the step waits for no longer holds, so it cannot be approved as it stands. Review it.`;
    default:
      return `${lead} Otea could not check the merge (git or the remote did not answer). Review it.`;
  }
}
