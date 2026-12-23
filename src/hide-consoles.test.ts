import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// On Windows a child of a process with no console (an agent's harness, the MCP server a GUI agent
// starts) opens a console window of its own unless it is asked not to; a test run once flashed dozens.
// Every call that starts a process in the product says `windowsHide: true`, or is listed here with
// the reason it must not. (Tests hide theirs in src/test-hide-consoles.ts.)
const ALLOWED: Record<string, string> = {
  'src/cli/opener.ts': 'opens the person a browser: a window they must see, and a GUI process',
  'src/cli/testing.ts': 'a helper of the tests: they hide theirs in src/test-hide-consoles.ts',
  'desktop/src/main.ts:osascript': 'macOS only',
};

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CALL = /(?<![.\w])(spawn|spawnSync|execFile|execFileSync|exec|execSync|fork|nodeSpawn)\(/g;

function files(dir: string, wanted: (name: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : files(path, wanted);
    return wanted(entry.name) ? [path] : [];
  });
}
const sources = (dir: string) =>
  files(dir, (name) => /\.ts$/.test(name) && !/\.(test|d)\.ts$/.test(name));

// The object a place in the text stands in, from its opening brace to the matching one.
function objectAt(text: string, at: number): string {
  let from = at;
  for (let depth = 0; from > 0; from--) {
    if (text[from] === '}') depth++;
    if (text[from] === '{' && depth-- === 0) break;
  }
  let to = at;
  for (let depth = 0; to < text.length; to++) {
    if (text[to] === '{') depth++;
    if (text[to] === '}' && depth-- === 0) break;
  }
  return text.slice(from, to + 1);
}

// The text of the call from its opening parenthesis to the matching one.
function callAt(text: string, open: number): string {
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if (text[at] === '(') depth++;
    if (text[at] === ')' && --depth === 0) return text.slice(open, at + 1);
  }
  return text.slice(open);
}

// A call that starts a process, also one reached through its module
// (`childProcess.spawn(…)`).
const ANY_CALL = /(?<!\w)(spawn|spawnSync|execFile|execFileSync|exec|execSync|fork|nodeSpawn)\(/g;
// A `detached` option: what follows the colon, its name where it is written short, or what is set
// on options afterwards. In a program written as a list of strings it follows a quote.
const DETACHED =
  /(?:[{,'"`]|^)\s*detached\s*(?::\s*([^,;}\n]+)|(?=[,}]))|\.detached\s*=(?!=)\s*([^;\n]+)/gm;
// The values that plainly leave a child attached on Windows. A value ends at a quote that does not
// open another in it: the one that closes the line of a program written as a list of strings.
const NOT_ON_WINDOWS = new Set(['false', "process.platform !== 'win32'"]);
const attached = (value: string) =>
  NOT_ON_WINDOWS.has(/^(?:[^'"`]|'[^']*'|"[^"]*"|`[^`]*`)*/.exec(value)?.[0].trim() ?? '');
const SHELL_PROGRAM = /\b(?:cmd|bash)\.exe\b|(['"`])(?:cmd|bash)\1|\bGIT_BASH\b/;
// By name, as a shorthand or with a value: only `windowsHide: false` asks for the window.
const HIDDEN = /\bwindowsHide\b(?!\s*:\s*false\b)/;
const SHELL_OPTION = /\bshell\s*:\s*([^,;}\n]+)/g;
const asksShell = (text: string) =>
  [...text.matchAll(SHELL_OPTION)].some(([, value = '']) => !attached(value));

// The name an object that starts at `from` is kept under, where it is.
function keptAs(text: string, from: number): RegExp | undefined {
  const name = /([\w$]+)(?:\s*:\s*[\w$.<>]+)?\s*=\s*$/.exec(text.slice(0, from))?.[1];
  return name === undefined
    ? undefined
    : new RegExp(`(?<![\\w$.])${name.replaceAll('$', '\\$')}(?![\\w$])`);
}

// The lines of a text, a program written as text in it too, where a child that may be detached on
// Windows shows a window: it is not asked to hide its console, or it runs through a shell (cmd or
// bash, `shell`, `execSync`), and what a shell started so runs opens one whatever `windowsHide`
// says. May be detached: any value of the option but those of NOT_ON_WINDOWS. An object is a child's
// options when it names `stdio`, stands inside a call that starts a process or is kept under a name
// such a call gets; anywhere else it is only data. Options set afterwards are not read with their
// object, so a file that starts processes sets none. (`exec` and `execFile` drop the option.)
function shownWindows(text: string): number[] {
  const calls = [...text.matchAll(ANY_CALL)].map((match) => {
    const open = match.index + match[0].length - 1;
    const call = callAt(text, open);
    const shell = match[1] === 'execSync' || SHELL_PROGRAM.test(call) || asksShell(call);
    return { at: match.index, open, end: open + call.length, text: call, shell };
  });
  const found = [...text.matchAll(DETACHED)].flatMap((match) => {
    if (attached(match[1] ?? match[2] ?? 'detached')) return [];
    const index = match.index + match[0].indexOf('detached');
    if (match[2] !== undefined) return calls.length > 0 ? [index] : [];
    const options = objectAt(text, index);
    const kept = keptAs(text, text.lastIndexOf(options, index));
    const given = calls.filter(
      (call) => (index > call.open && index < call.end) || (kept?.test(call.text) ?? false),
    );
    if (!options.includes('stdio') && given.length === 0) return [];
    const shell = given.find((call) => call.shell);
    if (shell) return [shell.at];
    if (asksShell(options)) return [index];
    const hidden =
      HIDDEN.test(options) || (given.length > 0 && given.every((call) => HIDDEN.test(call.text)));
    return hidden ? [] : [index];
  });
  return [...new Set(found.map((at) => text.slice(0, at).split('\n').length))];
}

describe('child processes on Windows', () => {
  it('every call that starts one hides its console window', () => {
    const missing: string[] = [];
    const files = [...sources(join(ROOT, 'src')), ...sources(join(ROOT, 'desktop', 'src'))];
    for (const file of files) {
      const name = relative(ROOT, file).replaceAll('\\', '/');
      if (name in ALLOWED) continue;
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(CALL)) {
        const call = callAt(text, match.index + match[0].length - 1);
        if (call.includes('windowsHide')) continue;
        if (`${name}:${call.includes('osascript') ? 'osascript' : ''}` in ALLOWED) continue;
        const line = text.slice(0, match.index).split('\n').length;
        missing.push(`${name}:${line} ${match[1]}(…) has no windowsHide`);
      }
    }
    expect(missing).toEqual([]);
  });

  // src/test-hide-consoles.ts hides what a test starts itself, not what a program the test writes
  // starts in its turn. A detached child always has a console of its own, so each one flashed a
  // window on the desktop of whoever ran the tests.
  it('no detached child of a test or of a script shows a window, also inside a program written as text', () => {
    const tests = ['src', 'desktop/src', 'test', 'scripts', 'site/scripts'].flatMap((dir) =>
      files(
        join(ROOT, dir),
        (name) => /\.(ts|mjs|js)$/.test(name) && name !== 'hide-consoles.test.ts',
      ),
    );
    const missing: string[] = [];
    for (const file of tests) {
      const name = relative(ROOT, file).replaceAll('\\', '/');
      // The browser's opener hides nothing on purpose, and its test holds those options.
      if (name === 'src/cli/opener.ts' || name === 'src/cli/opener.test.ts') continue;
      for (const line of shownWindows(readFileSync(file, 'utf8'))) missing.push(`${name}:${line}`);
    }
    expect(missing).toEqual([]);
  });

  it('tells a detached child that shows a window from one that does not and from mere data', () => {
    const shown = [
      "spawn(cmd, args, { detached: true, stdio: 'ignore' });",
      'spawn(cmd, args, { detached: true });',
      'const program = "spawn(process.execPath, args, {detached:true,cwd})";',
      'childProcess.spawn(cmd, { detached: true });',
      'spawn(cmd, args, { detached: true, windowsHide: false });',
      "const options = { detached: true, stdio: 'ignore' };",
      'spawn(cmd, args, { detached: !win });',
      'spawn(cmd, args, { stdio, detached });',
      'options.detached = on; spawn(cmd, args, options);',
      "spawn(win ? 'cmd.exe' : 'sh', args, { detached: true, windowsHide: true });",
      "spawn('cmd.exe', args, { detached: !win, windowsHide: true });",
      "spawn('bash', args, { detached, windowsHide: true });",
      "const program = [\n  'spawn(cmd, args, {',\n  'detached: true,',\n  '});',\n];",
      'const program = [\n  `spawn(cmd, args, {`,\n  `  detached: true,`,\n  `});`,\n];',
      "const kept = { detached: true, windowsHide: true, stdio: 'ignore' };\nspawn('cmd.exe', args, kept);",
      'const kept: SpawnOptions = { detached: true };\nspawn(cmd, args, kept);',
      'spawn(line, { detached: true, shell: true, windowsHide: true });',
      "const kept = { detached: true, shell: true, windowsHide: true, stdio: 'ignore' };",
      'execSync(line, { detached: true, windowsHide: true });',
    ];
    const notShown = [
      'spawn(cmd, args, { detached: true, windowsHide: true });',
      'spawn(cmd, args, { detached: true, windowsHide });',
      'spawn(cmd, args, { detached: true, windowsHide: quiet });',
      'spawn(cmd, args, { detached: !win, windowsHide: true });',
      'spawn(cmd, args, { detached: false });',
      "spawn(cmd, args, { detached: process.platform !== 'win32' });",
      "spawn('sh', args, { detached: true, windowsHide: true });",
      "spawn('cmd.exe', args, { detached: process.platform !== 'win32' });",
      "spawn('bash', args, { detached: false });",
      "const program = [\n  'spawn(cmd, args, {',\n  'detached: false,',\n  '});',\n];",
      "const kept = { detached: true, windowsHide: true, stdio: 'ignore' };\nspawn(node, args, kept);",
      "spawn(line, { detached: process.platform !== 'win32', shell: true });",
      'spawn(cmd, args, { detached: true, shell: false, windowsHide: true });',
      'return { data: { ...entry, detached: true }, text };',
      'const { detached } = entry;',
      'entry.detached = true;',
    ];
    expect(shown.filter((text) => shownWindows(text).length === 0)).toEqual([]);
    expect(notShown.filter((text) => shownWindows(text).length > 0)).toEqual([]);
  });
});
