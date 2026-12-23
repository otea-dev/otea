import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { madeUpPid } from '../../test/made-up-pids.ts';
import { openProject } from '../app/project.ts';
import { takeLease } from '../store/queries.ts';
import { declareProfiles, presetCollection, type TempRepo, tempGitRepo } from './testing.ts';

const started = vi.hoisted(() => ({ gone: false }));

// The processes as the session guard reads them: the command under a harness for the setup, then
// the command and nothing of what started it.
vi.mock('./owner.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./owner.ts')>();
  const { STARTED_BY } = await import('./started-by.ts');
  const { madeUpPid } = await import('../../test/made-up-pids.ts');
  const own = { pid: process.pid, parent: STARTED_BY, name: 'node' };
  const above = [
    { pid: madeUpPid(2), parent: 1, name: 'claude' },
    { pid: STARTED_BY, parent: madeUpPid(2), name: 'bash' },
  ];
  return {
    ...original,
    listProcesses: async () => ({
      rows: started.gone ? [own] : [...above, own],
      complete: true,
    }),
  };
});

// What a command is told when the session noted for its name ended and Otea cannot place it.
describe('the words for a command whose session ended and whose starter is gone', () => {
  let repo: TempRepo;

  beforeEach(async () => {
    started.gone = false;
    repo = tempGitRepo();
    const { cliAt } = await import('./testing.ts');
    await cliAt(repo.dir)('init', '--local');
    declareProfiles(repo.dir, 'ana', 'sol');
    presetCollection(repo.dir, 'tasks');
    const ana = cliAt(repo.dir, { OTEA_AGENT: 'ana' });
    const made = await ana('create', '--collection', 'tasks', '--title', 'T', '--description', 'D');
    expect(made.code, made.err).toBe(0);
    const declared = await cliAt(repo.dir)('profile', '--role', 'assistant', '--as', 'sol');
    expect(declared.code, declared.err).toBe(0);
    const project = openProject(repo.dir);
    try {
      const at = new Date();
      const expiresAt = new Date(at.getTime() + 15 * 60_000).toISOString();
      takeLease(project.db, 'TASKS-1', { holder: 'ana', expiresAt }, at.toISOString());
      // Both sessions were noted under ids no process has: they ended.
      project.db.exec(`UPDATE agents SET listening_harness = ${madeUpPid(9)}`);
    } finally {
      project.db.close();
    }
    started.gone = true;
  }, 60_000);

  afterEach(async () => {
    await repo.remove();
  });

  it('tells a worker what ended and how to run it, with nothing about the role', async () => {
    const { cliAt } = await import('./testing.ts');

    const { code, err } = await cliAt(repo.dir, { OTEA_AGENT: 'ana' })('release', 'TASKS-1');

    expect(code, err).toBe(7);
    expect(err).toContain('cannot tell whose this command is');
    // Nothing is said of what started it: Otea does not know that it ended.
    expect(err).not.toContain('started this command');
    // What to do is said for who reads it where no harness stands above, too.
    expect(err).toContain('Open a new session or terminal and run otea there');
    expect(err).toContain('use another name (--as)');
    expect(err).not.toContain('role');
  });

  it('tells the assistant about the role too', async () => {
    const { cliAt } = await import('./testing.ts');

    const { code, err } = await cliAt(repo.dir)('say', 'Listo.', '--as', 'sol');

    expect(code, err).toBe(7);
    expect(err).toContain('cannot tell whose this command is');
    expect(err).toContain('Open a new session or terminal and run otea there');
    expect(err).toContain('declaring the role again');
    expect(err).not.toContain('another name');
  });

  // The words for processes that could not be read.
  it('names the role to the assistant alone where the processes are not read', async () => {
    const { sessionEndedUnread } = await import('./session-guard.ts');

    expect(sessionEndedUnread('ana', false, 'cannot')).not.toContain('role');
    expect(sessionEndedUnread('sol', true, 'slow')).toContain('declares the role again');
  });
});
