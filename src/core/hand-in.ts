import type { FactsView } from './facts.ts';
import type { Change, PairHow } from './pairing.ts';

// The hand-in of a round as one reading (src/app/hand-in.ts serves it; the desk, the phone and the
// command line read it): its files, each with the file it answers, whether its bytes changed, and what
// the person judged of it. «N of M» (how many files are left to see) is `progressOf`, said by
// `progressText`: one count for every surface.

export type Verdict = 'ok' | 'fix';

// What the person said of a file: seen, and a verdict.
export type Mark = {
  seen: boolean;
  seenAt: string | null;
  verdict: Verdict | null;
  // When the verdict was given; absent with none.
  verdictAt?: string;
};

export const NO_MARK: Mark = { seen: false, seenAt: null, verdict: null };

// What is stored of a mark, by the bytes of the file and the round it was said in.
export type MarkRow = {
  key: string;
  round: number;
  seenAt: string | null;
  verdict: Verdict | null;
  // When the verdict was given.
  verdictAt: string | null;
};

// The key a file's marks go under: its bytes, or its own number when it has no hash.
export const markKey = (file: { id: number; sha256: string }): string =>
  file.sha256 === '' ? `#${file.id}` : file.sha256;

// What stands of a file in `round`: the latest thing said of its bytes in that round or before it. A
// file that came back unchanged keeps what was said; one with other bytes has another key.
export function markIn(rows: readonly MarkRow[], key: string, round: number): Mark {
  let found: MarkRow | undefined;
  for (const row of rows) {
    if (row.key === key && row.round <= round && (!found || row.round > found.round)) found = row;
  }
  if (!found) return NO_MARK;
  return {
    seen: found.seenAt !== null || found.verdict === 'ok',
    seenAt: found.seenAt,
    verdict: found.verdict,
    ...(found.verdictAt ? { verdictAt: found.verdictAt } : {}),
  };
}

export type HandInItem = {
  evidence: number;
  filename: string;
  kind: string;
  module: string | null;
  role: string;
  sha256: string;
  size: number;
  // New (no counterpart), changed (the counterpart has other bytes) or same (the same bytes); blind
  // for a file of a part judged blind (A and B): it has no counterpart and says nothing of which side
  // is old, and it is always asked to be seen.
  change: Change | 'blind';
  blind?: true;
  // What the person is asked to look at: it is new or its bytes changed.
  changed: boolean;
  how: PairHow;
  // The file of the round before this one answers.
  counterpart?: { evidence: number; filename: string; round: number; sha256: string; size: number };
  // A cheap size of the change against the counterpart: bytes, and for a diff the lines added and removed.
  delta: { bytes: number; plus?: number; minus?: number };
  mark: Mark;
  // What Otea knows of the file (its size, length, pages, shape, which previews exist), and whether the
  // part that takes a tool is still to do, done, or could not be (core/facts.ts).
  facts: FactsView;
  // The files of this diff too large to draw that the person never had: not opened, not downloaded.
  unshown?: number;
};

export type Progress = {
  // The files of the round, the same bytes counted once.
  total: number;
  // Of what changed, the ones not seen yet: the number Aprobar and every surface say.
  unseen: number;
  seen: number;
  // The files that came back as they were: folded, never asked about.
  same: number;
  ok: number;
  fix: number;
  // Files of the diffs counted as looked at that were never on a screen (`HandInItem.unshown`).
  unshown?: number;
};

// The files with the same bytes together (`markKey`), in the order of `items`.
function byBytes(items: readonly HandInItem[]): HandInItem[][] {
  const groups = new Map<string, HandInItem[]>();
  for (const item of items) {
    const key = markKey({ id: item.evidence, sha256: item.sha256 });
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()];
}

// The files that say again what another of `items` says, by their number: the one that stands for
// them in a list is the first changed of them, else the first. A list gives the «not seen» dot only
// to the one that stands, so its dots add up to what `progressOf` counts as unseen.
export function repeatsOf(items: readonly HandInItem[]): ReadonlyMap<number, HandInItem> {
  const repeats = new Map<number, HandInItem>();
  for (const group of byBytes(items)) {
    const stands = group.find((item) => item.changed) ?? group[0];
    for (const item of group) if (stands && item !== stands) repeats.set(item.evidence, stands);
  }
  return repeats;
}

// The count of a round's files by their bytes: a file attached twice is one, and is seen when either
// copy is. `unseen` is what changed and nobody looked at.
export function progressOf(items: readonly HandInItem[]): Progress {
  const groups = byBytes(items);
  const progress: Progress = {
    total: groups.length,
    unseen: 0,
    seen: 0,
    same: 0,
    ok: 0,
    fix: 0,
  };
  for (const group of groups) {
    const changed = group.some((item) => item.changed);
    const seen = group.some((item) => item.mark.seen);
    const verdict = group.find((item) => item.mark.verdict)?.mark.verdict ?? null;
    if (!changed) progress.same += 1;
    else if (seen) progress.seen += 1;
    else progress.unseen += 1;
    // One still unseen is said already: what was never shown is said of those that would not be.
    const unshown = Math.max(0, ...group.map((item) => item.unshown ?? 0));
    if (unshown > 0 && (!changed || seen)) progress.unshown = (progress.unshown ?? 0) + unshown;
    if (verdict === 'ok') progress.ok += 1;
    if (verdict === 'fix') progress.fix += 1;
  }
  return progress;
}

const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;

// The count in the agent's words (otea show): «2 of 11 files not seen yet».
export function progressText(progress: Progress): string {
  const { total, unseen, fix } = progress;
  const left =
    unseen === 0
      ? `all the changed files seen (${files(total)})`
      : `${unseen} of ${files(total)} not seen yet`;
  const flagged = fix === 0 ? '' : `; ${fix} marked to change`;
  const { unshown = 0 } = progress;
  const never = unshown
    ? `; ${files(unshown)} too large to show ${unshown === 1 ? 'was' : 'were'} not shown`
    : '';
  return `${left}${never}${flagged}`;
}
