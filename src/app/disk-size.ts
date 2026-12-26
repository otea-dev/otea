import { lstatSync, readdirSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';

// The one measure of what Otea's files take on the disk: Configuración, what deleting a project
// says and what freeing files says all read it. A link (a junction on Windows) is never followed and
// counts as nothing, and a file with several names is counted once. What cannot be read, or went
// while it was read, counts as nothing.

export type Size = { bytes: number; files: number };

// The same measure for a folder of any size, never holding the process: a copy of the project with
// its dependencies is hundreds of thousands of files. `signal` stops it (the page went away).
export async function sizeOfTree(root: string, signal?: AbortSignal): Promise<Size> {
  const seen = new Set<string>();
  const sum: Size = { bytes: 0, files: 0 };
  const waiting = [root];
  while (waiting.length > 0 && signal?.aborted !== true) {
    await Promise.all(
      waiting.splice(-32).map(async (path) => {
        try {
          const stat = await lstat(path, { bigint: true });
          if (stat.isSymbolicLink()) return;
          if (stat.isDirectory()) {
            for (const entry of await readdir(path)) waiting.push(join(path, entry));
            return;
          }
          if (stat.ino !== 0n) {
            const id = `${stat.dev}:${stat.ino}`;
            if (seen.has(id)) return;
            seen.add(id);
          }
          sum.bytes += Number(stat.size);
          sum.files += 1;
        } catch {
          // gone, or held
        }
      }),
    );
  }
  return sum;
}

export function sizeOf(paths: string | readonly string[], skip?: ReadonlySet<string>): Size {
  const seen = new Set<string>();
  const sum: Size = { bytes: 0, files: 0 };
  const walk = (path: string): void => {
    if (skip?.has(path)) return;
    try {
      const stat = lstatSync(path, { bigint: true });
      if (stat.isSymbolicLink()) return;
      if (stat.isDirectory()) {
        for (const entry of readdirSync(path)) walk(join(path, entry));
        return;
      }
      // A filesystem that gives no file number (some network ones) gives 0: each name counts.
      if (stat.ino !== 0n) {
        const id = `${stat.dev}:${stat.ino}`;
        if (seen.has(id)) return;
        seen.add(id);
      }
      sum.bytes += Number(stat.size);
      sum.files += 1;
    } catch {
      // gone, or held
    }
  };
  for (const path of typeof paths === 'string' ? [paths] : paths) walk(path);
  return sum;
}
