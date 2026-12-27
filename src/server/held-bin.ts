import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installVersion, runningRoot } from '../app/launcher.ts';

// The `otea` the held program runs is the Otea that holds it, not whatever the PATH finds first: the
// desktop app may have none there, and an older one refuses a database a newer one migrated. Two
// small files that run this server's own CLI, in a folder put first on the program's PATH.
//
// The folder is beside the Otea home, not in it: the program may write in the home (Codex's sandbox
// is given it) and runs `otea` without asking, so a script there would be a way out of its sandbox.
// It is named by version and script, so two servers of one home never write over each other.

// What runs this CLI again: process.execPath, process.execArgv, process.argv[1], and whether that
// is Electron (process.versions.electron).
export type OteaRuntime = {
  execPath: string;
  execArgv: readonly string[];
  main: string;
  electron?: string | undefined;
};

// Node's notice that type stripping and node:sqlite are experimental stays out of what is read.
const QUIET = '--disable-warning=ExperimentalWarning';

// Of the flags Node was started with, those the code cannot run without: not an inspector's.
const flags = (execArgv: readonly string[]) => [
  QUIET,
  ...execArgv.filter((flag) => flag.startsWith('--experimental-')),
];

const single = (part: string) => `'${part.replaceAll("'", "'\\''")}'`;
// cmd reads `%` even between quotes.
const double = (part: string) => `"${part.replaceAll('%', '%%')}"`;

function shScript({ execPath, execArgv, main, electron }: OteaRuntime): string {
  // Git's shell on Windows reads a drive path with forward slashes.
  const path = (part: string) =>
    single(process.platform === 'win32' ? part.replaceAll('\\', '/') : part);
  // Marked as this script's own where nobody had set it, so that `otea run` takes it out of the
  // command it runs.
  const mark =
    electron === undefined ? '' : '[ -n "$ELECTRON_RUN_AS_NODE" ] || export OTEA_AS_NODE=1\n';
  const env = electron === undefined ? '' : 'ELECTRON_RUN_AS_NODE=1 ';
  const words = [path(execPath), ...flags(execArgv).map(single), path(main)].join(' ');
  return `#!/bin/sh\n${mark}${env}exec ${words} "$@"\n`;
}

function cmdScript({ execPath, execArgv, main, electron }: OteaRuntime): string {
  const words = [double(execPath), ...flags(execArgv), double(main)].join(' ');
  return [
    '@echo off',
    'setlocal',
    // A batch file is read in the console's code page, which an accent in a path is lost in.
    ...(/[^\x20-\x7e]/.test(`${execPath}${main}`) ? ['chcp 65001 >nul'] : []),
    ...(electron === undefined
      ? []
      : [
          'if not defined ELECTRON_RUN_AS_NODE set "OTEA_AS_NODE=1"',
          'set "ELECTRON_RUN_AS_NODE=1"',
        ]),
    `${words} %*`,
    '',
  ].join('\r\n');
}

// Written only when it differs, and put in place whole.
function keep(file: string, content: string): void {
  try {
    if (readFileSync(file, 'utf8') === content) return;
  } catch {
    // Not there yet.
  }
  const next = `${file}.${process.pid}`;
  writeFileSync(next, content);
  chmodSync(next, 0o755);
  renameSync(next, file);
}

// Writes the two files and says their folder.
export function writeHeldOtea(home: string, runtime: OteaRuntime): string {
  const main = resolve(runtime.main);
  const version = installVersion(runningRoot(main)) ?? 'unknown';
  const hash = createHash('sha256').update(main).digest('hex').slice(0, 8);
  const folder = join(`${resolve(home)}-held-bin`, `${version}-${hash}`);
  mkdirSync(folder, { recursive: true });
  keep(join(folder, 'otea'), shScript({ ...runtime, main }));
  keep(join(folder, 'otea.cmd'), cmdScript({ ...runtime, main }));
  return folder;
}
