import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { madeUpPid } from '../../test/made-up-pids.ts';
import type { Input } from './command.ts';
import type { ProcessRow, ProcessTable } from './owner.ts';
import { type TempRepo, tempGitRepo } from './testing.ts';

// What the process listing answers, one answer for each time it is asked for (the last goes on).
const listing = vi.hoisted(() => ({
  answers: [] as ((started: number) => ProcessTable | undefined)[],
  asked: 0,
  further: [] as unknown[],
}));

vi.mock('./owner.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./owner.ts')>();
  const { STARTED_BY } = await import('./started-by.ts');
  return {
    ...original,
    listProcesses: async (...args: unknown[]) => {
      listing.further.push(args[3]);
      const answer = listing.answers[Math.min(listing.asked, listing.answers.length - 1)];
      listing.asked += 1;
      return answer?.(STARTED_BY);
    },
  };
});

const unreadable = () => undefined;

// Made-up processes above the command: the first that lasts, and the two above a script.
const ABOVE = madeUpPid(700);
const HIGHER = madeUpPid(600);
const BETWEEN = madeUpPid(650);

// A person's terminal: a shell below a login that lasts, with this process in the table.
const aTerminal = (started: number): ProcessTable => ({
  rows: [
    { pid: 1, parent: 0, name: 'launchd' },
    { pid: ABOVE, parent: 1, name: 'Terminal' },
    { pid: started, parent: ABOVE, name: 'zsh' },
    { pid: process.pid, parent: started, name: 'node' },
  ] satisfies ProcessRow[],
  complete: true,
});

// A command that runs under an agent's harness (Claude Code) without giving a name.
const underAHarness = (started: number): ProcessTable => ({
  rows: [
    { pid: 1, parent: 0, name: 'launchd' },
    { pid: ABOVE, parent: 1, name: 'claude' },
    { pid: started, parent: ABOVE, name: 'zsh' },
    { pid: process.pid, parent: started, name: 'node' },
  ] satisfies ProcessRow[],
  complete: true,
});

// A sign-in link or a pairing code signs a browser in AS THE PERSON. A table that could not be read
// says nothing about who runs the command: that is no pass.
describe('a person-only command when the process listing did not answer', () => {
  let repo: TempRepo;

  const asked = async () => {
    const { personOnly } = await import('./person-only.ts');
    const option = () => undefined;
    const input = { agent: undefined, channel: 'cli', cwd: repo.dir, option } as unknown as Input;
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

  // A script started from Git Bash has that shell further up: the person check asks it too.
  it('asks a Git Bash further up, at each reading', async () => {
    listing.answers = [unreadable, aTerminal];
    listing.further = [];

    await asked();

    expect(listing.further).toEqual([true, true]);
  });

  it('is told apart from a listing that was read: a terminal goes through at the first reading', async () => {
    listing.answers = [aTerminal];

    await expect(asked()).resolves.toBeUndefined();
    expect(listing.asked).toBe(1);
  });

  // The nearest process above the shells is a script; the agent's harness is above it. A first run on
  // a new home has no session noted, so only the processes say whose it is.
  const throughAScript = (command: string | undefined) => (started: number) =>
    ({
      rows: [
        { pid: 1, parent: 0, name: 'launchd' },
        { pid: HIGHER, parent: 1, name: 'claude' },
        { pid: BETWEEN, parent: HIGHER, name: 'zsh' },
        {
          pid: ABOVE,
          parent: BETWEEN,
          name: 'node',
          ...(command === undefined ? {} : { command }),
        },
        { pid: started, parent: ABOVE, name: 'zsh' },
        { pid: process.pid, parent: started, name: 'node' },
      ] satisfies ProcessRow[],
      complete: true,
    }) satisfies ProcessTable;

  it('refuses a command that a script of an agent runs, on a first run too', async () => {
    listing.answers = [throughAScript('node /work/setup.mjs')];

    await expect(asked()).rejects.toMatchObject({ code: 'forbidden' });
  });

  // A listing may say a process and not its command line: what a script runs is then unknown, and
  // Claude Code itself is such a process where it is installed with npm.
  it.each(['node', 'MainThread', 'bun', 'deno'])(
    'refuses when the command line of a %s above it did not come',
    async (name) => {
      listing.answers = [
        (started) => ({
          rows: [
            { pid: 1, parent: 0, name: 'launchd' },
            { pid: HIGHER, parent: 1, name: 'Terminal' },
            { pid: ABOVE, parent: HIGHER, name },
            { pid: started, parent: ABOVE, name: 'zsh' },
            { pid: process.pid, parent: started, name: 'node' },
          ],
          complete: true,
        }),
      ];

      await expect(asked()).rejects.toMatchObject({
        code: 'forbidden',
        message: expect.stringContaining('could not read the process table'),
      });
    },
  );

  // From the shell that runs the command upwards: [name, command line]; `ended`: the parent of the
  // last one ran and is not listed any more.
  const chain =
    (names: (string | [string, string])[], ended = false) =>
    (started: number): ProcessTable => ({
      rows: [
        ...names.map((each, at) => {
          const [name, command] = typeof each === 'string' ? [each, undefined] : each;
          const id = (index: number) => (index === 0 ? started : 800 + index);
          const top = at === names.length - 1;
          const parent = top ? (ended ? 999 : 0) : id(at + 1);
          return { pid: id(at), parent, name, ...(command ? { command } : {}) };
        }),
        { pid: process.pid, parent: started, name: 'node' },
      ],
      complete: true,
    });

  // Where the links break, whose the command is cannot be told: it is refused, and told what to do.
  it.each([
    // Git Bash, a script run from a nested sh script: the fork above it ended, the agent is beyond.
    [
      'a script under shells whose parent ended',
      chain(['bash', ['node', 'node a.js'], 'bash', 'bash'], true),
    ],
    ['a tool whose parent ended', chain(['sh', 'git', 'sh'], true)],
    ['a shell the system adopted', chain(['bash', 'systemd'])],
    ['a script the system adopted', chain(['sh', ['node', 'node a.js'], 'init'])],
  ])('refuses %s, saying to run it in a terminal window', async (_what, table) => {
    listing.answers = [table];

    await expect(asked()).rejects.toMatchObject({
      code: 'forbidden',
      message: expect.stringContaining('in a terminal window'),
    });
    // What the person does, and nothing of what Otea looked for.
    await expect(asked()).rejects.not.toThrow(/sees no terminal/);
  });

  it.each([
    ['a shell of a terminal', chain(['pwsh', 'WindowsTerminal', 'explorer'], true)],
    [
      'a script the person runs',
      chain(['zsh', ['node', 'node tools/setup.mjs'], 'zsh', 'Terminal', 'launchd']),
    ],
    ['a Git Bash window, its links read', chain(['sh', 'bash', 'mintty'], true)],
    ['an editor’s terminal', chain(['bash', 'Code', 'Code', 'explorer'], true)],
    // The terminal is there, whatever stood above it and ended.
    ['a terminal started by a shell that ended', chain(['zsh', 'Terminal', 'bash'], true)],
  ])('goes on for %s', async (_what, table) => {
    listing.answers = [table];

    await expect(asked()).resolves.toBeUndefined();
  });

  // A table that is partial: without the harness's own row, or without this process.
  it.each([
    ['the harness above the shell', 700],
    ['the process that asks', process.pid],
  ])('refuses a table that lacks %s', async (_what, gone) => {
    listing.answers = [
      (started) => {
        const table = underAHarness(started);
        return { ...table, rows: table.rows.filter((row) => row.pid !== gone) };
      },
    ];

    await expect(asked()).rejects.toMatchObject({ code: 'forbidden' });
  });

  // A session noted for an agent is in the project's database: one that cannot be opened (held by
  // another process on a busy machine, made by a newer Otea) has not said there is none.
  it('refuses when a project’s data cannot be read to see its sessions', async () => {
    mkdirSync(join(repo.dir, '.otea'), { recursive: true });
    writeFileSync(join(repo.dir, '.otea', 'otea.db'), 'not a database, whatever its name says');
    listing.answers = [aTerminal];

    await expect(asked()).rejects.toMatchObject({
      code: 'forbidden',
      message: expect.stringContaining('could not read a project'),
    });
  });
});
