import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Input } from './command.ts';
import type { ProcessRow, ProcessTable } from './owner.ts';
import { type TempRepo, tempGitRepo } from './testing.ts';

// What the process listing answers, one answer for each time it is asked for (the last goes on).
const listing = vi.hoisted(() => ({
  answers: [] as ((started: number) => ProcessTable | undefined)[],
  asked: 0,
}));

vi.mock('./owner.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./owner.ts')>();
  const { STARTED_BY } = await import('./started-by.ts');
  return {
    ...original,
    listProcesses: async () => {
      const answer = listing.answers[Math.min(listing.asked, listing.answers.length - 1)];
      listing.asked += 1;
      return answer?.(STARTED_BY);
    },
  };
});

const unreadable = () => undefined;

// A person's terminal: a shell below a login that lasts, with this process in the table.
const aTerminal = (started: number): ProcessTable => ({
  rows: [
    { pid: 1, parent: 0, name: 'launchd' },
    { pid: 700, parent: 1, name: 'Terminal' },
    { pid: started, parent: 700, name: 'zsh' },
    { pid: process.pid, parent: started, name: 'node' },
  ] satisfies ProcessRow[],
  complete: true,
});

// A command that runs under an agent's harness (Claude Code) without giving a name.
const underAHarness = (started: number): ProcessTable => ({
  rows: [
    { pid: 1, parent: 0, name: 'launchd' },
    { pid: 700, parent: 1, name: 'claude' },
    { pid: started, parent: 700, name: 'zsh' },
    { pid: process.pid, parent: started, name: 'node' },
  ] satisfies ProcessRow[],
  complete: true,
});

// A sign-in link or a pairing code signs a browser in AS THE PERSON. A table that could not be read
// says nothing about who runs the command, and the caller sets its own environment, so it can make
// the listing fail at will: that is no pass.
describe('a person-only command when the process listing did not answer', () => {
  let repo: TempRepo;

  const asked = async () => {
    const { personOnly } = await import('./person-only.ts');
    const input = { agent: undefined, channel: 'cli', cwd: repo.dir } as unknown as Input;
    return personOnly(input, 'otea open');
  };

  beforeEach(() => {
    vi.resetModules();
    listing.answers = [unreadable];
    listing.asked = 0;
    repo = tempGitRepo();
  });

  afterEach(async () => {
    await repo.remove();
  });

  it('is refused, and says why and what to do', async () => {
    await expect(asked()).rejects.toMatchObject({
      code: 'forbidden',
      message: expect.stringContaining('could not read the process table'),
    });
  });

  it('reads the listing once more first, and goes on when that one shows a terminal', async () => {
    listing.answers = [unreadable, aTerminal];

    await expect(asked()).resolves.toBeUndefined();
    expect(listing.asked).toBe(2);
  });

  it('refuses what the second listing shows to run under a harness', async () => {
    listing.answers = [unreadable, underAHarness];

    await expect(asked()).rejects.toMatchObject({ code: 'forbidden' });
    expect(listing.asked).toBe(2);
  });

  it('is told apart from a listing that was read: a terminal goes through at the first reading', async () => {
    listing.answers = [aTerminal];

    await expect(asked()).resolves.toBeUndefined();
    expect(listing.asked).toBe(1);
  });
});
