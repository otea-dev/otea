import { guardedBranch } from '../core/board/model.ts';
import { allChecks, checksFor } from './checks.ts';
import { type ChecksView, checksView } from './checks-run.ts';
import type { Context } from './context.ts';
import { repoOfItem } from './gates.ts';
import { getItem } from './items.ts';
import { liveBoardOf } from './next.ts';
import { paperworkOf } from './paperwork.ts';
import { lastHandoff } from './tips.ts';

// What Otea says of its own checks beside a delivery that waits for the person, in one place: the
// desk's review notices, `otea show` and `otea pending` all read this and nothing else. Where the
// project has Otea do the paperwork and the delivery is a branch, the person is told either what the
// run found worth saying, or that Otea ran no check on the commit under review, and why: never silence.

export type NoChecks = {
  // `none`: no checks are set for the project; `manual`: all of them need a screen or a service Otea
  // cannot start; `unchecked`: checks are set, and none ran on this commit (it was handed in before
  // they were accepted, or by a way that did not go through Otea).
  why: 'none' | 'manual' | 'unchecked' | 'unmatched';
  manual?: string[];
};

export type ChecksNotes = {
  // Present when Otea ran its checks on the commit handed in.
  ran?: ChecksView;
  // Present when it ran none, and why.
  none?: NoChecks;
};

export function checksNotesOf(ctx: Context, id: string): ChecksNotes | undefined {
  if (paperworkOf(ctx) !== 'otea') return undefined;
  const item = getItem(ctx, id);
  const board = liveBoardOf(ctx, item.collection);
  if (!board || guardedBranch(board.def) === undefined) return undefined;
  const handed = (lastHandoff(ctx, id)?.data.tip as { commit?: unknown } | undefined)?.commit;
  if (typeof handed !== 'string') return undefined;
  const ran = checksView(ctx, id, handed);
  if (ran) return { ran };
  const named = repoOfItem(ctx, item);
  const accepted = checksFor(
    ctx,
    typeof named === 'string' && named.trim() !== '' ? named.trim() : '*',
  );
  // Checks accepted for one repo that this item's cannot be matched to: said as that, never as none.
  if (!accepted) return { none: { why: allChecks(ctx).length > 0 ? 'unmatched' : 'none' } };
  const manual = accepted.config.checks
    .filter(({ when }) => when === 'manual')
    .map(({ name }) => name);
  if (manual.length === accepted.config.checks.length) return { none: { why: 'manual', manual } };
  return { none: { why: 'unchecked' } };
}

const list = (names: readonly string[]) => names.join(', ');

// «Otea ran no check»: of one item's commit, or of several that share the reason.
const noCheck = (ids: readonly string[], why: string) =>
  `Otea ran no check on the ${ids.length === 1 ? 'commit' : 'commits'} of ${list(ids)} under review. ${why}`;
const NO_CHECK = /^Otea ran no check on the commit of (\S+) under review\. (.*)$/;

// The lines of several reviews with that one said once per reason: `rest` are the others, each
// still its review's; `shared` says which commits went unchecked.
export function sharedNoChecks(lines: readonly string[]): { rest: string[]; shared: string[] } {
  const reasons = new Map<string, string[]>();
  const rest = lines.filter((line) => {
    const [, id, why] = NO_CHECK.exec(line) ?? [];
    if (id === undefined || why === undefined) return true;
    reasons.set(why, [...(reasons.get(why) ?? []), id]);
    return false;
  });
  return { rest, shared: [...reasons].map(([why, ids]) => noCheck(ids, why)) };
}

// The lines `otea show` and `otea pending` say of it (the desk says the same through its own words).
export function checksNotesText(id: string, notes: ChecksNotes | undefined): string[] {
  if (!notes) return [];
  const out: string[] = [];
  if (notes.none) {
    const why =
      notes.none.why === 'none'
        ? 'No checks are set for this project: Otea ran nothing.'
        : notes.none.why === 'manual'
          ? `Every check of this project needs a screen or a service Otea cannot start (${list(notes.none.manual ?? [])}): Otea ran nothing.`
          : notes.none.why === 'unmatched'
            ? 'Checks are set for this project, but Otea could not match them to this repository, so it ran none: the person says it is the same project in Settings.'
            : 'Checks are set for this project, but Otea ran none on this commit.';
    out.push(noCheck([id], why));
  }
  const ran = notes.ran;
  if (ran) {
    if (ran.flaky.length > 0)
      out.push(
        `${list(ran.flaky)} failed on this same commit before and passed now: it may not be reliable.`,
      );
    if (ran.edits.length > 0)
      out.push(
        `${id} also edits what the checks run: ${list(ran.edits)}. Otea cannot see what a script calls, so this may be less than what runs.`,
      );
    if (ran.deps.length > 0)
      out.push(
        `${id} also changes the dependencies an install brings: ${list(ran.deps)}. An install runs the scripts of what it installs, and Otea does not see them.`,
      );
  }
  return out;
}
