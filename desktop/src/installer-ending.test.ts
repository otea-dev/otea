// The installer's own search for what runs from the install folder, and its end of it (oteaLeft,
// build/installer.nsh): the command, run over processes of the test's own without what ends them.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const macro = () => {
  const script = readFileSync(join(import.meta.dirname, '..', 'build', 'installer.nsh'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim());
  const start = script.indexOf('!macro oteaLeft END');
  expect(start).toBeGreaterThanOrEqual(0);
  return script.slice(start + 1, script.indexOf('!macroend', start));
};

describe('the installer’s search for what runs', () => {
  // NSIS drops a backslash put at the end of $INSTDIR, so the folder is built in another variable.
  it('is told the folder with its backslash and the process that runs it', () => {
    expect(macro()).toEqual(
      expect.arrayContaining([
        "System::Call 'kernel32::GetCurrentProcessId() i .r0'",
        'StrCpy $1 "$INSTDIR\\"',
        'System::Call \'kernel32::SetEnvironmentVariable(t "OTEA_ENDING", t r1)\'',
      ]),
    );
  });

  it.runIf(process.platform === 'win32')(
    'takes what runs under the folder, one alone too, never its caller nor a neighbour’s',
    async () => {
      const said = macro().find((line) => line.startsWith('nsExec::Exec')) as string;
      // As NSIS makes it: the macro's argument left empty, then `$$` for `$`.
      const command = (caller: number) =>
        said
          .slice(said.indexOf('-C "') + 4, said.lastIndexOf('"'))
          // biome-ignore lint/suspicious/noTemplateCurlyInString: NSIS's own words
          .replace('${END}', '')
          .replace('$0', String(caller))
          .replaceAll('$$', () => '$');
      // Never run with anything that ends a process in it.
      expect(command(0)).not.toContain('Stop-Process');
      const home = mkdtempSync(join(tmpdir(), 'otea-ending-'));
      // A quote in the user's name must not break the command.
      const root = join(home, "O'Brien it’s");
      const running: ChildProcess[] = [];
      const run = async (folder: string) => {
        mkdirSync(join(root, folder), { recursive: true });
        const program = join(root, folder, 'program.exe');
        if (!existsSync(program)) copyFileSync(process.execPath, program);
        const child = spawn(program, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' });
        running.push(child);
        await once(child, 'spawn');
        return child.pid as number;
      };
      const ask = (script: string) =>
        spawnSync(
          join(process.env.SystemRoot as string, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
          ['-NoProfile', '-NonInteractive', '-Command', script],
          { encoding: 'utf8', env: { ...process.env, OTEA_ENDING: `${join(root, 'Otea')}\\` } },
        );
      try {
        const caller = await run('Otea');
        await run('OteaBeta');
        // Only the caller under the folder, and a neighbour: nothing is there.
        expect(ask(command(caller)).status).toBe(1);
        const inside = await run('Otea');
        expect(ask(command(caller)).status).toBe(0);
        const named = ask(command(caller).replace(/; if \(.*$/, '; $left | % { $_.ProcessId }'));
        expect(named.stdout.split(/\s+/).filter(Boolean).map(Number)).toEqual([inside]);
      } finally {
        for (const child of running) child.kill();
        await Promise.all(
          running.map((child) => child.exitCode ?? child.signalCode ?? once(child, 'exit')),
        );
        rmSync(home, { recursive: true, force: true, maxRetries: 10 });
      }
    },
    60_000,
  );
});
