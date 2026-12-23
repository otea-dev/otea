import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { madeUpPid } from '../../test/made-up-pids.ts';
import {
  lstartMs,
  processStartSurely,
  useStartProbe as readStartsAgain,
} from '../app/process-start.ts';
import type { ProcessLister, ProcessRow } from './owner.ts';
import { listProcesses, parentOf, watchOwner, whoRuns, workerHarness } from './owner.ts';
import { callerIn, judgeCaller, readTable } from './session-guard.ts';
import { STARTED_BY } from './started-by.ts';
import { type Cli, cliAt, removeOnceReleased, type TempRepo, tempGitRepo } from './testing.ts';

// A command Otea cannot place is refused what is the person's. The processes are given here, so no
// answer depends on who runs this suite; the ids above the command are none a real process has.
const INIT = { pid: 1, parent: 0, name: 'launchd' };
const AT = Date.UTC(2026, 0, 1);
const TERMINAL = { pid: madeUpPid(1), parent: 1, name: 'Terminal', started: AT - 60_000 };
const own = (more: Partial<ProcessRow> = {}): ProcessRow => ({
  pid: process.pid,
  parent: STARTED_BY,
  name: 'node',
  command: 'node otea.mjs',
  started: AT,
  ...more,
});
const starter = (started: number): ProcessRow => ({
  pid: STARTED_BY,
  parent: TERMINAL.pid,
  name: 'zsh',
  started,
});

describe('a command Otea cannot place', () => {
  let repo: TempRepo;
  let interrupt: AbortController;

  beforeEach(async () => {
    repo = tempGitRepo();
    interrupt = new AbortController();
    const set = cliAt(repo.dir, {}, interrupt.signal);
    await set('init', '--local');
    const served = await set('serve', '--port', '0', '--no-open');
    expect(served.code, served.err).toBe(0);
  }, 60_000);

  afterEach(async () => {
    interrupt.abort();
    await removeOnceReleased(repo.dir);
  });

  const over = (listing: ProcessLister): Cli =>
    cliAt(repo.dir, {}, interrupt.signal, undefined, undefined, undefined, false, { listing });
  const LINK = /\/auth\?token=/;

  it('is given no link when what is listed as its starter began after it', async () => {
    const otea = over(async () => ({
      rows: [INIT, TERMINAL, starter(AT + 5_000), own()],
      complete: true,
    }));

    const { code, out, err } = await otea('open', '--no-open');

    expect({ code, err }).toMatchObject({ code: 7 });
    expect(out + err).not.toMatch(LINK);
  });

  it('is given no link when a step up to the terminal has no start time', async () => {
    const otea = over(async () => ({
      rows: [INIT, { pid: TERMINAL.pid, parent: 1, name: 'Terminal' }, starter(AT - 5_000), own()],
      complete: true,
    }));

    const { code, out, err } = await otea('open', '--no-open');

    expect({ code, err }).toMatchObject({ code: 7 });
    expect(out + err).not.toMatch(LINK);
  });

  it('is refused when the listing answers only in part, after a second reading', async () => {
    let reads = 0;
    const otea = over(async () => {
      reads++;
      return { rows: [INIT, TERMINAL, starter(AT - 5_000), own()], complete: true, partial: true };
    });

    const { code, out, err } = await otea('open', '--no-open');

    expect({ code, reads }).toEqual({ code: 7, reads: 2 });
    expect(err).toContain('could not read the process table');
    expect(out + err).not.toMatch(LINK);
  });

  it('is in no session through a process that began after it', async () => {
    const harness = {
      pid: madeUpPid(3),
      parent: TERMINAL.pid,
      name: 'claude',
      started: AT - 9_000,
    };
    const listing: ProcessLister = async () => ({
      rows: [INIT, TERMINAL, harness, { ...starter(AT + 5_000), parent: harness.pid }, own()],
      complete: true,
    });

    const { table } = await readTable(false, listing);
    const caller = callerIn(table?.rows ?? [], STARTED_BY, true);
    const noted = { kind: 'cli', pid: harness.pid, started: harness.started } as const;

    expect(judgeCaller(noted, caller).verdict).toBe('other');
  });

  // A table that does not vouch for every parent link (`complete: false`, as Windows without Git
  // Bash) as well as one that does.
  it.each([
    ['another has its id', [starter(AT + 5_000), own()], false],
    ['it is not listed', [own()], false],
    ['it is not listed, in a table of real parents', [own()], true],
    ['the system has this process now', [starter(AT - 5_000), own({ parent: 1 })], true],
  ])(
    'is not let through as a new session when what started it ended: %s',
    async (_how, rows, complete) => {
      const listing: ProcessLister = async () => ({
        rows: [INIT, TERMINAL, ...rows],
        complete,
      });

      const { table } = await readTable(false, listing);
      const caller = callerIn(table?.rows ?? [], STARTED_BY, table?.complete);
      const noted = { kind: 'cli', pid: madeUpPid(3), started: AT - 9_000 } as const;

      expect(judgeCaller(noted, caller).verdict).toBe('other');
    },
  );

  it('is not let through as a new session when the system’s first process is its starter', () => {
    const caller = callerIn([INIT, own({ parent: 1 })], 1, true);
    const noted = { kind: 'cli', pid: madeUpPid(3), started: AT - 9_000 } as const;

    expect(judgeCaller(noted, caller).verdict).toBe('other');
  });

  it('is given no link when the system says another process is its parent now', async () => {
    const otea = over(async () => ({
      rows: [INIT, TERMINAL, starter(AT - 5_000), own({ parent: 1 })],
      complete: true,
    }));

    const { code, out, err } = await otea('open', '--no-open');

    expect({ code, err }).toMatchObject({ code: 7 });
    expect(out + err).not.toMatch(LINK);
  });

  it('is the person’s when it started at the same instant as what started it', async () => {
    const otea = over(async () => ({
      rows: [INIT, TERMINAL, starter(AT), own()],
      complete: true,
    }));

    const { code, out } = await otea('open', '--no-open');

    expect(code).toBe(0);
    expect(out).toMatch(LINK);
  });

  it('is nobody’s above a parent id of 0 when a step below was not shown', () => {
    const above = (started?: number): ProcessRow[] => [
      { pid: STARTED_BY, parent: 0, name: 'zsh', ...(started === undefined ? {} : { started }) },
      own(),
    ];

    expect(whoRuns(above(), STARTED_BY, process.pid)).toBe('detached');
    expect(whoRuns(above(AT - 5_000), STARTED_BY, process.pid)).toBe('person');
  });

  it('tells the person what works after the clock was set back', async () => {
    const otea = over(async () => ({
      rows: [INIT, TERMINAL, starter(AT + 5_000), own()],
      complete: true,
    }));

    const { err } = await otea('open', '--no-open');

    expect(err).toContain('quit the terminal, or the Otea app, completely');
    expect(err).toContain('sign out of this computer');
  });

  it('tells the desktop app’s person to quit the app, not to open the desk from it', async () => {
    const otea = over(async () => ({
      rows: [INIT, TERMINAL, starter(AT + 5_000), own()],
      complete: true,
    }));

    const { code, err } = await otea('serve', '--no-open', '--json', '--served-by', 'desktop');

    expect(code).toBe(7);
    expect(err).toContain('Quit the Otea app completely');
    expect(err).toContain('sign out of this computer');
    expect(err).not.toContain('from the Otea desktop app');
  });

  it('watches no session through a process that began after it', async () => {
    const harness = { pid: madeUpPid(3), parent: 1, name: 'claude', started: AT - 9_000 };
    const table = async () => ({
      rows: [INIT, harness, { ...starter(AT + 5_000), parent: harness.pid }, own()],
      complete: true,
    });

    const watch = watchOwner(new AbortController().signal, { list: table, early: true });
    const seen = [await watch.harness, await watch.verified, await watch.harnessAbove];
    watch.stop();

    expect(seen).toEqual([undefined, false, []]);
  });

  it('notes no worker’s session through a process that began after it', () => {
    const harness = { pid: madeUpPid(3), parent: 1, name: 'claude', started: AT - 9_000 };
    const rows = (started: number) => [
      INIT,
      harness,
      { ...starter(started), parent: harness.pid },
      own(),
    ];

    expect(workerHarness({ rows: rows(AT + 5_000), complete: true }, STARTED_BY)).toBeUndefined();
    expect(workerHarness({ rows: rows(AT - 5_000), complete: true }, STARTED_BY)).toEqual({
      pid: harness.pid,
      known: true,
      started: harness.started,
    });
  });

  it.each([
    ['its command lines', { commands: undefined, starts: 'all' }],
    ['the command line of this process', { commands: 'cut', starts: 'all' }],
    ['the start times', { commands: 'all', starts: undefined }],
  ])('has a table in part when %s did not come', async (_what, came) => {
    const pids = [1, STARTED_BY, process.pid];
    const commands = (of: number[]) => of.map((pid) => `${pid} node otea.mjs`).join('\n');
    const table = await listProcesses(
      new AbortController().signal,
      STARTED_BY,
      Promise.resolve({
        kind: 'posix' as const,
        out: `1 0 launchd\n${STARTED_BY} 1 zsh\n${process.pid} ${STARTED_BY} node`,
        commands:
          came.commands === 'all' ? commands(pids) : came.commands && commands(pids.slice(0, 2)),
        starts: came.starts && pids.map((pid) => `${pid} Thu Jan  1 00:00:00 2026`).join('\n'),
      }),
    );

    expect(table?.partial).toBe(true);
  });

  // The system's own listing: what the check above asks of each step, this system gives.
  it('has a start time for every process above it in this system’s own listing', async () => {
    const table = await listProcesses(AbortSignal.timeout(30_000), process.ppid);
    const byPid = new Map(table?.rows.map((row) => [row.pid, row]));
    const chain: ProcessRow[] = [];
    for (
      let row = byPid.get(process.pid);
      row && !chain.includes(row);
      row = parentOf(byPid, row)
    ) {
      chain.push(row);
    }

    expect(table?.partial).toBeFalsy();
    expect(chain.length).toBeGreaterThan(1);
    expect(chain.filter((row) => row.started === undefined)).toEqual([]);
    // The same start, however it is read: what is noted with an id is compared with either.
    const listed = chain[0]?.started ?? 0;
    expect(Math.abs(listed - (processStartSurely(process.pid) ?? 0))).toBeLessThanOrEqual(2000);
  }, 90_000);

  // The runners are in UTC, so another zone is set. Linux reads /proc, macOS its `ps`.
  it('reads the same start times on a computer in another time zone', async () => {
    vi.stubEnv('TZ', 'Asia/Kolkata');
    try {
      expect(new Date(AT).getTimezoneOffset()).toBe(-330);
      expect(lstartMs('Thu Jan  1 00:00:00 2026\n')).toBe(AT);
      const began = Date.now() - process.uptime() * 1000;
      const table = await listProcesses(AbortSignal.timeout(30_000), process.ppid);
      const listed = table?.rows.find((row) => row.pid === process.pid)?.started ?? 0;
      expect(Math.abs(listed - began)).toBeLessThan(5_000);
      readStartsAgain();
      expect(Math.abs((processStartSurely(process.pid) ?? 0) - began)).toBeLessThan(5_000);
    } finally {
      vi.unstubAllEnvs();
      readStartsAgain();
    }
  }, 90_000);

  it('is the person’s when what started it was there before it', async () => {
    const otea = over(async () => ({
      rows: [INIT, TERMINAL, starter(AT - 5_000), own()],
      complete: true,
    }));

    const { code, out } = await otea('open', '--no-open');

    expect(code).toBe(0);
    expect(out).toMatch(LINK);
  });
});
