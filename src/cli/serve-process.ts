import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

// Whether a command line is an otea serve: what `serve stop` may end, when the server cannot show
// that it holds this home's key (an older Otea, a busy one, a home whose key is gone). It decides
// what is killed, so `ours` is only what is proven by the program the command runs: this install's,
// or another install of Otea (the npm package by any package manager, the desktop app's copy, a
// checkout). `maybe`: it runs a `serve`, of a program Otea cannot prove. `no`: it runs none.
export type ServeVerdict = 'ours' | 'maybe' | 'no';

// The programs a server runs, inside an Otea package.
const ENTRY = /^(bin\/otea\.mjs|dist\/cli\/main\.js|src\/cli\/main\.ts)$/;
// The same by their place, for an install whose files an upgrade has taken away: the npm package
// (under pnpm's store too) and the desktop app's copy.
const INSTALLED =
  /(\/@otea\/cli\/(bin\/otea\.mjs|dist\/cli\/main\.js)|\/resources\/otea\/src\/cli\/main\.ts)$/i;

const slashed = (text: string) => {
  const path = text.replaceAll('\\', '/');
  return process.platform === 'win32' ? path.toLowerCase() : path;
};

// Whether the file at `script` is the program of an Otea package on this computer.
function entryOfOtea(script: string): boolean {
  let file: string;
  try {
    file = realpathSync.native(script);
  } catch {
    return false;
  }
  for (let dir = dirname(file), up = 0; up < 4; dir = dirname(dir), up++) {
    try {
      const { name } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      return name === '@otea/cli' && ENTRY.test(relative(dir, file).replaceAll('\\', '/'));
    } catch {
      // No package here: look above.
    }
  }
  return false;
}

// `main`: this install's own src/cli/main.ts or dist/cli/main.js.
export function serveCommand(line: string, main: string): ServeVerdict {
  // Every way of running the server says `serve`, followed by its options or nothing.
  const serves = [...line.matchAll(/["\s]serve(?=["\s]|$)(?!"?\s+(status|stop|start)\b)/g)];
  if (serves.length === 0) return 'no';
  const root = join(main, '..', '..', '..');
  const own = [slashed(main), slashed(join(root, 'bin', 'otea.mjs'))];
  for (const serve of serves) {
    // What stands before `serve`: the program and, last, the script it runs, which may hold spaces
    // and, on Windows, is quoted.
    const before = line
      .slice(0, serve.index + (line[serve.index] === '"' ? 1 : 0))
      .trim()
      .replace(/"$/, '');
    const path = slashed(before);
    if (own.some((entry) => path.endsWith(entry)) || INSTALLED.test(path)) return 'ours';
    // After the last quote: a quoted script whole, or what follows a quoted program.
    const words = before
      .slice(before.lastIndexOf('"') + 1)
      .trim()
      .split(' ');
    for (let at = words.length - 1; at >= 0; at--) {
      const script = words.slice(at).join(' ');
      if (isAbsolute(script) && entryOfOtea(script)) return 'ours';
    }
  }
  return 'maybe';
}
