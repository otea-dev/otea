// The otea commands the packaged app puts on PATH (bin/otea, bin/otea.cmd), run against a fake app
// laid out as electron-builder lays out the real one, with this Node standing in for the app's
// Electron and a main.ts that prints what it got.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const BIN = fileURLToPath(new URL('../bin/', import.meta.url));
const IS_WIN = process.platform === 'win32';

const ECHO = [
  'const args = process.argv.slice(2);',
  "console.log('flags:' + process.execArgv.join(' '));",
  "console.log('mine:' + (process.env.OTEA_AS_NODE ?? ''));",
  'console.log(JSON.stringify({ args, asNode: process.env.ELECTRON_RUN_AS_NODE }));',
  "process.exit(args.includes('fail') ? 3 : 0);",
].join('\n');

const root = mkdtempSync(join(tmpdir(), 'otea-shims-'));
// Windows holds the fake apps a moment after they end (EPERM), so the cleanup retries.
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

// <app>/<executable> and <app>/<resources>/{bin,otea/src/cli/main.ts}, as the installers leave them.
function fakeApp(executable: string, resources: string): string {
  const app = join(root, `${Math.random()}`.slice(2));
  const res = join(app, resources);
  mkdirSync(join(res, 'bin'), { recursive: true });
  mkdirSync(join(res, 'otea', 'src', 'cli'), { recursive: true });
  writeFileSync(join(res, 'otea', 'src', 'cli', 'main.ts'), ECHO);
  copyFileSync(join(BIN, 'otea'), join(res, 'bin', 'otea'));
  chmodSync(join(res, 'bin', 'otea'), 0o755);
  copyFileSync(join(BIN, 'otea.cmd'), join(res, 'bin', 'otea.cmd'));
  const exe = join(app, executable);
  mkdirSync(join(exe, '..'), { recursive: true });
  try {
    linkSync(process.execPath, exe);
  } catch {
    copyFileSync(process.execPath, exe);
  }
  return res;
}

function run(command: string, args: string[], env?: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true, env });
  const out = result.stdout.trim().split('\n').at(-1) ?? '';
  return {
    status: result.status,
    got: out ? JSON.parse(out) : undefined,
    flags: /^flags:(.*)$/m.exec(result.stdout)?.[1]?.trim(),
    mine: /^mine:(.*)$/m.exec(result.stdout)?.[1]?.trim(),
  };
}

// `otea run` takes the variable from the command it runs only when the launcher set it.
describe('the app commands say when Electron\u2019s variable is theirs', () => {
  it.each([
    ['nobody had set it', {}, '1'],
    ['the person had', { ELECTRON_RUN_AS_NODE: '1' }, ''],
  ])('%s', (_which, given, mine) => {
    const res = fakeApp(IS_WIN ? 'Otea.exe' : 'otea-desktop', 'resources');
    const { ELECTRON_RUN_AS_NODE: _node, OTEA_AS_NODE: _mine, ...clean } = process.env;
    const env = { ...clean, ...given };
    const shim = IS_WIN
      ? run('cmd.exe', ['/d', '/c', join(res, 'bin', 'otea.cmd'), 'start'], env)
      : run(join(res, 'bin', 'otea'), ['start'], env);
    expect(shim.mine).toBe(mine);
    if (IS_WIN) {
      const sh = run('sh', [join(res, 'bin', 'otea').replaceAll('\\', '/'), 'start'], env);
      expect(sh.mine).toBe(mine);
    }
  });
});

// Node warns on every run that type stripping and node:sqlite are experimental; bin/otea.mjs filters
// it, and the app's own commands must too (field study 4: a person saw it on `otea start`).
describe('the app commands keep the experimental-feature notice out of the output', () => {
  it('runs the CLI with Node told to leave it out', () => {
    const res = fakeApp(IS_WIN ? 'Otea.exe' : 'otea-desktop', 'resources');
    const shim = IS_WIN
      ? run('cmd.exe', ['/d', '/c', join(res, 'bin', 'otea.cmd'), 'start'])
      : run(join(res, 'bin', 'otea'), ['start']);
    expect(shim.status).toBe(0);
    expect(shim.flags).toBe('--disable-warning=ExperimentalWarning');
  });
});

describe.runIf(IS_WIN)('otea.cmd', () => {
  it('runs the CLI on the app next to it, as Node, with the arguments as given', () => {
    const res = fakeApp('Otea.exe', 'resources');
    const { status, got } = run('cmd.exe', [
      '/d',
      '/c',
      join(res, 'bin', 'otea.cmd'),
      'show',
      'T-1',
    ]);
    expect(status).toBe(0);
    expect(got).toEqual({ args: ['show', 'T-1'], asNode: '1' });
  });

  it('passes the exit code on', () => {
    const res = fakeApp('Otea.exe', 'resources');
    expect(run('cmd.exe', ['/d', '/c', join(res, 'bin', 'otea.cmd'), 'fail']).status).toBe(3);
  });
});

describe.runIf(!IS_WIN)('bin/otea', () => {
  it('finds the Linux app through the /usr/bin symlink the package makes', () => {
    const res = fakeApp('otea-desktop', 'resources');
    const link = join(root, 'usr-bin-otea');
    symlinkSync(join(res, 'bin', 'otea'), link);
    const { status, got } = run(link, ['next', 'with space']);
    expect(status).toBe(0);
    expect(got).toEqual({ args: ['next', 'with space'], asNode: '1' });
  });

  it('finds the Mac app through the /usr/local/bin symlink, and passes the exit code on', () => {
    const res = fakeApp(join('Contents', 'MacOS', 'Otea'), join('Contents', 'Resources'));
    const link = join(root, 'usr-local-bin-otea');
    symlinkSync(join(res, 'bin', 'otea'), link);
    expect(run(link, ['board']).got).toEqual({ args: ['board'], asNode: '1' });
    expect(run(link, ['fail']).status).toBe(3);
  });
});

// Git Bash on Windows runs the same script against Otea.exe.
describe.runIf(IS_WIN)('bin/otea in Git Bash', () => {
  it('runs the Windows app', () => {
    const res = fakeApp('Otea.exe', 'resources');
    const { status, got } = run('sh', [join(res, 'bin', 'otea').replaceAll('\\', '/'), 'next']);
    expect(status).toBe(0);
    expect(got).toEqual({ args: ['next'], asNode: '1' });
  });

  it('still runs the app when cygpath fails', () => {
    const res = fakeApp('Otea.exe', 'resources');
    const fake = join(root, `fake-cygpath-${Math.random()}`.replace('.', ''));
    mkdirSync(fake, { recursive: true });
    writeFileSync(join(fake, 'cygpath'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(fake, 'cygpath'), 0o755);
    const result = spawnSync('sh', [join(res, 'bin', 'otea').replaceAll('\\', '/'), 'next'], {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, PATH: `${fake}${delimiter}${process.env.PATH ?? ''}` },
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim().split('\n').at(-1) ?? '').args).toEqual(['next']);
  });

  // A shell that does not convert POSIX paths for native programs (opencode's does not) hands the
  // exe /c/Users/... which it reads as D:\c\Users\...; the shim has to pass a Windows path.
  it('hands the native app a Windows path even when the shell does not convert paths', () => {
    const res = fakeApp('Otea.exe', 'resources');
    const result = spawnSync('sh', [join(res, 'bin', 'otea').replaceAll('\\', '/'), 'next'], {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' },
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim().split('\n').at(-1) ?? '').args).toEqual(['next']);
  });
});
