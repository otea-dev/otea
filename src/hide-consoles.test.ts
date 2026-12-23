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
// (`require('node:child_process').spawn(…)`).
const ANY_CALL = /(?<!\w)(spawn|spawnSync|execFile|execFileSync|exec|execSync|fork|nodeSpawn)\(/g;

// The lines of a text where a detached child is not asked to hide its console window. An object with
// `detached: true` is a child's options when it names `stdio` or stands inside a call that starts a
// process; anywhere else it is only data.
function detachedShown(text: string): number[] {
  const calls = [...text.matchAll(ANY_CALL)].map((match) => {
    const open = match.index + match[0].length - 1;
    return [open, open + callAt(text, open).length] as const;
  });
  return [...text.matchAll(/\bdetached:\s*true\b/g)].flatMap(({ index }) => {
    const options = objectAt(text, index);
    const ofAChild =
      options.includes('stdio') || calls.some(([open, end]) => index > open && index < end);
    // By name, as a shorthand or with a value: only `windowsHide: false` asks for the window.
    if (!ofAChild || /\bwindowsHide\b(?!\s*:\s*false\b)/.test(options)) return [];
    return [text.slice(0, index).split('\n').length];
  });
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
  it('every detached child of a test or of a script hides its console window, also inside a program written as text', () => {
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
      for (const line of detachedShown(readFileSync(file, 'utf8'))) missing.push(`${name}:${line}`);
    }
    expect(missing).toEqual([]);
  });

  it('tells a detached child that shows a window from one that hides it and from mere data', () => {
    const shown = [
      "spawn(cmd, args, { detached: true, stdio: 'ignore' });",
      'spawn(cmd, args, { detached: true });',
      'const program = "spawn(process.execPath, args, {detached:true,cwd})";',
      "require('node:child_process').spawn(cmd, { detached: true });",
      'spawn(cmd, args, { detached: true, windowsHide: false });',
      "const options = { detached: true, stdio: 'ignore' };",
    ];
    const hidden = [
      'spawn(cmd, args, { detached: true, windowsHide: true });',
      'spawn(cmd, args, { detached: true, windowsHide });',
      'spawn(cmd, args, { detached: true, windowsHide: quiet });',
      'return { data: { ...entry, detached: true }, text };',
    ];
    expect(shown.filter((text) => detachedShown(text).length === 0)).toEqual([]);
    expect(hidden.filter((text) => detachedShown(text).length > 0)).toEqual([]);
  });
});
