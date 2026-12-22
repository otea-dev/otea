// The installer's own window (build/installer-look.nsh) is put together through
// customCheckAppRunning, a macro that stands in for the template's own search for a running app.
// electron-builder's templates are not its public interface: an upgrade that changes what the macro
// stands in for, or when it is called, must fail here, not ship an installer that skips the search
// or keeps an unfinished window. Only where the desktop package is installed (CI's desktop job).
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const desktop = join(import.meta.dirname, '..');
const templates = join(desktop, 'node_modules', 'app-builder-lib', 'templates', 'nsis');

/** The lines of a script that say something: no blank ones, no comments, trimmed. */
const lines = (file: string): string[] =>
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith(';') && !line.startsWith('#'));

/** What stands between two lines, the first of them after `from`. */
function between(script: string[], from: string, to: string): string[] {
  const start = script.indexOf(from);
  const end = script.indexOf(to, start + 1);
  expect(start, from).toBeGreaterThanOrEqual(0);
  expect(end, to).toBeGreaterThan(start);
  return script.slice(start + 1, end);
}

// A silent install is made shown only for a restart the person asked from an app that launched it
// silently (--updated /S --force-run): a quit's (no --force-run) and a script's (/S) stay silent.
describe('the installer is shown over /S', () => {
  const build = (file: string) => lines(join(desktop, 'build', file));

  it('only for an update that reopens Otea, and nowhere else', () => {
    const init = between(build('installer.nsh'), '!macro customInit', '!macroend');
    expect(init.slice(0, 5)).toEqual([
      `\${If} \${Silent}`,
      `\${AndIf} \${isUpdated}`,
      `\${AndIf} \${isForceRun}`,
      'SetSilent normal',
      `\${EndIf}`,
    ]);
    const all = ['installer.nsh', 'installer-look.nsh'].flatMap(build);
    expect(all.filter((line) => /\bSetSilent\b/i.test(line))).toEqual(['SetSilent normal']);
  });
});

describe('the installer’s ending of what is left', () => {
  const macro = () =>
    between(lines(join(desktop, 'build', 'installer.nsh')), '!macro oteaEndLeft', '!macroend');

  it('is told the folder with its backslash and the process that runs it', () => {
    expect(macro()).toEqual(
      expect.arrayContaining([
        "System::Call 'kernel32::GetCurrentProcessId() i .r0'",
        'StrCpy $1 "$INSTDIR\\"',
        'System::Call \'kernel32::SetEnvironmentVariable(t "OTEA_ENDING", t r1)\'',
      ]),
    );
  });

  // The command itself, over processes of the test's own, made to name what it would end instead of
  // ending it.
  it.runIf(process.platform === 'win32')(
    'takes what runs under the folder, never its caller nor a neighbouring folder’s',
    async () => {
      const said = macro().find((line) => line.startsWith('nsExec::Exec')) as string;
      const command = said.slice(said.indexOf('-C "') + 4, said.lastIndexOf('"'));
      const kill = '| % { Stop-Process -Id $$_.ProcessId -Force }';
      expect(command).toContain(kill);
      const home = mkdtempSync(join(tmpdir(), 'otea-ending-'));
      const running: ChildProcess[] = [];
      const run = async (folder: string) => {
        mkdirSync(join(home, folder), { recursive: true });
        const program = join(home, folder, 'program.exe');
        if (!existsSync(program)) copyFileSync(process.execPath, program);
        const child = spawn(program, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' });
        running.push(child);
        await once(child, 'spawn');
        return child.pid as number;
      };
      try {
        // A quote in the user's name must not break the command.
        const inside = await run(join('O’Brien', "it's", 'Otea'));
        const caller = await run(join('O’Brien', "it's", 'Otea'));
        await run(join('O’Brien', "it's", 'OteaBeta'));
        const named = execFileSync(
          join(process.env.SystemRoot as string, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            command
              .replace(kill, '| % { $$_.ProcessId }')
              .replaceAll('$$', '$')
              .replace('$0', String(caller)),
          ],
          {
            encoding: 'utf8',
            env: { ...process.env, OTEA_ENDING: `${join(home, 'O’Brien', "it's", 'Otea')}\\` },
          },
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

describe.skipIf(!existsSync(templates))('the installer’s hold on the template', () => {
  const once = () => lines(join(templates, 'include', 'allowOnlyOneInstallerInstance.nsh'));
  const ours = () => lines(join(desktop, 'build', 'installer.nsh'));

  it('does all the template does when it is not replaced', () => {
    const replaced = between(once(), '!ifmacrodef customCheckAppRunning', '!macroend');
    const theirs = replaced.slice(replaced.indexOf('!else') + 1, replaced.indexOf('!endif'));
    expect(theirs).toEqual([
      '!insertmacro IS_POWERSHELL_AVAILABLE',
      '!insertmacro _CHECK_APP_RUNNING',
    ]);
    const macro = between(ours(), '!macro customCheckAppRunning', '!macroend');
    const at = macro.indexOf(theirs[0] as string);
    expect(macro.slice(at, at + theirs.length)).toEqual(theirs);
  });

  // The template asks «(...).Count -gt 0», which Windows PowerShell 5.1 answers with no for a single
  // process (measured on a CI runner): one `otea wait` or `otea mcp` alone outlived the update.
  // What is left is ended by our own command, not the template's kill: that one ends the
  // uninstaller too when the template runs it from the install folder.
  it('ends a lone process, which the template’s search does not find', () => {
    const macro = between(ours(), '!macro customCheckAppRunning', '!macroend');
    expect(macro.slice(macro.indexOf('!insertmacro _CHECK_APP_RUNNING') + 1)).toEqual([
      'Pop $INSTDIR',
      `\${If} $IsPowerShellAvailable == 0`,
      '!insertmacro oteaEndLeft',
      `\${EndIf}`,
    ]);
    expect(ours().filter((line) => line.includes('KILL_PROCESS'))).toEqual([]);
  });

  // The template's search and kill take every program whose path starts with $INSTDIR, so a sibling
  // folder's too (Programs\OteaBeta): they are given the folder with its backslash.
  it('gives the template’s search the install folder with its backslash', () => {
    const macro = between(ours(), '!macro customCheckAppRunning', '!macroend');
    const before = macro.slice(0, macro.indexOf('!insertmacro IS_POWERSHELL_AVAILABLE'));
    expect(before.slice(-2)).toEqual(['Push $INSTDIR', 'StrCpy $INSTDIR "$INSTDIR\\"']);
    for (const name of ['FIND_PROCESS _FILE _RETURN', 'KILL_PROCESS _FILE _FORCE']) {
      const body = between(once(), `!macro ${name}`, '!macroend');
      expect(body.some((line) => line.includes("StartsWith('$INSTDIR'"))).toBe(true);
    }
  });

  it('brings in what the template leaves out when the macro is defined', () => {
    const left = between(once(), '!ifmacrondef customCheckAppRunning', '!endif');
    expect(left).toEqual(['!include "getProcessInfo.nsh"', 'Var pid']);
    expect(ours()).toEqual(expect.arrayContaining(left));
  });

  it('runs customInit inside .onInit, the one place a silent install can be made shown', () => {
    const script = lines(join(templates, 'installer.nsi'));
    expect(between(script, 'Function .onInit', 'FunctionEnd')).toContain('!insertmacro customInit');
  });

  it('is called right after the template shows its banner', () => {
    const section = lines(join(templates, 'installSection.nsh'));
    const oneClick = section.indexOf('!ifdef ONE_CLICK');
    const banner = section.findIndex((line) => line.startsWith('SpiderBanner::Show'));
    const check = section.indexOf('!insertmacro CHECK_APP_RUNNING', oneClick);
    // The long part (the old version out, the new files in) comes after.
    const unpack = section.indexOf('!insertmacro installApplicationFiles');
    expect(oneClick).toBeGreaterThanOrEqual(0);
    expect(banner).toBeGreaterThan(oneClick);
    expect(check).toBeGreaterThan(banner);
    expect(unpack).toBeGreaterThan(check);
  });
});
