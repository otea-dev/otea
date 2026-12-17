import { accessSync, constants, existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { databasePath, gitCommonDir, oteaDir } from './project.ts';

// The part of looking at a typed folder that touches the disk of a place that may not answer (a network
// share, a drive that went away): it runs in a process of its own, with a time limit, so a path that
// hangs can stop that process and never the server's loop (app/add-project.ts).
export type Look = {
  exists: boolean;
  folder: boolean;
  writable: boolean;
  real: string;
  // The nearest folder above (or at) it that holds a project of its own in .otea/.
  localRoot: string | null;
  // The repository's common git dir, when it is in one.
  gitCommon: string | null;
};

export function lookAtFolder(path: string): Look {
  const none = {
    exists: false,
    folder: false,
    writable: false,
    real: path,
    localRoot: null,
    gitCommon: null,
  };
  if (!existsSync(path)) return none;
  const folder = statSync(path).isDirectory();
  if (!folder) return { ...none, exists: true };
  const real = realpathSync.native(path);
  let localRoot: string | null = null;
  for (let dir = resolve(real); ; dir = dirname(dir)) {
    if (existsSync(databasePath(oteaDir(dir)))) {
      localRoot = dir;
      break;
    }
    if (dirname(dir) === dir) break;
  }
  let writable = true;
  try {
    accessSync(path, constants.W_OK);
  } catch {
    writable = false;
  }
  return { exists: true, folder, writable, real, localRoot, gitCommon: gitCommonDir(path) ?? null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(JSON.stringify(lookAtFolder(process.argv[2] ?? '')));
}
