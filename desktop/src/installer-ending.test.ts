// What the installer ends after the template's own search (oteaEndLeft, build/installer.nsh): its
// command, run over processes of the test's own and made to name what it would end instead of
// ending it.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const macro = () => {
  const script = readFileSync(join(import.meta.dirname, '..', 'build', 'installer.nsh'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim());
  const start = script.indexOf('!macro oteaEndLeft');
  expect(start).toBeGreaterThanOrEqual(0);
  return script.slice(start + 1, script.indexOf('!macroend', start));
};

describe('the installer’s ending of what is left', () => {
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
    'takes what runs under the folder, never its caller nor a neighbouring folder’s',
    async () => {
      const said = macro().find((line) => line.startsWith('nsExec::Exec')) as string;
      const command = said.slice(said.indexOf('-C "') + 4, said.lastIndexOf('"'));
      const kill = '| % { Stop-Process -Id $$_.ProcessId -Force }';
      // Never run with anything that ends a process left in it.
      expect(command).toContain(kill);
      const listing = command
        .replace(kill, () => '| % { $_.ProcessId }')
        .replaceAll('$$', () => '$');
      expect(listing).not.toContain('Stop-Process');
      const home = mkdtempSync(join(tmpdir(), 'otea-ending-'));
      // A quote in the user's name must not break the command.
      const root = join(home, 'O’Brien', 'it’s', "o'clock");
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
      try {
        const inside = await run('Otea');
        const caller = await run('Otea');
        await run('OteaBeta');
        const named = execFileSync(
          join(process.env.SystemRoot as string, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
          ['-NoProfile', '-NonInteractive', '-Command', listing.replace('$0', String(caller))],
          { encoding: 'utf8', env: { ...process.env, OTEA_ENDING: `${join(root, 'Otea')}\\` } },
        );
        expect(named.split(/\s+/).filter(Boolean).map(Number)).toEqual([inside]);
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
