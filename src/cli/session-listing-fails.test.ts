import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { madeUpPid } from '../../test/made-up-pids.ts';
import { assistantStatus, holdPost } from '../app/assistant.ts';
import { recordDirectChoice } from '../app/assistant-consent.ts';
import { changeLink } from '../app/assistant-link.ts';
import { postPersonMessage } from '../app/conversation.ts';
import { withMachine } from '../app/machine.ts';
import { beatProcess, noteHeldProgram } from '../app/presence.ts';
import { processStart, useStartProbe } from '../app/process-start.ts';
import { databasePath, openProject, oteaDir } from '../app/project.ts';
import { advicesAfterHandoff } from '../core/board/advice.ts';
import { insertSignal, selectOpenSignals } from '../store/assistant.ts';
import { selectOwed, selectRootKind } from '../store/conversation.ts';
import { MIGRATIONS } from '../store/migrations.ts';
import { findAgent, findItem, selectEvents } from '../store/queries.ts';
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
  // What a wait's watch of its owner reads; the machine's own table when none is given.
  watch: undefined as (() => Promise<ProcessTable>) | undefined,
}));

vi.mock('./owner.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./owner.ts')>();
  const { STARTED_BY } = await import('./started-by.ts');
  return {
    ...original,
    watchOwner: ((parent, options) =>
      original.watchOwner(parent, {
        ...options,
        ...(listing.watch ? { list: listing.watch } : {}),
      })) satisfies typeof original.watchOwner,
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

// Made-up processes, beside the real ones of the tables: the one above a command, a shell between,
// and a parent that is listed nowhere.
const ABOVE = madeUpPid(4242);
const SHELL = madeUpPid(4300);
const ENDED = madeUpPid(5555);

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
    { pid: ABOVE, parent: 1, name: 'codex' },
    { pid: started, parent: ABOVE, name: 'bash' },
  ] satisfies ProcessRow[],
  complete: true,
});

// A table that lacks the process that asked for it: it was taken before this process started or is
// partial, so it says nothing about the harness noted for the name, which runs.
const withoutThisProcess = (started: number): ProcessTable => ({
  rows: [
    { pid: ABOVE, parent: 1, name: 'codex' },
    { pid: started, parent: ABOVE, name: 'bash' },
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
    listing.watch = undefined;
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
    useStartProbe();
    vi.unstubAllEnvs();
    for (const child of running.splice(0)) child.kill();
    await repo.remove();
  });

  // A listing that did not answer ties the command to no session: it is not let through, except
  // words marked as unchecked (session-unchecked.test.ts), which carry no card, no trust and no sign
  // of life.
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

  // A worker's wait, next and heartbeat are checked like any other act: unread, they are not done.
  it('does not do a worker’s wait, next or heartbeat when the project could not be read to check it', async () => {
    const worker = await cli({ OTEA_AGENT: 'quill' });

    for (const act of [
      ['wait', '--turn', 'human', '--timeout', '1s'],
      ['next', '--claim', '--collection', 'tasks'],
      ['heartbeat', 'TASKS-1'],
    ]) {
      opening.failures = 2;
      const ran = await worker(...act);
      expect({ act: act[0], code: ran.code }).toEqual({ act: act[0], code: 7 });
      expect(ran.err).toContain('this command was not done. Try again');
    }
    expect(agentRow((db) => findItem(db, 'TASKS-1')?.lease)).toBeFalsy();
  }, 120_000);

  // A worker's read of a held project is still the worker's: it counts as seen.
  it('counts a worker’s read as a sign of it when the project could not be read', async () => {
    const long = '2020-01-01T00:00:00.000Z';

    for (const read of [['list'], ['show', 'TASKS-1']]) {
      agentRow((db) =>
        db.prepare("UPDATE agents SET last_seen = :at WHERE name = 'quill'").run({ at: long }),
      );
      opening.failures = 2;
      const ran = await (await cli())(...read, '--as', 'quill');

      expect(ran.code, ran.err).toBe(0);
      expect(agentRow((db) => findAgent(db, 'quill')?.lastSeen)).not.toBe(long);
    }
  }, 120_000);

  // The person's words in the conversation, which a search for the item's title finds too.
  const WORDS = 'Zanahoria';
  const personSays = () => {
    const project = openProject(repo.dir);
    try {
      postPersonMessage(project, { text: `First, the ${WORDS}.` });
    } finally {
      project.db.close();
    }
  };

  it('gives the noted session’s search the items and the conversation', async () => {
    const pid = liveProcess();
    noteSession('sol', pid);
    listing.answers = [underHarness(pid)];
    personSays();

    const found = await (await cli())('search', 'First', '--as', 'sol');

    expect(found.code, found.err).toBe(0);
    expect(found.out).toContain('TASKS-1');
    expect(found.out).toContain(WORDS);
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
          { pid: ABOVE, parent: 1, name: 'codex' },
          { pid: started, parent: ABOVE, name: 'bash' },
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

  // The listing is taken as the command starts and judged later: a session noted since, or an id
  // Windows handed out again after it, is a process that answers and that the table does not show
  // (CI: the first wait of a new session refused). One newer listing settles it, by the same rules.
  const without = (started: number): ProcessTable => ({
    rows: [
      { pid: ABOVE, parent: 1, name: 'claude' },
      { pid: started, parent: ABOVE, name: 'bash' },
      { pid: process.pid, parent: started, name: 'node' },
    ],
    complete: true,
  });
  const converse = async () => (await cli())('conversation', '--as', 'sol');

  it('lets a new session in once a newer listing shows the noted id as another process', async () => {
    const pid = liveProcess();
    noteStarted('sol', pid, 1_000_000);
    listing.answers = [
      without,
      (started) => ({
        rows: [...without(started).rows, { pid, parent: 1, name: 'notepad', started: 9_000_000 }],
        complete: true,
      }),
    ];
    listing.asked = 0;

    const read = await converse();

    expect(read.code, read.err).toBe(0);
    expect(listing.asked).toBe(2);
  }, 120_000);

  it('lets the bound session act once a newer listing shows its harness', async () => {
    const pid = liveProcess();
    noteStarted('sol', pid, 1_000_000);
    listing.answers = [without, underHarness(pid, { started: 1_000_000 })];
    listing.asked = 0;

    const read = await converse();

    expect(read.code, read.err).toBe(0);
  }, 120_000);

  it('still refuses another session when the newer listing shows the noted one running', async () => {
    const pid = liveProcess();
    noteStarted('sol', pid, 1_000_000);
    listing.answers = [
      without,
      (started) => ({
        rows: [...without(started).rows, { pid, parent: 1, name: 'codex', started: 1_000_000 }],
        complete: true,
      }),
    ];
    listing.asked = 0;

    const read = await converse();

    expect(read.code, read.out).toBe(7);
    expect(read.err).toContain('is not from it');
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
          { pid: started, parent: ENDED, name: 'bash' },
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
        { pid: ABOVE, parent: 1, name: 'claude' },
        { pid: started, parent, name: 'bash' },
        { pid: process.pid, parent: started, name: 'node' },
      ],
      complete: true,
    });
    const say = async () => (await cli())('say', 'News.', '--as', 'sol');

    listing.answers = [under(ENDED)];
    const cut = await say();
    listing.answers = [under(ABOVE)];
    listing.asked = 0;
    const whole = await say();

    expect(cut.code, cut.out).toBe(7);
    expect(cut.err).toContain('has ended');
    expect(whole.code, whole.err).toBe(0);
  }, 120_000);

  // Once the noted session ended, only a command with a live harness above it starts another one,
  // whether or not the table vouches for its parents (on Windows outside Git Bash it does not).
  describe('after the noted session ended', () => {
    let gone = 0;
    beforeEach(async () => {
      const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true });
      await once(child, 'exit');
      gone = child.pid as number;
      noteSession('sol', gone);
    });

    // A command run by a shell whose parent is `parent`, with `rows` also listed.
    const shellUnder =
      (complete: boolean, parent: number, ...rows: ProcessRow[]) =>
      (started: number): ProcessTable => ({
        rows: [
          ...rows,
          { pid: started, parent, name: 'bash' },
          { pid: process.pid, parent: started, name: 'node' },
        ],
        complete,
      });
    const actedAt = () => agentRow((db) => findAgent(db, 'sol')?.actedAt);

    it.each([
      ['its parent is not listed, in a table that does not vouch', shellUnder(false, ENDED)],
      ['its parent id is 0', shellUnder(true, 0)],
      [
        'a process of the system that is not the first has it',
        shellUnder(true, madeUpPid(900), { pid: madeUpPid(900), parent: 1, name: 'systemd' }),
      ],
    ])(
      'takes nothing from a command with no harness above it: %s',
      async (_how, table) => {
        listing.answers = [table];
        const before = actedAt();

        const read = await (await cli())('conversation', '--as', 'sol');
        const looked = await (await cli())('pending', '--as', 'sol');

        expect(read.code, read.out).toBe(7);
        expect(read.err).toContain('has ended');
        expect(looked.code, looked.err).toBe(0);
        expect(notedHarness('sol')).toBe(gone);
        expect(actedAt()).toBe(before);
      },
      120_000,
    );

    it('keeps the words of such a command, marked as not checked, and starts no session', async () => {
      listing.answers = [shellUnder(false, ENDED)];
      const before = actedAt();

      const said = await (await cli())('say', 'News.', '--as', 'sol');

      expect(said.code, said.err).toBe(0);
      const marks = agentRow((db) =>
        db.prepare(`SELECT unverified FROM conversation_messages WHERE author = 'assistant'`).all(),
      );
      expect(marks).toEqual([{ unverified: 2 }]);
      expect(notedHarness('sol')).toBe(gone);
      expect(actedAt()).toBe(before);
    }, 120_000);

    // Windows keeps the dead parent's id (D-46af8a): the command is shown to be the ended session's.
    it('refuses even words from a shell that names the ended harness as its parent', async () => {
      listing.answers = [shellUnder(false, gone)];

      const said = await (await cli())('say', 'News.', '--as', 'sol');

      expect(said.code, said.out).toBe(7);
      expect(said.err).toContain('has ended');
      expect(notedHarness('sol')).toBe(gone);
    }, 120_000);

    // What an ended session left running does nothing under its name, the assistant's or a worker's.
    it.each(['sol', 'quill'])(
      'does none of the acts of %s for a command with no harness above it',
      async (name) => {
        noteSession(name, gone);
        listing.answers = [shellUnder(false, ENDED)];
        const otea = await cli();

        for (const act of [
          ['claim', 'TASKS-1'],
          ['next', '--claim', '--collection', 'tasks'],
          ['handoff', 'TASKS-1', '--note', 'Done'],
          ['move', 'TASKS-1', 'done'],
          ['release', 'TASKS-1'],
          ['drop', 'TASKS-1', '--reason', 'No'],
          ['attach', 'TASKS-1', 'proof.txt'],
          ['detach', 'TASKS-1', '1'],
          ['heartbeat', 'TASKS-1'],
          ['wait', '--turn', 'human', '--timeout', '1s'],
          ['escalate', 'TASKS-1', 'Help.'],
        ]) {
          const ran = await otea(...act, '--as', name);
          expect({ act: act[0], code: ran.code }).toEqual({ act: act[0], code: 7 });
          expect(ran.err).toContain('has ended');
        }
        expect(agentRow((db) => findItem(db, 'TASKS-1')?.lease)).toBeFalsy();
        expect(notedHarness(name)).toBe(gone);
      },
      120_000,
    );

    // Everything the project holds, table by table.
    const contents = () =>
      agentRow((db) =>
        (
          db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
            name: string;
          }[]
        ).map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
      );

    // Every command listed as one that only reads is run, so one added to the list is run too:
    // none of them gives the conversation or writes a thing. (`mcp` starts a server, whose calls are
    // each checked.)
    it.each(['sol', 'quill'])(
      'answers what %s only reads, with nothing of the conversation and nothing written',
      async (name) => {
        noteSession(name, gone);
        listing.answers = [shellUnder(false, ENDED)];
        personSays();
        const otea = await cli();
        const { READS } = await import('./session-guard.ts');
        // What a command needs to be asked for; the others take nothing.
        const args: Record<string, string[]> = {
          show: ['TASKS-1'],
          board: ['tasks'],
          brief: ['TASKS-1'],
          prompt: ['--role', 'assistant'],
          search: ['First'],
          check: ['--gate', 'push'],
        };
        // Each answers: exit 0, but `serve status`, which says with 11 that no server runs.
        const exits: Record<string, number> = { 'serve status': 11 };
        const before = contents();

        for (const read of READS) {
          if (read === 'mcp') continue;
          const ran = await otea(...read.split(' '), ...(args[read] ?? []), '--as', name);
          expect({ read, code: ran.code, err: ran.err }).toMatchObject({
            read,
            code: exits[read] ?? 0,
          });
          expect(ran.out + ran.err, read).not.toContain(WORDS);
        }

        expect(contents()).toEqual(before);
      },
      120_000,
    );

    it.each([
      ['a command with no harness above it', () => shellUnder(false, ENDED)],
      ['a shell that names the ended harness', () => shellUnder(false, gone)],
      ['processes that cannot be read', () => unreadable],
    ])(
      'gives a search of %s the items and none of the conversation',
      async (_what, table) => {
        personSays();
        listing.answers = [table()];

        const found = await (await cli())('search', 'First', '--as', 'sol');

        expect(found.code, found.err).toBe(0);
        expect(found.out).toContain('TASKS-1');
        expect(found.out).not.toContain(WORDS);
      },
      120_000,
    );

    // A live harness above the command: the next session of the name, which takes its work at once.
    const process_ = (pid: number, parent: number, name: string) => ({ pid, parent, name });
    it('takes no work for a script the ended session left running, and says the way back', async () => {
      noteSession('quill', gone);
      listing.answers = [shellUnder(true, ABOVE, process_(ABOVE, gone, 'node.exe'))];
      const worker = await cli({ OTEA_AGENT: 'quill' });

      const next = await worker('next', '--claim', '--collection', 'tasks');

      expect(next.code, next.out).toBe(7);
      expect(next.err).toContain('Open a new session or terminal');
      expect(agentRow((db) => findItem(db, 'TASKS-1')?.lease)).toBeFalsy();
      expect(notedHarness('quill')).toBe(gone);
    }, 120_000);

    // The ended session started a harness Otea knows, which still runs: a session of its own.
    it('lets a known harness the ended one started take the work', async () => {
      noteSession('quill', gone);
      listing.answers = [shellUnder(true, ABOVE, process_(ABOVE, gone, 'claude.exe'))];
      const worker = await cli({ OTEA_AGENT: 'quill' });

      const next = await worker('next', '--claim', '--collection', 'tasks');

      expect(next.code, next.err).toBe(0);
      expect(agentRow((db) => findItem(db, 'TASKS-1')?.lease?.holder)).toBe('quill');
    }, 120_000);

    it('takes the role for an agent that is process 1', async () => {
      listing.answers = [shellUnder(false, 1, process_(1, 0, 'claude'))];

      const declared = await (await cli())('profile', '--role', 'assistant', '--as', 'sol');

      expect(declared.code, declared.err).toBe(0);
      expect(notedHarness('sol')).toBe(1);
    }, 120_000);

    it('says why the processes were not read', async () => {
      listing.answers = [slow, slow];

      const read = await (await cli())('conversation', '--as', 'sol');

      expect(read.code, read.out).toBe(7);
      expect(read.err).toContain('has ended');
      expect(read.err).toContain('OTEA_SESSION_READ_MS');
    }, 120_000);

    // Connected directly, the program Otea holds is the assistant: what it runs is judged as its
    // own, also where the session that started Otea's server has ended.
    it.each(['claude.exe', 'acp-agent.exe'])(
      'lets what an assistant Otea holds (%s) runs speak, search and take work',
      async (program) => {
        const pid = liveProcess();
        const project = openProject(repo.dir);
        try {
          withMachine(process.env, (machine) =>
            recordDirectChoice(
              machine,
              { identity: project.identity, dataDir: project.dataDir },
              { harness: 'claude', command: null, permission: null, on: true },
            ),
          );
          beatProcess(project.db, process.pid);
          changeLink(project.db, {
            mode: 'direct',
            harness: 'claude',
            state: 'ready',
            server: process.pid,
            program: { pid, started: null },
          });
          holdPost(project.db);
          noteHeldProgram(project.db, 'sol', { pid, started: undefined, resumed: false });
        } finally {
          project.db.close();
        }
        noteSession('quill', gone);
        personSays();
        listing.answers = [
          shellUnder(
            true,
            pid,
            process_(pid, madeUpPid(7000), program),
            process_(madeUpPid(7000), gone, 'node.exe'),
          ),
        ];
        const otea = await cli();

        const read = await otea('conversation', '--as', 'sol');
        const said = await otea('say', 'News.', '--as', 'sol');
        const found = await otea('search', 'First', '--as', 'sol');
        const next = await otea('next', '--claim', '--collection', 'tasks', '--as', 'quill');

        expect(read.code, read.err).toBe(0);
        expect(said.code, said.err).toBe(0);
        expect(found.out).toContain(WORDS);
        expect(next.code, next.err).toBe(0);
        expect(agentRow((db) => findItem(db, 'TASKS-1')?.lease?.holder)).toBe('quill');
      },
      120_000,
    );

    it.each([
      ['an agent that is the entry point of a container', 1, [process_(1, 0, 'claude')]],
      ['a new session under a harness Otea knows', ABOVE, [process_(ABOVE, ENDED, 'claude.exe')]],
      ['a harness Otea does not know by name', ABOVE, [process_(ABOVE, ENDED, 'my-agent.exe')]],
      [
        'a subagent of a live harness, shells between',
        SHELL,
        [process_(SHELL, ABOVE, 'bash.exe'), process_(ABOVE, 1, 'claude.exe')],
      ],
      [
        'the person in a Windows terminal',
        ABOVE,
        [process_(ABOVE, SHELL, 'powershell.exe'), process_(SHELL, ENDED, 'WindowsTerminal.exe')],
      ],
      [
        'the person in a macOS terminal',
        ABOVE,
        [
          process_(ABOVE, SHELL, 'login'),
          process_(SHELL, 1, 'Terminal'),
          process_(1, 0, 'launchd'),
        ],
      ],
    ])(
      'lets %s take the work at once',
      async (_who, parent, rows) => {
        noteSession('quill', gone);
        listing.answers = [shellUnder(false, parent, ...rows)];

        const next = await (await cli())(
          'next',
          '--claim',
          '--collection',
          'tasks',
          '--as',
          'quill',
        );

        expect(next.code, next.err).toBe(0);
        expect(agentRow((db) => findItem(db, 'TASKS-1')?.lease?.holder)).toBe('quill');
        expect(notedHarness('quill')).not.toBe(gone);
      },
      120_000,
    );

    it.each([
      ['a harness Otea knows by name', 'claude.exe'],
      ['a program Otea does not know by name', 'my-agent.exe'],
      ['a terminal', 'WindowsTerminal.exe'],
    ])(
      'takes a command under %s, whose own parent has ended, for a new session',
      async (_what, name) => {
        listing.answers = [shellUnder(false, ABOVE, { pid: ABOVE, parent: ENDED, name })];

        const read = await (await cli())('conversation', '--as', 'sol');

        expect(read.code, read.err).toBe(0);
        expect(notedHarness('sol')).not.toBe(gone);
      },
      120_000,
    );
  });

  // The harness can be killed while a command of its own is still being checked. What that command
  // left behind is no new session: the ended harness stays noted and the desk reads «offline».
  describe('a session that ends while a command of it is being checked', () => {
    const killedWhileListing =
      (table: (pid: number) => (started: number) => ProcessTable) => async () => {
        const child = liveProcess();
        noteSession('sol', child);
        const harness = running.at(-1) as ReturnType<typeof spawn>;
        listing.answers = [
          async (started) => {
            if (harness.exitCode === null && harness.signalCode === null) {
              harness.kill();
              await once(harness, 'exit');
            }
            return table(child)(started);
          },
        ];
        return child;
      };
    const state = () => agentRow((db) => assistantStatus(db)?.state);

    // Windows: the shell that goes on names a shell that ended with the harness, so the table taken
    // after the kill reaches no harness and vouches for no parent.
    const orphaned = () => (started: number) => ({
      rows: [
        { pid: started, parent: ENDED, name: 'cmd' },
        { pid: process.pid, parent: started, name: 'node' },
      ],
      complete: false,
    });

    it.each(['conversation', 'pending'])(
      'keeps it ended after %s, from a table taken once it was gone',
      async (command) => {
        const child = await killedWhileListing(orphaned)();

        await (await cli())(command, '--as', 'sol');

        expect(notedHarness('sol')).toBe(child);
        expect(state()).toBe('offline');
      },
      120_000,
    );

    it('keeps it ended after a command whose table was taken while it ran', async () => {
      const child = await killedWhileListing((pid) => underHarness(pid))();

      await (await cli())('conversation', '--as', 'sol');

      expect(notedHarness('sol')).toBe(child);
      expect(state()).toBe('offline');
    }, 120_000);

    it.each([
      ['say', 'News.'],
      ['advise', 'TASKS-1', 'Look at it.'],
    ])(
      'takes the words of %s, marked as not checked, and keeps it ended',
      async (...command) => {
        const worker = await cli({ OTEA_AGENT: 'quill' });
        expect((await worker('claim', 'TASKS-1')).code).toBe(0);
        expect((await worker('handoff', 'TASKS-1', '--note', 'Done')).code).toBe(0);
        const child = await killedWhileListing(orphaned)();

        const said = await (await cli())(...command, '--as', 'sol');

        expect(said.code, said.err).toBe(0);
        const marked = agentRow((db) =>
          command[0] === 'say'
            ? db
                .prepare(`SELECT unverified FROM conversation_messages WHERE author = 'assistant'`)
                .all()
                .map((row) => (row as { unverified: number }).unverified === 2)
            : advicesAfterHandoff(selectEvents(db, 'TASKS-1')).map((each) => !each.verified),
        );
        expect(marked).toEqual([true]);
        expect(notedHarness('sol')).toBe(child);
        expect(state()).toBe('offline');
      },
      120_000,
    );

    it('gives the role to no declaration with no harness above it', async () => {
      const child = await killedWhileListing(orphaned)();

      const declared = await (await cli())('profile', '--role', 'assistant', '--as', 'sol');

      expect(declared.code, declared.out).toBe(7);
      expect(declared.err).toContain('cannot be tied to a live session');
      expect(notedHarness('sol')).toBe(child);
    }, 120_000);
  });

  // The noted harness's id is another program's now: it started at another time than the one noted.
  describe('once the id of the noted harness is another program’s', () => {
    const NOTED_AT = Date.UTC(2026, 0, 1);
    const LATER = NOTED_AT + 60 * 60_000;
    const state = () => agentRow((db) => assistantStatus(db)?.state);
    const reused = (pid: number): ProcessRow => ({ pid, parent: 1, name: 'node', started: LATER });
    // A shell the session left running: the one it names as its parent ended with the harness.
    const leftRunning = (pid: number) => (started: number) => ({
      rows: [
        reused(pid),
        { pid: started, parent: ENDED, name: 'cmd' },
        { pid: process.pid, parent: started, name: 'node' },
      ],
      complete: false,
    });
    const startsKnown = (pid: number) =>
      useStartProbe((asked) => (asked === pid ? LATER : undefined));

    // A wait of the assistant's under a harness at `child` which, by the time it looks, is another
    // program's. `asked`: run when the wait reads the start of that id.
    const waitSeesItEnd = async (child: number, asked?: () => void) => {
      const ended = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true });
      await once(ended, 'exit');
      const between = ended.pid as number;
      const { STARTED_BY } = await import('./started-by.ts');
      agentRow((db) =>
        db.prepare("UPDATE agents SET listening_harness = NULL WHERE name = 'sol'").run(),
      );
      // The wait ran under the harness, a shell between them, and that shell has ended.
      listing.watch = async () => ({
        rows: [
          { pid: child, parent: 1, name: 'claude', started: NOTED_AT },
          { pid: between, parent: child, name: 'bash' },
          { pid: STARTED_BY, parent: between, name: 'bash' },
          { pid: process.pid, parent: STARTED_BY, name: 'node' },
        ],
        complete: true,
      });
      vi.stubEnv('OTEA_OWNER_CHECK_MS', '500');
      startsKnown(child);
      const otea = await cli();
      // The commands read through the module loaded with them, not the one imported above.
      const starts = await import('../app/process-start.ts');
      const probe = (pid: number) => {
        if (pid !== child) return undefined;
        asked?.();
        return LATER;
      };
      starts.useStartProbe(asked && probe);

      const waited = await otea('wait', '--assistant', '--as', 'sol', '--timeout', '30s');
      starts.useStartProbe();

      expect(waited.err).toContain('the session that started it ended');
    };

    it('marks only the sessions it judged, not one noted while it checked', async () => {
      const child = liveProcess();
      let noted = false;

      await waitSeesItEnd(child, () => {
        if (noted) return;
        noted = true;
        noteSession('quill', child);
      });

      expect(noted).toBe(true);
      expect(state()).toBe('offline');
      const quill = agentRow((db) =>
        db.prepare("SELECT listening_harness_started AS at FROM agents WHERE name = 'quill'").get(),
      );
      expect(quill).toEqual({ at: null });
    }, 120_000);

    it('keeps it gone once the wait that ran under it saw it end', async () => {
      const child = liveProcess();
      await waitSeesItEnd(child);
      // Also for a look that cannot read when the process under the id started.
      useStartProbe(() => undefined);
      expect(state()).toBe('offline');
      // And for what the session left running.
      listing.answers = [leftRunning(child)];
      const read = await (await cli())('conversation', '--as', 'sol');
      expect(read.code, read.out).toBe(7);
      expect(state()).toBe('offline');
    }, 120_000);

    it('reads it gone when the start known disagrees, however fresh its beat', () => {
      const child = liveProcess();
      noteStarted('sol', child, NOTED_AT);
      agentRow((db) => beatProcess(db, child));
      startsKnown(child);
      // Read once by this process: a look asks the system nothing.
      processStart(child);

      expect(state()).toBe('offline');
    });

    it('lets a session whose shell came from outside take the name over', async () => {
      const child = liveProcess();
      noteStarted('sol', child, NOTED_AT);
      startsKnown(child);
      // `docker exec`: the shell has no parent that can be seen (0), so no harness is above it.
      listing.answers = [
        (started) => ({
          rows: [
            reused(child),
            { pid: started, parent: 0, name: 'sh' },
            { pid: process.pid, parent: started, name: 'node' },
          ],
          complete: true,
        }),
      ];

      const read = await (await cli())('conversation', '--as', 'sol');

      expect(read.code, read.err).toBe(0);
      expect(notedHarness('sol')).not.toBe(child);
    }, 120_000);
  });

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
    // it is no sign of the session's life.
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
  // takes the place of a verified one (docs/internal/invariants/review-decision.md).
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
