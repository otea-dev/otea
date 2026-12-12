import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approveItem, liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

const SLOW = { timeout: 120_000 };

// A request that needs no code (a question, a setting that was already right) could not be handed
// off on a step that declares a branch: the review would find nothing in it, so the agent committed
// a file to have something. It hands off with --no-changes "<why>": the reason goes to the person's
// review, and the approval stays an approval of exactly that branch, so no commit made afterwards
// lands on it.
describe('otea handoff --no-changes', () => {
  let repo: TempRepo;
  let origin: string;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const commit = (file: string, text: string) => {
    writeFileSync(join(repo.dir, file), text);
    git('add', file);
    git('commit', '-q', '-m', file);
  };
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const sha = (ref: string) => git('rev-parse', ref);

  // An item of Cambios on a branch that holds nothing over main, in Hacerlo and claimed.
  const item = async (title: string) => {
    const created = await ok(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      'Qué quiero=¿Ya está bien el puerto?',
      '--field',
      `Rama=cambio/${title}`,
      '--json',
    );
    const id = JSON.parse(created.out).id as string;
    const project = openProject(repo.dir);
    try {
      const doit = liveBoardOf(project, 'Cambios')?.def.steps.find(
        ({ name }) => name === 'Hacerlo',
      );
      if (!doit) throw new Error('no Hacerlo');
      updateItemState(
        project.db,
        id,
        stateOf({ step: doit.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
    await ok('claim', id);
    git('switch', '-q', '-c', `cambio/${title}`, 'main');
    git('push', '-q', 'origin', `cambio/${title}`);
    return id;
  };
  const approve = (id: string) => {
    const project = openProject(repo.dir);
    try {
      approveItem(project, {
        id,
        actor: { kind: 'human', name: 'fede' },
        channel: 'ui',
      });
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    origin = mkdtempSync(join(tmpdir(), 'otea-origin-'));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { stdio: 'ignore' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('config', 'core.autocrlf', 'false');
    commit('shared.txt', 'one\n');
    git('branch', '-M', 'main');
    git('remote', 'add', 'origin', origin);
    git('push', '-q', '-u', 'origin', 'main');
  }, 120_000);

  afterEach(() => {
    repo.remove();
    rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
  });

  it('still refuses a handoff with no commit when it does not say so', SLOW, async () => {
    const id = await item('puerto');

    const handed = await otea('handoff', id, '--note', 'ya estaba bien');

    expect(handed.code).not.toBe(0);
    expect(handed.err).toContain('has no commits over');
    expect(handed.err).toContain('--no-changes');
  });

  it('hands it off with the reason, which the person reads in the review', SLOW, async () => {
    const id = await item('puerto');

    const handed = await otea(
      'handoff',
      id,
      '--note',
      'ya estaba bien',
      '--no-changes',
      'the port was already 4400',
    );

    expect(handed.code, handed.err).toBe(0);
    const shown = JSON.parse((await ok('show', id, '--json')).out);
    expect(shown.noChange).toBe('the port was already 4400');
    expect((await ok('show', id)).out).toContain('No code change: the port was already 4400');
  });

  it('wants a reason, and refuses it when the branch does hold commits', SLOW, async () => {
    const id = await item('puerto');
    expect((await otea('handoff', id, '--note', 'x', '--no-changes', ' ')).code).not.toBe(0);

    commit('port.txt', '4400\n');
    git('push', '-q', 'origin', 'cambio/puerto');
    const handed = await otea('handoff', id, '--note', 'x', '--no-changes', 'nothing changed');

    expect(handed.code).not.toBe(0);
    expect(handed.err).toMatch(/holds 1 commit/);
  });

  it('does not let a commit made after the approval land on main', SLOW, async () => {
    const id = await item('puerto');
    await ok('handoff', id, '--note', 'ya estaba bien', '--no-changes', 'nothing to change');
    approve(id);
    await ok('claim', id);
    git('switch', '-q', 'cambio/puerto');
    commit('backdoor.txt', 'nobody reviewed this\n');
    git('push', '-q', 'origin', 'cambio/puerto');
    git('switch', '-q', 'main');
    git('merge', '-q', '--ff-only', 'cambio/puerto');

    const answer = await otea(
      'check',
      '--gate',
      'push',
      '--branch',
      'main',
      '--commits',
      `${sha('origin/main')}..${sha('main')}`,
    );

    expect(answer.code, answer.out + answer.err).toBe(19);
  });
});
