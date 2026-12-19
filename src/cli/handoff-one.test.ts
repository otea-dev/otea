import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { leaveNote } from '../app/notes.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// `otea handoff` as one command: the commit, the diff, the outputs and pictures, effort and impact
// and the answers to the person's notes, then the handoff. Any refusal hands nothing in and says the
// same command is to be run again. An agent that works the old way is not touched by it.
describe('otea handoff --commit: one command', () => {
  let repo: TempRepo;
  let origin: string;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const write = (file: string, text: string) => {
    mkdirSync(join(repo.dir, file, '..'), { recursive: true });
    writeFileSync(join(repo.dir, file), text);
  };
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const inStep = (item: string, step: string) => {
    const project = openProject(repo.dir);
    try {
      const found = liveBoardOf(project, 'Cambios')?.def.steps.find(({ name }) => name === step);
      if (!found) throw new Error(`no ${step}`);
      updateItemState(
        project.db,
        item,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
  };
  // An item of Cambios in Hacerlo, claimed, with its branch checked out.
  const item = async (title: string) => {
    const created = await ok(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      'Qué quiero=otro puerto',
      '--field',
      `Rama=cambio/${title}`,
      '--json',
    );
    const id = JSON.parse(created.out).id as string;
    inStep(id, 'Hacerlo');
    await ok('claim', id);
    git('switch', '-q', '-c', `cambio/${title}`, 'main');
    git('push', '-q', 'origin', `cambio/${title}`);
    return id;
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
    write('shared.txt', 'one\n');
    git('add', 'shared.txt');
    git('commit', '-q', '-m', 'first');
    git('branch', '-M', 'main');
    git('remote', 'add', 'origin', origin);
    git('push', '-q', '-u', 'origin', 'main');
  }, 120_000);

  afterEach(() => {
    repo.remove();
    rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
  });

  const stateOfItem = (id: string) => {
    const project = openProject(repo.dir);
    try {
      return getItem(project, id).state;
    } finally {
      project.db.close();
    }
  };
  const last = () => git('log', '-1', '--format=%s');
  const count = () => Number(git('rev-list', '--count', 'HEAD'));
  const one = (id: string, ...more: string[]) =>
    otea(
      'handoff',
      id,
      '--commit',
      '--push',
      '--note',
      'cambié el puerto; probé con curl; nada más',
      ...more,
    );

  it('commits what is in the copy, attaches the diff and the output, sets the fields and hands in', async () => {
    const id = await item('port');
    write('shared.txt', 'two\n');
    write('new.txt', 'a new file\n');
    write(`.otea/tmp/${id}/curl.txt`, '200 OK\n');
    const before = count();

    const done = await one(
      id,
      '--attach',
      `Salida de las pruebas=.otea/tmp/${id}/curl.txt`,
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
    );

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(count()).toBe(before + 1);
    expect(last()).toBe('port');
    expect(git('show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual([
      'new.txt',
      'shared.txt',
    ]);
    expect(git('status', '--porcelain')).toBe('');
    expect(done.out).toContain('Committed 2 files as');
    expect(done.out).toContain('.otea/ is never committed');
    expect(done.out).toContain('Attached the diff');
    expect(stateOfItem(id)).toContain('__review');
    const shown = await ok('show', id);
    expect(shown.out).toContain('changes.diff');
    expect(shown.out).toContain('curl.txt');
  }, 90_000);

  it('refuses a new file that looks like a secret, commits nothing and says to run the same command', async () => {
    const id = await item('secret');
    write('shared.txt', 'two\n');
    write('.env', 'TOKEN=abc\n');
    const before = count();

    const done = await one(id);

    expect(done.code).not.toBe(0);
    expect(done.err).toContain('.env looks like a secret and is not in git');
    expect(done.err).toContain('Nothing was handed in: fix that and run the same command again.');
    expect(count()).toBe(before);
    expect(stateOfItem(id)).not.toContain('__review');

    // The file taken away, the same command goes through.
    rmSync(join(repo.dir, '.env'));
    const again = await one(id);
    expect(again.code, `${again.out}${again.err}`).toBe(0);
    expect(count()).toBe(before + 1);
  }, 90_000);

  it('runs the project’s own hooks, never skips them, and a hook that refuses refuses the handoff', async () => {
    const id = await item('hooked');
    write('shared.txt', 'two\n');
    const hook = join(repo.dir, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "lint: no semicolons" >&2\nexit 1\n', { mode: 0o755 });
    const before = count();

    const done = await one(id);

    expect(done.code).not.toBe(0);
    expect(done.err).toContain('The commit was refused');
    expect(done.err).toContain('lint: no semicolons');
    expect(done.err).toContain('run the same command again');
    expect(count()).toBe(before);
    expect(stateOfItem(id)).not.toContain('__review');

    rmSync(hook);
    const again = await one(id);
    expect(again.code, `${again.out}${again.err}`).toBe(0);
    expect(count()).toBe(before + 1);
  }, 90_000);

  it('refuses a file outside the copy and writes nothing', async () => {
    const id = await item('outside');
    write('shared.txt', 'two\n');
    const stray = join(origin, 'secret.txt');
    writeFileSync(stray, 'x');
    const before = count();

    const done = await one(id, '--attach', stray);

    expect(done.code).not.toBe(0);
    expect(done.err).toContain('is outside the copy of the project');
    expect(count()).toBe(before);
    expect(git('status', '--porcelain')).toContain('shared.txt');
  }, 90_000);

  it('answers the person’s notes in the same command', async () => {
    const id = await item('noted');
    write('shared.txt', 'two\n');
    const project = openProject(repo.dir);
    try {
      leaveNote(project, {
        id,
        text: 'use 4400',
        actor: { kind: 'human', name: 'fede' },
        channel: 'ui',
      });
    } finally {
      project.db.close();
    }

    const done = await one(id, '--reply', '1=done, it is 4400');

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(done.out).toContain('Answered note 1');
    const shown = await ok('show', id);
    expect(shown.out).toContain('done, it is 4400');
  }, 90_000);

  it('leaves an agent that works the old way as it was: nothing is committed without --commit', async () => {
    const id = await item('old');
    write('shared.txt', 'two\n');
    git('add', 'shared.txt');
    git('commit', '-q', '-m', 'my own commit');
    git('push', '-q', 'origin', 'cambio/old');
    write('left.txt', 'not committed, and not Otea’s to commit\n');
    write(`.otea/tmp/${id}/changes.diff`, git('diff', 'main...HEAD'));
    await ok('attach', id, `.otea/tmp/${id}/changes.diff`);

    const done = await otea('handoff', id, '--note', 'cambié el puerto; probé con curl; nada más');

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(last()).toBe('my own commit');
    expect(git('status', '--porcelain')).toContain('left.txt');
    expect(done.out).not.toContain('Committed');
    expect(existsSync(join(repo.dir, 'left.txt'))).toBe(true);
  }, 90_000);
});
