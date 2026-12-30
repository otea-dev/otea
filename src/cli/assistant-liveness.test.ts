import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assistantStatus } from '../app/assistant.ts';
import { postPersonMessage } from '../app/conversation.ts';
import { listAgents, processAlive } from '../app/presence.ts';
import { useStartProbe as forgetStarts, processStart } from '../app/process-start.ts';
import { openProject, type Project } from '../app/project.ts';
import {
  findItem,
  forgetHarness,
  selectHarnessRows,
  selectListenerProcesses,
} from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  endTree,
  type Harness,
  oteaLine,
  presetCollection,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

// What the processes of these tests run with. The guard lets a command through as unchecked when the
// process listing takes longer than its wait (3 s; Windows' WMI answered after 20 s on a busy
// runner), and what these tests judge (a command of the ended session is no sign of life) must rest
// on the listing completing, not on the machine's speed: they get the ceiling, as startHarness does.
const SESSION_ENV = { ...process.env, OTEA_SESSION_READ_MS: '60000' };

// Ends a process the test started, if it still runs. The processes a harness leaves behind end by
// themselves once their owner is gone (an orphaned wait stops), so one that was alive a moment ago may
// be gone, be ending or have its id in another program's hands when it is killed (CI failed in the
// clean-up with «kill ESRCH», then with «kill EPERM», after the test had passed): endTree ends it only
// while it is still ours.
const notedAt = new Map<number, number>();
const noted = (printed: string): number => {
  const pid = Number(printed);
  notedAt.set(pid, Date.now());
  return pid;
};
const endProcess = (pid: number): void =>
  endTree(pid, basename(process.execPath), notedAt.get(pid) ?? 0);

// Inside a starter: runs `line` in a shell that goes on after the starter is killed. Not detached on
// Windows: such a shell has no console, and what it runs opens one in sight of whoever runs the
// tests. A child that is not detached ends there with its parent, but what that child started does
// not: the outer shell brings a hidden console, and the inner one keeps it and goes on.
//
// So on Windows the shell that goes on does not name the starter as its parent: it names the outer
// shell, gone with it. That other shape (a shell that runs on and names the ended harness) is held
// there with a listed table instead: owner.test.ts («stops once the harness above the shells ended»)
// for the wait, session-listing-fails.test.ts («a shell that names the ended harness as its parent»)
// for what the shell runs next.
const SHELL_LEFT_RUNNING = [
  "const win = process.platform === 'win32';",
  `const c = win
    ? spawn('cmd.exe', ['/d', '/s', '/c', '"cmd.exe /d /s /c "' + line + '""'], { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
    : spawn('sh', ['-c', line], { detached: true, stdio: 'ignore', windowsHide: true });`,
].join('\n');

// F2 (field study 3): the person's desk told «conectado» for minutes after the assistant's process
// was killed. These tests run the assistant as a real process, as a harness does, and end it the
// way a crash does: no goodbye, no cleanup.
describe('the assistant seen offline once its process is gone', () => {
  let repo: TempRepo;
  let otea: Cli;
  const children: ChildProcess[] = [];

  beforeAll(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir);
    const made = await otea('init', '--local', '--template', 'none');
    if (made.code !== 0) throw new Error(made.err);
    declareProfiles(repo.dir, 'sol', 'sol-worker');
    const declared = await otea('profile', '--role', 'assistant', '--as', 'sol');
    if (declared.code !== 0) throw new Error(declared.err);
  }, 60_000);

  // Each test is its own session of the assistant. A harness noted by the test before (here the
  // test's own worker, which runs on after the wait it started was killed, and which a fast
  // process table reads before the kill on Linux and macOS) is a live process a later wait that
  // wakes at once keeps as cached (it reads the table again only on a wait of five seconds or
  // more), so the next test would see it instead of its own. CI saw exactly that: «expected
  // <worker> to be <starter>».
  beforeEach(() => {
    lookAt((project) => {
      const noted = selectListenerProcesses(project.db).get('sol')?.harness ?? null;
      if (noted !== null) forgetHarness(project.db, 'sol', noted);
      // What an earlier test wrote to it is read and let go: a wait must not return at once for it
      // (a message read and not answered is owed, so it is also marked as returned enough).
      project.db
        .prepare(
          'UPDATE conversation_messages SET read_at = COALESCE(read_at, ?), owed_returns = 99',
        )
        .run(new Date().toISOString());
    });
  });

  afterEach(() => {
    for (const child of children.splice(0)) {
      child.kill();
    }
  });

  // Windows holds the folder of processes that just ended a moment longer.
  afterAll(() => removeOnceReleased(repo.dir), 30_000);

  // A real `otea wait --assistant` process, as the harness's background task runs it.
  const startWait = (): ChildProcess => {
    const child = spawn(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        MAIN,
        'wait',
        '--assistant',
        '--as',
        'sol',
        '--timeout',
        '10m',
      ],
      { cwd: repo.dir, env: SESSION_ENV, stdio: 'ignore' },
    );
    children.push(child);
    return child;
  };

  // What the desk would read now. A look that meets the database mid-write by the processes under
  // test reads nothing this time: the next one does.
  let lookFailure: unknown;
  const lookAt = <T>(read: (project: Project) => T): T | undefined => {
    try {
      const project = openProject(repo.dir);
      try {
        return read(project);
      } finally {
        project.db.close();
      }
    } catch (error) {
      lookFailure = error;
      return undefined;
    }
  };

  const stateNow = () => lookAt((project) => assistantStatus(project.db)?.state);

  const harnessNoted = () =>
    lookAt((project) => selectListenerProcesses(project.db).get('sol')?.harness);

  // What a wait for «offline» that ran out says, so the failure tells which case it was.
  const whyNotOffline = (harness: number): string => {
    const state = stateNow();
    const noted = lookAt((project) => selectListenerProcesses(project.db).get('sol'));
    forgetStarts();
    return [
      `state ${state}`,
      `noted ${JSON.stringify(noted)}`,
      `killed harness ${harness}: its id runs ${processAlive(harness)}, the process under it started ${processStart(harness)}`,
      `last look that failed: ${lookFailure}`,
    ].join('; ');
  };

  it('reads offline within seconds of its wait process being killed, long before the 30-minute hold', async () => {
    const child = startWait();
    await until(() => stateNow() === 'listening', 30_000);
    // A harness this one wait finds above it is only a candidate (G1), never trusted to say
    // «ended» alone, so this test depends on the wait process alone.
    const killedAt = Date.now();
    child.kill();
    await until(() => stateNow() === 'offline', 60_000);

    // Seconds, and not the 30 minutes of the hold: a busy machine may take many of them.
    expect(Date.now() - killedAt).toBeLessThan(60_000);
  }, 150_000);

  // The harness session is the assistant's real process: it runs `otea wait --assistant` in the
  // background, answers when it returns, and waits again. Killed between two waits, nothing of
  // Otea's runs, and it stayed «conectado» for the whole 30-minute hold.
  // A harness known by name (claude, codex...) is trusted at its first find (G1 review): `named`
  // puts «claude» in its command line, as the real one has; a process Otea does not know by name
  // (an intermediary may look like it) is the session only once two waits found it above them.
  it.each([
    { named: true, waits: 1 },
    { named: false, waits: 2 },
  ])(
    'reads offline within seconds of its harness being killed between two waits (named: $named)',
    async ({ named, waits }) => {
      // The harness is node running a script: Linux and macOS name it by its program (node, or its
      // thread), so what says it is claude is the script's name, as the real one's is.
      const starter = [
        "const { spawn } = require('node:child_process');",
        'const args = process.argv.slice(2);',
        "const run = (n) => { const c = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true }); console.log(c.pid); if (n > 1) c.on('exit', () => run(n - 1)); };",
        `run(${waits});`,
        'setTimeout(() => {}, 240_000);',
      ].join('\n');
      const dir = mkdtempSync(join(tmpdir(), 'otea-harness-'));
      const script = join(dir, named ? 'claude-code.js' : 'launcher.js');
      writeFileSync(script, starter);
      const harness = spawn(
        process.execPath,
        [
          script,
          '--disable-warning=ExperimentalWarning',
          MAIN,
          'wait',
          '--assistant',
          '--as',
          'sol',
          '--timeout',
          '10m',
        ],
        { cwd: repo.dir, env: SESSION_ENV, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      children.push(harness);
      const pids: number[] = [];
      harness.stdout.setEncoding('utf8').on('data', (text: string) => {
        for (const line of text.split('\n')) if (line.trim() !== '') pids.push(noted(line));
      });
      await until(() => pids.length >= 1, 30_000);
      const wait = pids[0] as number;
      try {
        await until(() => stateNow() === 'listening', 30_000);
        // The person writes at once, before the wait has read the processes above it: it returns and
        // its process ends, the harness lives on, answering.
        const project = openProject(repo.dir);
        try {
          postPersonMessage(project, { text: 'is the PC on?' });
        } finally {
          project.db.close();
        }
        await until(() => !processAlive(wait), 30_000);
        if (waits > 1) {
          // The second wait starts at once and returns for the same unread message.
          await until(() => pids.length >= waits, 30_000);
          await until(() => !processAlive(pids[waits - 1] as number), 30_000);
        }
        // The harness is the session now.
        await until(() => harnessNoted() === harness.pid, 30_000);
        expect(stateNow()).toBe('connected');

        const killedAt = Date.now();
        harness.kill();
        await until(() => stateNow() === 'offline', 60_000);

        // Seconds, and not the 30 minutes of the hold: a busy machine may take many of them.
        expect(Date.now() - killedAt).toBeLessThan(60_000);
      } finally {
        for (const pid of pids) endProcess(pid);
        rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
      }
    },
    120_000,
  );

  // A harness runs its commands through a shell, which on Windows outlives it: killed in the
  // middle of its wait, the wait behind the shell still ends within seconds, and the desk reads the
  // assistant offline long before the wait's own timeout.
  it('reads offline within seconds of its harness being killed in the middle of its wait, behind a shell', async () => {
    const starter = [
      "const { spawn } = require('node:child_process');",
      'const line = JSON.parse(process.argv[2]);',
      SHELL_LEFT_RUNNING,
      'console.log(c.pid);',
      'setTimeout(() => {}, 120_000);',
    ].join('\n');
    const dir = mkdtempSync(join(tmpdir(), 'otea-harness-'));
    const script = join(dir, 'claude-code.js');
    writeFileSync(script, starter);
    const line = [process.execPath, '--disable-warning=ExperimentalWarning', MAIN, 'wait']
      .map((word) => `"${word}"`)
      .concat(['--assistant', '--as', 'sol', '--timeout', '10m'])
      .join(' ');
    const harness = spawn(process.execPath, [script, JSON.stringify(line)], {
      cwd: repo.dir,
      env: SESSION_ENV,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(harness);
    const pids: number[] = [];
    harness.stdout.setEncoding('utf8').on('data', (text: string) => {
      for (const each of text.split('\n')) if (each.trim() !== '') pids.push(noted(each));
    });
    try {
      await until(() => stateNow() === 'listening', 30_000);
      // The wait reads the processes after five seconds and notes the harness.
      await until(() => harnessNoted() === harness.pid, 30_000);
      const noted = lookAt((project) => selectListenerProcesses(project.db).get('sol'));
      expect(noted?.harness).toBe(harness.pid);

      const killedAt = Date.now();
      harness.kill();
      await until(() => stateNow() === 'offline', 15_000);
      expect(Date.now() - killedAt).toBeLessThan(15_000);
    } finally {
      for (const pid of pids) endProcess(pid);
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 240_000);

  // D-46af8a (real-n2 round 2): the harness was killed, its shells lived on and ran the rest of the
  // command line the wait was part of (`otea wait ...; otea conversation ...`). That command, from a
  // process the dead session left behind, found the noted harness gone, took it for a new session
  // taking over, forgot it and heard the assistant: «connected» for the whole 30-minute hold, after
  // the desk had read it offline for a moment. Nothing an orphan of the ended session does counts.
  it('stays offline when what the ended session left behind goes on to run its commands', async () => {
    const starter = [
      "const { spawn } = require('node:child_process');",
      'const line = JSON.parse(process.argv[2]);',
      SHELL_LEFT_RUNNING,
      'console.log(c.pid);',
      'setTimeout(() => {}, 120_000);',
    ].join('\n');
    const dir = mkdtempSync(join(tmpdir(), 'otea-harness-'));
    const script = join(dir, 'claude-code.js');
    writeFileSync(script, starter);
    const marker = join(dir, 'ran-after');
    const win = process.platform === 'win32';
    const run = (...words: string[]) =>
      [process.execPath, '--disable-warning=ExperimentalWarning', MAIN, ...words]
        .map((word) => `"${word}"`)
        .join(' ');
    // The assistant's wait, then what it does with what the wait returned, in one command line.
    // What the wait prints is kept: whether it ended before the kill is part of what a failure says.
    const output = join(dir, 'wait.out');
    const waitSaid = () => (existsSync(output) ? readFileSync(output, 'utf8') : '');
    const line = [
      `${run('wait', '--assistant', '--as', 'sol', '--timeout', '10m')} > "${output}" 2>&1`,
      run('conversation', '--as', 'sol'),
      win ? `echo done> "${marker}"` : `echo done > "${marker}"`,
    ].join(win ? ' & ' : '; ');
    const harness = spawn(process.execPath, [script, JSON.stringify(line)], {
      cwd: repo.dir,
      env: SESSION_ENV,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(harness);
    const pids: number[] = [];
    harness.stdout.setEncoding('utf8').on('data', (text: string) => {
      for (const each of text.split('\n')) if (each.trim() !== '') pids.push(noted(each));
    });
    try {
      await until(() => stateNow() === 'listening', 30_000);
      await until(() => harnessNoted() === harness.pid, 30_000);

      const saidBeforeKill = waitSaid();
      harness.kill();
      await until(() => stateNow() === 'offline', 60_000).catch(() => {
        throw new Error(
          [
            `Not offline after the kill: ${whyNotOffline(harness.pid as number)}`,
            `the wait had said before the kill: ${JSON.stringify(saidBeforeKill)}`,
            `and says now: ${JSON.stringify(waitSaid())}`,
            `the command line went past it: ${existsSync(marker)}`,
          ].join('; '),
        );
      });
      // The orphan's wait ended; its command line goes on and runs the assistant's next command.
      await until(() => existsSync(marker), 60_000);
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      // If the desk reads it connected again, the message says whether the killed harness's process
      // id runs again (Windows hands ids out again within seconds) and which harness is noted.
      const ended = harness.pid as number;
      expect(
        stateNow(),
        `killed harness ${ended}: id runs again ${processAlive(ended)}, noted ${harnessNoted()}`,
      ).toBe('offline');
    } finally {
      for (const pid of pids) endProcess(pid);
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 240_000);

  // U5 (the final study): the assistant's subagents (its worker and its refiner) wait from the same
  // harness, under their own names. After the harness was killed the desk still said «conectado»
  // 14 minutes later, with a change «working» and nobody alive. Everything under the harness is
  // gone with it: the assistant reads offline within seconds, and its worker is not there.
  it.each([{ named: true }, { named: false }])(
    'reads offline within seconds of its harness being killed while its subagent waits under it (named: $named)',
    async ({ named }) => {
      const starter = [
        "const { spawn } = require('node:child_process');",
        'const [main, ...rest] = process.argv.slice(2);',
        'const at = rest.indexOf("--");',
        'const first = rest.slice(0, at);',
        'const second = rest.slice(at + 1);',
        "const run = (args) => { const c = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', main, ...args], { detached: true, stdio: 'ignore', windowsHide: true }); console.log(c.pid); return c; };",
        'const one = run(first);',
        "one.on('exit', () => { run(second); });",
        'setTimeout(() => {}, 240_000);',
      ].join('\n');
      const dir = mkdtempSync(join(tmpdir(), 'otea-harness-'));
      const script = join(dir, named ? 'claude-code.js' : 'launcher.js');
      writeFileSync(script, starter);
      const harness = spawn(
        process.execPath,
        [
          script,
          MAIN,
          'wait',
          '--assistant',
          '--as',
          'sol',
          '--timeout',
          '10m',
          '--',
          'wait',
          '--turn',
          'agent',
          '--unclaimed',
          '--as',
          'sol-worker',
          '--timeout',
          '10m',
        ],
        { cwd: repo.dir, env: SESSION_ENV, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      children.push(harness);
      const pids: number[] = [];
      harness.stdout.setEncoding('utf8').on('data', (text: string) => {
        for (const line of text.split('\n')) if (line.trim() !== '') pids.push(noted(line));
      });
      await until(() => pids.length >= 1, 30_000);
      try {
        await until(() => stateNow() === 'listening', 30_000);
        // The message goes only once the assistant's wait noted its harness. A wait that returns
        // waits only a few seconds for the process table: on a slow machine nothing is noted then,
        // and Otea cannot tell that session's end (its post is held until the held time runs out).
        // A harness not known by name is noted as a candidate (negative).
        const assistantHarness = () =>
          lookAt(
            (project) =>
              selectHarnessRows(project.db).find(({ agent }) => agent === 'sol')?.harness,
          );
        const pid = harness.pid as number;
        await until(() => assistantHarness() === (named ? pid : -pid), 60_000);
        const project = openProject(repo.dir);
        try {
          postPersonMessage(project, { text: 'is the PC on?' });
        } finally {
          project.db.close();
        }
        // The assistant's wait returns; the worker's starts and listens under the same harness.
        // For a candidate, nothing but the worker's wait watches it from here on.
        await until(() => pids.length >= 2, 30_000);
        const workerBeats = () =>
          lookAt((project) => selectListenerProcesses(project.db).get('sol-worker')?.waiter);
        await until(() => workerBeats() === pids[1], 30_000);
        // The worker's wait reads the process table after five seconds, and on a busy machine the
        // listing itself takes seconds more. A session that dies before it was noted is one Otea
        // cannot tell the end of, so the kill waits for the note (negative while a candidate) and
        // not for a fixed time.
        const workerHarness = () =>
          lookAt(
            (project) =>
              selectHarnessRows(project.db).find(({ agent }) => agent === 'sol-worker')?.harness,
          );
        await until(() => Math.abs(workerHarness() ?? 0) === harness.pid, 60_000);
        expect(stateNow()).toBe('connected');

        const killedAt = Date.now();
        harness.kill();
        await until(() => stateNow() === 'offline', 60_000);
        expect(Date.now() - killedAt).toBeLessThan(60_000);
        // Its worker is gone with it: nobody is working.
        const workerLive = () =>
          lookAt(
            (project) => listAgents(project.db).find(({ name }) => name === 'sol-worker')?.live,
          );
        await until(() => workerLive() === false, 30_000);
      } finally {
        for (const pid of pids) endProcess(pid);
        rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
      }
    },
    240_000,
  );
});

// The same for a worker: what its killed harness's shells go on to run takes no work.
describe('a worker whose harness was killed', () => {
  let repo: TempRepo;
  const children: ChildProcess[] = [];
  const harnesses: Harness[] = [];

  afterEach(async () => {
    for (const child of children.splice(0)) child.kill();
    for (const harness of harnesses.splice(0)) harness.remove();
    await removeOnceReleased(repo.dir);
  }, 30_000);

  const lookAt = <T>(read: (project: Project) => T): T | undefined => {
    try {
      const project = openProject(repo.dir);
      try {
        return read(project);
      } finally {
        project.db.close();
      }
    } catch {
      return undefined;
    }
  };
  const holder = () => lookAt((project) => findItem(project.db, 'TASKS-1')?.lease?.holder);
  const harnessNoted = () =>
    lookAt((project) => selectListenerProcesses(project.db).get('w')?.harness);

  it('takes no work with the command line its wait was in, and a new session of its name does', async () => {
    repo = tempGitRepo();
    const person = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await person('init');
    declareProfiles(repo.dir, 'w');
    presetCollection(repo.dir, 'tasks');
    const made = await person(
      'create',
      '--collection',
      'tasks',
      '--title',
      'First',
      '--description',
      'D',
    );
    expect(made.code, made.err).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'otea-harness-'));
    const script = join(dir, 'claude-code.js');
    writeFileSync(
      script,
      [
        "const { spawn } = require('node:child_process');",
        'const line = JSON.parse(process.argv[2]);',
        SHELL_LEFT_RUNNING,
        'console.log(c.pid);',
        'setTimeout(() => {}, 120_000);',
      ].join('\n'),
    );
    const marker = join(dir, 'ran-after');
    const said = join(dir, 'next.out');
    const win = process.platform === 'win32';
    // A wait for the person's turn, where nothing is, then the claim of the item an agent may take.
    const line = [
      oteaLine('wait', '--turn', 'human', '--as', 'w', '--timeout', '10m'),
      `${oteaLine('next', '--claim', '--collection', 'tasks', '--as', 'w')} > "${said}" 2>&1`,
      win ? `echo done> "${marker}"` : `echo done > "${marker}"`,
    ].join(win ? ' & ' : '; ');
    const harness = spawn(process.execPath, [script, JSON.stringify(line)], {
      cwd: repo.dir,
      env: SESSION_ENV,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(harness);
    const pids: number[] = [];
    harness.stdout.setEncoding('utf8').on('data', (text: string) => {
      for (const each of text.split('\n')) if (each.trim() !== '') pids.push(noted(each));
    });
    try {
      await until(() => harnessNoted() === harness.pid, 90_000);

      harness.kill();
      await until(() => existsSync(marker), 90_000);

      expect(readFileSync(said, 'utf8')).toContain('has ended');
      expect(holder()).toBeUndefined();
      expect(harnessNoted()).toBe(harness.pid);

      // The same name from a new session, at once and with no other step.
      const next = startHarness(repo.dir, [
        oteaLine('next', '--claim', '--collection', 'tasks', '--as', 'w'),
      ]);
      harnesses.push(next);
      await until(() => next.result(0) !== undefined, 90_000);
      expect(next.result(0)).toMatchObject({ code: 0 });
      expect(holder()).toBe('w');
      expect(harnessNoted()).not.toBe(harness.pid);
    } finally {
      for (const pid of pids) endProcess(pid);
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 240_000);
});
