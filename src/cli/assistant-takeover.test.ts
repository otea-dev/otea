import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { assistantStatus } from '../app/assistant.ts';
import { openProject } from '../app/project.ts';
import { selectListenerProcesses } from '../store/queries.ts';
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

// D-e24b1a (real-n2 round 3): the assistant was killed and a new session took the role, as the
// Copy button's text tells the person to. The new session was refused as «claude-a runs in another
// session» and quit, while Talk went on saying «connected · thinking». A new session must take the
// role at once when the one before it is gone, and everything it then does as the assistant is its
// own, however the ended session's shells go on running beside it, and through the wrapper scripts
// whose `exec` leaves a chain with a parent that already ended.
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
    expect(outcomes.map((outcome) => outcome?.code)).toEqual([0, 0, 0, 0]);
    expect(harnessNoted()).toBe(second.child.pid);
  }, 180_000);

  // The same through the wrappers a real harness's shell goes through (a script that runs another
  // that runs node, each in place), with a wait of the new session running beside its commands: the
  // chain of such a command breaks at a parent that is gone, and it is no leftover of the old session.
  it('accepts the new session behind wrapper scripts, with its own wait running beside', async () => {
    await killedSession(true);

    const wrappers = mkdtempSync(join(tmpdir(), 'otea-wrap-'));
    folders.push(wrappers);
    const posix = (path: string) => path.replaceAll('\\', '/');
    writeFileSync(
      join(wrappers, 'real.sh'),
      `#!/usr/bin/env bash\nexec "${posix(process.execPath)}" --disable-warning=ExperimentalWarning "${posix(MAIN)}" "$@"\n`,
    );
    writeFileSync(
      join(wrappers, 'otea'),
      `#!/bin/sh\nexec bash "${posix(join(wrappers, 'real.sh'))}" "$@"\n`,
    );
    const o = `sh "${posix(join(wrappers, 'otea'))}"`;
    const second = start(
      [
        `${o} profile --role assistant --as sol`,
        `${o} say "I am back" --as sol`,
        `(${o} wait --assistant --as sol --timeout 30s >/dev/null 2>&1 &) ; sleep 1; ${o} say "Waiting" --as sol`,
        `sleep 6; ${o} say "And again" --as sol`,
        `${o} conversation --as sol`,
      ],
      true,
    );
    await until(() => second.result(4) !== undefined, 90_000);
    const outcomes = [0, 1, 2, 3, 4].map((at) => second.result(at));
    // The shell may warn on stderr (a locale the runner lacks): only the exit codes say a command
    // was refused, and the error is in the failure's message.
    expect(
      outcomes.map((outcome) => outcome?.code),
      JSON.stringify(outcomes),
    ).toEqual([0, 0, 0, 0, 0]);
    // It is there, and the desk says so while it is.
    expect(stateNow()).not.toBe('offline');
  }, 180_000);
});
