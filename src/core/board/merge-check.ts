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
//  - unchecked:    Otea could not tell (git or the remote did not answer, the round is not a merge).
export type CheckCause =
  | 'changed'
  | 'variation'
  | 'conflict'
  | 'failed'
  | 'timeout'
  | 'unconfigured'
  | 'unchecked';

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
