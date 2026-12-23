// The installer's own search for what runs from the install folder, and its end of it (oteaLeft,
// build/installer.nsh): the commands, run over processes of the test's own.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as after } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

const installer = () =>
  readFileSync(join(import.meta.dirname, '..', 'build', 'installer.nsh'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim());

const macro = (head: string) => {
  const script = installer();
  const start = script.indexOf(head);
  expect(start, head).toBeGreaterThanOrEqual(0);
  return script.slice(start + 1, script.indexOf('!macroend', start));
};

describe('the installer’s search for what runs', () => {
  // NSIS drops a backslash put at the end of $INSTDIR, so the folder is built in another variable.
  it('is told the folder with its backslash and the process that runs it', () => {
    expect(macro('!macro oteaLeft END')).toEqual(
      expect.arrayContaining([
        "System::Call 'kernel32::GetCurrentProcessId() i .r0'",
        'StrCpy $1 "$INSTDIR\\"',
        'System::Call \'kernel32::SetEnvironmentVariable(t "OTEA_ENDING", t r1)\'',
      ]),
    );
  });

  // An install given up takes its flag with it: an Otea opened again would wait minutes on it.
  it('gives up only by the way that takes its flag with it', () => {
    expect(macro('!macro oteaQuit')).toEqual([
      '!ifndef BUILD_UNINSTALLER',
      'Delete "$APPDATA\\Otea\\installing"',
      '!endif',
      'Quit',
    ]);
    expect(installer().filter((line) => /^Quit\b/.test(line))).toHaveLength(1);
  });

  it.runIf(process.platform === 'win32')(
    'ends what runs under the folder, one alone too, never its caller nor a neighbour’s',
    async () => {
      const said = macro('!macro oteaLeft END').find((line) =>
        line.startsWith('nsExec::Exec'),
      ) as string;
      // What the macro is inserted with: nothing, to look, and the end of what was found.
      const ending = macro('!macro oteaEndRunning')
        .filter((line) => line.startsWith('!insertmacro oteaLeft'))
        .map((line) => line.slice(line.indexOf('"') + 1, line.lastIndexOf('"')))
        .find(Boolean) as string;
      const home = mkdtempSync(join(tmpdir(), 'otea-ending-'));
      // A quote in the user's name must not break the command.
      const root = join(home, "O'Brien it’s");
      const running: ChildProcess[] = [];
      const run = async (folder: string) => {
        mkdirSync(join(root, folder), { recursive: true });
        const program = join(root, folder, 'program.exe');
        if (!existsSync(program)) copyFileSync(process.execPath, program);
        const child = spawn(program, ['-e', 'setTimeout(() => {}, 120_000)'], { stdio: 'ignore' });
        running.push(child);
        await once(child, 'spawn');
        return child;
      };
      // The command as NSIS makes it (the macro's argument in place, then `$$` for `$`), fenced:
      // whatever its words say, it can only find and end what this test started.
      const ask = (caller: ChildProcess, end: string) => {
        const command = said
          .slice(said.indexOf('-C "') + 4, said.lastIndexOf('"'))
          // biome-ignore lint/suspicious/noTemplateCurlyInString: NSIS's own words
          .replace('${END}', () => end)
          .replace('$0', String(caller.pid))
          .replaceAll('$$', () => '$');
        const fence = [
          "$mine = $env:OTEA_MINE -split ','",
          'function Get-CimInstance { CimCmdlets\\Get-CimInstance @args | ? { $mine -contains $_.ProcessId } }',
          'function Stop-Process { param($Id, [switch]$Force) if ($mine -contains $Id) { Microsoft.PowerShell.Management\\Stop-Process -Id $Id -Force:$Force } }',
          command,
        ].join('; ');
        return spawnSync(
          join(process.env.SystemRoot as string, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
          ['-NoProfile', '-NonInteractive', '-Command', fence],
          {
            encoding: 'utf8',
            env: {
              ...process.env,
              OTEA_ENDING: `${join(root, 'Otea')}\\`,
              OTEA_MINE: running.map((child) => child.pid).join(','),
            },
          },
        );
      };
      const alive = (child: ChildProcess) => {
        try {
          return process.kill(child.pid as number, 0);
        } catch {
          return false;
        }
      };
      try {
        const caller = await run('Otea');
        const beside = await run('OteaBeta');
        // A comparison by culture skips a soft hyphen, and would take this folder for Otea's.
        const alike = await run('Ot\u00ADea');
        // Only the caller under the folder, and neighbours: nothing is there.
        expect(ask(caller, '').status).toBe(1);
        const inside = await run('Otea');
        expect(ask(caller, '').status).toBe(0);
        const ended = once(inside, 'exit').then(() => true);
        ask(caller, ending);
        expect(await Promise.race([ended, after(10_000, false)])).toBe(true);
        expect([caller, beside, alike].map(alive)).toEqual([true, true, true]);
        expect(ask(caller, '').status).toBe(1);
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
