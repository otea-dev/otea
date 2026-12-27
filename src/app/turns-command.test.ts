import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { programName, resolveCommand, shimTarget } from './turns-command.ts';

// What a command line becomes before it starts: no shell, so that nothing in an argument is read as
// anything but itself. No process is started here (src/cli/run-turn.test.ts starts them).

const NPM_SHIM = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
  '',
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  '  SET "_prog=node"',
  '  SET PATHEXT=%PATHEXT:;.JS;=;%',
  ')',
  '',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%" --no-warnings "%dp0%\\..\\tool\\cli.js" %*',
].join('\r\n');

const PNPM_SHIM = [
  '@SETLOCAL',
  '@IF NOT DEFINED NODE_PATH (',
  '  @SET "NODE_PATH=C:\\store\\a;C:\\store\\b"',
  ') ELSE (',
  '  @SET "NODE_PATH=C:\\store\\a;C:\\store\\b;%NODE_PATH%"',
  ')',
  '@IF EXIST "%~dp0\\node.exe" (',
  '  "%~dp0\\node.exe"  "%~dp0\\..\\tool\\cli.js" %*',
  ') ELSE (',
  '  @SET PATHEXT=%PATHEXT:;.JS;=;%',
  '  node  "%~dp0\\..\\tool\\cli.js" %*',
  ')',
].join('\r\n');

describe('the program\u2019s name, which is all of the command line that is kept', () => {
  it('is the file\u2019s name without its folder or extension', () => {
    expect(programName('C:\\Program Files\\nodejs\\npm.cmd')).toBe('npm');
    expect(programName('./scripts/train.sh')).toBe('train');
    expect(programName('node')).toBe('node');
  });
});

describe('a shim of npm or pnpm', () => {
  it('names the script it runs, with node\u2019s own flags', () => {
    expect(shimTarget(NPM_SHIM)).toEqual({ to: '..\\tool\\cli.js', flags: ['--no-warnings'] });
  });

  it('keeps the module folders pnpm gives it', () => {
    expect(shimTarget(PNPM_SHIM)).toEqual({
      to: '..\\tool\\cli.js',
      flags: [],
      nodePath: 'C:\\store\\a;C:\\store\\b',
    });
  });

  it('names a program it runs by itself', () => {
    const native = NPM_SHIM.replace(/^endLocal.*$/m, '"%dp0%\\..\\tool\\bin\\tool.exe"   %*');
    expect(shimTarget(native)).toEqual({ to: '..\\tool\\bin\\tool.exe', flags: [] });
  });

  it('is not guessed at when it does anything more', () => {
    expect(shimTarget(`@SET FOO=bar\r\n${NPM_SHIM}`)).toBeUndefined();
    expect(shimTarget('@echo off\r\ngradle %*')).toBeUndefined();
  });

  it.each([
    ['sets a variable on the line that runs', 'set X=1 & node "%~dp0\\..\\tool\\cli.js" %*'],
    ['changes the code page there', 'chcp 65001 >nul & "%_prog%" "%dp0%\\..\\tool\\cli.js" %*'],
    ['changes folder there', 'cd /d "%~dp0" && node "%~dp0\\x.js" %*'],
    ['does more after endLocal', 'endlocal & goto x & set FOO=1'],
    ['adds to a line it may have', '@SET PATHEXT=%PATHEXT% & set FOO=1'],
    ['adds to the line that names node', 'SET "_prog=node" & set FOO=1'],
    ['has a condition of its own', '@IF NOT DEFINED FOO ('],
    ['runs a second script', 'node "%~dp0\\other.js" %*'],
  ])('is not guessed at when it %s', (_what, line) => {
    expect(shimTarget(`${NPM_SHIM}\r\n${line}`)).toBeUndefined();
  });
});

describe.runIf(process.platform === 'win32')('on Windows', () => {
  let dir: string;
  let env: Record<string, string>;
  const resolved = (...command: string[]) => resolveCommand(command, dir, env, 'win32');

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'otea-command-'));
    mkdirSync(join(dir, 'a bin'));
    mkdirSync(join(dir, 'tool'));
    writeFileSync(join(dir, 'tool', 'cli.js'), '');
    writeFileSync(join(dir, 'a bin', 'tool.cmd'), NPM_SHIM);
    writeFileSync(join(dir, 'a bin', 'prog.exe'), '');
    writeFileSync(join(dir, 'build.bat'), '@echo %*');
    writeFileSync(join(dir, 'train.ps1'), '');
    env = {
      Path: [join(dir, 'a bin'), dirname(process.execPath)].join(';'),
      PATHEXT: '.COM;.EXE;.BAT;.CMD;.PS1',
    };
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }));

  it('starts a program as it is, every argument untouched', () => {
    const args = ['a b', '"quoted"', '100%', 'a&b', '^', ''];
    expect(resolved('prog', ...args)).toEqual({
      ok: true,
      file: join(dir, 'a bin', 'prog.exe'),
      args,
    });
  });

  it('runs a shim\u2019s script with node, with no cmd to read the arguments again', () => {
    const found = resolved('tool', 'x & del y', '%PATH%');
    expect(found).toMatchObject({
      ok: true,
      args: ['--no-warnings', join(dir, 'tool', 'cli.js'), 'x & del y', '%PATH%'],
    });
    expect(found.ok && found.file.toLowerCase().endsWith('node.exe')).toBe(true);
  });

  it('gives cmd a batch file it cannot read around, every argument in quotes', () => {
    const found = resolved('.\\build', 'a b', 'x&y', 'back\\');
    expect(found).toMatchObject({
      ok: true,
      verbatim: true,
      args: ['/d', '/s', '/c', `""${join(dir, 'build.bat')}" "a b" "x&y" "back\\\\""`],
    });
    expect(found.ok && found.file.toLowerCase().endsWith('cmd.exe')).toBe(true);
  });

  it('refuses what cmd would read as something else, and names no argument', () => {
    for (const bad of ['say "no"', '100% secret', 'now!', 'two\nlines']) {
      const found = resolved('.\\build', bad);
      expect(found).toMatchObject({ ok: false, code: 'refused' });
      expect(found.ok ? '' : found.why).not.toContain('secret');
    }
  });

  it('says so for what needs a shell of its own, and for what is not there', () => {
    expect(resolved('.\\train.ps1')).toMatchObject({ ok: false, code: 'refused' });
    expect(resolved('no-such-program', '--token=secret')).toEqual({
      ok: false,
      code: 'not_found',
      why: 'no program "no-such-program" was found on the PATH',
    });
    // The folder the command runs in is not searched for a bare name.
    expect(resolved('build')).toMatchObject({ ok: false, code: 'not_found' });
  });
});
