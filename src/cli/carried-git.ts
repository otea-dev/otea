import { execFileSync } from 'node:child_process';
import type { Carried } from '../app/carried.ts';
import { GitSilent, isAncestor, remoteOf, sureCommit } from './gitrepo.ts';

// The commits a branch's tip holds that are neither on the base nor the item's own work: the
// branches this checkout can see (local ones and the remote's) whose tips the tip contains and the
// base does not, other than the item's own branch and the base itself. Each is a branch someone
// else made that the item's agent merged in. A merge of the base alone brings in no such branch
// (what the base holds is on the base), and a branch the tip holds only through another that is
// listed is not listed twice. Commits that came any other way (a cherry-pick, a deleted branch) are
// invisible here: this is what a checkout can tell, never a claim that nothing else came along.

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

const lines = (text: string) => text.split(/\r?\n/).filter(Boolean);

// Undefined outside a repo or when git cannot tell: no claim either way. A git that did not answer
// the base's commit is no such claim but a failure (the handoff would record no carried commits):
// it throws GitSilent.
export function carriedCommits(
  cwd: string,
  tip: string,
  own: string,
  base: string,
): Carried[] | undefined {
  try {
    const bases = [`refs/heads/${base}`, `refs/remotes/${remoteOf(cwd, base)}`].flatMap(
      (ref) => sureCommit(cwd, ref) ?? [],
    );
    const remotes = lines(git(cwd, 'remote'));
    const found = new Map<string, string[]>();
    const listed = git(
      cwd,
      'for-each-ref',
      '--format=%(refname)%09%(objectname)',
      `--merged=${tip}`,
      'refs/heads',
      'refs/remotes',
    );
    for (const line of lines(listed)) {
      const [ref = '', commit = ''] = line.split('\t');
      let name: string | undefined;
      if (ref.startsWith('refs/heads/')) name = ref.slice('refs/heads/'.length);
      else {
        const short = ref.slice('refs/remotes/'.length);
        const remote = remotes.find((each) => short.startsWith(`${each}/`));
        name = remote === undefined ? undefined : short.slice(remote.length + 1);
      }
      if (name === undefined || name === 'HEAD' || name === own || name === base) continue;
      // The tip itself under another name, or what the base holds already: nobody else's.
      if (commit === tip || bases.some((root) => isAncestor(cwd, commit, root))) continue;
      found.set(commit, [...(found.get(commit) ?? []), name]);
    }
    const tips = [...found.keys()];
    const topmost = tips.filter(
      (commit) => !tips.some((other) => other !== commit && isAncestor(cwd, commit, other)),
    );
    const out: Carried[] = [];
    for (const commit of topmost) {
      const names = [...new Set(found.get(commit) ?? [])].sort();
      const branch = names[0];
      if (branch === undefined) continue;
      const made = lines(
        git(
          cwd,
          'log',
          '--no-merges',
          '--format=%an',
          commit,
          ...bases.map((root) => `^${root}`),
          '--',
        ),
      );
      if (made.length === 0) continue;
      out.push({ branch, count: made.length, authors: [...new Set(made.reverse())] });
    }
    return out.sort((a, b) => a.branch.localeCompare(b.branch));
  } catch (error) {
    if (error instanceof GitSilent) throw error;
    return undefined;
  }
}
