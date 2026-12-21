import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openProject } from '../app/project.ts';
import type { ProcessRow, ProcessTable } from './owner.ts';
import { declareProfiles, presetCollection, type TempRepo, tempGitRepo } from './testing.ts';

// What the process listing answers, one answer for each time the guard asks for it (the last one
// goes on): an injected table, never a machine's speed. `undefined` is a listing that did not answer
// (the program missing, WMI failing, its output overflowing, a timeout).
const listing = vi.hoisted(() => ({
  answers: [] as ((started: number) => ProcessTable | undefined)[],
  asked: 0,
}));

vi.mock('./owner.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./owner.ts')>();
  const { STARTED_BY } = await import('./started-by.ts');
  return {
    ...original,
    listProcesses: async () => {
      const answer = listing.answers[Math.min(listing.asked, listing.answers.length - 1)];
      listing.asked += 1;
      return answer?.(STARTED_BY);
    },
  };
});

const unreadable = () => undefined;

// The table of a machine where the assistant's session is this process (it runs) and the command
// comes from another harness: the one thing the guard must refuse.
const fromAnotherHarness = (started: number): ProcessTable => ({
  rows: [
    { pid: process.pid, parent: 1, name: 'claude' },
    { pid: 4242, parent: 1, name: 'codex' },
    { pid: started, parent: 4242, name: 'bash' },
  ] satisfies ProcessRow[],
  complete: true,
});

// A table that lacks the process that asked for it: it was taken before this process started or is
// partial, so it says nothing about the harness noted for the name, which runs.
const withoutThisProcess = (started: number): ProcessTable => ({
  rows: [
    { pid: 4242, parent: 1, name: 'codex' },
    { pid: started, parent: 4242, name: 'bash' },
  ] satisfies ProcessRow[],
  complete: true,
});

describe('a process listing that did not answer is never read as «this is the session»', () => {
  let repo: TempRepo;
  const cli = async (env: Record<string, string> = {}) =>
    (await import('./testing.ts')).cliAt(repo.dir, env);

  const notedHarness = (agent: string) => {
    const project = openProject(repo.dir);
    try {
      return (
        project.db.prepare('SELECT listening_harness AS pid FROM agents WHERE name = :agent').get({
          agent,
        }) as { pid: number | null } | undefined
      )?.pid;
    } finally {
      project.db.close();
    }
  };
  const noteSession = (agent: string, pid: number) => {
    const project = openProject(repo.dir);
    try {
      project.db
        .prepare(
          'UPDATE agents SET listening_harness = :pid, listening_harness_started = NULL WHERE name = :agent',
        )
        .run({ pid, agent });
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    vi.resetModules();
    listing.answers = [unreadable];
    listing.asked = 0;
    repo = tempGitRepo();
    const owner = await cli();
    await owner('init', '--local');
    declareProfiles(repo.dir, 'sol', 'quill');
    presetCollection(repo.dir, 'tasks');
    const declared = await owner('profile', '--role', 'assistant', '--as', 'sol');
    expect(declared.code, declared.err).toBe(0);
    const made = await (await cli({ OTEA_AGENT: 'quill' }))(
      'create',
      '--collection',
      'tasks',
      '--title',
      'First',
      '--description',
      'D',
    );
    expect(made.code, made.err).toBe(0);
    noteSession('sol', process.pid);
  }, 60_000);

  afterEach(async () => {
    await repo.remove();
  });

  // An impostor sets its own environment (a PATH without `ps` or PowerShell) and so can make the
  // listing fail whenever it likes: what it cannot be tied to is then not let through, except words
  // marked as unchecked (session-unchecked.test.ts), which carry no card, no trust and no sign of life.
  it('refuses the assistant’s acts that carry no mark, and does nothing', async () => {
    const read = await (await cli())('conversation', '--as', 'sol');
    const made = await (await cli())(
      'create',
      '--collection',
      'tasks',
      '--title',
      'Planted',
      '--description',
      'D',
      '--as',
      'sol',
    );

    expect(read.code, read.out).toBe(7);
    expect(read.err).toContain('could not read the process table');
    expect(made.code, made.out).toBe(7);
    const project = openProject(repo.dir);
    try {
      const titles = project.db.prepare('SELECT title FROM items').all() as { title: string }[];
      expect(titles.map((row) => row.title)).toEqual(['First']);
    } finally {
      project.db.close();
    }
  }, 120_000);

  it('refuses another agent’s act on an item its session leased, and the item stays leased', async () => {
    const worker = await cli({ OTEA_AGENT: 'quill' });
    const claimed = await worker('claim', 'TASKS-1');
    expect(claimed.code, claimed.err).toBe(0);
    noteSession('quill', process.pid);

    const handed = await worker('handoff', 'TASKS-1', '--note', 'Done');

    expect(handed.code, handed.out).toBe(7);
    expect(handed.err).toContain('could not read the process table');
    const shown = await worker('show', 'TASKS-1', '--json');
    expect(shown.out).toContain('"holder": "quill"');
  }, 120_000);

  // A listing that failed at once (WMI under load, a program that did not start) is read again before
  // it is given up, as a git that did not answer is: the next one tells the impostor from the session.
  it('reads the listing again when it did not answer, and refuses what that one shows', async () => {
    listing.answers = [unreadable, fromAnotherHarness];
    listing.asked = 0;

    const read = await (await cli())('conversation', '--as', 'sol');

    expect(read.code, read.out).toBe(7);
    expect(read.err).toContain('runs in another session');
    expect(listing.asked).toBe(2);
  }, 120_000);

  // A table without the very process that asked for it is not a reading of this moment: the noted
  // session runs (its id answers), so «it is not listed» is no proof it ended, and nothing is let
  // through nor forgotten on it.
  it('does not read a table that lacks the running session as «it ended»', async () => {
    listing.answers = [withoutThisProcess];

    const read = await (await cli())('conversation', '--as', 'sol');

    expect(read.code, read.out).toBe(7);
    expect(notedHarness('sol')).toBe(process.pid);
  }, 120_000);
});
