import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  aheadOfRemote,
  branchesBrought,
  commitOf,
  commitsOver,
  GitSilent,
  headsOf,
  mergedInto,
  olderGit,
  pushState,
  remoteOf,
  rewritesRemote,
  surely,
  tipOf,
} from './gitrepo.ts';
import { damageObject, tempGitRepo } from './testing.ts';

// What a push into the base writes, held to what was approved of the branches it lands.
describe('landsAs', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const change = (file: string, text: string) => {
    writeFileSync(join(repo.dir, file), text);
    git('add', file);
    git('commit', '-q', '-m', file);
  };

  beforeEach(() => {
    repo = tempGitRepo();
    change('root.txt', 'root\n');
    git('branch', '-M', 'main');
    git('update-ref', 'refs/remotes/origin/main', 'main');
    for (const name of ['a', 'b']) {
      git('checkout', '-q', '-b', name, 'main');
      change(`${name}.txt`, `${name}\n`);
    }
    git('checkout', '-q', 'main');
  });

  afterEach(() => repo.remove());

  const approvedAt = (branch: string) => {
    const tip = tipOf(repo.dir, branch);
    if (!tip) throw new Error(`no tip for ${branch}`);
    return { branch, tip };
  };

  it('takes two approved branches merged into the base in one push', () => {
    git('merge', '-q', '--no-ff', '-m', 'a', 'a');
    git('merge', '-q', '--no-ff', '-m', 'b', 'b');
    const approved = ['a', 'b'].map(approvedAt);
    const brought = branchesBrought(repo.dir, 'main', 'origin/main');

    expect(brought.landsAs?.(approved)).toBe(true);
    change('extra.txt', 'never reviewed\n');
    expect(branchesBrought(repo.dir, 'main', 'origin/main').landsAs?.(approved)).toBe(false);
  });

  it('never takes a merge with conflicts: its resolution was never reviewed', () => {
    git('checkout', '-q', 'a');
    change('root.txt', 'a wins\n');
    git('checkout', '-q', 'b');
    change('root.txt', 'b wins\n');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--ff-only', 'a');
    const approved = ['a', 'b'].map(approvedAt);
    try {
      git('merge', '-q', '--no-ff', '-m', 'b', 'b');
    } catch {
      writeFileSync(join(repo.dir, 'root.txt'), 'both\n');
      git('add', 'root.txt');
      git('commit', '-q', '--no-edit');
    }

    expect(branchesBrought(repo.dir, 'main', 'origin/main').landsAs?.(approved)).toBe(false);
  });
});

// A read that git does not answer is no fact about the repo. «The ref is not there» is git's own
// answer (exit 1, nothing printed); a damaged object, a git that fails, is no answer, and what
// records or allows something on it must stop and say how git failed.
describe('a git that does not answer', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const change = (file: string, text: string) => {
    writeFileSync(join(repo.dir, file), text);
    git('add', file);
    git('commit', '-q', '-m', file);
  };

  beforeEach(() => {
    repo = tempGitRepo();
    change('root.txt', 'root\n');
    git('branch', '-M', 'main');
    git('checkout', '-q', '-b', 'feat');
    change('feat.txt', 'feat\n');
  });

  afterEach(() => repo.remove());

  // Only what decides asks to be sure: an agent's handoff and the push check, inside `surely`.
  it('is an error, saying how git failed, where something is decided', () => {
    const restore = damageObject(repo.dir, git('rev-parse', 'feat'), 'corrupt');
    try {
      expect(() => surely(() => tipOf(repo.dir, 'feat'))).toThrow(GitSilent);
      expect(() => surely(() => tipOf(repo.dir, 'feat'))).toThrow(
        new RegExp(`git did not answer in .*${basename(repo.dir)} \\(exit 128: error: inflate`),
      );
      expect(() => surely(() => pushState(repo.dir, 'feat'))).toThrow(GitSilent);
    } finally {
      restore();
    }
    expect(surely(() => tipOf(repo.dir, 'feat'))?.commit).toBe(git('rev-parse', 'feat'));
  });

  it('answers none, at once and without throwing, wherever it only informs', () => {
    git('update-ref', 'refs/remotes/origin/feat', git('rev-parse', 'feat'));
    const restore = damageObject(repo.dir, git('rev-parse', 'feat'), 'corrupt');
    try {
      const started = Date.now();
      expect(commitOf(repo.dir, 'refs/heads/feat')).toBeUndefined();
      expect(headsOf(repo.dir, 'feat')).toEqual([]);
      expect(aheadOfRemote(repo.dir, 'feat')).toBeUndefined();
      expect(mergedInto(repo.dir, 'feat', 'main')).toBeUndefined();
      expect(remoteOf(repo.dir, 'feat')).toBe('origin/feat');
      // No retry, no pause: a desk route and `otea show` never wait on it.
      expect(Date.now() - started).toBeLessThan(30_000);
    } finally {
      restore();
    }
  }, 40_000);

  it('is an error when the commit is there and its tree cannot be read', () => {
    const restore = damageObject(repo.dir, git('rev-parse', 'feat^{tree}'), 'missing');
    try {
      expect(() => surely(() => tipOf(repo.dir, 'feat'))).toThrow(
        /the tree of [0-9a-f]{7} is not readable/,
      );
    } finally {
      restore();
    }
  });

  it('is an error when a ref names a commit this repository cannot read, not «no such ref»', () => {
    const feat = git('rev-parse', 'feat');
    const restore = damageObject(repo.dir, feat, 'missing');
    try {
      expect(() => surely(() => tipOf(repo.dir, 'feat'))).toThrow(
        /refs\/heads\/feat names [0-9a-f]{7}, a commit this repository cannot read/,
      );
      expect(commitOf(repo.dir, 'refs/heads/feat')).toBeUndefined();
      // A commit named by its id that this checkout never had is only a commit it does not have.
      expect(surely(() => commitOf(repo.dir, feat))).toBeUndefined();
    } finally {
      restore();
    }
  });

  it('keeps the push check from taking a base it could not read for no base', () => {
    const base = git('rev-parse', 'main');
    const restore = damageObject(repo.dir, base, 'corrupt');
    try {
      expect(() => surely(() => branchesBrought(repo.dir, 'feat', base))).toThrow(GitSilent);
      expect(() => surely(() => rewritesRemote(repo.dir, base, git('rev-parse', 'feat')))).toThrow(
        GitSilent,
      );
    } finally {
      restore();
    }
  });
});

// A repository in a state that is odd but sound is no failure: nothing that decides may refuse it.
describe('a repository that is odd but sound', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  const at =
    (dir: string) =>
    (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: dir,
        stdio: 'pipe',
        encoding: 'utf8',
      }).trim();
  const git = (...args: string[]) => at(repo.dir)(...args);
  const commit = (dir: string, file: string) => {
    writeFileSync(join(dir, file), `${file}\n`);
    at(dir)('add', file);
    at(dir)('commit', '-q', '-m', file);
  };
  const reads = (dir: string, branch = 'feat') =>
    surely(() => ({
      tip: tipOf(dir, branch),
      state: pushState(dir, branch),
      over: commitsOver(dir, branch, ['main', 'origin/main', 'nope']),
      heads: headsOf(dir, branch),
      brought: branchesBrought(dir, branch, 'origin/nope').branches,
      rewrites: rewritesRemote(dir, 'origin/nope', branch),
    }));

  beforeEach(() => {
    repo = tempGitRepo();
  });
  afterEach(() => repo.remove());

  it('asks nothing it cannot answer of an unborn HEAD, no remote, a missing base, a branch never fetched', () => {
    const answered = reads(repo.dir);
    expect(answered.tip).toBeUndefined();
    expect(answered.state).toMatchObject({ kind: 'missing' });
    expect(answered.over).toBeUndefined();
    expect(answered.heads).toEqual([]);
    expect(answered.rewrites).toBe(false);
    commit(repo.dir, 'a.txt');
    git('checkout', '-q', '-b', 'feat');
    expect(reads(repo.dir).state).toEqual({ kind: 'local' });
    expect(reads(repo.dir, 'never-fetched').tip).toBeUndefined();
  });

  // The base is the first one the repo has, never the nearest: a remote-tracking ref is the agent's to
  // move, and one moved to the branch's own tip must not make its work look like none (so no check is
  // skipped and no review is emptied).
  it('measures from the first base, whatever a later ref was moved to', () => {
    commit(repo.dir, 'a.txt');
    git('branch', '-M', 'main');
    git('checkout', '-q', '-b', 'feat');
    commit(repo.dir, 'b.txt');
    git('update-ref', 'refs/remotes/origin/main', git('rev-parse', 'feat'));
    expect(commitsOver(repo.dir, 'feat', ['main', 'origin/main'])).toEqual({
      base: 'main',
      count: 1,
    });
    // The commit a copy began at stands first, and is the one measured from.
    expect(commitsOver(repo.dir, 'feat', [git('rev-parse', 'main'), 'origin/main'])).toMatchObject({
      count: 1,
    });
  });

  it('asks nothing it cannot answer of a detached HEAD', () => {
    commit(repo.dir, 'a.txt');
    git('checkout', '-q', '-b', 'feat');
    git('checkout', '-q', '--detach');

    expect(reads(repo.dir).tip?.branch).toBe('feat');
    expect(reads(repo.dir).state).toEqual({ kind: 'local' });
  });

  it('asks nothing it cannot answer of a shallow clone', () => {
    commit(repo.dir, 'a.txt');
    git('checkout', '-q', '-b', 'feat');
    commit(repo.dir, 'b.txt');
    commit(repo.dir, 'c.txt');
    const clone = mkdtempSync(join(tmpdir(), 'otea-shallow-'));
    try {
      at(clone)(
        'clone',
        '-q',
        '--depth',
        '1',
        '--branch',
        'feat',
        pathToFileURL(repo.dir).href,
        '.',
      );
      const answered = reads(clone);
      expect(answered.tip?.commit).toBe(at(clone)('rev-parse', 'feat'));
      expect(answered.state).toEqual({ kind: 'pushed' });
    } finally {
      rmSync(clone, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});

// A git older than 2.38 has no `git merge-tree --write-tree`, which a squash or a rebase is
// compared with: the refusals say that, so it is read from the line `git --version` prints.
describe('olderGit', () => {
  it('names a git older than 2.38 and nothing else', () => {
    expect(olderGit('git version 2.37.1.windows.1')).toBe('2.37.1');
    expect(olderGit('git version 2.30.2')).toBe('2.30.2');
    expect(olderGit('git version 1.9.5')).toBe('1.9.5');
    expect(olderGit('git version 2.38.0')).toBeUndefined();
    expect(olderGit('git version 2.50.1 (Apple Git-155)')).toBeUndefined();
    expect(olderGit('git version 3.0.0')).toBeUndefined();
    expect(olderGit('something else')).toBeUndefined();
  });
});
