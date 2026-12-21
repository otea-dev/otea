import { createRequire, syncBuiltinESMExports } from 'node:module';
import { basename, matchesGlob, relative } from 'node:path';
import { afterEach, expect } from 'vitest';
import { SPAWNS_PROCESSES } from '../vitest.processes.ts';

// A test of the `unit` project starts no process: no git, no Node, no shell. The unit project runs
// with the default budgets (5 s a test) and on its own, and a spawn on a loaded Windows or macOS
// runner takes seconds: a test that starts one fails there and passes on the rerun, which is how
// CI kept failing on changes that had nothing to do with it. A test that needs a process belongs to
// the `processes` project (vitest.processes.ts), whose budgets are made for it.
//
// This is the guard at run time: it sees a spawn wherever it comes from (a helper, Otea's own code
// that runs git), which reading the test's imports cannot. src/test-hygiene.test.ts is the one that
// reads the files.
const childProcess = createRequire(import.meta.url)(
  'node:child_process',
) as typeof import('node:child_process');

const NAMES = [
  'spawn',
  'spawnSync',
  'exec',
  'execSync',
  'execFile',
  'execFileSync',
  'fork',
] as const;

const posix = (path: string) => path.replaceAll('\\', '/');

// Where the run started: a test that changes the working folder (`process.chdir`) must not change
// which project its file belongs to.
const ROOT = process.cwd();

// Whether the test file that is running belongs to the project that may start processes.
function mayStartProcesses(): boolean {
  const file = expect.getState().testPath;
  // No test is running (a module being loaded): nothing to hold it to.
  if (!file) return true;
  const here = posix(relative(ROOT, file));
  return SPAWNS_PROCESSES.some((glob) => matchesGlob(here, glob));
}

// The one process Otea's own code starts on macOS to know when another process began (`ps`, a few
// milliseconds: app/process-start.ts): on Linux it reads /proc and on Windows asks another way. Twenty-one
// test files of the unit project reach it through the code under test and test no process, so it
// is let through; a test that starts anything else, `ps` included with other words, is held.
const readsProcessTable = (command: string) => /^ps(\.exe)?$/i.test(basename(command));

const refused: string[] = [];

function refusing<T extends (...args: never[]) => unknown>(name: string, original: T): T {
  const wrapped = function (this: unknown, ...args: unknown[]) {
    const command = typeof args[0] === 'string' ? args[0] : '?';
    if (!readsProcessTable(command) && !mayStartProcesses()) {
      const message =
        `${expect.getState().testPath ?? 'a test'} is in the unit project and calls ${name}('${command}'):` +
        'a test that starts a process belongs in the processes project (add its file to ' +
        'vitest.processes.ts), whose budgets are made for a loaded runner.';
      refused.push(message);
      throw new Error(message);
    }
    return (original as unknown as (...rest: unknown[]) => unknown).apply(this, args);
  };
  // Keeps what promisify reads (util.promisify.custom) and the name.
  Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(original));
  return wrapped as unknown as T;
}

for (const name of NAMES) {
  (childProcess as Record<string, unknown>)[name] = refusing(name, childProcess[name]);
}
syncBuiltinESMExports();

// The code under test may catch what was thrown (a git that "is not there"): the test still fails.
afterEach(() => {
  if (refused.length > 0) {
    const message = refused.join('\n');
    refused.length = 0;
    throw new Error(message);
  }
});
