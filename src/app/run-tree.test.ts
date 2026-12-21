import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runTree, Sanitizer } from './run-tree.ts';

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
