import { execFile } from 'node:child_process';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Look } from './folder-look.ts';
import { linkAt, withRegistry } from './home.ts';
import { type Env, initProject } from './project.ts';

// Adding a project from the desk: the folder the person typed, looked at only as far as the answer
// needs it (does it exist, is it a folder, may Otea write there, which project covers it, where
// `otea init` would make one) and never listed. The same cases the desktop's folder chooser asks about
// (desktop/src/pick.ts), so a folder gets the same question wherever it is chosen.
export type FolderCheck =
  | { state: 'invalid'; reason: 'empty' | 'relative' | 'long' }
  // A folder on the network: it is not looked at until the person asks with a tap.
  | { state: 'network' }
  // The folder did not answer in time: nothing was read of it.
  | { state: 'slow' }
  | { state: 'missing' }
  | { state: 'not_folder' }
  // A folder Otea cannot write to (a project made there could not keep a thing).
  | { state: 'unwritable' }
  // A project has this very folder: open it.
  | { state: 'has_project'; id: string; name: string; root: string }
  // A project above covers this folder: open it, or make a separate one here.
  | { state: 'inside_project'; id: string; name: string; root: string }
  // A project of its own in `.otea/`: served with `otea serve` there, never from here.
  | { state: 'local'; root: string }
  // No project: `otea init` would make one at `root` (the folder itself, or its repository's root),
  // and `git` says whether it is a repository. `inRepo`: the folder is inside a repository whose
  // root is another folder.
  | { state: 'new'; root: string; name: string; git: boolean; inRepo: boolean };

const MAX_PATH = 1024;

const same = (a: string, b: string) =>
  process.platform === 'win32' || process.platform === 'darwin'
    ? resolve(a).toLowerCase() === resolve(b).toLowerCase()
    : resolve(a) === resolve(b);

const nameOf = (folder: string) => resolve(folder).split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

// Beside this file: its source in a checkout and in the desktop app, its built file in the npm package
// (scripts/build-cli.mjs).
const LOOK_FILE = fileURLToPath(
  new URL(
    import.meta.url.endsWith('.ts') ? './folder-look.ts' : './folder-look.js',
    import.meta.url,
  ),
);
// How long a folder may take to answer: the look is a process of its own, ended at this limit. A test
// may name a script that does not answer, and a shorter limit.
const limitMs = () => Number(process.env.OTEA_LOOK_LIMIT_MS) || 4000;
const lookFile = () => process.env.OTEA_FOLDER_LOOK ?? LOOK_FILE;

// A path on the network (a UNC path): looking at it can hang for as long as the network wishes.
const onNetwork = (path: string) => /^[\\/]{2}/.test(path);

// The look at the disk, apart from the server's loop and with a time limit; undefined when it did not answer.
function look(path: string): Promise<Look | undefined> {
  return new Promise((done) => {
    execFile(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', lookFile(), path],
      {
        timeout: limitMs(),
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        maxBuffer: 1 << 20,
      },
      (error, stdout) => {
        if (error) return done(undefined);
        try {
          done(JSON.parse(stdout) as Look);
        } catch {
          done(undefined);
        }
      },
    );
  });
}

export async function checkFolder(env: Env, given: string, network = false): Promise<FolderCheck> {
  const path = given.trim();
  if (path === '') return { state: 'invalid', reason: 'empty' };
  if (path.length > MAX_PATH) return { state: 'invalid', reason: 'long' };
  if (!isAbsolute(path) && !onNetwork(path)) return { state: 'invalid', reason: 'relative' };
  // Nothing of a network path is touched while it is typed: only after the person asked with a tap.
  if (onNetwork(path) && !network) return { state: 'network' };
  const seen = await look(path);
  if (!seen) return { state: 'slow' };
  if (!seen.exists) return { state: 'missing' };
  if (!seen.folder) return { state: 'not_folder' };
  const link = withRegistry(env, (registry) => linkAt(registry, seen.real));
  if (link) {
    const found = { id: link.project.id, name: link.project.name, root: link.link.path };
    return same(link.link.path, seen.real)
      ? { state: 'has_project', ...found }
      : { state: 'inside_project', ...found };
  }
  if (seen.localRoot) return { state: 'local', root: seen.localRoot };
  if (!seen.writable) return { state: 'unwritable' };
  const root = seen.gitCommon === null ? resolve(path) : dirname(seen.gitCommon);
  return {
    state: 'new',
    root,
    name: nameOf(root),
    git: seen.gitCommon !== null,
    inRepo: seen.gitCommon !== null && !same(root, path),
  };
}

export type Added = { id: string; name: string; root: string };

// Makes the project the check said would be made (or, with `here`, a separate one in a folder a
// project covers), as `otea init` does, and says which it is. Only the person's desk asks for it.
export async function addProject(
  env: Env,
  given: string,
  here: boolean,
  network = false,
): Promise<Added> {
  const check = await checkFolder(env, given, network);
  if (check.state !== 'new' && !(check.state === 'inside_project' && here)) {
    throw new Error(`Nothing to make here (${check.state})`);
  }
  const project = initProject(
    given.trim(),
    here ? { here: true, paperwork: 'otea' } : { paperwork: 'otea' },
    env,
  );
  try {
    return { id: project.identity.id, name: project.identity.name, root: project.root };
  } finally {
    project.db.close();
  }
}
