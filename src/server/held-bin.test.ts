import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { heldEnv } from './harnesses.ts';
import { writeHeldOtea } from './held-bin.ts';

const root = mkdtempSync(join(tmpdir(), 'otea-held-bin-'));
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

const repo = join(import.meta.dirname, '..', '..');
const { version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as {
  version: string;
};
const windows = process.platform === 'win32';
// Git's shell, the one an agent's commands run in on Windows.
const gitBash = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe');

describe('the otea the held program runs', () => {
  // A CLI in a folder whose name every shell would read something into.
  const odd = join(root, "an app's 100% %USERPROFILE% folder");
  const main = join(odd, 'main.mjs');
  mkdirSync(odd);
  writeFileSync(join(odd, 'package.json'), JSON.stringify({ version }));
  writeFileSync(
    main,
    `await import(${JSON.stringify(pathToFileURL(join(repo, 'bin', 'otea.mjs')).href)});\n`,
  );

  const home = join(root, 'home');
  const written = () =>
    writeHeldOtea(home, { execPath: process.execPath, execArgv: [], main, electron: undefined });
  const env = (folder: string) => ({
    ...heldEnv({ PATH: '', OTEA_HOME: home }, folder),
    OTEA_NO_UPDATE_CHECK: '1',
    ...(windows ? { SystemRoot: process.env.SystemRoot, PATHEXT: '.EXE;.CMD' } : {}),
  });

  it('is found on an otherwise empty PATH and runs this Otea', () => {
    const folder = written();
    const shells: [string, string[]][] = windows
      ? [
          [process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', 'otea --version']],
          ...(existsSync(gitBash)
            ? [[gitBash, ['--noprofile', '--norc', '-c', 'otea --version']] as [string, string[]]]
            : []),
        ]
      : [['/bin/sh', ['-c', 'otea --version']]];

    for (const [shell, args] of shells) {
      const out = execFileSync(shell, args, { env: env(folder), encoding: 'utf8', cwd: root });
      expect(out.trim(), shell).toContain(version);
    }
  });

  // `otea run` takes Electron's variable from the command it runs only when a launcher set it.
  it('says when the variable that runs it on Electron is its own', () => {
    const says = join(odd, 'says.mjs');
    writeFileSync(
      says,
      `console.log(JSON.stringify([process.env.ELECTRON_RUN_AS_NODE ?? null, process.env.OTEA_AS_NODE ?? null]));\n`,
    );
    const folder = writeHeldOtea(home, {
      execPath: process.execPath,
      execArgv: [],
      main: says,
      electron: '35',
    });
    const [shell, args] = windows
      ? [process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', 'otea']]
      : ['/bin/sh', ['-c', 'otea']];
    const read = (given: Record<string, string>) =>
      JSON.parse(
        execFileSync(shell, args, {
          env: { ...env(folder), ...given },
          encoding: 'utf8',
          cwd: root,
        }),
      );
    expect(read({})).toEqual(['1', '1']);
    expect(read({ ELECTRON_RUN_AS_NODE: '1' })).toEqual(['1', null]);
  });

  it('is kept out of the folders the program may write', () => {
    const folder = written();
    expect(relative(home, folder).startsWith('..')).toBe(true);
    // Nothing to write the second time: the same folder.
    expect(written()).toBe(folder);
  });
});
