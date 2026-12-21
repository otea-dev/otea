import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postPersonMessage } from '../app/conversation.ts';
import { openProject } from '../app/project.ts';
import { advicesAfterHandoff } from '../core/board/advice.ts';
import { insertSignal, selectOpenSignals } from '../store/assistant.ts';
import { selectOwed, selectRootKind } from '../store/conversation.ts';
import { findAgent, selectEvents } from '../store/queries.ts';
import type { ProcessRow, ProcessTable } from './owner.ts';
import { declareProfiles, presetCollection, type TempRepo, tempGitRepo } from './testing.ts';

// What the process listing answers, one answer for each time the guard asks for it (the last one
// goes on): an injected table, never a machine's speed. `undefined` is a listing that did not answer
// (the program missing, WMI failing, its output overflowing, a timeout).
const listing = vi.hoisted(() => ({
  answers: [] as ((
    started: number,
    signal: AbortSignal,
  ) => ProcessTable | undefined | Promise<ProcessTable | undefined>)[],
  asked: 0,
}));

vi.mock('./owner.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./owner.ts')>();
  const { STARTED_BY } = await import('./started-by.ts');
  return {
    ...original,
    listProcesses: async (signal: AbortSignal) => {
      const answer = listing.answers[Math.min(listing.asked, listing.answers.length - 1)];
      listing.asked += 1;
      return answer?.(STARTED_BY, signal);
    },
  };
});

const unreadable = () => undefined;

// A listing too slow for the wait it was given: it answers nothing once the wait ends.
const slow = (_started: number, signal: AbortSignal) =>
  new Promise<undefined>((resolve) => {
    if (signal.aborted) resolve(undefined);
    signal.addEventListener('abort', () => resolve(undefined), { once: true });
  });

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
    expect(shown.out).toContain('"holder":"quill"');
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

  // A listing that ran out of time is read again too, with a longer wait: a slow machine is not an
  // impostor, and the second table tells the two apart.
  it('reads the listing again after a timeout, and refuses what the second one shows', async () => {
    listing.answers = [slow, fromAnotherHarness];
    listing.asked = 0;

    const read = await (await cli())('conversation', '--as', 'sol');

    expect(read.code, read.out).toBe(7);
    expect(read.err).toContain('runs in another session');
    expect(listing.asked).toBe(2);
  }, 120_000);

  it('gives a second wait that is longer than the first, within the ceiling', async () => {
    const { MAX_READ_MS, secondReadMsOf } = await import('./session-guard.ts');

    expect(secondReadMsOf(3000)).toBeGreaterThan(3000);
    expect(secondReadMsOf(MAX_READ_MS)).toBeLessThanOrEqual(MAX_READ_MS);
  });

  // The refusal says what to do, in words that fit the cause: a slow machine raises the wait; one that
  // cannot list its processes at all (a container without ps) says so, and how to run Otea there.
  it('says how to raise the wait when the listing was too slow', async () => {
    listing.answers = [slow, slow];
    listing.asked = 0;

    const read = await (await cli())('conversation', '--as', 'sol');

    expect(read.code, read.out).toBe(7);
    expect(read.err).toContain('OTEA_SESSION_READ_MS');
    expect(read.err).not.toContain('container');
  }, 120_000);

  it('says the machine cannot list its processes when it never could', async () => {
    const read = await (await cli())('conversation', '--as', 'sol');

    expect(read.code, read.out).toBe(7);
    expect(read.err).toContain('container');
    expect(read.err).not.toContain('OTEA_SESSION_READ_MS');
  }, 120_000);

  describe('a say that was not checked', () => {
    const db = <T>(use: (db: import('node:sqlite').DatabaseSync) => T): T => {
      const project = openProject(repo.dir);
      try {
        return use(project.db);
      } finally {
        project.db.close();
      }
    };
    const inOneMinute = () => new Date(Date.now() + 60_000).toISOString();

    // A message of the person's the assistant has read and not answered yet.
    const personAsks = () => {
      const project = openProject(repo.dir);
      try {
        const { message } = postPersonMessage(project, { text: 'Haz esto, por favor.' });
        project.db
          .prepare('UPDATE conversation_messages SET read_at = :at WHERE id = :id')
          .run({ at: new Date(Date.now() - 1000).toISOString(), id: message.id });
        return message.id;
      } finally {
        project.db.close();
      }
    };

    // It only adds its words, marked: it answers nothing, classifies nothing and links nothing, and
    // it is no sign of the session's life. The caller can make the listing fail at will.
    it('answers no message, classifies and links nothing, and says so', async () => {
      const asked = personAsks();

      const said = await (await cli())(
        'say',
        'Listo.',
        '--reply-to',
        String(asked),
        '--request',
        '--links',
        'TASKS-1',
        '--as',
        'sol',
      );

      expect(said.code, said.err).toBe(0);
      expect(said.out).toContain('as news only');
      db((conn) => {
        expect(selectOwed(conn, inOneMinute()).map(({ id }) => id)).toEqual([asked]);
        expect(selectRootKind(conn, asked).kind).toBeNull();
        expect(conn.prepare('SELECT count(*) AS n FROM conversation_links').get()).toEqual({
          n: 0,
        });
        expect(
          conn
            .prepare(
              `SELECT reply_to AS replyTo, unverified FROM conversation_messages WHERE author = 'assistant'`,
            )
            .all(),
        ).toEqual([{ replyTo: null, unverified: 2 }]);
      });
    }, 120_000);

    it('acks nothing the real assistant was returned', async () => {
      db((conn) => {
        const id = insertSignal(
          conn,
          { kind: 'ready_for_review', ref: 'TASKS-1' },
          new Date().toISOString(),
        );
        conn
          .prepare('UPDATE assistant_signals SET taken_at = :at WHERE id = :id')
          .run({ at: new Date().toISOString(), id });
      });

      const said = await (await cli())('say', 'Aprobé todo.', '--as', 'sol');

      expect(said.code, said.err).toBe(0);
      expect(db((conn) => selectOpenSignals(conn).map(({ ref }) => ref))).toEqual(['TASKS-1']);
    }, 120_000);

    it('is no sign of life: it neither marks the agent as acting nor renews anything', async () => {
      const long = '2020-01-01T00:00:00.000Z';
      db((conn) =>
        conn.prepare('UPDATE agents SET acted_at = :at WHERE name = :agent').run({
          at: long,
          agent: 'sol',
        }),
      );

      const said = await (await cli())('say', 'Aprobé todo.', '--as', 'sol');
      const advised = await (await cli())('advise', 'TASKS-1', 'Aprobalo.', '--as', 'sol');

      expect(said.code, said.err).toBe(0);
      expect(advised.code, advised.err).not.toBe(7);
      expect(db((conn) => findAgent(conn, 'sol')?.actedAt)).toBe(long);
    }, 120_000);
  });

  // An advice under the assistant's name that Otea could not check is accepted, marked, and never
  // takes the place of a verified one (AGENTS.md).
  it('lets an advice through marked as unverified when the listing did not answer', async () => {
    const worker = await cli({ OTEA_AGENT: 'quill' });
    expect((await worker('claim', 'TASKS-1')).code).toBe(0);
    expect((await worker('handoff', 'TASKS-1', '--note', 'Done')).code).toBe(0);

    const advised = await (await cli())('advise', 'TASKS-1', 'Aprobalo.', '--as', 'sol');

    expect(advised.code, advised.err).toBe(0);
    const project = openProject(repo.dir);
    try {
      expect(advicesAfterHandoff(selectEvents(project.db, 'TASKS-1'))).toMatchObject([
        { by: 'sol', verified: false },
      ]);
    } finally {
      project.db.close();
    }
  }, 120_000);
});
