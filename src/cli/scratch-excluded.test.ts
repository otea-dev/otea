import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Cli, cliAt, declareProfiles, tempGitRepo } from './testing.ts';

// D-2e1916 (confirm-rc17, t04): the worker texts send an agent's worktree and scratch to `.otea/`
// inside the repository, and a project in common storage never excluded it: «?? .otea/» with a
// browser profile in it, one `git add -A` from a commit. Whether the agent noticed was left to the
// agent; Otea keeps the folder out of git itself when an agent takes work in the repository.
describe('the folder agents work in is kept out of git', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const person = cliAt(repo.dir);
    await person('init', '--template', 'none');
    await person('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('commit', '-q', '--allow-empty', '-m', 'root');
    git('branch', '-M', 'main');
    await otea(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Regar',
      '--field',
      'Qué quiero=x',
      '--field',
      'Cómo lo valido=- y',
      '--field',
      'Rama=cambio/1-regar',
    );
  });

  afterEach(() => repo.remove());

  it('does not list the scratch an agent leaves under .otea/ once it claimed an item', async () => {
    expect((await otea('claim', 'CAM-1')).code).toBe(0);
    mkdirSync(join(repo.dir, '.otea', 'tmp', 'CAM-1', 'edge-profile'), { recursive: true });
    writeFileSync(join(repo.dir, '.otea', 'tmp', 'CAM-1', 'edge-profile', 'Cache'), 'x');

    expect(git('status', '--porcelain', '--untracked-files=all')).not.toContain('.otea');
  });
});
