import { configDefaults, defineConfig } from 'vitest/config';
import { SPAWNS_PROCESSES } from './vitest.processes.ts';

// The suites that start other processes (the list is in vitest.processes.ts) get a project of
// their own: see `processes` below. Nothing outside it may start one (src/test-no-spawn.ts).

// GitHub's Intel Mac runner, where CI checks macOS, is slow: a different unit test ran past the
// default 5 s on each run, and the same tests that start processes took from 1 to 10 times as long
// on one machine, of the same version. There both projects have more time; nowhere else.
const SLOW_RUNNER = !!process.env.CI && process.platform === 'darwin' && process.arch === 'x64';

export default defineConfig({
  test: {
    execArgv: ['--disable-warning=ExperimentalWarning'],
    setupFiles: ['src/test-setup.ts'],
    projects: [
      {
        extends: true,
        // First, on their own: running beside the suites that spawn git, Node and PowerShell, a
        // Windows runner starved them until a beforeEach that only opens a database took 10s.
        test: {
          name: 'unit',
          ...(SLOW_RUNNER ? { testTimeout: 30_000, hookTimeout: 30_000 } : {}),
          // .claude/worktrees holds agents' full checkouts of this repo: without this a run in the
          // main checkout collects every copy's tests too, and takes hours instead of minutes.
          // site/ is the public website: its own package, its tests run with node --test.
          exclude: [...configDefaults.exclude, '.claude/**', 'site/**', ...SPAWNS_PROCESSES],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: 'processes',
          include: SPAWNS_PROCESSES,
          // Every file here spawns processes, so a worker per core (23 on a big machine) starts
          // hundreds of git and Node processes at once, each waiting on the others: a test that
          // takes 2s alone takes over 20s. A few workers finish sooner and do not time out.
          maxWorkers: 4,
          // A test here is a chain of spawns (a hook install, a push through it, a wait): alone it
          // takes seconds, on a machine other work keeps busy ten times that. The budget is for
          // that slowness; a test that hangs still fails, a minute later.
          testTimeout: SLOW_RUNNER ? 240_000 : 60_000,
          hookTimeout: SLOW_RUNNER ? 240_000 : 60_000,
          // What another process does is waited for longer than the default second: on a busy machine
          // one answer of a program took that long. It ends as soon as it holds.
          expect: { poll: { timeout: 30_000 } },
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
