import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { processStartNow } from './process-start.ts';
import { endNoted, endTree, runTree, Sanitizer, spawnWatched } from './run-tree.ts';

// What a command prints is text and nothing else, however it was cut into chunks; and no process of a
// command survives the one that started it, however that one ended.

const RUN_TREE = pathToFileURL(fileURLToPath(new URL('./run-tree.ts', import.meta.url))).href;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (ready: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error('Timed out waiting for the condition');
    await new Promise((done) => setTimeout(done, 50));
  }
};

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  dir = undefined;
});

describe('what a command prints', () => {
  const clean = (...chunks: string[]) => {
    const sanitizer = new Sanitizer();
    return chunks.map((chunk) => sanitizer.push(chunk)).join('');
  };

  it('has every control sequence taken out, the one that writes the clipboard among them', () => {
    expect(clean('\x1b[31mred\x1b[0m and \x1b[2K\x1b[1;1Hplain')).toBe('red and plain');
    // OSC 52 writes the clipboard; OSC 0 sets a title; both end with BEL or ST.
    expect(clean('a\x1b]52;c;ZXZpbA==\x07b\x1b]0;title\x1b\\c')).toBe('abc');
    expect(clean('x\x1bPdevice string\x1b\\y\x1b_apc\x1b\\z')).toBe('xyz');
    expect(clean('bell\x07 nul\x00 bs\x08 del\x7f c1\x9b31m')).toBe('bell nul bs del c1');
  });

  it('is whole again over chunk borders: an escape or a character cut in two is gone, never half', () => {
    expect(clean('ok \x1b', '[3', '1mred\x1b]5', '2;c;ZXZpbA', '==\x07 done')).toBe('ok red done');
    expect(clean('a\x1b]0;ti', 'tle\x1b', '\\b')).toBe('ab');
  });

  it('has the characters that mislead taken out: bidi overrides, zero-width and byte order marks', () => {
    expect(clean('ok \u202e txt.exe\u202c \u200b\u2066x\u2069\ufeff!')).toBe('ok  txt.exe x!');
    expect(clean('line\ttab\r\nnext\n')).toBe('line\ttab\r\nnext\n');
  });

  it('comes out of a real command clean, with a multi-byte character split between two writes', async () => {
    const out = await runTree(
      `node -e "const b=Buffer.from('é ñ 漢');process.stdout.write(b.subarray(0,1));setTimeout(()=>{process.stdout.write(b.subarray(1));process.stdout.write('\\x1b]52;c;ZXZpbA==\\x07 \\x1b[31mred\\x1b[0m \\u202e')},100)"`,
      [],
      { cwd: tmpdir(), timeoutMs: 20_000, shell: true },
    );
    expect(out.code).toBe(0);
    expect(out.output).toBe('é ñ 漢 red ');
  });
});

// macOS can miss a process that is being started while the group is signalled: the group here is a
// stand-in that loses one member at each signal, as such a system would.
describe('ending a command’s process group', () => {
  const group = (members: number) => {
    const left = { members, signals: 0 };
    return {
      left,
      kill: (pid: number) => {
        if (pid !== -123) throw new Error(`not the group: ${pid}`);
        if (left.members === 0) throw new Error('ESRCH');
        left.signals++;
        left.members--;
      },
    };
  };
  const child = { pid: 123, kill: () => true };

  it('goes on, before it returns, until none of it is left', () => {
    const { left, kill } = group(3);

    endTree(child, kill, 'darwin');

    expect(left).toEqual({ members: 0, signals: 3 });
  });

  it('gives up after a short while on a group that never empties', () => {
    const { left, kill } = group(Number.POSITIVE_INFINITY);
    const from = Date.now();

    endTree(child, kill, 'darwin');

    expect(left.signals).toBeGreaterThan(1);
    // Its own limit is half a second: the rest is what a busy machine may add.
    expect(Date.now() - from).toBeLessThan(5_000);
  });

  // Elsewhere a group that only holds processes already ended still takes a signal.
  it('signals once where the signal misses nothing', () => {
    const { left, kill } = group(3);

    endTree(child, kill, 'linux');

    expect(left.signals).toBe(1);
  });
});

// `taskkill` does not throw when it fails or runs out of time: it says so, and what it was to end
// still has to be. A PATH without it, or with another program under its name, makes it fail.
describe.runIf(process.platform === 'win32')('a tree whose end taskkill does not do', () => {
  const sleeper = () =>
    spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  const onPath = (path: string, run: () => void) => {
    const kept = process.env.PATH;
    process.env.PATH = path;
    try {
      run();
    } finally {
      process.env.PATH = kept;
    }
  };

  it.each(['cannot be run', 'says it failed'])(
    'is ended by the process handle, when taskkill %s',
    async (how) => {
      dir = mkdtempSync(join(tmpdir(), 'otea-taskkill-'));
      // A program that knows nothing of `/PID` exits saying so.
      if (how === 'says it failed') {
        const other = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe');
        copyFileSync(other, join(dir, 'taskkill.exe'));
      }
      const child = sleeper();
      try {
        onPath(how === 'says it failed' ? dir : '', () => endTree(child));
        await until(() => child.exitCode !== null || child.signalCode !== null, 10_000);
      } finally {
        child.kill();
      }
    },
    30_000,
  );

  // With no handle, the id may be another process's by the time taskkill has failed: only the process
  // noted with it is ended.
  it.each([
    ['the process noted', 0, 'ended'],
    ['another by then', -60_000, 'runs'],
  ])(
    'ends by its id only the process noted, here %s',
    async (_which, shift, left) => {
      const child = sleeper();
      try {
        const gone = new Promise<string>((done) => child.once('exit', () => done('ended')));
        const started = processStartNow(child.pid as number);
        expect(started).toBeDefined();
        onPath('', () =>
          endNoted(child.pid as number, (started as number) + shift, processStartNow),
        );
        const wait = left === 'ended' ? 10_000 : 2_000;
        const runs = new Promise((done) => setTimeout(done, wait, 'runs'));
        expect(await Promise.race([gone, runs])).toBe(left);
      } finally {
        child.kill();
      }
    },
    60_000,
  );

  // The command's watchdog is what ends its tree once Otea is gone: it is not ended in its place.
  it('keeps the watchdog, which ends the command once the process that ran it goes', async () => {
    dir = mkdtempSync(join(tmpdir(), 'otea-run-tree-'));
    const pidFile = join(dir, 'child-pid').replace(/\\/g, '/');
    const command = `"${process.execPath}" -e "require('fs').writeFileSync('${pidFile}', String(process.pid)); setTimeout(()=>{}, 60000)"`;
    const script = join(dir, 'parent.mjs');
    writeFileSync(
      script,
      [
        `import { runTree } from ${JSON.stringify(RUN_TREE)};`,
        `const running = runTree(${JSON.stringify(command)}, [], { cwd: ${JSON.stringify(dir)}, timeoutMs: 8000, shell: true });`,
        // The watchdog started with the PATH: only this process's own taskkill is not found.
        "process.env.PATH = '';",
        'await running;',
        'process.exit(0);',
      ].join('\n'),
    );
    const parent = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', script], {
      stdio: 'ignore',
      windowsHide: true,
    });
    let pid = 0;
    try {
      await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '', 30_000);
      pid = Number(readFileSync(pidFile, 'utf8'));
      await until(() => parent.exitCode !== null, 30_000);
      await until(() => !alive(pid), 15_000);
    } finally {
      parent.kill();
      if (pid > 0 && alive(pid)) process.kill(pid);
    }
  }, 90_000);
});

describe('what a command leaves behind when the process that ran it ends', () => {
  // A process of its own that runs one long command through runTree, as `otea handoff` does.
  const start = () => {
    dir = mkdtempSync(join(tmpdir(), 'otea-run-tree-'));
    // The command writes its own pid, then waits for two minutes.
    const command = `node -e "require('fs').writeFileSync('${pidFile().replace(/\\/g, '/')}', String(process.pid)); setTimeout(()=>{}, 120000)"`;
    const script = join(dir, 'parent.mjs');
    writeFileSync(
      script,
      `import { runTree } from ${JSON.stringify(RUN_TREE)};\nawait runTree(${JSON.stringify(command)}, [], { cwd: ${JSON.stringify(dir)}, timeoutMs: 600000, shell: true });\n`,
    );
    return spawn(process.execPath, ['--disable-warning=ExperimentalWarning', script], {
      stdio: 'ignore',
    });
  };
  const pidFile = () => join(dir ?? '', 'child-pid');

  // The pid is in the file only once the command has written it: the file exists from when it opens
  // it, and a read in between is '' (Number('') is 0, a process that is "alive" and never ends).
  const written = () => existsSync(pidFile()) && readFileSync(pidFile(), 'utf8') !== '';

  it('ends it when the process is killed with no chance to end anything', async () => {
    const parent = start();
    // `dir` exists once started; the command writes its pid when it runs.
    await until(written, 30_000);
    const pid = Number(readFileSync(pidFile(), 'utf8'));
    expect(alive(pid)).toBe(true);
    parent.kill('SIGKILL');
    await until(() => !alive(pid), 15_000);
  }, 60_000);

  it.skipIf(process.platform === 'win32')(
    'ends it when the process is told to stop, as a harness does',
    async () => {
      const parent = start();
      await until(written, 30_000);
      const pid = Number(readFileSync(pidFile(), 'utf8'));
      parent.kill('SIGTERM');
      await until(() => !alive(pid), 15_000);
    },
    60_000,
  );
});

// Under the desktop app the watchdog runs as Node by a variable: the command gets it only as it was.
describe('a command run under a watchdog with its own input and output', () => {
  it.each([
    ['unset', undefined, null],
    ['set by the person', '7', '7'],
  ])(
    'gets Electron\u2019s variable as it was: %s',
    async (_which, given, seen) => {
      dir = mkdtempSync(join(tmpdir(), 'otea-watched-'));
      const out = join(dir, 'seen.json');
      const { ELECTRON_RUN_AS_NODE: _ours, ...env } = process.env;
      const child = spawnWatched(
        process.execPath,
        [
          '-e',
          `require('node:fs').writeFileSync(process.argv[1], JSON.stringify(process.env.ELECTRON_RUN_AS_NODE ?? null))`,
          out,
        ],
        {
          cwd: dir,
          env: given === undefined ? env : { ...env, ELECTRON_RUN_AS_NODE: given },
          name: 'node',
          electron: true,
        },
      );
      const code = await new Promise((done) => child.once('exit', done));
      expect(code).toBe(0);
      expect(JSON.parse(readFileSync(out, 'utf8'))).toBe(seen);
    },
    60_000,
  );
});
