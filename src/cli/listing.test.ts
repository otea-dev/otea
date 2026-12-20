import { afterEach, describe, expect, it } from 'vitest';
import { dropEarly, startEarly, takeEarly } from './listing.ts';
import { listProcesses } from './owner.ts';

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

    const table = await listProcesses(AbortSignal.timeout(60_000));

    expect(table?.rows.some((row) => row.pid === process.pid)).toBe(true);
    expect(takeEarly(live())).toBeUndefined();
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
