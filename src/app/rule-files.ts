import { createHash } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { dirname, join, parse, relative, resolve, sep } from 'node:path';
import { oneLine } from '../core/quote.ts';

// The project's files that tell agents how to work, read for the clash review (app/review-due.ts)
// and never written. Inside the project's folders only: a link that leads out is said and not
// followed, and nothing on a network share is touched. Each file and all of them together have a
// limit, and what was cut, left out or could not be read is said, never silent.

export const FILE_BYTES = 8_000;
export const TOTAL_BYTES = 24_000;
const MAX_FILES = 40;
const MAX_DEPTH = 4;
const MAX_LINKS = 20;

const SINGLE = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];

export type RuleFile = {
  // Relative to its folder, with what tells that folder apart first when the project has several.
  // One line: a name cannot pose as anything else.
  path: string;
  // Where it is, whatever it is shown as: its folder's real path and its place in it.
  at: { root: string; rel: string };
  // What is read of it: none when there is a problem.
  text: string;
  // Changes when the file does, also past what is read of it.
  stamp: string;
  // Longer than what is read of it: its size in bytes.
  cut?: number;
  problem?: 'outside' | 'unreadable' | 'left_out';
};

const missing = (error: unknown) => {
  const { code } = error as NodeJS.ErrnoException;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

// A path on another computer (\\server\share, \\?\UNC\...): asking about it would reach out.
export const onNetwork = (path: string): boolean =>
  /^(\\\\|\/\/)(?![?.][\\/])/.test(path) || /^(\\\\|\/\/)[?.][\\/]UNC[\\/]/i.test(path);

class Network extends Error {}

// Every link on the way to a path is read, never followed, before anything asks about what it leads
// to: one that points at a network share is refused untouched.
function refuseNetwork(path: string, depth = 0): void {
  if (onNetwork(path)) throw new Network();
  if (depth > MAX_LINKS) return;
  const start = parse(path).root;
  let at = start;
  const rest = path.slice(start.length).split(/[\\/]/).filter(Boolean);
  for (const [n, name] of rest.entries()) {
    at = join(at, name);
    if (!lstatSync(at).isSymbolicLink()) continue;
    const link = readlinkSync(at);
    if (onNetwork(link)) throw new Network();
    const to = resolve(dirname(at), link.replace(/^\\\\\?\\(?=[A-Za-z]:)/, ''));
    refuseNetwork(join(to, ...rest.slice(n + 1)), depth + 1);
    return;
  }
}

// What tells each folder apart, as short as it can be: its name, or with the folders above it.
function prefixes(roots: readonly string[]): string[] {
  if (roots.length < 2) return roots.map(() => '');
  const parts = roots.map((root) => resolve(root).split(/[\\/]/).filter(Boolean));
  return parts.map((own, n) => {
    let take = 1;
    const tail = (of: string[]) => of.slice(-take).join('/');
    while (take < own.length && parts.some((other, m) => m !== n && tail(other) === tail(own)))
      take++;
    return `${tail(own)}/`;
  });
}

export function readRuleFiles(roots: readonly string[]): RuleFile[] {
  const found: RuleFile[] = [];
  const seen = new Set<string>();
  const named = prefixes(roots);
  let left = TOTAL_BYTES;
  for (const [n, root] of roots.entries()) {
    const prefix = named[n] ?? '';
    let real = resolve(root);
    const relOf = (path: string) => relative(root, path).split(sep).join('/');
    const nameOf = (path: string) => oneLine(prefix + relOf(path));
    const add = (path: string, file: Pick<RuleFile, 'text' | 'stamp' | 'cut' | 'problem'>) =>
      found.push({ path: nameOf(path), at: { root: real, rel: relOf(path) }, ...file });
    const problem = (path: string, why: NonNullable<RuleFile['problem']>, stamp = '') =>
      add(path, { text: '', stamp, problem: why });
    try {
      // As it was given: on Linux `resolve` would read \\server\share as a name in this folder.
      if (onNetwork(root)) throw new Network();
      refuseNetwork(resolve(root));
      real = realpathSync.native(root);
    } catch (error) {
      if (error instanceof Network)
        found.push({
          path: oneLine(root),
          at: { root: real, rel: '' },
          text: '',
          stamp: '',
          problem: 'outside',
        });
      continue;
    }
    const inside = (path: string) => path === real || path.startsWith(real + sep);

    // Where a path leads, when it stays inside: undefined once it was said why not.
    const lead = (path: string): string | undefined => {
      let target: string;
      try {
        refuseNetwork(resolve(path));
        target = realpathSync.native(path);
      } catch (error) {
        if (error instanceof Network) problem(path, 'outside');
        else if (!missing(error)) problem(path, 'unreadable');
        // A link to what is not there is said, a name with nothing there is not.
        else if (isThere(path)) problem(path, 'unreadable');
        return undefined;
      }
      if (!inside(target)) {
        problem(path, 'outside');
        return undefined;
      }
      return target;
    };

    const read = (path: string) => {
      const target = lead(path);
      if (target === undefined || seen.has(target)) return;
      seen.add(target);
      try {
        const info = statSync(target);
        if (!info.isFile()) return void problem(path, 'unreadable');
        const { size, mtimeMs } = info;
        const whole = `${size}:${mtimeMs}`;
        const take = Math.min(size, FILE_BYTES);
        if (found.filter((file) => !file.problem).length >= MAX_FILES || take > left)
          return void problem(path, 'left_out', whole);
        const bytes = Buffer.alloc(take);
        const fd = openSync(target, 'r');
        try {
          readSync(fd, bytes, 0, take, 0);
        } finally {
          closeSync(fd);
        }
        left -= take;
        const cut = size > take;
        const hash = createHash('sha256').update(bytes).digest('hex');
        add(path, {
          text: bytes.toString('utf8').replace(/�+$/, ''),
          stamp: cut ? `${hash}:${whole}` : hash,
          ...(cut ? { cut: size } : {}),
        });
      } catch {
        problem(path, 'unreadable');
      }
    };

    // Past the depth that is read, the files are still named.
    const walk = (dir: string, only: string | undefined, depth: number) => {
      const target = lead(dir);
      if (target === undefined || seen.has(target)) return;
      let names: string[];
      try {
        if (!statSync(target).isDirectory()) return void read(dir);
        names = readdirSync(target).sort();
      } catch {
        return void problem(dir, 'unreadable');
      }
      seen.add(target);
      for (const name of names) {
        const path = join(dir, name);
        let folder = false;
        try {
          refuseNetwork(resolve(path));
          folder = statSync(path).isDirectory();
        } catch {
          // said when it is read
        }
        if (folder) walk(path, only, depth + 1);
        else if (only !== undefined && !name.endsWith(only)) continue;
        else if (depth > MAX_DEPTH) problem(path, 'left_out');
        else read(path);
      }
    };

    for (const name of SINGLE) read(join(root, name));
    walk(join(root, '.claude', 'rules'), '.md', 0);
    walk(join(root, '.cursor', 'rules'), undefined, 0);
  }
  return found;
}

function isThere(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}
