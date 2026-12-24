import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveRole } from '../store/assistant.ts';
import { openDatabase } from '../store/database.ts';
import { migrate } from '../store/migrations.ts';
import { markHarnessGone, selectListenerProcesses } from '../store/queries.ts';
import { assistantStatus } from './assistant.ts';
import { noteHarness, seeAgent, sessionEnded, sessionOpen, sessionRuns } from './presence.ts';
import { processStart, useStartProbe } from './process-start.ts';

const at = () => '2026-11-27T10:00:00.000Z';

// Adversarial review of S: an impersonator's first wait overwrote the harness noted for the
// assistant and took the binding. A live harness noted for a name is not replaced by another's.
describe('the harness noted for an agent', () => {
  // The ids here are made up: no real process is read for its start.
  beforeEach(() => useStartProbe(() => undefined));
  afterEach(() => useStartProbe());
  const agentWith = () => {
    const db = openDatabase(':memory:');
    migrate(db);
    seeAgent(db, { agent: 'sol', channel: 'cli', call: true }, at);
    return db;
  };
  const noted = (db: ReturnType<typeof agentWith>) =>
    selectListenerProcesses(db).get('sol')?.harness ?? null;

  it('is not replaced by another live harness’s, and is by one once the first is gone', () => {
    const db = agentWith();
    noteHarness(db, 'sol', 100, at, true, 1_700_000_000_000, () => true);

    noteHarness(db, 'sol', 200, at, true, 1_700_000_100_000, (pid) => pid === 100 || pid === 200);
    expect(noted(db)).toBe(100);

    noteHarness(db, 'sol', 200, at, true, 1_700_000_100_000, (pid) => pid === 200);
    expect(noted(db)).toBe(200);
    expect(selectListenerProcesses(db).get('sol')?.harnessStarted).toBe(1_700_000_100_000);
    db.close();
  });

  // D-6f56ce: a wait that runs under a harness the noted one started is the same session: it is
  // not a loser (the assistant's wait ended with «runs in another session» and it retired), and it
  // does not take the binding from the harness above it.
  it('takes a wait under a harness the noted one started for the same session', () => {
    const db = agentWith();
    noteHarness(db, 'sol', 100, at, true, 1_700_000_000_000, () => true);

    const same = noteHarness(db, 'sol', 170, at, true, 1_700_000_050_000, () => true, [100, 1]);
    expect(same).toBe(true);
    expect(noted(db)).toBe(100);

    // Not one that merely lives beside it.
    expect(noteHarness(db, 'sol', 300, at, true, 1_700_000_100_000, () => true, [1])).toBe(false);
    expect(noted(db)).toBe(100);
    db.close();
  });
});

// Two agents noted under one process id at different times: each is judged by its own start.
describe('two agents noted under one process id', () => {
  const OLD = 1_700_000_000_000;
  const NEW = OLD + 3_600_000;
  afterEach(() => useStartProbe());

  // `ana`'s harness was at 100, seen to end or not; the id is now `beto`'s harness, which runs.
  const reused = (seenToEnd: boolean) => {
    useStartProbe((pid) => (pid === 100 ? NEW : undefined));
    const db = openDatabase(':memory:');
    migrate(db);
    for (const agent of ['ana', 'beto']) seeAgent(db, { agent, channel: 'cli', call: true }, at);
    noteHarness(db, 'ana', 100, at, true, OLD, () => true);
    if (seenToEnd) markHarnessGone(db, 100, OLD);
    noteHarness(db, 'beto', 100, at, true, NEW, () => true);
    processStart(100);
    const reads = (agent: string) => ({
      ended: sessionEnded(db, agent, at, () => true),
      open: sessionOpen(db, agent, at, () => true),
      runs: sessionRuns(db, agent, at, () => true),
    });
    return { db, reads };
  };

  it.each([
    ['seen to end', true],
    ['noted and no more', false],
  ])('reads the older one ended, %s, and the newer one open', (_, seenToEnd) => {
    const { reads } = reused(seenToEnd);
    expect(reads('ana')).toEqual({ ended: true, open: false, runs: false });
    expect(reads('beto')).toEqual({ ended: false, open: true, runs: true });
  });

  it('keeps the newer one’s name from another session, whatever the older one was', () => {
    const { db } = reused(true);
    expect(noteHarness(db, 'beto', 200, at, true, NEW + 60_000, () => true)).toBe(false);
    expect(selectListenerProcesses(db).get('beto')?.harness).toBe(100);
  });
});

// A process id handed out again (Windows does so within seconds): the harness noted for a name is
// the session only while the process under its id is the one noted (its start time) or, with no start
// noted, while it beat lately. That decides when a new session takes the name over; the desk reads
// the same, but for the two cases named below.
describe('a harness id that runs again as another process', () => {
  const T0 = Date.parse('2026-11-27T10:00:00.000Z');
  const at = (ms: number) => () => new Date(ms).toISOString();
  const MIN = 60_000;
  const STARTED = 1_700_000_000_000;

  afterEach(() => useStartProbe());

  // The assistant `sol` (or a worker) noted under harness 100 at T0, whose id is alive at every look.
  // `now`: when the new session looks; `process`: when the process under 100 started, as the system
  // says it now; `noted`: the start noted with it.
  const caseOf = (name: string, noted: number | undefined, process: number | undefined) => {
    const db = openDatabase(':memory:');
    migrate(db);
    seeAgent(db, { agent: name, channel: 'cli', call: true }, at(T0));
    if (name === 'sol') saveRole(db, name, 'assistant', at(T0)());
    noteHarness(db, name, 100, at(T0), true, noted, () => true);
    useStartProbe((pid) => (pid === 100 ? process : undefined));
    return {
      db,
      takes: (afterMs: number) => noteHarness(db, name, 200, at(T0 + afterMs), true, 5, () => true),
      offline: (afterMs: number) =>
        assistantStatus(db, at(T0 + afterMs), () => true)?.state === 'offline',
      harness: () => selectListenerProcesses(db).get(name)?.harness ?? null,
    };
  };

  const reused = { noted: STARTED, process: STARTED + 3_600_000 };

  it('is no session, though its beat is still there: a new session takes the name', () => {
    const { takes, harness } = caseOf('sol', reused.noted, reused.process);
    expect(takes(MIN)).toBe(true);
    expect(harness()).toBe(200);
  });

  it('holds while it is the very process noted, however long it was quiet', () => {
    const { takes, harness } = caseOf('sol', STARTED, STARTED);
    expect(takes(40 * MIN)).toBe(false);
    expect(harness()).toBe(100);
  });

  // No answer is never «there is none» (CI, assistant-takeover on Windows: both declarations against a
  // session that runs as the process noted were accepted, where 7 was due). A start the system did not
  // give (a PowerShell that failed or ran out its time) says nothing of whether the process under the
  // id is the one noted: it still runs, so it holds, however quiet it was.
  it('holds while it runs and its start cannot be read, however long it was quiet', () => {
    const { takes, harness } = caseOf('sol', STARTED, undefined);
    expect(takes(40 * MIN)).toBe(false);
    expect(harness()).toBe(100);
  });

  it('is asked for its start again before the name changes hands, and that second answer decides', () => {
    const { takes, harness } = caseOf('sol', STARTED, undefined);
    // The first look finds nothing, the second says it is another process's.
    const answers = [undefined, reused.process];
    useStartProbe((pid) => (pid === 100 ? answers.shift() : undefined));
    expect(takes(MIN)).toBe(true);
    expect(harness()).toBe(200);
  });

  it('is asked again when it is the very process noted, quiet: the name stays', () => {
    const { takes, harness } = caseOf('sol', STARTED, undefined);
    const answers = [undefined, STARTED];
    useStartProbe((pid) => (pid === 100 ? answers.shift() : undefined));
    expect(takes(40 * MIN)).toBe(false);
    expect(harness()).toBe(100);
  });

  // What the desk and every act that reads «ended» say (sessionEnded, sessionOpen): no answer is
  // never «ended». Quiet past its beat, a session that runs is the process noted only by its start;
  // a start that was not given leaves what was known, that it runs.
  describe('read as a session', () => {
    const quiet = 40 * MIN;
    const lives = (name: string, process: number | undefined, alive: boolean) => {
      const { db } = caseOf(name, STARTED, process);
      const clock = at(T0 + quiet);
      return {
        ended: sessionEnded(db, name, clock, () => alive),
        open: sessionOpen(db, name, clock, () => alive),
      };
    };

    it('is not an ended one while its start cannot be read, however quiet', () => {
      expect(lives('sol', undefined, true)).toEqual({ ended: false, open: true });
    });

    it('is the one noted when its start says so, and ended when it says another’s', () => {
      expect(lives('sol', STARTED, true)).toEqual({ ended: false, open: true });
      expect(lives('sol', reused.process, true)).toEqual({ ended: true, open: false });
    });

    it('is ended at once when no process runs under its id, whatever its start says', () => {
      expect(lives('sol', undefined, false)).toEqual({ ended: true, open: false });
      expect(lives('sol', STARTED, false)).toEqual({ ended: true, open: false });
    });
  });

  it('with no start noted, holds while it beat lately and is let go once it did not', () => {
    const { takes, harness } = caseOf('sol', undefined, STARTED + 3_600_000);
    expect(takes(MIN)).toBe(false);
    expect(harness()).toBe(100);
    expect(takes(40 * MIN)).toBe(true);
    expect(harness()).toBe(200);
  });

  it('holds through a clock set a little forward, which moves the start a system derives', () => {
    const { takes } = caseOf('sol', STARTED, STARTED + 1500);
    expect(takes(MIN)).toBe(false);
  });

  it('never takes an older process for one that was handed the id', () => {
    const { takes } = caseOf('sol', STARTED, STARTED - 3_600_000);
    expect(takes(MIN)).toBe(false);
  });

  it('lets go of the id the guard judged ended, and of no other', () => {
    const noted = () => caseOf('sol', undefined, undefined);
    const one = noted();
    expect(noteHarness(one.db, 'sol', 200, at(T0 + MIN), true, 5, () => true, [], 100)).toBe(true);
    const other = noted();
    expect(noteHarness(other.db, 'sol', 200, at(T0 + MIN), true, 5, () => true, [], 999)).toBe(
      false,
    );
  });

  // Not only the assistant's: the reading is the same for any name's harness (a worker's wait notes
  // its own the same way), so a worker's wait may replace a noted id that is no session.
  it('is read the same for a worker’s wait', () => {
    const gone = caseOf('worker', reused.noted, reused.process);
    expect(gone.takes(MIN)).toBe(true);
    const holds = caseOf('worker', STARTED, STARTED);
    expect(holds.takes(40 * MIN)).toBe(false);
  });

  // The takeover and the desk's «offline» are one reading, but for what the desk says after the
  // assistant was not heard for ASSISTANT_HELD_MS: that is time, not a session gone, so it reads offline
  // (the person may free the post, «Liberar el puesto») while the process noted still runs, and a new
  // session of the same name does not take it from a process that is the one noted (the next test).
  // docs/internal/shown-facts.md row 7 says it.
  it('does not take the name from the very process noted that the desk reads offline by time', () => {
    const { takes, offline } = caseOf('sol', STARTED, STARTED);
    expect(offline(40 * MIN)).toBe(true);
    expect(takes(40 * MIN)).toBe(false);
  });

  // The other way round: the desk's look does not read start times (a process spawned for each, on
  // Windows), so it shows a killed session whose id was handed out again as connected while its beat
  // lasts. A new session is let in at once all the same, and from then the desk reads that one.
  it('lets a new session in though the desk still shows the killed one, its id another process’s', () => {
    const { takes, offline, harness } = caseOf('sol', reused.noted, reused.process);
    expect(offline(MIN)).toBe(false);
    expect(takes(MIN)).toBe(true);
    expect(harness()).toBe(200);
  });

  it.each([
    ['the process noted, just heard', STARTED, STARTED, MIN],
    ['no start noted, just heard', undefined, STARTED + 3_600_000, MIN],
    ['no start noted, quiet for 40 minutes', undefined, STARTED + 3_600_000, 40 * MIN],
  ])('the takeover and the status agree: %s', (_, noted, process, after) => {
    const { takes, offline } = caseOf('sol', noted, process);
    const offlineNow = offline(after);
    expect(takes(after)).toBe(offlineNow);
  });
});
