import { createHash } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { basename, join, relative, sep } from 'node:path';

// The project's files that tell agents how to work, read for the clash review (app/review-due.ts)
// and never written. Inside the project's folders only: a link that leads out is said and not
// followed. Each file and all of them together have a limit, and what was cut, left out or could
// not be read is said, never silent.

export const FILE_BYTES = 8_000;
export const TOTAL_BYTES = 24_000;
const MAX_FILES = 40;
const MAX_DEPTH = 4;

const SINGLE = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];

export type RuleFile = {
  // Relative to its folder, with that folder's name first when the project has several.
  path: string;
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

export function readRuleFiles(roots: readonly string[]): RuleFile[] {
  const found: RuleFile[] = [];
  const seen = new Set<string>();
  let left = TOTAL_BYTES;
  for (const root of roots) {
    let real: string;
    try {
      real = realpathSync.native(root);
    } catch {
      continue;
    }
    const prefix = roots.length > 1 ? `${basename(root)}/` : '';
    const inside = (path: string) => path === real || path.startsWith(real + sep);
    const nameOf = (path: string) => prefix + relative(root, path).split(sep).join('/');
    const problem = (path: string, why: NonNullable<RuleFile['problem']>, stamp = '') =>
      found.push({ path: nameOf(path), text: '', stamp, problem: why });

    // Where a path leads, when it stays inside: undefined once it was said why not.
    const lead = (path: string): string | undefined => {
      try {
        lstatSync(path);
      } catch (error) {
        if (!missing(error)) problem(path, 'unreadable');
        return undefined;
      }
      let target: string;
      try {
        target = realpathSync.native(path);
      } catch {
        problem(path, 'unreadable');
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
        if (!info.isFile()) return problem(path, 'unreadable');
        const { size, mtimeMs } = info;
        const whole = `${size}:${mtimeMs}`;
        const take = Math.min(size, FILE_BYTES);
        if (found.filter((file) => !file.problem).length >= MAX_FILES || take > left)
          return problem(path, 'left_out', whole);
        const bytes = Buffer.alloc(take);
        const fd = openSync(target, 'r');
        try {
          readSync(fd, bytes, 0, take, 0);
        } finally {
          closeSync(fd);
        }
        left -= take;
        const text = bytes.toString('utf8').replace(/�+$/, '');
        const cut = size > take;
        const hash = createHash('sha256').update(bytes).digest('hex');
        found.push({
          path: nameOf(path),
          text,
          stamp: cut ? `${hash}:${whole}` : hash,
          ...(cut ? { cut: size } : {}),
        });
      } catch {
        problem(path, 'unreadable');
      }
    };

    const walk = (dir: string, only: string | undefined, depth: number) => {
      const target = lead(dir);
      if (target === undefined || seen.has(target)) return;
      let names: string[];
      try {
        if (!statSync(target).isDirectory()) return read(dir);
        names = readdirSync(target).sort();
      } catch {
        return void problem(dir, 'unreadable');
      }
      seen.add(target);
      for (const name of names.slice(0, MAX_FILES)) {
        const path = join(dir, name);
        let folder = false;
        try {
          folder = statSync(path).isDirectory();
        } catch {
          // said when it is read
        }
        if (folder) {
          if (depth < MAX_DEPTH) walk(path, only, depth + 1);
        } else if (only === undefined || name.endsWith(only)) read(path);
      }
    };

    for (const name of SINGLE) read(join(root, name));
    walk(join(root, '.claude', 'rules'), '.md', 0);
    walk(join(root, '.cursor', 'rules'), undefined, 0);
  }
  return found;
}
