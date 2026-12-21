import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeCheckCopy } from './check-copy.ts';

// The copy the checks run in goes without taking anything with it that it only links: a package of a
// monorepo that links a folder of the person's (a junction on Windows) is removed as a link, and what it
// names stays whole; git's own entry of the copy goes, and no other.
let dir: string | undefined;
let alias: string | undefined;
afterEach(() => {
  // (a link only: what it names goes with `dir`)
  if (alias) rmSync(alias, { force: true, recursive: false, maxRetries: 10 });
  alias = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  dir = undefined;
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();

describe('taking a check copy away', () => {
  it('goes through no link: a nested package linking the person’s folder leaves it whole', async () => {
    dir = mkdtempSync(join(tmpdir(), 'otea-checkcopy-'));
    const repo = join(dir, 'repo');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'first');
    const tip = git(repo, 'rev-parse', 'HEAD');
    // A folder of the person's, outside the copy, that a package of the copy will link.
    const mine = join(dir, 'mine');
    mkdirSync(join(mine, 'react'), { recursive: true });
    writeFileSync(join(mine, 'react', 'index.js'), "the person's");
    // A second worktree of the person's, whose folder is not there now: git must keep listing it.
    const theirs = join(dir, 'theirs');
    git(repo, 'worktree', 'add', '-q', theirs, '-b', 'theirs');
    rmSync(theirs, { recursive: true, force: true });

    const made = await makeCheckCopy({
      checkout: repo,
      id: 'CAM-1',
      tip,
      slots: join(dir, 'slots'),
      alive: () => true,
    });
    if ('why' in made) throw new Error(made.why);
    // packages/x/node_modules → the person's folder, as a junction (a link on the other systems).
    mkdirSync(join(made.path, 'packages', 'x'), { recursive: true });
    symlinkSync(mine, join(made.path, 'packages', 'x', 'node_modules'), 'junction');

    await made.dispose();

    expect(existsSync(made.path)).toBe(false);
    expect(readdirSync(join(mine, 'react'))).toEqual(['index.js']);
    const listed = git(repo, 'worktree', 'list', '--porcelain').replace(/\\/g, '/');
    expect(listed).not.toContain('.otea/checks');
    expect(listed).toContain('theirs');
  });

  // On macOS the temporary folder is /var, a link to /private/var, and git writes the real one in the
  // entry of a worktree: the folder reached through a link to its parent is the same folder.
  it('takes git’s entry of the copy away when the checkout is reached through a link to its folder', async () => {
    dir = mkdtempSync(join(tmpdir(), 'otea-checkcopy-'));
    alias = `${dir}-alias`;
    symlinkSync(dir, alias, 'junction');
    const repo = join(alias, 'repo');
    mkdirSync(join(dir, 'repo'));
    git(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'first');
    const made = await makeCheckCopy({
      checkout: repo,
      id: 'CAM-1',
      tip: git(repo, 'rev-parse', 'HEAD'),
      slots: join(alias, 'slots'),
      alive: () => true,
    });
    if ('why' in made) throw new Error(made.why);
    expect(git(repo, 'worktree', 'list', '--porcelain').replace(/\\/g, '/')).toContain(
      '.otea/checks',
    );

    await made.dispose();

    expect(existsSync(made.path)).toBe(false);
    expect(git(repo, 'worktree', 'list', '--porcelain').replace(/\\/g, '/')).not.toContain(
      '.otea/checks',
    );
  });
});
