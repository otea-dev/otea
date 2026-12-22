// The installer's own window (build/installer-look.nsh) is put together through
// customCheckAppRunning, a macro that stands in for the template's own search for a running app.
// electron-builder's templates are not its public interface: an upgrade that changes what the macro
// stands in for, or when it is called, must fail here, not ship an installer that skips the search
// or keeps an unfinished window. Only where the desktop package is installed (CI's desktop job).
import { existsSync, readFileSync } from 'node:fs';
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
  // process (measured on a CI runner): one `otea wait` or `otea mcp` alone outlived the update. Its
  // kill is a pipeline, which ends one as well as several.
  it('ends a lone process, which the template’s search does not find', () => {
    const macro = between(ours(), '!macro customCheckAppRunning', '!macroend');
    expect(macro.slice(macro.indexOf('!insertmacro _CHECK_APP_RUNNING') + 1)).toEqual([
      `\${If} $IsPowerShellAvailable == 0`,
      `!insertmacro KILL_PROCESS "\${APP_EXECUTABLE_FILENAME}" 1`,
      `\${EndIf}`,
    ]);
    const kill = between(once(), '!macro KILL_PROCESS _FILE _FORCE', '!macroend');
    expect(kill.some((line) => line.includes('| % { Stop-Process '))).toBe(true);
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
