import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { madeUpPid } from '../../test/made-up-pids.ts';
import { noteHarness } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { upsertAgent } from '../store/queries.ts';
import type { ProcessLister } from './owner.ts';
import { STARTED_BY } from './started-by.ts';
import { cliAt, type TempRepo, tempGitRepo } from './testing.ts';

const TERMINAL = madeUpPid(1);
const HELPER = madeUpPid(7);

// A person's terminal with a program Otea does not know between it and the command.
const throughAHelper: ProcessLister = async () => ({
  rows: [
    { pid: TERMINAL, parent: 0, name: 'WindowsTerminal.exe' },
    { pid: HELPER, parent: TERMINAL, name: 'helper' },
    { pid: STARTED_BY, parent: HELPER, name: 'zsh' },
    { pid: process.pid, parent: STARTED_BY, name: 'node' },
  ],
  complete: true,
});

// The same terminal with nothing in between, its window under an id of its own.
const OTHER_TERMINAL = madeUpPid(11);
const inTheTerminal: ProcessLister = async () => ({
  rows: [
    { pid: OTHER_TERMINAL, parent: 0, name: 'WindowsTerminal.exe' },
    { pid: STARTED_BY, parent: OTHER_TERMINAL, name: 'zsh' },
    { pid: process.pid, parent: STARTED_BY, name: 'node' },
  ],
  complete: true,
});

// The system's own process above the person's terminal: it runs as long as the computer does.
const SYSTEM = madeUpPid(13);
const SYSTEM_TERMINAL = madeUpPid(17);
const underTheSystem: ProcessLister = async () => ({
  rows: [
    { pid: SYSTEM, parent: 0, name: 'systemd' },
    { pid: SYSTEM_TERMINAL, parent: SYSTEM, name: 'gnome-terminal-' },
    { pid: STARTED_BY, parent: SYSTEM_TERMINAL, name: 'zsh' },
    { pid: process.pid, parent: STARTED_BY, name: 'node' },
  ],
  complete: true,
});

// An agent's session is noted by the project it works in. Run from another project's folder, a
// command under that session is still the agent's.
describe('a session noted in another project', () => {
  let here: TempRepo;
  let there: TempRepo;

  const cli = (cwd: string, listing = throughAHelper) =>
    cliAt(cwd, {}, new AbortController().signal, undefined, undefined, undefined, false, {
      listing,
    });

  const note = (pid: number) => {
    const project = openProject(there.dir);
    try {
      upsertAgent(project.db, {
        name: 'other-agent',
        harness: null,
        harnessVersion: null,
        lastSeen: new Date().toISOString(),
        mcpAt: null,
        folder: null,
        actedAt: null,
        boundAt: null,
      });
      noteHarness(project.db, 'other-agent', pid, undefined, true, undefined, () => true);
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    here = tempGitRepo();
    there = tempGitRepo();
    for (const repo of [here, there]) {
      const made = await cli(repo.dir)('init');
      expect(made.code, made.err).toBe(0);
    }
  });

  afterEach(async () => {
    await here.remove();
    await there.remove();
  });

  it('is refused the person’s commands', async () => {
    note(HELPER);

    const ran = await cli(here.dir)('phone', 'lan', '--open');

    expect(ran.code, ran.err).toBe(7);
    expect(ran.err).toContain("the person's");
  });

  it('does not refuse the person when the noted program is their terminal', async () => {
    note(OTHER_TERMINAL);

    const ran = await cli(here.dir, inTheTerminal)('phone', 'lan', '--open');

    expect(ran.code, ran.err).toBe(0);
  });

  it('does not refuse the person when a system process was noted', async () => {
    note(SYSTEM);

    const ran = await cli(here.dir, underTheSystem)('phone', 'lan', '--open');

    expect(ran.code, ran.err).toBe(0);
  });
});
