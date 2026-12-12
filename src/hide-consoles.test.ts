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

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name) ? [path] : [];
  });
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
});
