import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Cli, cliAt, declareProfiles, tempGitRepo } from './testing.ts';

// An agent in the repository's main checkout, sitting on another open item's branch, is told to do
// its item in its own worktree, when it claims it and when next offers it (P1-15, P6-R2-3).
describe('the shared main checkout', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const create = (title: string, branch: string) =>
    otea(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      'Qué quiero=x',
      '--field',
      'Cómo lo valido=- y',
      '--field',
      `Rama=${branch}`,
    );
  const line =
    "This is the repository's main checkout, and it is on cambio/1-regar, the branch of CAM-1: do CAM-2 in its own git worktree (git worktree add .otea/worktrees/CAM-2 -b <branch>) and leave CAM-1's branch as it is.";

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const person = cliAt(repo.dir);
    await person('init', '--template', 'none');
    await person('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('commit', '-q', '--allow-empty', '-m', 'root');
    git('branch', '-M', 'main');
    await create('Regar', 'cambio/1-regar');
    await create('Podar', 'cambio/2-podar');
    git('checkout', '-q', '-b', 'cambio/1-regar');
  });

  afterEach(() => repo.remove());

  it('says so when the agent claims another item there', async () => {
    const claimed = await otea('claim', 'CAM-2');
    expect(claimed.code).toBe(0);
    expect(claimed.out).toContain(line);
    expect((await otea('claim', 'CAM-1')).out).not.toContain('main checkout');
  });

  it('says so when next offers another item there', async () => {
    await otea('claim', 'CAM-1');
    await otea('release', 'CAM-1', '--later', '--quote', 'leave it for later');
    const offered = await otea('next');
    expect(offered.out).toContain('CAM-2');
    expect(offered.out).toContain(line);
  });

  // A board with no branches has no worktree to send the agent to: its work goes in this folder.
  it('names no worktree for an item of a board with no branches', async () => {
    const person = cliAt(repo.dir);
    await person('board', 'add', 'Tareas', '--template', 'todos');
    const todo = async (title: string) => {
      const made = await otea(
        ...['create', '--collection', 'Tareas', '--title', title],
        ...['--field', 'Qué hace falta=x', '--json'],
      );
      expect(made.code, made.err).toBe(0);
      return JSON.parse(made.out).id as string;
    };
    const [one, two] = [await todo('Uno'), await todo('Dos')];
    const onBranch = await otea('claim', one);
    expect(onBranch.code, onBranch.err).toBe(0);
    expect(onBranch.out).toContain('the branch of CAM-1');
    expect(onBranch.out).toContain('do not switch branches or commit');
    expect(onBranch.out).not.toContain('worktree add');

    git('checkout', '-q', 'main');
    declareProfiles(repo.dir, 'mo');
    const second = await cliAt(repo.dir, { OTEA_AGENT: 'mo' })('claim', two);
    expect(second.code, second.err).toBe(0);
    expect(second.out).toContain('quill also holds work in this project');
    expect(second.out).toContain('never change a file another agent is changing');
    expect(second.out).not.toContain('worktree add');
  });

  it('says nothing on main, or in a worktree of its own', async () => {
    git('checkout', '-q', 'main');
    expect((await otea('claim', 'CAM-2')).out).not.toContain('main checkout');
  });
});
