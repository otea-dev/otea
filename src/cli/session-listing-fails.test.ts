import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postPersonMessage } from '../app/conversation.ts';
import { databasePath, openProject, oteaDir } from '../app/project.ts';
import { advicesAfterHandoff } from '../core/board/advice.ts';
import { insertSignal, selectOpenSignals } from '../store/assistant.ts';
import { selectOwed, selectRootKind } from '../store/conversation.ts';
import { MIGRATIONS } from '../store/migrations.ts';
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

// How many of the next openings of the project fail, and with what: by default as one whose database
// is held too long does.
const opening = vi.hoisted(() => ({ failures: 0, fail: undefined as (() => never) | undefined }));

vi.mock('../app/project.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../app/project.ts')>();
  return {
    ...original,
    openProject: (...args: Parameters<typeof original.openProject>) => {
      if (opening.failures > 0) {
        opening.failures -= 1;
        if (opening.fail) opening.fail();
        throw Object.assign(new Error('database is locked'), { errcode: 5 });
      }
      return original.openProject(...args);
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

  // A live process that stands for a session's harness.
  const running: ReturnType<typeof spawn>[] = [];
  const liveProcess = () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    running.push(child);
    return child.pid as number;
  };
  // The session noted for `agent`, with when its process started.
  const noteStarted = (agent: string, pid: number, started: number) => {
    const project = openProject(repo.dir);
    try {
      project.db
        .prepare(
          'UPDATE agents SET listening_harness = :pid, listening_harness_started = :started WHERE name = :agent',
        )
        .run({ pid, started, agent });
    } finally {
      project.db.close();
    }
  };
  // This command under the harness `pid`, as the table of a machine that lists it says it.
  const underHarness =
    (pid: number, harness: Partial<ProcessRow> = {}) =>
    (started: number): ProcessTable => ({
      rows: [
        { pid, parent: 1, name: 'claude', ...harness },
        { pid: started, parent: pid, name: 'bash' },
        { pid: process.pid, parent: started, name: 'node' },
      ],
      complete: true,
    });
  const agentRow = <T>(use: (db: import('node:sqlite').DatabaseSync) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project.db);
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    vi.resetModules();
    listing.answers = [unreadable];
    listing.asked = 0;
    opening.failures = 0;
    opening.fail = undefined;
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
    for (const child of running.splice(0)) child.kill();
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

  // What is noted for a name is in the project: one that could not be read says nothing of it, and is
  // never read as «no session is noted».
  it('does not do the act when the project could not be read to check it, and the next try does', async () => {
    const titles = () => {
      const project = openProject(repo.dir);
      try {
        return (project.db.prepare('SELECT title FROM items').all() as { title: string }[]).map(
          (row) => row.title,
        );
      } finally {
        project.db.close();
      }
    };
    const create = async () =>
      (await cli())(
        'create',
        '--collection',
        'tasks',
        '--title',
        'Second',
        '--description',
        'D',
        '--as',
        'sol',
      );
    const pid = liveProcess();
    noteSession('sol', pid);
    listing.answers = [underHarness(pid)];

    // Both of the check's readings of the project fail.
    opening.failures = 2;
    const failed = await create();

    expect(failed.code, failed.out).toBe(7);
    expect(failed.err).toContain('this command was not done. Try again');
    expect(titles()).toEqual(['First']);

    const again = await create();

    expect(again.code, again.err).toBe(0);
    expect(titles()).toEqual(['First', 'Second']);
  }, 120_000);

  it('reads the project again when it was held, and the session’s act is done', async () => {
    const pid = liveProcess();
    noteSession('sol', pid);
    listing.answers = [underHarness(pid)];

    opening.failures = 1;
    const read = await (await cli())('conversation', '--as', 'sol');

    expect(read.code, read.err).toBe(0);
  }, 120_000);

  // Only a held database is worth another try. Any other failure of the project says what it is in
  // its own words and exit, whoever runs the command.
  it('keeps the words and the exit of a database a newer Otea made', async () => {
    const db = new DatabaseSync(databasePath(oteaDir(repo.dir)));
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 3}`);
    db.close();
    const worker = await cli({ OTEA_AGENT: 'quill' });
    const plain = await worker('list');

    const claimed = await worker('claim', 'TASKS-1');
    const said = await (await cli())('say', 'News.', '--as', 'sol');

    expect(plain.err).toContain('newer Otea');
    expect([claimed.code, claimed.err]).toEqual([plain.code, plain.err]);
    expect([said.code, said.err]).toEqual([plain.code, plain.err]);
  }, 120_000);

  it('keeps the words of a database Otea cannot open', async () => {
    // The copy of the module the command loads, so its error is of the class the command knows.
    const { openDatabase } = await import('../store/database.ts');
    opening.fail = () => {
      openDatabase(join(repo.dir, 'missing', 'otea.db'));
      throw new Error('it opened');
    };
    opening.failures = 100;

    const claimed = await (await cli({ OTEA_AGENT: 'quill' }))('claim', 'TASKS-1');

    expect(claimed.code, claimed.out).toBe(7);
    expect(claimed.err).toContain('Stop and tell the person');
    expect(claimed.err).not.toContain('Try again');
  }, 120_000);

  // A worker's command the check does not refuse is its own, whatever the check could read.
  it('counts a worker’s wait as listening when the check could not read the project', async () => {
    opening.failures = 2;

    await (await cli({ OTEA_AGENT: 'quill' }))('wait', '--turn', 'human', '--timeout', '1s');

    expect(
      agentRow((db) =>
        db.prepare("SELECT waiting_at AS at FROM agents WHERE name = 'quill'").get(),
      ),
    ).not.toEqual({ at: null });
  }, 120_000);

  it('does not take a read under the assistant’s name for a sign of it when unread', async () => {
    const long = '2020-01-01T00:00:00.000Z';
    agentRow((db) =>
      db.prepare("UPDATE agents SET last_seen = :at WHERE name = 'sol'").run({ at: long }),
    );

    opening.failures = 2;
    const read = await (await cli())('pending', '--as', 'sol');

    expect(read.code, read.err).toBe(0);
    expect(agentRow((db) => findAgent(db, 'sol')?.lastSeen)).toBe(long);
  }, 120_000);

  // A table that was read and does not show the session is not a slow machine, and says so.
  it('says the table does not show the session when it was read without it', async () => {
    const pid = liveProcess();
    noteSession('sol', pid);
    listing.answers = [
      (started) => ({
        rows: [
          { pid: 4242, parent: 1, name: 'codex' },
          { pid: started, parent: 4242, name: 'bash' },
          { pid: process.pid, parent: started, name: 'node' },
        ],
        complete: true,
      }),
    ];

    const read = await (await cli())('conversation', '--as', 'sol');

    expect(read.code, read.out).toBe(7);
    expect(read.err).toContain('does not show');
    expect(read.err).not.toContain('OTEA_SESSION_READ_MS');
    expect(read.err).not.toContain('slow');
  }, 120_000);

  it('reads the table again when only a start time is missing from it', async () => {
    const pid = liveProcess();
    noteStarted('sol', pid, 1_000_000);
    listing.answers = [underHarness(pid), underHarness(pid, { started: 1_000_000 })];
    listing.asked = 0;

    const read = await (await cli())('conversation', '--as', 'sol');

    expect(read.code, read.err).toBe(0);
    expect(listing.asked).toBe(2);
  }, 120_000);

  it('says so when the start time is missing both times', async () => {
    const pid = liveProcess();
    noteStarted('sol', pid, 1_000_000);
    listing.answers = [underHarness(pid)];
    listing.asked = 0;

    const read = await (await cli())('conversation', '--as', 'sol');

    expect(read.code, read.out).toBe(7);
    expect(read.err).toContain('does not show when the process');
    expect(listing.asked).toBe(2);
  }, 120_000);

  // Where the start times are asked for apart, a longer wait can bring them, and the words say so.
  it('names the longer wait for a missing start only where it can bring one', async () => {
    const { sessionUnchecked } = await import('./session-guard.ts');

    expect(sessionUnchecked('sol', 'untimed', true)).toContain('OTEA_SESSION_READ_MS');
    expect(sessionUnchecked('sol', 'untimed', false)).not.toContain('OTEA_SESSION_READ_MS');
    expect(sessionUnchecked('sol', 'unseen', true)).not.toContain('OTEA_SESSION_READ_MS');
  });

  // The table asked again for a start stands only when it came: one that did not answer never takes
  // the place of the one that was read, which the role's declaration is judged by.
  it('keeps the table it read when the one asked again does not answer', async () => {
    const pid = liveProcess();
    noteStarted('sol', pid, 1_000_000);
    listing.answers = [
      (started) => ({
        rows: [
          { pid, parent: 1, name: 'node' },
          { pid: started, parent: 5555, name: 'bash' },
          { pid: process.pid, parent: started, name: 'node' },
        ],
        complete: true,
      }),
      unreadable,
    ];
    listing.asked = 0;

    const declared = await (await cli())('profile', '--role', 'assistant', '--as', 'sol');

    expect(declared.code, declared.out).toBe(7);
    expect(declared.err).toContain('cannot be tied to a live session');
  }, 120_000);

  // Once the noted session ended, a command whose starter's parent ended is refused; one whose chain
  // holds is not taken for what the ended one left.
  it('places a command after the session ended by the chain the table shows', async () => {
    const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true });
    await once(gone, 'exit');
    noteSession('sol', gone.pid as number);
    const under = (parent: number) => (started: number) => ({
      rows: [
        { pid: 4242, parent: 1, name: 'claude' },
        { pid: started, parent, name: 'bash' },
        { pid: process.pid, parent: started, name: 'node' },
      ],
      complete: true,
    });
    const say = async () => (await cli())('say', 'News.', '--as', 'sol');

    listing.answers = [under(5555)];
    const cut = await say();
    listing.answers = [under(4242)];
    listing.asked = 0;
    const whole = await say();

    expect(cut.code, cut.out).toBe(7);
    expect(cut.err).toContain('has ended');
    expect(whole.code, whole.err).toBe(0);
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
