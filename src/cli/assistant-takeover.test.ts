import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { assistantStatus } from '../app/assistant.ts';
import { listConversation } from '../app/conversation.ts';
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
    for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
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
    await until(() => stateNow() === 'listening', 30_000);
    await until(() => harnessNoted() === first.child.pid, 30_000);
    process.kill(first.child.pid as number);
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

  // Windows hands a process id out again within seconds: the id the ended harness was noted under runs
  // as another process when the new session declares. The desk reads that session as ended (no beat of
  // it lately, and with no start time noted nothing says the process is the one noted), and that is
  // when a new session takes the role: it is never refused for a process that is not the session.
  it('accepts a new session while the id of the ended one runs again as another process', async () => {
    await killedSession();
    const stranger = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    try {
      await until(() => stranger.pid !== undefined, 5000);
      // The project's note, as it reads when the id of the harness is another process's now.
      const project = openProject(repo.dir);
      try {
        saveHarness(project.db, 'sol', stranger.pid as number, true, undefined);
      } finally {
        project.db.close();
      }
      expect(harnessNoted()).toBe(stranger.pid);

      const second = start([
        oteaLine('profile', '--role', 'assistant', '--as', 'sol'),
        oteaLine('say', 'I am back', '--as', 'sol'),
      ]);
      await until(() => second.result(1) !== undefined, 90_000);
      const outcomes = [0, 1].map((at) => second.result(at));
      expect(
        outcomes.map((outcome) => outcome?.code),
        JSON.stringify(outcomes),
      ).toEqual([0, 0]);
      expect(harnessNoted()).toBe(second.child.pid);
    } finally {
      stranger.kill();
    }
  }, 180_000);

  // The new session's commands through the wrappers a real harness's shell goes through (a script
  // that runs another that runs node), with a wait of the new session running beside them.
  const throughWrappers = async (inPlace: boolean) => {
    await killedSession(true);

    const wrappers = mkdtempSync(join(tmpdir(), 'otea-wrap-'));
    folders.push(wrappers);
    const posix = (path: string) => path.replaceAll('\\', '/');
    const exec = inPlace ? 'exec ' : '';
    writeFileSync(
      join(wrappers, 'real.sh'),
      `#!/usr/bin/env bash\n${exec}"${posix(process.execPath)}" --disable-warning=ExperimentalWarning "${posix(MAIN)}" "$@"\n`,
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
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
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
