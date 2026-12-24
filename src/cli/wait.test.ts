import { spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createItem } from '../app/items.ts';
import { approveItem, sendBackItem } from '../app/next.ts';
import { listAgents, processAlive, sessionEnded } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { cambios, errores, step, tareasDeRepo } from '../core/board/testing.ts';
import { selectProcessBeats, updateItemState } from '../store/queries.ts';
import { listProcesses, ownerChain, type ProcessRow } from './owner.ts';
import {
  type Cli,
  declareProfiles,
  endTree,
  presetCollection,
  seedOnce,
  spawnCli,
  startCli,
  type TempRepo,
  until,
} from './testing.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

// Ends a process the test started, only while it is still that one: it may be gone or ending by itself,
// and its id may be another program's by now.
const stop = (pid: number, notedAt: number): void =>
  endTree(pid, basename(process.execPath), notedAt);

// Whether no process holds the folder any more: it can be renamed, and is put back.
function released(dir: string): boolean {
  try {
    renameSync(dir, `${dir}-released`);
    renameSync(`${dir}-released`, dir);
    return true;
  } catch {
    return false;
  }
}
const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';

const USAGE =
  'Usage: otea wait [<id>] [--turn <agent|human>] [--collection <collection>] [--unclaimed] [--assistant] [--timeout <duration>]';

describe('wait', () => {
  let repo: TempRepo;
  let otea: Cli;

  const settled = async (running: { done: Promise<number> }) =>
    Promise.race([running.done.then(() => true), delay(400).then(() => false)]);

  // Seeded once and copied for each test: seeding through the CLI before every one of them cost a
  // loaded Windows runner up to 30s, past the hook's budget.
  const seeded = seedOnce(async (cli, dir) => {
    declareProfiles(dir, 'claude', 'claude-a', 'claude-b', 'codex', 'gemini', 'quill');
    presetCollection(dir, 'tasks');
    presetCollection(dir, 'bugs');
    await cli('create', '--collection', 'tasks', '--title', 'First', '--description', 'D');
    await cli('create', '--collection', 'tasks', '--title', 'Second', '--description', 'D');
  });

  beforeEach(() => {
    ({ repo, otea } = seeded.fresh());
  });

  afterEach(() => repo.remove());

  it('returns at once the item waiting longest on the turn, as a list row', async () => {
    await otea('move', 'TASKS-1', 'todo__review');

    const { code, out } = await otea('wait', '--turn', 'agent');

    expect(code).toBe(0);
    expect(out).toBe(
      'TASKS-2  Hacerlo  agent  Second\nThen keep going: otea next --as claude; when it has nothing, otea wait --turn agent --unclaimed --as claude in the background if you can.\n',
    );
  });

  it('prints the item like an entry of list --json with --json', async () => {
    const { code, out } = await otea('wait', '--turn', 'agent', '--json');
    const listed = JSON.parse((await otea('list', '--json')).out);

    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual(listed[0]);
  });

  it('blocks until another process moves an item into the turn', async () => {
    const waiting = startCli(repo.dir, 'wait', '--turn', 'human', '--collection', 'tasks');
    expect(await settled(waiting)).toBe(false);

    // Only the move that reaches the turn needs another process; each one boots Node.
    await spawnCli(repo.dir, 'move', 'TASKS-2', 'todo__review');

    expect(await waiting.done).toBe(0);
    expect(waiting.out()).toBe('TASKS-2  Hacerlo (en revisión)  human  Second\n');
  });

  it('counts the waiting agent as listening from the start of its wait', async () => {
    const waiting = startCli(repo.dir, 'wait', '--turn', 'human', '--as', 'quill');
    expect(await settled(waiting)).toBe(false);

    const project = openProject(repo.dir);
    try {
      const quill = listAgents(project.db).find(({ name }) => name === 'quill');
      expect(quill).toMatchObject({ listening: true, live: true, waiting: true });
    } finally {
      project.db.close();
      await waiting.stop();
    }
  });

  it('stops counting the agent as waiting once its wait found an item', async () => {
    const { code } = await otea('wait', '--turn', 'agent', '--as', 'quill');
    expect(code).toBe(0);

    const project = openProject(repo.dir);
    try {
      const quill = listAgents(project.db).find(({ name }) => name === 'quill');
      expect(quill).toMatchObject({ listening: true, waiting: false });
      // P3C-R3-12: it said it ended, so a process given its id later is never taken for it. (The
      // command ran in this process.)
      expect(selectProcessBeats(project.db).has(process.pid)).toBe(false);
    } finally {
      project.db.close();
    }
  });

  it('wakes an agent only for an item next would offer it, not one just offered to another', async () => {
    await otea('next', '--as', 'codex');

    const { code, out } = await otea('wait', '--turn', 'agent', '--unclaimed', '--as', 'gemini');

    expect(code).toBe(0);
    expect(out.split('\n')[0]).toBe('TASKS-2  Hacerlo  agent  Second');
  });

  it('keeps waiting while the only matches are in another collection', async () => {
    const waiting = startCli(repo.dir, 'wait', '--turn', 'agent', '--collection', 'bugs');
    expect(await settled(waiting)).toBe(false);

    await otea('create', '--collection', 'bugs', '--title', 'Crash', '--description', 'D');

    expect(await waiting.done).toBe(0);
    expect(waiting.out()).toMatch(/^BUGS-1 {2}Hacerlo/);
  });

  it('keeps waiting while the person publishes a board, and wakes for an item on it', async () => {
    const waiting = startCli(repo.dir, 'wait', '--turn', 'human');
    expect(await settled(waiting)).toBe(false);

    // Studio publishes from the server's own process; the wait only sees the new board's rows.
    const project = openProject(repo.dir);
    try {
      publishAs(project, errores(), 'berr');
    } finally {
      project.db.close();
    }
    expect(await settled(waiting)).toBe(false);
    await otea('create', '--collection', 'Errores', '--title', 'Faro', '--field', 'Pasos=abrir');

    expect(await waiting.done).toBe(0);
    expect(waiting.err()).toBe('');
    expect(waiting.out()).toBe('BUG-1  Triar  human  Faro\n');
  });

  describe('--unclaimed', () => {
    it('skips items another agent holds', async () => {
      await otea('claim', 'TASKS-1', '--as', 'codex');

      expect((await otea('wait', '--turn', 'agent', '--unclaimed')).out).toMatch(/^TASKS-2 /);
      expect((await otea('wait', '--turn', 'agent')).out).toMatch(/^TASKS-1 /);
      expect((await otea('wait', '--turn', 'agent', '--unclaimed', '--as', 'codex')).out).toMatch(
        /^TASKS-1 /,
      );
    });

    // P1-F4: without --unclaimed a wait wakes for any item on the turn, as documented, so a held one
    // came back at once and read as a wait that does not wait. It now says why, and what to run.
    it('says an item another agent holds woke a plain wait, and how to wait for work it can take', async () => {
      await otea('claim', 'TASKS-1', '--as', 'codex');

      const { out } = await otea('wait', '--turn', 'agent');

      expect(out).toMatch(/^TASKS-1 /);
      expect(out).toContain('TASKS-1 is held by codex until ');
      expect(out).toContain(
        'this wait wakes for held items too; to wait only for work you can take: otea wait --turn agent --unclaimed --as claude',
      );
      const taken = await otea('wait', '--turn', 'agent', '--unclaimed');
      expect(taken.out).toMatch(/^TASKS-2 /);
      expect(taken.out).not.toContain('is held by');
    });

    it('returns an item once the lease on it expires, though nothing is written', async () => {
      // The clock stands still until the test moves it past the lease; timers stay real, so the
      // wait polls as it does. On the wall clock a loaded machine took longer than the lease from
      // the claim to the first check, and the wait had returned before the test saw it waiting.
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        await otea('claim', 'TASKS-2', '--as', 'codex');
        await otea('claim', 'TASKS-1', '--as', 'codex', '--ttl', '1s');
        const waiting = startCli(repo.dir, 'wait', '--turn', 'agent', '--unclaimed', '--as', 'x');
        expect(await settled(waiting)).toBe(false);

        vi.setSystemTime(Date.now() + 1500);

        expect(await waiting.done).toBe(0);
        expect(waiting.out()).toMatch(/^TASKS-1 {2}Hacerlo {2}agent {2}First\nThen keep going: /);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // P4-R2-1: an agent whose own question waits for the person still hears the rest of its work.
  describe('while its own question waits for the person', () => {
    const sendBack = (id: string) => {
      const project = openProject(repo.dir);
      try {
        sendBackItem(project, {
          id,
          actor: { kind: 'human', name: 'human' },
          channel: 'ui',
          reason: 'Más corto',
        });
      } finally {
        project.db.close();
      }
    };
    const waitForWork = () =>
      otea('wait', '--turn', 'agent', '--unclaimed', '--as', 'claude', '--timeout', '5s');

    it('wakes for a send-back of an item it handed off', async () => {
      await otea('claim', 'TASKS-1');
      await otea('handoff', 'TASKS-1');
      await otea('claim', 'TASKS-2');
      await otea('ask', 'TASKS-2', '¿Azul o verde?');
      sendBack('TASKS-1');

      const { code, out } = await waitForWork();

      expect(code).toBe(0);
      expect(out).toMatch(/^TASKS-1 {2}Hacerlo {2}agent {2}First\n/);
    });

    it('wakes for a send-back of its work that came before it asked', async () => {
      await otea('claim', 'TASKS-1');
      await otea('handoff', 'TASKS-1');
      sendBack('TASKS-1');
      await otea('claim', 'TASKS-2');
      await otea('ask', 'TASKS-2', '¿Azul o verde?');

      const { code, out } = await waitForWork();

      expect(code).toBe(0);
      expect(out).toMatch(/^TASKS-1 /);
    });

    it('wakes for work that arrives after it asked, not for the item it asked about', async () => {
      await otea('claim', 'TASKS-2');
      await otea('ask', 'TASKS-2', '¿Azul o verde?');
      await otea('create', '--collection', 'tasks', '--title', 'Third', '--description', 'D');

      const { code, out } = await waitForWork();

      expect(code).toBe(0);
      expect(out).toMatch(/^TASKS-3 /);
    });

    it('does not wake for its sent-back item while it asks the person about it', async () => {
      await otea('claim', 'TASKS-1');
      await otea('handoff', 'TASKS-1');
      sendBack('TASKS-1');
      await otea('claim', 'TASKS-1');
      await otea('ask', 'TASKS-1', '¿Cuánto más corto?');

      const { code, err } = await otea('wait', '--turn', 'agent', '--timeout', '1s');

      expect(code).toBe(13);
      expect(err).toContain('your question on TASKS-1');
    });
  });

  // P2S-6, P3C-15, P6-R2-9: what the person does on the desk reaches a waiting agent, with the
  // action it now has to take.
  describe('after the person acts on the desk', () => {
    // A Cambio divides into Tareas de repo; a Tarea ends with Integrar, which an agent does.
    const repoBoards = (land: boolean) => {
      const project = openProject(repo.dir);
      try {
        const tasks = tareasDeRepo();
        if (land) tasks.steps.push(step('sland', 'Integrar', { reviewer: 'none' }));
        publishAs(project, tasks, 'brt');
        publishAs(project, cambios(), 'bcam');
        const parent = createItem(project, {
          collection: 'Cambios',
          title: 'Nube',
          fields: { fwhat: 'x' },
          actor: { kind: 'human', name: 'human' },
        });
        const task = createItem(project, {
          collection: 'Tareas de repo',
          title: 'API',
          fields: { frepo: 'api', fbranch: 'feat/x' },
          parent: parent.id,
          actor: { kind: 'human', name: 'human' },
        });
        return { parent: parent.id, task: task.id };
      } finally {
        project.db.close();
      }
    };
    const inState = (id: string, state: string) => {
      const project = openProject(repo.dir);
      try {
        updateItemState(project.db, id, state, new Date().toISOString());
      } finally {
        project.db.close();
      }
    };

    it('wakes when an approval hands the item on to a step an agent does', async () => {
      const { task } = repoBoards(true);
      inState(task, 'simpl__review');
      const args = ['--turn', 'agent', '--unclaimed', '--collection', 'Tareas de repo'];
      const waiting = startCli(repo.dir, 'wait', ...args, '--as', 'claude');
      expect(await settled(waiting)).toBe(false);

      const project = openProject(repo.dir);
      try {
        approveItem(project, { id: task, actor: { kind: 'human', name: 'human' }, channel: 'ui' });
      } finally {
        project.db.close();
      }

      expect(await waiting.done).toBe(0);
      expect(waiting.out()).toMatch(new RegExp(`^${task} {2}Integrar {2}agent {2}API\\n`));
    });

    it('names the merges to make first when it wakes for a parent that waits for them', async () => {
      const { parent, task } = repoBoards(false);
      inState(task, 'done');
      inState(parent, 'sexec');

      const { code, out } = await otea(
        'wait',
        '--turn',
        'agent',
        '--unclaimed',
        '--collection',
        'Cambios',
        '--as',
        'claude',
      );

      expect(code).toBe(0);
      expect(out).toContain(
        [
          `Merge first: ${parent} waits for its parts to be merged.`,
          '',
          'Waiting to be merged',
          `  ${task} (feat/x) is Done: merge its PR, then otea merged ${task} --pr <url>.`,
        ].join('\n'),
      );
    });
  });

  // P3C-R2-4: an item the person wants for later no longer wakes the agent's wait at once.
  it('leaves out an item the agent set aside with release --later, until it takes it up again', async () => {
    await otea('claim', 'TASKS-2', '--as', 'codex');
    await otea('claim', 'TASKS-1');
    const released = await otea('release', 'TASKS-1', '--later', '--quote', 'leave it for later');
    expect(released.code).toBe(0);
    expect(released.out).toContain('Set TASKS-1 aside');

    const waited = await otea('wait', '--turn', 'agent', '--unclaimed', '--timeout', '1s');
    expect(waited.code).toBe(13);
    const next = await otea('next');
    expect(next.out).toContain('Nothing to do');
    expect(next.out).toContain(
      'You set aside TASKS-1 for later: otea claim TASKS-1 takes it up again.',
    );
    // It is the person's wish, so another agent leaves it too (P7-R3-6), and is told who set it aside.
    const other = ['wait', '--turn', 'agent', '--unclaimed', '--as', 'gemini', '--timeout', '1s'];
    expect((await otea(...other)).code).toBe(13);
    expect((await otea('next', '--as', 'gemini')).out).toContain(
      'claude set aside TASKS-1 for later: otea claim TASKS-1 takes it up again.',
    );

    await otea('claim', 'TASKS-1');
    await otea('release', 'TASKS-1');
    expect((await otea('wait', '--turn', 'agent', '--unclaimed')).out).toMatch(/^TASKS-1 /);
  });

  it('fails with timeout (exit 13) when nothing reaches the turn in time', async () => {
    const started = Date.now();
    const { code, out, err } = await otea('wait', '--turn', 'human', '--timeout', '1s', '--json');

    expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
    expect(code).toBe(13);
    expect(out).toBe('');
    expect(JSON.parse(err).error).toEqual({
      code: 'timeout',
      message: 'No item reached the human turn within 1s',
    });
  });

  it('stops waiting once the process that started it is gone, so its agent no longer reads as listening', async () => {
    // A parent that starts the wait in the background and stays, as a harness session would, until
    // the test ends it. Detached: on Windows a child that is not dies with its parent anyway. The
    // parent and the wait's own limit are both well past the time the test gives the wait to start,
    // so neither is what ends it.
    const starter = [
      "const c = require('node:child_process').spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: 'ignore', windowsHide: true });",
      'c.unref();',
      'console.log(c.pid);',
      'setTimeout(() => {}, 180_000);',
    ].join(' ');
    const parent = spawn(
      process.execPath,
      [
        '-e',
        starter,
        '--disable-warning=ExperimentalWarning',
        MAIN,
        'wait',
        '--turn',
        'human',
        '--collection',
        'tasks',
        '--timeout',
        '3m',
      ],
      {
        cwd: repo.dir,
        env: { ...process.env, OTEA_AGENT: 'claude' },
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    const pid = await new Promise<number>((resolve) =>
      parent.stdout
        .setEncoding('utf8')
        .once('data', (line: string) => resolve(Number(line.trim()))),
    );
    const notedAt = Date.now();
    const listening = () => {
      const project = openProject(repo.dir);
      try {
        return listAgents(project.db).some(({ name, listening }) => name === 'claude' && listening);
      } finally {
        project.db.close();
      }
    };
    try {
      // The wait has started, heard as listening, while its parent still runs: it loads from source,
      // which on a loaded runner took more than 15 s.
      await until(listening, 60_000);
      parent.kill();
      await until(() => !processAlive(pid), 15_000);
      // At once, not a listening window later.
      expect(listening()).toBe(false);
      // P3C-R3-11: its session reads as ended, so an answer is not claimed for it, and another
      // agent's claim takes over what it held.
      const project = openProject(repo.dir);
      try {
        expect(sessionEnded(project.db, 'claude')).toBe(true);
      } finally {
        project.db.close();
      }
    } finally {
      parent.kill();
      stop(pid, notedAt);
      // Windows holds the folder of processes that just ended a moment longer, under load longer
      // than the cleanup retries: wait until it lets go.
      await until(() => released(repo.dir), 20_000);
    }
  }, 150_000);

  // Claude Code on Windows: its session runs Git's bash, which forks a copy that becomes the npm sh
  // shim and ends at once, and the shim stays as node's stub. The session ending leaves bash and
  // the shim running: only MSYS still links the shim to the bash, and the bash to the session.
  it.runIf(process.platform === 'win32' && existsSync(GIT_BASH))(
    'stops waiting once the session that ran it through Git Bash and the npm shim is gone',
    async () => {
      const slash = (path: string) => path.replaceAll('\\', '/');
      const shim = join(repo.dir, 'otea-shim');
      // The shim notes its Windows id, which stays as node's stub.
      const shimPid = join(repo.dir, 'shim-pid');
      writeFileSync(
        shim,
        `#!/bin/sh\ncat /proc/$$/winpid > "${slash(shimPid)}"\nexec "${slash(process.execPath)}" --disable-warning=ExperimentalWarning "${slash(MAIN)}" "$@"\n`,
      );
      const done = join(repo.dir, 'wait-ended');
      // Only the subshell that runs the wait stands in the project folder, so none holds it after.
      const command = `(cd "${slash(repo.dir)}" && "${slash(shim)}" wait --turn human --collection tasks --timeout 2m); echo $? > "${slash(done)}"`;
      // The session: it starts bash and stays until the test ends it. Detached, bash outlives it,
      // as it outlives a Claude Code session.
      const starter = [
        "const c = require('node:child_process').spawn(process.argv[1], ['-c', process.argv[2]], { detached: true, stdio: 'ignore', windowsHide: true });",
        'c.unref();',
        "console.log('up');",
        'setTimeout(() => {}, 120_000);',
      ].join(' ');
      const session = spawn(process.execPath, ['-e', starter, GIT_BASH, command], {
        cwd: tmpdir(),
        env: { ...process.env, OTEA_AGENT: 'claude' },
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      await new Promise((resolve) => session.stdout.once('data', resolve));
      const listening = () => {
        const project = openProject(repo.dir);
        try {
          return listAgents(project.db).some(
            ({ name, listening }) => name === 'claude' && listening,
          );
        } finally {
          project.db.close();
        }
      };
      let wait: ProcessRow | undefined;
      try {
        await until(listening, 30_000);
        // The processes as the wait reads them: the session is above it.
        const signal = new AbortController().signal;
        const stub = Number(readFileSync(shimPid, 'utf8').trim());
        // As Windows lists them (from this process, no shell), node runs under the shim's stub.
        wait = (await listProcesses(signal, process.pid))?.rows.find(
          ({ parent }) => parent === stub,
        );
        expect(wait, 'the wait runs under the sh shim').toBeDefined();
        const table = await listProcesses(signal, stub);
        expect(table?.complete).toBe(true);
        expect(ownerChain(table?.rows ?? [], stub, true)).toContain(session.pid);
        expect(existsSync(done)).toBe(false);
        session.kill();
        await until(() => existsSync(done), 60_000);
      } finally {
        session.kill();
        if (wait) stop(wait.pid, wait.started ?? 0);
      }
    },
    150_000,
  );

  it('exits 130 without printing an item when interrupted', async () => {
    const waiting = startCli(repo.dir, 'wait', '--turn', 'human');
    expect(await settled(waiting)).toBe(false);

    expect(await waiting.stop()).toBe(130);
    expect(waiting.out()).toBe('');
    expect(waiting.err()).toBe('otea: Interrupted while waiting\n');
  });

  it.each([
    [['--turn', 'none'], '--turn must be one of agent, human'],
    [['--turn', 'robot'], '--turn must be one of agent, human'],
    [[], 'Missing --turn for "otea wait"'],
    [['--turn', 'agent', '--timeout', 'soon'], '--timeout must be a positive duration'],
    [['--turn', 'agent', '--timeout', '0'], '--timeout must be a positive duration'],
  ])('rejects %j as usage', async (argv, message) => {
    const { code, err } = await otea('wait', ...argv);

    expect(code).toBe(2);
    expect(err).toContain(message);
    expect(err).toContain(USAGE);
  });

  // P1-F6, P2-F5: a bare number is what a person types first, and it is seconds.
  it('takes --timeout as a bare number of seconds, and says it back with its unit', async () => {
    const started = Date.now();
    const { code, err } = await otea('wait', '--turn', 'human', '--timeout', '1');

    expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
    expect(code).toBe(13);
    expect(err).toContain('No item reached the human turn within 1s');
  });

  // P1-F9, P2-F5: a wait whose shell ended stops by design, and says what to do next.
  it('tells an agent whose wait ended with its shell to run it again from a shell that stays open', async () => {
    const log = join(repo.dir, 'wait-stderr.log');
    const starter = [
      "const c = require('node:child_process').spawn(process.execPath, process.argv.slice(1), { detached: true, windowsHide: true, stdio: ['ignore', 'ignore', require('node:fs').openSync(process.env.WAIT_LOG, 'a')] });",
      'c.unref();',
      'console.log(c.pid);',
      'setTimeout(() => {}, 60_000);',
    ].join(' ');
    const parent = spawn(
      process.execPath,
      [
        '-e',
        starter,
        '--disable-warning=ExperimentalWarning',
        MAIN,
        'wait',
        '--turn',
        'human',
        '--collection',
        'tasks',
        '--timeout',
        '1m',
      ],
      {
        cwd: repo.dir,
        env: { ...process.env, OTEA_AGENT: 'claude', WAIT_LOG: log },
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    const pid = await new Promise<number>((resolve) =>
      parent.stdout
        .setEncoding('utf8')
        .once('data', (line: string) => resolve(Number(line.trim()))),
    );
    const notedAt = Date.now();
    const listening = () => {
      const project = openProject(repo.dir);
      try {
        return listAgents(project.db).some(({ name, listening }) => name === 'claude' && listening);
      } finally {
        project.db.close();
      }
    };
    try {
      // The wait is heard as listening only once it has noted who started it (watchOwner reads
      // its parent first). A fixed delay is not that: on a loaded runner the wait is still starting
      // when the parent ends, and it then watches the system's own process (pid 1 on macOS and
      // Linux), which never ends, so it never stops.
      await until(listening, 30_000);
      parent.kill();
      // If it goes on waiting, say what it wrote and what runs under the two ids now: an ended
      // starter whose id another process took reads apart from a wait that was only slow.
      await until(
        () => existsSync(log) && readFileSync(log, 'utf8').includes('Stopped'),
        20_000,
      ).catch(() => {
        throw new Error(
          `the wait did not stop: it wrote ${JSON.stringify(readFileSync(log, 'utf8'))}; its starter's id ${parent.pid} answers: ${processAlive(parent.pid as number)}; its own id ${pid} answers: ${processAlive(pid)}`,
        );
      });
      const said = readFileSync(log, 'utf8');
      expect(said).toContain('Stopped waiting: the session that started it ended');
      expect(said).toContain('from a shell that stays open');
      expect(said).toContain('`&`');
    } finally {
      parent.kill();
      stop(pid, notedAt);
      await until(() => released(repo.dir), 20_000);
    }
  }, 60_000);
});
