import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { getItem, updateItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { guardedBranch } from '../core/board/model.ts';
import { selectEvents, updateItemState } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// An agent that works in a worktree of its own harness (`.claude/worktrees/x`, never Otea's copy) hands
// in the plain way: the checks the person accepted run on that very commit, in a copy of Otea's made
// for them, and neither the agent's folder nor the person's is touched. A refusal there said «hand in
// without --commit» to an agent that already had, for ever.
const person = { kind: 'human' as const, name: 'human' };

describe('a handoff from a worktree that is not the item’s copy', () => {
  let repo: TempRepo;
  let agent: Cli;
  let id: string;
  let harness: string;
  let branch: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const project = <T>(use: (p: ReturnType<typeof openProject>) => T): T => {
    const open = openProject(repo.dir);
    try {
      return use(open);
    } finally {
      open.db.close();
    }
  };
  const mine = () => cliAt(harness, { OTEA_AGENT: 'quill' });
  const NOTE = ['--note', 'cambié lo que pedían; probé; nada más'];
  const inReview = () => project((p) => getItem(p, id).state).includes('__review');
  const hand = async () => {
    git(harness, 'add', '-A');
    git(harness, 'commit', '-q', '-m', 'the change');
    const diff = join(harness, '..', `${id}.diff`);
    writeFileSync(diff, git(harness, 'diff', '--no-color', 'main...HEAD'));
    expect((await mine()('attach', id, diff)).code).toBe(0);
    const filled = await mine()(
      'update',
      id,
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
    );
    expect(filled.code, filled.err).toBe(0);
    return mine()('handoff', id, ...NOTE);
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git(repo.dir, 'config', 'core.autocrlf', 'false');
    git(repo.dir, 'config', 'user.name', 't');
    git(repo.dir, 'config', 'user.email', 't@t');
    writeFileSync(join(repo.dir, '.gitignore'), 'node_modules\n.otea/\n.claude/\n');
    writeFileSync(join(repo.dir, 'shared.txt'), 'one\n');
    writeFileSync(
      join(repo.dir, 'check.mjs'),
      "import { readFileSync } from 'node:fs';\nif (readFileSync('shared.txt', 'utf8') !== 'two\\n') { console.error('FAIL shared.txt is not two'); process.exit(1); }\n",
    );
    git(repo.dir, 'add', '-A');
    git(repo.dir, 'commit', '-q', '-m', 'first');
    git(repo.dir, 'branch', '-M', 'main');
    project(
      (p) => void setChecks(p, '*', { checks: [{ name: 'tests', run: 'node check.mjs' }] }, person),
    );
    const created = await agent(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Make it two',
      '--field',
      'Qué quiero=que diga dos',
      '--json',
    );
    id = JSON.parse(created.out).id as string;
    project((p) => {
      const found = liveBoardOf(p, 'Cambios')?.def.steps.find(({ name }) => name === 'Hacerlo');
      if (!found) throw new Error('no Hacerlo');
      updateItemState(
        p.db,
        id,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    });
    expect((await agent('next', '--collection', 'Cambios', '--claim')).code).toBe(0);
    // The agent's own worktree, as its harness makes it: not under `.otea/worktrees/<id>`.
    branch = `harness/${id}`;
    harness = join(repo.dir, '.claude', 'worktrees', 'x');
    mkdirSync(join(repo.dir, '.claude', 'worktrees'), { recursive: true });
    git(repo.dir, 'worktree', 'add', '-q', '-b', branch, harness, 'main');
    const field = project((p) => {
      const board = liveBoardOf(p, 'Cambios');
      return board && guardedBranch(board.def)?.name;
    });
    const named = await agent('update', id, '--field', `${field}=${branch}`);
    expect(named.code, named.err).toBe(0);
  }, 120_000);

  afterEach(() => repo.remove());

  // The hand-in itself says the branch (`--field "Rama=…"`) of an item that had none: the checks are judged
  // with that branch, never with the empty one the record still had.
  it('is checked when the handoff itself sets the branch', async () => {
    const field = project((p) => {
      const board = liveBoardOf(p, 'Cambios');
      return board && guardedBranch(board.def)?.name;
    });
    project((p) => {
      const fields = { [String(field)]: '' };
      updateItem(p, { id, fields, actor: { kind: 'human', name: 'human' } });
    });
    expect(project((p) => String(getItem(p, id).fields[String(field)] ?? ''))).toBe('');
    writeFileSync(join(harness, 'shared.txt'), 'three\n');
    git(harness, 'add', '-A');
    git(harness, 'commit', '-q', '-m', 'the change');
    const diff = join(harness, '..', `${id}.diff`);
    writeFileSync(diff, git(harness, 'diff', '--no-color', 'main...HEAD'));
    expect((await mine()('attach', id, diff)).code).toBe(0);
    const refused = await mine()(
      'handoff',
      id,
      ...NOTE,
      '--field',
      `${field}=${branch}`,
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
    );
    expect(refused.code, `${refused.out}${refused.err}`).not.toBe(0);
    expect(refused.err).toContain('Not handed in: tests (node check.mjs) failed');
    expect(inReview()).toBe(false);
  }, 120_000);

  // Checks accepted for the repository «app», and a remote added after Otea first saw it: Otea cannot match
  // them to this repository until the person says it is the same project. It hands nothing in as if no
  // check were set, and the review says the same.
  it('is refused, saying why, when the checks cannot be matched to the repository', async () => {
    expect((await cliAt(repo.dir)('repos', 'add', '--name', 'app')).code).toBe(0);
    project(
      (p) =>
        void setChecks(
          p,
          'app',
          { checks: [{ name: 'tests', run: 'node check.mjs' }] },
          {
            kind: 'human',
            name: 'human',
          },
        ),
    );
    git(repo.dir, 'remote', 'add', 'origin', 'https://example.invalid/ana/app.git');
    writeFileSync(join(harness, 'shared.txt'), 'two\n');
    const refused = await hand();
    expect(refused.code, `${refused.out}${refused.err}`).not.toBe(0);
    expect(refused.err).toContain('could not be matched to this repository');
    expect(refused.err).toContain('Nothing was handed in');
    expect(refused.err).not.toContain('No checks are set');
    expect(inReview()).toBe(false);
  }, 120_000);

  it('is checked on its commit, and a check that fails stops it', async () => {
    writeFileSync(join(harness, 'shared.txt'), 'three\n');
    const refused = await hand();
    expect(refused.code, `${refused.out}${refused.err}`).not.toBe(0);
    expect(refused.err).toContain('Not handed in: tests (node check.mjs) failed');
    expect(refused.err).not.toContain('without --commit');
    expect(inReview()).toBe(false);
  }, 120_000);

  it('is checked in a copy of Otea’s, which goes after, and touches neither folder', async () => {
    writeFileSync(join(harness, 'shared.txt'), 'two\n');
    const done = await hand();
    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(inReview()).toBe(true);
    expect(done.out).toContain('a copy of its own made at');
    project((p) => {
      const ran = selectEvents(p.db, id).filter(({ type }) => type === 'checks_run');
      expect(ran.at(-1)?.data).toMatchObject({ ok: true });
    });
    // Nothing of the checks is left in either folder, nor in git's list of worktrees.
    expect(git(harness, 'status', '--porcelain', '--untracked-files=all')).toBe('');
    expect(git(repo.dir, 'status', '--porcelain', '--untracked-files=all')).toBe('');
    const left = existsSync(join(repo.dir, '.otea', 'checks'))
      ? readdirSync(join(repo.dir, '.otea', 'checks'))
      : [];
    expect(left).toEqual([]);
    expect(git(repo.dir, 'worktree', 'list', '--porcelain')).not.toContain('.otea/checks');
    // The agent's own worktree is still there, on its branch.
    expect(git(repo.dir, 'worktree', 'list', '--porcelain')).toContain(`refs/heads/${branch}`);
  }, 180_000);
});
