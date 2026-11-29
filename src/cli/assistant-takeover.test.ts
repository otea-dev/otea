import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { assistantStatus } from '../app/assistant.ts';
import { processAlive } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { selectListenerProcesses } from '../store/queries.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  removeOnceReleased,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

// D-e24b1a (real-n2 round 3): the assistant was killed and a new session took the role, as the
// Copy button's text tells the person to. The new session was refused as «claude-a runs in another
// session» and quit, while Talk went on saying «connected · thinking». A new session must take the
// role at once when the one before it is gone, and everything it then does as the assistant is its
// own, however the ended session's shells go on running beside it.
describe('a new session takes the assistant role from one that was killed', () => {
  let repo: TempRepo;
  let otea: Cli;
  const children: ChildProcess[] = [];
  const dirs: string[] = [];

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
    for (const child of children.splice(0)) {
      if (child.pid !== undefined && processAlive(child.pid)) process.kill(child.pid);
    }
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  afterAll(() => removeOnceReleased(repo.dir), 30_000);

  const win = process.platform === 'win32';
  const quoted = (words: string[]) => words.map((word) => `"${word}"`).join(' ');
  const oteaLine = (...words: string[]) =>
    quoted([process.execPath, '--disable-warning=ExperimentalWarning', MAIN, ...words]);

  // A harness: a process called claude-code that runs each command line in its own shell, in turn,
  // as a real one runs the commands of its tool calls; the exit code and the error of each go to
  // files in `dir`.
  const harness = (lines: string[], viaBash = false) => {
    const dir = mkdtempSync(join(tmpdir(), 'otea-takeover-'));
    dirs.push(dir);
    const script = join(dir, 'claude-code.js');
    writeFileSync(
      script,
      [
        "const { spawn } = require('node:child_process');",
        "const { writeFileSync } = require('node:fs');",
        'const dir = process.argv[2];',
        'const lines = JSON.parse(process.argv[3]);',
        "const bash = process.argv[4] === 'bash';",
        "const win = process.platform === 'win32' && !bash;",
        'const run = (at) => {',
        '  if (at >= lines.length) return;',
        "  const c = spawn(win ? 'cmd.exe' : bash ? 'bash' : 'sh', win ? ['/d', '/s', '/c', '\"' + lines[at] + '\"'] : ['-c', lines[at]], { stdio: ['ignore', 'ignore', 'pipe'], windowsVerbatimArguments: win });",
        "  let err = ''; c.stderr.setEncoding('utf8').on('data', (t) => { err += t; });",
        "  c.on('exit', (code) => { writeFileSync(dir + '/' + at + '.json', JSON.stringify({ code, err })); run(at + 1); });",
        '};',
        'run(0);',
        'setTimeout(() => {}, 180_000);',
      ].join('\n'),
    );
    const child = spawn(
      process.execPath,
      [script, dir, JSON.stringify(lines), viaBash ? 'bash' : ''],
      {
        cwd: repo.dir,
        env: { ...process.env },
        stdio: 'ignore',
      },
    );
    children.push(child);
    const result = (at: number): { code: number; err: string } | undefined => {
      const file = join(dir, `${at}.json`);
      return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
    };
    return { child, dir, result };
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

  it('accepts a new session at once, and its commands after it, while the ended one left shells running', async () => {
    // The first session: a wait behind a shell, and after it the rest of the command line, which
    // lives on when the harness is killed.
    const first = harness([
      [
        oteaLine('wait', '--assistant', '--as', 'sol', '--timeout', '10m'),
        oteaLine('conversation', '--as', 'sol'),
      ].join(win ? ' & ' : '; '),
    ]);
    await until(() => stateNow() === 'listening', 30_000);
    await until(() => harnessNoted() === first.child.pid, 30_000);
    process.kill(first.child.pid as number);
    await until(() => stateNow() === 'offline', 15_000);

    // The second session declares the role, speaks, and speaks again, as the text it was pasted
    // tells it to.
    const second = harness([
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
  // that runs node), with a wait of the new session running beside its other commands.
  it('accepts the new session behind wrapper scripts, with its own wait running beside', async () => {
    const first = harness([oteaLine('wait', '--assistant', '--as', 'sol', '--timeout', '10m')]);
    await until(() => stateNow() === 'listening', 30_000);
    await until(() => harnessNoted() === first.child.pid, 30_000);
    process.kill(first.child.pid as number);
    await until(() => stateNow() === 'offline', 15_000);

    const wrappers = mkdtempSync(join(tmpdir(), 'otea-wrap-'));
    dirs.push(wrappers);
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
    const second = harness(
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
    expect(outcomes.map((outcome) => `${outcome?.code} ${outcome?.err}`)).toEqual([
      '0 ',
      '0 ',
      '0 ',
      '0 ',
      '0 ',
    ]);
    // It is there, and the desk says so while it is.
    expect(stateNow()).not.toBe('offline');
  }, 180_000);
});
