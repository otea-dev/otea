import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { assistantStatus } from '../app/assistant.ts';
import { listConversation } from '../app/conversation.ts';
import { beatProcess } from '../app/presence.ts';
import { processStart, useStartProbe } from '../app/process-start.ts';
import { openProject } from '../app/project.ts';
import { saveHarness, selectListenerProcesses } from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  type Harness,
  oteaLine,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

// The shim as npm writes it for a bin: an executable `#!/bin/sh` script that ends with one `exec` of
// node on the package's main, passing the arguments on. Returns its path as the shell writes it.
function writeNpmShim(folder: string): string {
  const posix = (path: string) => path.replaceAll('\\', '/');
  const shim = join(folder, 'otea');
  writeFileSync(
    shim,
    `#!/bin/sh\nexec "${posix(process.execPath)}" --disable-warning=ExperimentalWarning "${posix(MAIN)}" "$@"\n`,
  );
  chmodSync(shim, 0o755);
  return posix(shim);
}

// D-e24b1a (real-n2 round 3): the assistant was killed and a new session took the role, as the
// Copy button's text tells the person to. The new session was refused as «claude-a runs in another
// session» and quit, while Talk went on saying «connected · thinking». A new session must take the
// role at once when the one before it is gone, and everything it then does as the assistant is its
// own, however the ended session's shells go on running beside it.
//
// Not through wrapper scripts whose `exec` leaves a chain with a parent that already ended, on
// Windows (the review of c7329880): such a chain proves nothing about whose command it is (an
// impostor's detached shell leaves the same), Git Bash's process table does not link what an
// `exec` left to its launcher, and only a declaration from a chain that stands below a live harness
// may take the role. There the new session is refused, with how to start it, and nothing it ran was
// kept; elsewhere an `exec` keeps the process id and the chain stays whole.
describe('a new session takes the assistant role from one that was killed', () => {
  let repo: TempRepo;
  let otea: Cli;
  const harnesses: Harness[] = [];
  const folders: string[] = [];

  beforeAll(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir);
    const made = await otea('init', '--local', '--template', 'none');
    if (made.code !== 0) throw new Error(made.err);
    declareProfiles(repo.dir, 'sol', 'sol-worker');
    const declared = await otea('profile', '--role', 'assistant', '--as', 'sol');
    if (declared.code !== 0) throw new Error(declared.err);
  }, 60_000);

  afterEach(() => {
    for (const harness of harnesses.splice(0)) harness.remove();
    for (const dir of folders.splice(0))
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  afterAll(() => removeOnceReleased(repo.dir), 30_000);

  const win = process.platform === 'win32';
  const start = (lines: string[], viaBash = false) => {
    const harness = startHarness(repo.dir, lines, viaBash);
    harnesses.push(harness);
    return harness;
  };

  const lookAt = <T>(read: (project: ReturnType<typeof openProject>) => T): T | undefined => {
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
  const spokenNow = () =>
    lookAt((project) => listConversation(project).messages.map(({ text }) => text)) ?? [];
  const stateNow = () => lookAt((project) => assistantStatus(project.db)?.state);
  const harnessNoted = () =>
    lookAt((project) => selectListenerProcesses(project.db).get('sol')?.harness);

  // The first session: a wait, and after it the rest of the command line, which lives on when the
  // harness is killed. Returns once the desk reads it offline.
  const killedSession = async (viaBash = false) => {
    const first = start(
      [
        [
          oteaLine('wait', '--assistant', '--as', 'sol', '--timeout', '10m'),
          oteaLine('conversation', '--as', 'sol'),
        ].join(win && !viaBash ? ' & ' : '; '),
      ],
      viaBash,
    );
    // It listens, or its command line ended without listening (refused, or it failed), and what it
    // said is why. The harness gives its commands 60 s to read the processes (OTEA_SESSION_READ_MS)
    // and a new session over an ended one reads them before it listens, so the wait here is longer
    // than that.
    await until(() => stateNow() === 'listening' || first.result(0) !== undefined, 90_000).catch(
      () => {},
    );
    expect(
      stateNow(),
      `the first wait did not listen; its command line said ${JSON.stringify(first.result(0))}`,
    ).toBe('listening');
    // It times out now and then on Windows runners, where reading the processes takes under a
    // second: what was noted instead is what says why, the next time.
    await until(() => harnessNoted() === first.child.pid, 30_000).catch(() => {
      throw new Error(
        `the wait's harness was not noted: it is ${first.child.pid}, noted ${harnessNoted()}, under ${process.pid}; assistant ${stateNow()}`,
      );
    });
    first.child.kill();
    await until(() => stateNow() === 'offline', 15_000);
    return first.child.pid as number;
  };

  it('accepts a new session at once, and its commands after it, while the ended one left shells running', async () => {
    await killedSession();

    // The second session declares the role, speaks, and speaks again, as the text it was pasted
    // tells it to.
    const second = start([
      oteaLine('profile', '--role', 'assistant', '--as', 'sol'),
      oteaLine('say', 'I am back', '--as', 'sol'),
      oteaLine('conversation', '--as', 'sol'),
      oteaLine('say', 'And again', '--as', 'sol'),
    ]);
    await until(() => second.result(3) !== undefined, 90_000);
    const outcomes = [0, 1, 2, 3].map((at) => second.result(at));
    // What a command that was refused said is in the failure's message: the exit code alone does not
    // tell which of the guard's refusals it was.
    expect(
      outcomes.map((outcome) => outcome?.code),
      JSON.stringify(outcomes),
    ).toEqual([0, 0, 0, 0]);
    expect(harnessNoted()).toBe(second.child.pid);
  }, 180_000);

  // Windows hands a process id out again within seconds: what runs under the id the ended harness was
  // noted under is another process. `noted`: the start noted with the id (undefined: none); `beat`:
  // whether the id still beats, as the killed harness's does until a wait saw it end.
  const underStranger = async (
    noted: 'none' | 'its own' | 'the stranger’s',
    beat: boolean,
    lines: string[],
    last: number,
  ) => {
    await killedSession();
    const stranger = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    // This process keeps the starts it read for a minute, and Windows may give this stranger the id an
    // earlier test's had seconds ago: its start is read now, or the one noted would be the ended
    // process's and the guard would rightly take this one for another.
    useStartProbe();
    try {
      await until(() => stranger.pid !== undefined, 5000);
      await until(() => processStart(stranger.pid as number) !== undefined, 20_000);
      const project = openProject(repo.dir);
      try {
        const was = selectListenerProcesses(project.db).get('sol')?.harnessStarted ?? undefined;
        // The harness is killed here within seconds of its start; a real session ran for long, and
        // only a much younger process is known as another where the start is derived from the clock.
        const LONG = process.platform === 'win32' ? 0 : 60 * 60_000;
        if (noted === 'its own') expect(was, 'the start of the killed session').toBeDefined();
        const started =
          noted === 'none'
            ? undefined
            : noted === 'its own'
              ? (was as number) - LONG
              : processStart(stranger.pid as number);
        saveHarness(project.db, 'sol', stranger.pid as number, true, started);
        if (beat) beatProcess(project.db, stranger.pid as number);
      } finally {
        project.db.close();
      }
      const second = start(lines);
      await until(() => second.result(last) !== undefined, 90_000);
      const outcomes = Array.from({ length: last + 1 }, (_, at) => second.result(at));
      return { outcomes, second, noted: harnessNoted(), stranger: stranger.pid };
    } finally {
      stranger.kill();
    }
  };
  const declareAndSay = [
    oteaLine('profile', '--role', 'assistant', '--as', 'sol'),
    oteaLine('say', 'I am back', '--as', 'sol'),
  ];

  // The killed harness's own id, reused, with its beat still there: its start time says it is not the
  // process noted, whatever the beat says.
  it('accepts a new session while the id of the ended one, still beating, runs as another process', async () => {
    const seen = await underStranger('its own', true, declareAndSay, 1);
    expect(
      seen.outcomes.map((outcome) => outcome?.code),
      JSON.stringify(seen.outcomes),
    ).toEqual([0, 0]);
    expect(seen.noted).toBe(seen.second.child.pid);
  }, 180_000);

  // With no start noted and no beat nothing says the process under the id is the session.
  it('accepts a new session while the id of the ended one runs as another process, no start noted', async () => {
    const seen = await underStranger('none', false, declareAndSay, 1);
    expect(
      seen.outcomes.map((outcome) => outcome?.code),
      JSON.stringify(seen.outcomes),
    ).toEqual([0, 0]);
    expect(seen.noted).toBe(seen.second.child.pid);
  }, 180_000);

  // The safe side. A session that runs as the process noted, quiet for as long as it likes (no beat),
  // holds the role: a declaration against it is refused and nothing is forgotten or taken.
  it('refuses a declaration against a session that runs as the process noted, however quiet', async () => {
    const seen = await underStranger('the stranger’s', false, declareAndSay, 1);
    // Who holds the role after the declarations says whether it was taken (the noted id is no longer the
    // stranger's) or only let through unchecked.
    expect(
      seen.outcomes.map((outcome) => outcome?.code),
      JSON.stringify({ outcomes: seen.outcomes, noted: seen.noted, stranger: seen.stranger }),
    ).toEqual([7, 7]);
    expect(seen.noted).toBe(seen.stranger);
  }, 180_000);

  // The relaxation is for the declaration alone: the other acts under the name, from a session that
  // has not declared, are refused while the id is no session, and take nothing.
  it('does not let an act under the name through for a session that has not declared', async () => {
    const seen = await underStranger(
      'none',
      false,
      [oteaLine('say', 'I am back', '--as', 'sol')],
      0,
    );
    expect(
      seen.outcomes.map((outcome) => outcome?.code),
      JSON.stringify(seen.outcomes),
    ).toEqual([7]);
    expect(seen.noted).toBe(seen.stranger);
  }, 180_000);

  // A module node runs before `otea`: it returns once the parent of the shell that runs the command
  // has ended. A wrapper that runs in place leaves that parent to end on its own, and a command that
  // read the processes before it did stands below a chain that is still whole.
  const parentEndedFirst = (folder: string) => {
    const source = (path: string) => new URL(path, import.meta.url).href;
    const module = join(folder, 'parent-ended.mjs');
    writeFileSync(
      module,
      [
        `import { readRaw } from '${source('./listing.ts')}';`,
        `import { readProcessTable } from '${source('./owner.ts')}';`,
        `import { processAlive } from '${source('../app/presence.ts')}';`,
        'const read = await readRaw(AbortSignal.timeout(60_000));',
        'const shell = read && readProcessTable(read.out).find(({ pid }) => pid === process.ppid);',
        'const until = Date.now() + 30_000;',
        'while (shell && processAlive(shell.parent) && Date.now() < until)',
        '  await new Promise((resolve) => setTimeout(resolve, 50));',
      ].join('\n'),
    );
    return pathToFileURL(module).href;
  };

  // The new session's commands through the wrappers a real harness's shell goes through (a script
  // that runs another that runs node), with a wait of the new session running beside them.
  const throughWrappers = async (inPlace: boolean) => {
    await killedSession(true);

    const wrappers = mkdtempSync(join(tmpdir(), 'otea-wrap-'));
    folders.push(wrappers);
    const posix = (path: string) => path.replaceAll('\\', '/');
    const exec = inPlace ? 'exec ' : '';
    const first = win && inPlace ? `--import "${parentEndedFirst(wrappers)}" ` : '';
    writeFileSync(
      join(wrappers, 'real.sh'),
      `#!/usr/bin/env bash\n${exec}"${posix(process.execPath)}" ${first}--disable-warning=ExperimentalWarning "${posix(MAIN)}" "$@"\n`,
    );
    writeFileSync(
      join(wrappers, 'otea'),
      `#!/bin/sh\n${exec}bash "${posix(join(wrappers, 'real.sh'))}" "$@"\n`,
    );
    const o = `sh "${posix(join(wrappers, 'otea'))}"`;
    // A wait that runs beside the commands, from a subshell that ends at once. Where the chain is
    // refused whole (Windows, in place) the wait is a plain command instead: whether Git Bash's
    // process table still links a detached wait to the live harness depends on when the listing runs,
    // so it was accepted or refused by timing (CI's Windows part 2 accepted it, and every command
    // after it), which no wait of ours can settle.
    const waitBeside =
      win && inPlace
        ? `${o} wait --assistant --as sol --timeout 5s`
        : `(${o} wait --assistant --as sol --timeout 30s >/dev/null 2>&1 &) ; sleep 1; ${o} say "Waiting" --as sol`;
    const second = start(
      [
        `${o} profile --role assistant --as sol`,
        `${o} say "I am back" --as sol`,
        waitBeside,
        `sleep 6; ${o} say "And again" --as sol`,
        `${o} conversation --as sol`,
      ],
      true,
    );
    await until(() => second.result(4) !== undefined, 90_000);
    // The shell may warn on stderr (a locale the runner lacks): only the exit codes say a command
    // was refused, and the error is in the failure's message.
    return [0, 1, 2, 3, 4].map((at) => second.result(at));
  };

  // Wrappers that wait for what they run keep the chain whole: the new session is accepted, with
  // its own wait running beside its commands, whatever the system.
  it('accepts the new session behind wrapper scripts that wait for what they run', async () => {
    const outcomes = await throughWrappers(false);

    expect(
      outcomes.map((outcome) => outcome?.code),
      JSON.stringify(outcomes),
    ).toEqual([0, 0, 0, 0, 0]);
    // It is there, and the desk says so while it is.
    expect(stateNow()).not.toBe('offline');
  }, 180_000);

  // Wrappers that run the next one in place: on Windows with Git Bash they end at once and leave a
  // chain with a parent that is gone, which an impostor's detached shell leaves too (session-impostor
  // .test.ts). Such a declaration takes nothing, and the new session is told how to start; where
  // `exec` keeps the process id (macOS, Linux) the chain stays whole and it is accepted.
  it('tells a new session behind wrappers that run in place how to start, where they break the chain', async () => {
    const before = spokenNow();
    const outcomes = await throughWrappers(true);

    if (process.platform !== 'win32') {
      expect(
        outcomes.map((outcome) => outcome?.code),
        JSON.stringify(outcomes),
      ).toEqual([0, 0, 0, 0, 0]);
      expect(stateNow()).not.toBe('offline');
      return;
    }
    expect(
      outcomes.map((outcome) => outcome?.code),
      JSON.stringify(outcomes),
    ).toEqual([7, 7, 7, 7, 7]);
    expect(outcomes[0]?.err).toContain("Declare again from the new session's own shell");
    expect(spokenNow()).toEqual(before);
    expect(stateNow()).toBe('offline');
  }, 180_000);

  // The main path of a real install on Windows: npm's sh shim for a bin ends in a single
  // `exec node "<main>" "$@"`, run by the harness's bash. The new session must take the role, and its
  // harness is the one noted.
  it('accepts the new session through npm’s sh shim for a bin, after the previous one was killed', async () => {
    await killedSession(true);

    const shim = npmShim();
    const second = start([`"${shim}" profile --role assistant --as sol`], true);
    await until(() => second.result(0) !== undefined, 90_000);

    expect(second.result(0), JSON.stringify(second.result(0))).toMatchObject({ code: 0 });
    expect(harnessNoted()).toBe(second.child.pid);
  }, 180_000);

  const npmShim = () => {
    const folder = mkdtempSync(join(tmpdir(), 'otea-shim-'));
    folders.push(folder);
    return writeNpmShim(folder);
  };
});

// The same shim for the first declaration of the role in a project: nothing was noted before it.
describe('the first assistant declaration through npm’s sh shim for a bin', () => {
  let repo: TempRepo;
  let harness: Harness | undefined;
  let folder: string | undefined;

  beforeAll(async () => {
    repo = tempGitRepo();
    const made = await cliAt(repo.dir)('init', '--local', '--template', 'none');
    if (made.code !== 0) throw new Error(made.err);
    declareProfiles(repo.dir, 'sol', 'sol-worker');
  }, 60_000);

  afterAll(async () => {
    harness?.remove();
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
    await removeOnceReleased(repo.dir);
  }, 30_000);

  it('takes the role and notes the harness it runs under', async () => {
    folder = mkdtempSync(join(tmpdir(), 'otea-shim-'));
    const shim = writeNpmShim(folder);
    harness = startHarness(repo.dir, [`"${shim}" profile --role assistant --as sol`], true);
    const started = harness;
    await until(() => started.result(0) !== undefined, 90_000);

    expect(started.result(0), JSON.stringify(started.result(0))).toMatchObject({ code: 0 });
    const noted = (() => {
      const project = openProject(repo.dir);
      try {
        return selectListenerProcesses(project.db).get('sol')?.harness;
      } finally {
        project.db.close();
      }
    })();
    expect(noted).toBe(started.child.pid);
  }, 180_000);
});
