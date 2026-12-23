// The installer's own window (build/installer-look.nsh) is put together through
// customCheckAppRunning, a macro that stands in for the template's own search for a running app.
// electron-builder's templates are not its public interface: an upgrade that changes what the macro
// stands in for, or when it is called, must fail here, not ship an installer that skips the search
// or keeps an unfinished window. Only where the desktop package is installed (CI's desktop job).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

  // With PowerShell the template's search and kill are replaced by our own (installer-ending.test):
  // theirs misses a single process («.Count», Windows PowerShell 5.1), takes a sibling folder's
  // programs (Programs\OteaBeta) and ends the uninstaller run from the install folder. Without it
  // theirs stands, which goes by the program's name. All measured on a CI runner.
  it('searches its own way with PowerShell, and the template’s way without it', () => {
    const replaced = between(once(), '!ifmacrodef customCheckAppRunning', '!macroend');
    const theirs = replaced.slice(replaced.indexOf('!else') + 1, replaced.indexOf('!endif'));
    expect(theirs).toEqual([
      '!insertmacro IS_POWERSHELL_AVAILABLE',
      '!insertmacro _CHECK_APP_RUNNING',
    ]);
    const macro = between(ours(), '!macro customCheckAppRunning', '!macroend');
    expect(macro.slice(macro.indexOf(theirs[0] as string))).toEqual([
      '!insertmacro IS_POWERSHELL_AVAILABLE',
      `\${If} $IsPowerShellAvailable == 0`,
      '!insertmacro oteaEndRunning',
      `\${Else}`,
      '!insertmacro _CHECK_APP_RUNNING',
      `\${EndIf}`,
    ]);
    // What theirs does, and so what ours stands in for: search, ask, end. Nothing more to lose.
    const check = between(once(), '!macro _CHECK_APP_RUNNING', '!macroend');
    const does = check.filter((line) => line.startsWith('!insertmacro'));
    expect(new Set(does.map((line) => line.split(' ')[1]))).toEqual(
      new Set(['FIND_PROCESS', 'KILL_PROCESS']),
    );
  });

  // Run from the install folder, the uninstaller of an update cannot move its own file and must let
  // that one failure pass. The template compares the file's path under that folder, which starts
  // with a backslash, against the bare file name, so ours adds the backslash in the uninstaller.
  it('lets the uninstaller run from the install folder recognise its own file', () => {
    const removal = lines(join(templates, 'uninstaller.nsh'));
    const start = removal.indexOf('Function un.atomicRMDir');
    const top = removal.indexOf(
      'Call un.atomicRMDir',
      removal.indexOf('CreateDirectory "$PLUGINSDIR\\old-install"'),
    );
    expect(removal.slice(top - 1, top)).toEqual(['Push ""']);
    const walk = removal.slice(start, removal.indexOf('FunctionEnd', start));
    expect(walk).toContain('Rename "$INSTDIR$R0\\$R2" "$PLUGINSDIR\\old-install$R0\\$R2"');
    expect(walk).toContain(`StrCmp "$R0\\$R2" "\${UNINSTALL_FILENAME}" 0 +2`);
    expect(lines(join(templates, 'common.nsh'))).toContain(
      `!define UNINSTALL_FILENAME "Uninstall \${PRODUCT_FILENAME}.exe"`,
    );
    // Every use in the templates, so a new one in an upgrade fails here: the define, the installer
    // writing the file and its uninstall strings (no part of the uninstaller), and the comparison.
    const uses = readdirSync(templates, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.ns[hi]$/.test(file))
      .flatMap((file) =>
        lines(join(templates, file))
          .filter((line) => line.includes('UNINSTALL_FILENAME'))
          .map((line) => `${file.replaceAll('\\', '/')}: ${line}`),
      );
    expect(uses.sort()).toEqual([
      `common.nsh: !define UNINSTALL_FILENAME "Uninstall \${PRODUCT_FILENAME}.exe"`,
      `include/installer.nsh: File "/oname=\${UNINSTALL_FILENAME}" "\${UNINSTALLER_OUT_FILE}"`,
      `include/installer.nsh: StrCpy $2 "$INSTDIR\\\${UNINSTALL_FILENAME}"`,
      `uninstaller.nsh: StrCmp "$R0\\$R2" "\${UNINSTALL_FILENAME}" 0 +2`,
    ]);
    // Ours comes after the template's define and before the code that compares.
    const script = lines(join(templates, 'installer.nsi'));
    const header = script.indexOf('!insertmacro customHeader');
    expect(header).toBeGreaterThan(script.indexOf('!include "common.nsh"'));
    expect(script.indexOf('!include "uninstaller.nsh"')).toBeGreaterThan(header);
    const macro = between(ours(), '!macro customHeader', '!macroend');
    const open = macro.indexOf('!ifdef BUILD_UNINSTALLER');
    expect(macro.slice(open, open + 4)).toEqual([
      '!ifdef BUILD_UNINSTALLER',
      '!undef UNINSTALL_FILENAME',
      `!define UNINSTALL_FILENAME "\\Uninstall \${PRODUCT_FILENAME}.exe"`,
      '!endif',
    ]);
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
