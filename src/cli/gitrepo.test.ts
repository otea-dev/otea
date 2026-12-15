import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  branchesBrought,
  GitSilent,
  olderGit,
  pushState,
  rewritesRemote,
  sureCommit,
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

  it('tells a ref git does not have, and a folder that is no repository, from a failure', () => {
    expect(sureCommit(repo.dir, 'refs/heads/nope')).toBeUndefined();
    expect(tipOf(repo.dir, 'nope')).toBeUndefined();
    const outside = mkdtempSync(join(tmpdir(), 'otea-norepo-'));
    try {
      expect(sureCommit(outside, 'refs/heads/feat')).toBeUndefined();
      expect(pushState(outside, 'feat')).toBeUndefined();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('is an error, saying how git failed, never a tip that is not there', () => {
    const restore = damageObject(repo.dir, git('rev-parse', 'feat'), 'corrupt');
    try {
      expect(() => tipOf(repo.dir, 'feat')).toThrow(GitSilent);
      expect(() => tipOf(repo.dir, 'feat')).toThrow(
        new RegExp(`git did not answer in .*${basename(repo.dir)} \\(exit 128: error: inflate`),
      );
      expect(() => pushState(repo.dir, 'feat')).toThrow(GitSilent);
    } finally {
      restore();
    }
    expect(tipOf(repo.dir, 'feat')?.commit).toBe(git('rev-parse', 'feat'));
  });

  it('is an error when the commit is there and its tree cannot be read', () => {
    const restore = damageObject(repo.dir, git('rev-parse', 'feat^{tree}'), 'missing');
    try {
      expect(() => tipOf(repo.dir, 'feat')).toThrow(/the tree of [0-9a-f]{7} is not readable/);
    } finally {
      restore();
    }
  });

  it('keeps the push check from taking a base it could not read for no base', () => {
    const base = git('rev-parse', 'main');
    const restore = damageObject(repo.dir, base, 'corrupt');
    try {
      expect(() => branchesBrought(repo.dir, 'feat', base)).toThrow(GitSilent);
      expect(() => rewritesRemote(repo.dir, base, git('rev-parse', 'feat'))).toThrow(GitSilent);
    } finally {
      restore();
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
