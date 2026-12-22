import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropEarly, MIN_READ_MS, startEarly, takeEarly } from './listing.ts';
import { listProcesses } from './owner.ts';
import { STARTED_BY } from './started-by.ts';

// The system's programs are found by their own path, never on the PATH, so a reading is made to fail
// by naming a program that is not there while it starts.
const programs = vi.hoisted(() => ({ missing: false }));
vi.mock('../app/process-start.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../app/process-start.ts')>();
  return {
    ...original,
    powershellProgram: () =>
      programs.missing ? 'powershell-that-is-not-there.exe' : original.powershellProgram(),
    psProgram: () => (programs.missing ? 'ps-that-is-not-there' : original.psProgram()),
  };
});

// The process table is what judges whether a command comes from the assistant's own session, and
// reading it is the slowest thing a command does (PowerShell on Windows): the commands that are sure
// to need it start the reading with the process, while they load. This is only when it starts, never
// what it says: the same text reaches the same judgement (the session tests spawn real commands).
describe('the listing a command starts with the process', () => {
  const live = () => new AbortController().signal;

  afterEach(() => dropEarly());

  it.each([
    ['say "hello" --reply-to 3 --as sol'],
    ['conversation --as sol'],
    ['advise CHA-1 "no" --as sol'],
    ['sort-older --place "1 | t1" --as sol'],
    ['wait --assistant --as sol'],
  ])('starts for the assistant’s own command: otea %s', (line) => {
    startEarly(line.split(' '), {});

    expect(takeEarly(live())).toBeDefined();
  });

  it.each([
    ['claim CHA-1 --as worker'],
    ['next --claim --as worker'],
    ['wait --turn agent --as worker'],
    ['show CHA-1'],
    ['say "hello"'],
    ['say --help'],
    ['pending --as sol'],
  ])('starts for no other: otea %s', (line) => {
    startEarly(line.split(' '), {});

    expect(takeEarly(live())).toBeUndefined();
  });

  it('knows the name from the environment as well as from --as', () => {
    startEarly(['conversation'], { OTEA_AGENT: 'sol' });

    expect(takeEarly(live())).toBeDefined();
  });

  it('is taken once: the next reading goes to the system', async () => {
    startEarly(['conversation', '--as', 'sol'], {});

    const first = takeEarly(live());
    expect(first).toBeDefined();
    expect(takeEarly(live())).toBeUndefined();
    const raw = await first;
    expect(raw?.out).toContain(String(process.pid));
  });

  it('is given to the guard’s own reading of the table, which then lists this very process', async () => {
    startEarly(['conversation', '--as', 'sol'], {});
    const signal = AbortSignal.timeout(60_000);

    const table = await listProcesses(signal, STARTED_BY, takeEarly(signal));

    expect(table?.rows.some((row) => row.pid === process.pid)).toBe(true);
    expect(takeEarly(live())).toBeUndefined();
  });

  it('keeps what the system answered while the commands loaded, however long they took', async () => {
    startEarly(['conversation', '--as', 'sol'], {});
    // Loading blocks the event loop past the shortest wait a command gives the table.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, MIN_READ_MS + 1000);

    const table = await takeEarly(AbortSignal.timeout(60_000));

    expect(table?.out).toContain(String(process.pid));
  }, 90_000);

  it('is never taken by another reading of the table (the owner watch, the person-only check)', async () => {
    startEarly(['conversation', '--as', 'sol'], {});

    const table = await listProcesses(AbortSignal.timeout(60_000));

    expect(table?.rows.some((row) => row.pid === process.pid)).toBe(true);
    // Still there for the guard.
    expect(takeEarly(live())).toBeDefined();
  });

  // A reading that failed is told once, to the command that took it, and is not read again; one nobody
  // took says nothing. The program is made to fail by naming one that is not there while it starts.
  describe('a reading that fails', () => {
    let warned: string[];
    let write: typeof process.stderr.write;
    const failToStart = () => {
      programs.missing = true;
      try {
        startEarly(['conversation', '--as', 'sol'], {});
      } finally {
        programs.missing = false;
      }
    };
    beforeEach(() => {
      warned = [];
      write = process.stderr.write;
      process.stderr.write = ((chunk: string) => {
        warned.push(String(chunk));
        return true;
      }) as typeof process.stderr.write;
    });
    afterEach(() => {
      process.stderr.write = write;
    });

    it('says why once to the guard that took it, and is not tried a second time', async () => {
      failToStart();
      const signal = AbortSignal.timeout(60_000);

      // With the path back, a second reading would succeed: the guard must not make one.
      const table = await listProcesses(signal, STARTED_BY, takeEarly(signal));

      expect(table).toBeUndefined();
      expect(
        warned.filter((line) => line.includes('could not read the process table')),
      ).toHaveLength(1);
    });

    it('says nothing when no command took it', async () => {
      failToStart();
      await new Promise((resolve) => setTimeout(resolve, 500));

      dropEarly();

      expect(warned).toEqual([]);
    });
  });

  it('is dropped by a command that did not need it, so nothing holds the process', () => {
    startEarly(['conversation', '--as', 'sol'], {});

    dropEarly();

    expect(takeEarly(live())).toBeUndefined();
  });

  it('ends for a reader that gives up, with nothing read', async () => {
    startEarly(['conversation', '--as', 'sol'], {});
    const gone = new AbortController();
    const waiting = takeEarly(gone.signal);
    gone.abort();

    expect(await waiting).toBeUndefined();
  });
});
