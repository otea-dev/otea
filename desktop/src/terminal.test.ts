import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { endTree, findOtea, realRun, terminalVersionNow } from './terminal.ts';

const WIN = process.platform === 'win32';
const temp = (name: string) => mkdtempSync(join(tmpdir(), `otea-term-${name}-`));

// An `otea` that prints `version`; with `marker` it first leaves a file saying it ran; with `slow`
// it waits a little and only then leaves `marker` (to see whether it was ended).
function plant(dir: string, o: { version: string; marker?: string; slow?: boolean }): string {
  const { version, marker, slow } = o;
  if (WIN) {
    const file = join(dir, 'otea.cmd');
    const lines = [
      '@echo off',
      ...(marker && !slow ? [`echo ran> "${marker}"`] : []),
      // A child of its own writes the file after a wait, while this one waits longer.
      ...(slow
        ? [
            `start /b cmd /c "ping -n 9 127.0.0.1 > nul & echo ran> ${marker}"`,
            'ping -n 20 127.0.0.1 > nul',
          ]
        : []),
      `echo ${version}`,
    ];
    writeFileSync(file, `${lines.join('\r\n')}\r\n`);
    return file;
  }
  const file = join(dir, 'otea');
  const lines = [
    '#!/bin/sh',
    ...(marker && !slow ? [`echo ran > "${marker}"`] : []),
    // `&&`: a shell whose `sleep` was ended may run on for a moment before its own end comes, and
    // only a wait that ran its whole time says something was left running.
    ...(slow ? [`(sleep 8 && echo ran > "${marker}") &`, 'sleep 20'] : []),
    `echo ${version}`,
  ];
  writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o755 });
  return file;
}

// The environment the app would have, with this PATH. cmd.exe looks in the working folder first
// unless NoDefaultCurrentDirectoryInExePath says not to (some machines set it, most do not): the
// test is for the machines that do not.
const envWith = (path: string): NodeJS.ProcessEnv => {
  const env = { ...process.env, PATH: path, Path: path };
  delete env.NoDefaultCurrentDirectoryInExePath;
  return env;
};

// taskkill says it failed, or could not be run, only to who asks: a PATH without it makes it so.
describe.runIf(WIN)('a tree whose end taskkill does not do', () => {
  const sleeper = () =>
    spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  const exit = (child: ReturnType<typeof sleeper>) =>
    new Promise<string>((done) => child.once('exit', () => done('ended by its id')));
  const withoutTaskkill = (run: () => void) => {
    const kept = process.env.PATH;
    process.env.PATH = '';
    try {
      run();
    } finally {
      process.env.PATH = kept;
    }
  };

  it('still ends the process that was started', async () => {
    const child = sleeper();
    try {
      const gone = exit(child);
      withoutTaskkill(() => endTree(child));
      await gone;
    } finally {
      child.kill();
    }
  }, 30_000);

  // The program may have ended, and its id be another's, by the time taskkill has failed.
  it('ends nothing by an id another process has by then', async () => {
    const ended = sleeper();
    const over = exit(ended);
    ended.kill();
    await over;
    const other = sleeper();
    try {
      const gone = exit(other);
      let asked = () => {};
      const byHandle = new Promise<string>((done) => {
        asked = () => done('by its handle');
      });
      const kill = () => {
        asked();
        return ended.kill();
      };
      withoutTaskkill(() => endTree({ pid: other.pid, kill }));
      expect(await Promise.race([byHandle, gone])).toBe('by its handle');
      const runs = new Promise((done) => setTimeout(done, 1_000, 'runs'));
      expect(await Promise.race([gone, runs])).toBe('runs');
    } finally {
      other.kill();
    }
  }, 30_000);
});

// macOS can miss a process that is being started while the group is signalled: the group here is a
// stand-in that loses one member at each signal, as such a system would.
describe('ending a process group', () => {
  const group = (members: number) => {
    const left = { members, signals: 0 };
    return {
      left,
      kill: (pid: number) => {
        expect(pid).toBe(-123);
        if (left.members === 0) throw new Error('ESRCH');
        left.signals++;
        left.members--;
      },
    };
  };

  it('goes on until none of it is left, and then stops', () => {
    vi.useFakeTimers();
    try {
      const { left, kill } = group(3);
      endTree({ pid: 123, kill: () => true }, kill, 'darwin');
      vi.advanceTimersByTime(1_000);
      expect(left).toEqual({ members: 0, signals: 3 });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after a while on a group that never empties', () => {
    vi.useFakeTimers();
    try {
      const { left, kill } = group(Number.POSITIVE_INFINITY);
      endTree({ pid: 123, kill: () => true }, kill, 'darwin');
      vi.advanceTimersByTime(2_100);
      expect(left.signals).toBeGreaterThan(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the terminal's otea, asked for its version", () => {
  it('knows the working folder by another of its names', () => {
    const planted = temp('cwd');
    const links = temp('link');
    const link = join(links, 'same');
    symlinkSync(planted, link, 'junction');
    plant(planted, { version: '9.9.9' });
    try {
      expect(
        findOtea({ path: link, pathext: '.CMD', platform: process.platform, cwd: planted }),
      ).toBeUndefined();
    } finally {
      rmSync(link, { force: true, recursive: false });
      rmSync(links, { recursive: true, force: true, maxRetries: 10 });
      rmSync(planted, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it('never runs an otea that stands in the working folder', async () => {
    const planted = temp('cwd');
    const onPath = temp('path');
    const marker = join(planted, 'planted-ran.txt');
    plant(planted, { version: '9.9.9', marker });
    plant(onPath, { version: '0.10.0' });
    const before = process.cwd();
    process.chdir(planted);
    try {
      // The PATH leads to the real one, with the working folder in front of it two ways.
      const path = ['', '.', planted, onPath].join(WIN ? ';' : ':');
      expect(await terminalVersionNow(envWith(path))).toBe('0.10.0');
      // With nothing on the PATH but the working folder, nothing is run and nothing is known.
      expect(await terminalVersionNow(envWith(['', '.', planted].join(WIN ? ';' : ':')))).toBe(
        undefined,
      );
      expect(existsSync(marker)).toBe(false);
    } finally {
      process.chdir(before);
      rmSync(planted, { recursive: true, force: true, maxRetries: 10 });
      rmSync(onPath, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it('runs from a folder of its own, so a planted file there is not found by name either', async () => {
    const planted = temp('cwd2');
    const marker = join(planted, 'planted-ran.txt');
    const file = plant(planted, { version: '9.9.9', marker });
    const away = temp('away');
    const answer = await realRun({ cwd: away, env: envWith(away) })(file, ['--version']);
    expect(answer.trim()).toBe('9.9.9');
    rmSync(planted, { recursive: true, force: true, maxRetries: 10 });
    rmSync(away, { recursive: true, force: true, maxRetries: 10 });
  });

  it('skips empty and relative entries, and takes the first absolute otea on the PATH', () => {
    const files = new Set([
      join(process.cwd(), WIN ? 'otea.cmd' : 'otea'),
      join('rel', WIN ? 'otea.cmd' : 'otea'),
    ]);
    const abs = WIN ? 'C:\\bin' : '/bin2';
    const real = join(abs, WIN ? 'otea.cmd' : 'otea');
    files.add(real);
    const found = findOtea({
      path: ['', '.', 'rel', process.cwd(), abs].join(WIN ? ';' : ':'),
      platform: process.platform,
      cwd: process.cwd(),
      isFile: (p) => files.has(p),
    });
    expect(found).toBe(real);
  });

  it('ends the whole tree it started when the time runs out', async () => {
    const dir = temp('slow');
    const marker = join(dir, 'late.txt');
    const file = plant(dir, { version: '0.10.0', marker, slow: true });
    const started = Date.now();
    await expect(
      // The system's own tools (ping, sleep) stay on the PATH: the script needs them to wait.
      realRun({
        cwd: dir,
        env: envWith(`${dir}${WIN ? ';' : ':'}${process.env.PATH ?? ''}`),
        timeoutMs: 400,
      })(file, ['--version']),
    ).rejects.toThrow();
    // Well before the 20 s the script would take.
    expect(Date.now() - started).toBeLessThan(10_000);
    // What the script would have written after its wait is never written: it was ended with its children.
    // Its child would write it about 8 s after it starts: long enough for a busy runner to have
    // started taskkill before that.
    await new Promise((done) => setTimeout(done, Math.max(0, started + 9500 - Date.now())));
    expect(existsSync(marker)).toBe(false);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }, 25_000);
});
