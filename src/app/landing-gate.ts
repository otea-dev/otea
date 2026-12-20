import {
  branchesBrought,
  fastForwardTarget,
  type LocalBehind,
  localBehind,
  mergeTake,
  rewritesRemote,
  surely,
  uncommittedFiles,
} from '../cli/gitrepo.ts';
import { type Reason, reason } from '../core/landing-reason.ts';
import { checkGate, type GateCheck, type Tip } from './gates.ts';
import { firstLines, gitRun, succeeded } from './git-run.ts';
import type { Project } from './project.ts';

// What stands between Otea's landing and git: the one gate every push goes through (`checkGate`,
// app/gates.ts), asked in this process before anything is pushed, and the person's folder when there
// is no remote to push to or after a push. The pre-push hook judges the push once more when git runs it.

// Every function of a made object runs its own work surely: what the push check asks later, one at a
// time, is a decision too (the same rule as `otea check`).
function surelyAll<T extends object>(made: T): T {
  return Object.fromEntries(
    Object.entries(made).map(([key, value]) => [
      key,
      typeof value === 'function'
        ? (...args: unknown[]) => surely(() => (value as (...rest: unknown[]) => unknown)(...args))
        : value,
    ]),
  ) as T;
}

const sayGate = ({ refusal, person, items }: GateCheck): string =>
  [
    ...items.filter(({ allowed }) => !allowed).flatMap(({ text }) => text ?? []),
    ...(refusal === undefined ? [] : [refusal]),
    ...(person === undefined ? [] : [person]),
  ].join(' ');

// Undefined when the push of `target` into `base` is what the person approved; else why not.
// `remoteBase`: the base as it stands where the push goes (the remote's, or the local one when there is
// no remote), never absent: the gate needs a start to tell what the push brings in.
export function gateAllows(
  project: Project,
  o: {
    checkout: string;
    base: string;
    repo: string;
    target: string;
    remoteBase: string;
    approved: Tip;
  },
): Reason | undefined {
  const { checkout, base, repo, target, remoteBase } = o;
  try {
    const check = checkGate(
      project,
      'push',
      { branch: base, ...(repo === '*' ? {} : { repo }) },
      () =>
        surelyAll({
          ...surely(() => branchesBrought(checkout, target, remoteBase)),
          takes: (tip: Tip, onto?: string) => mergeTake(checkout, tip, onto, target),
          rewrites: () => rewritesRemote(checkout, remoteBase, target),
        }),
    );
    if (check.allowed) return undefined;
    // The gate's own words stay as it says them (the pre-push hook prints the same): they are the
    // fact, and the sentence around them is the surface's.
    return reason('gate_refused', { base, said: sayGate(check).trim() });
  } catch (error) {
    return reason('gate_unreadable', {
      said: firstLines(error instanceof Error ? error.message : String(error)),
    });
  }
}

// The fast-forward itself, through git with a limit and no prompt: a hook of the person's (post-merge,
// from husky or `npm install`) that takes long or hangs ends with its tree and never holds the server.
async function fastForwardTo(behind: LocalBehind, timeoutMs: number): Promise<boolean> {
  const target = fastForwardTarget(behind);
  if (target === undefined) return false;
  const ran = await gitRun(behind.checkout, ['merge', '--ff-only', '--quiet', target], {
    timeoutMs,
  });
  return succeeded(ran);
}

// With no remote there is nowhere to push to: the person's base is brought up to `target` by the rules
// `otea land sync` has (a fast-forward, a checkout on the base with no change to a tracked file and no
// ignored file of its own in the way). Undefined when it holds `target`; else, for the person, why not
// and what to do.
export async function landOnBaseLocally(
  checkout: string,
  base: string,
  target: string,
  timeoutMs: number,
): Promise<Reason | undefined> {
  const behind = localBehind(checkout, base, target);
  if (behind === undefined) return undefined;
  if (behind.state === 'changes') {
    const files = uncommittedFiles(checkout) ?? [];
    if (files.length === 0) return reason('local_changes_unnamed', { base });
    const shown = files.slice(0, 4).join(', ');
    return files.length > 4
      ? reason('local_changes_more', { files: shown, more: files.length - 4, base })
      : reason('local_changes', { files: shown, base });
  }
  if (behind.state === 'elsewhere')
    return behind.on === undefined
      ? reason('local_elsewhere_unnamed', { base })
      : reason('local_elsewhere', { on: behind.on, base });
  if (behind.state === 'collides') {
    const paths = behind.paths?.join(', ') ?? '';
    return reason(behind.paths?.length === 1 ? 'local_collides' : 'local_collides_many', {
      paths,
      base,
    });
  }
  if (behind.state === 'diverged') return reason('local_diverged', { base });
  if (!(await fastForwardTo(behind, timeoutMs))) {
    // A hook that ran long may have been ended after the base had moved: what moved is read, not guessed.
    const held = await gitRun(checkout, [
      'merge-base',
      '--is-ancestor',
      target,
      `refs/heads/${base}`,
    ]);
    if (held.code === 0) return undefined;
    return reason('local_moved_meanwhile', { base });
  }
  return undefined;
}

// After a push, the person's own base follows by the same safe rules, or stays where it is: the item's
// page and `otea show` say it is behind and why (localBehindOf), and nothing here guesses.
export async function syncLocalBase(
  checkout: string,
  base: string,
  target: string,
  timeoutMs: number,
): Promise<void> {
  try {
    const behind = localBehind(checkout, base, target);
    if (behind?.state === 'ready') await fastForwardTo(behind, timeoutMs);
  } catch {
    // Left for `otea land sync` and the note on the item.
  }
}
