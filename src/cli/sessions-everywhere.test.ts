import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noteHarness } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import type { ProcessLister } from './owner.ts';
import { STARTED_BY } from './started-by.ts';
import { cliAt, type TempRepo, tempGitRepo } from './testing.ts';

// Ids no real process has here.
const TERMINAL = 2_000_000_001;
const HELPER = 2_000_000_007;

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

// An agent's session is noted by the project it works in. Run from another project's folder, a
// command under that session is still the agent's.
describe('a session noted in another project', () => {
  let here: TempRepo;
  let there: TempRepo;

  const cli = (cwd: string) =>
    cliAt(cwd, {}, new AbortController().signal, undefined, undefined, undefined, false, {
      listing: throughAHelper,
    });

  const note = (pid: number) => {
    const project = openProject(there.dir);
    try {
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
    note(TERMINAL);

    const ran = await cli(here.dir)('phone', 'lan', '--open');

    expect(ran.code, ran.err).toBe(0);
  });
});
