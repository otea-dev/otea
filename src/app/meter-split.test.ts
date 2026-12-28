import { describe, expect, it } from 'vitest';
import type { Measured } from './meter-read.ts';
import { sessionRoots, share, split, type Totals, trees } from './meter-split.ts';

// Whose each process is. The computer here: a system, the person's desktop and browser, a terminal
// under it, an agent's harness with its MCP server and a tool it runs, and a turn (otea run → its
// command → a worker).

type Process = NonNullable<Measured['processes']>[number];
const row = (pid: number, parent: number, name: string, over: Partial<Process> = {}): Process => ({
  pid,
  parent,
  name,
  started: 1_000_000 + pid,
  cores: 0,
  ramGb: 0,
  ...over,
});

const COMPUTER: Process[] = [
  row(4, 0, 'system', { cores: 0.5 }),
  row(100, 4, 'explorer'),
  row(200, 100, 'chrome', { cores: 2, ramGb: 3 }),
  row(300, 100, 'windowsterminal'),
  row(310, 300, 'claude', { cores: 1, ramGb: 1 }),
  row(320, 310, 'node', { cores: 0.25, ramGb: 0.25 }),
  row(330, 310, 'bash'),
  row(340, 330, 'node', { cores: 0.5, ramGb: 0.5 }),
  row(400, 340, 'node', { cores: 0.25, ramGb: 0.25 }),
  row(410, 400, 'cargo', { cores: 3, ramGb: 2 }),
  row(420, 410, 'rustc', { cores: 1, ramGb: 1 }),
];

const beating = () => true;
const none = () => false;
const session = (over: object) => ({
  server: null,
  harness: null,
  harnessStarted: null,
  ...over,
});
const at = (pid: number) => ({ pid, started: 1_000_000 + pid });

describe('the sessions Otea knows', () => {
  it('starts an MCP session at the harness that started its server, not at the server', () => {
    expect(sessionRoots(COMPUTER, [session({ server: 320, harness: 310 })], beating)).toEqual([
      at(310),
    ]);
    // A server that says nothing lately is no session.
    expect(sessionRoots(COMPUTER, [session({ server: 320 })], none)).toEqual([]);
  });

  it('takes a command-line agent at its harness while it is the process noted', () => {
    const noted = session({ harness: 310, harnessStarted: 1_000_310 });
    expect(sessionRoots(COMPUTER, [noted], none)).toEqual([at(310)]);
    // Seen gone, a candidate, or an id handed out again (a much younger process).
    for (const not of [
      session({ harness: 310, harnessStarted: 0 }),
      session({ harness: -310, harnessStarted: 1_000_310 }),
      session({ harness: 310, harnessStarted: 1_000_310 - 3_600_000 }),
      session({ harness: 310 }),
    ]) {
      expect(sessionRoots(COMPUTER, [not], none)).toEqual([]);
    }
  });

  it('never takes a terminal or the system for a session', () => {
    for (const harness of [4, 100, 300]) {
      expect(sessionRoots(COMPUTER, [session({ harness })], beating)).toEqual([]);
    }
  });
});

describe('the trees of the turns and the sessions', () => {
  it('gives each process to the nearest turn above it, and counts it once', () => {
    const tree = trees(
      COMPUTER,
      [
        { id: 1, roots: [at(340), at(400)] },
        { id: 2, roots: [at(420)] },
      ],
      [at(310)],
    );
    expect([...tree.agents].sort((a, b) => a - b)).toEqual([310, 320, 330, 340, 400, 410, 420]);
    expect(tree.turns.get(1)?.map((each) => each.pid)).toEqual([340, 400, 410]);
    expect(tree.turns.get(2)?.map((each) => each.pid)).toEqual([420]);
  });

  it('keeps under a turn what a command left when the command itself ended', () => {
    // The command (400) is gone; what was seen under it before is still there.
    const rest = COMPUTER.filter((each) => each.pid !== 340 && each.pid !== 400);
    const tree = trees(rest, [{ id: 1, roots: [at(340), at(400), at(410)] }], []);
    expect(tree.turns.get(1)?.map((each) => each.pid)).toEqual([410, 420]);
  });

  it('does not follow an id handed out again, nor a parent younger than its child', () => {
    const reused = COMPUTER.map((each) =>
      each.pid === 400 ? { ...each, started: 99_000_000 } : each,
    );
    const tree = trees(reused, [{ id: 1, roots: [at(400)] }], []);
    expect(tree.turns.get(1)).toEqual([]);
    expect(tree.agents.size).toBe(0);
  });
});

const TOTALS: Totals = { cores: 16, ramGb: 32, cpuBusy: 9.6, ramUsedGb: 16 };

describe('the split of each thing', () => {
  const card = {
    total: 80,
    byPid: new Map([
      [410, 60],
      [200, 20],
    ]),
  };
  const measured = { processes: COMPUTER, cards: [{ total: 5 }, card] };

  it('splits each into the agents’ and the person’s, which add up to the total', () => {
    const { shares, used } = split(
      measured,
      TOTALS,
      [{ id: 7, roots: [at(340)] }],
      [session({ harness: 310, harnessStarted: 1_000_310 })],
      none,
    );
    // 6 of 16 cores and 5 of 32 GB are under the session; the busiest card is 80 % used.
    expect(shares.cpu).toEqual({ total: 60, agents: 38, you: 22 });
    expect(shares.ram).toEqual({ total: 50, agents: 16, you: 34 });
    expect(shares.gpu).toEqual({ total: 80, agents: 60, you: 20 });
    expect(used.get(7)).toEqual({ cpu: 4.75, ram: 3.75 });
  });

  it('adds to the agents what a turn\u2019s job saw and the list of processes did not', () => {
    const roots = [{ id: 7, roots: [at(340)] }];
    const known = [session({ harness: 310, harnessStarted: 1_000_310 })];
    // 4.75 of the 6 cores under the session are the turn's; its job says 6 were.
    const more = split({ ...measured, jobs: new Map([[7, 6]]) }, TOTALS, roots, known, none);
    expect(more.used.get(7)).toEqual({ cpu: 6, ram: 3.75 });
    expect(more.shares.cpu).toEqual({ total: 60, agents: 45, you: 15 });
    // A job that saw less, as one that joined late does, takes nothing away.
    const less = split({ ...measured, jobs: new Map([[7, 1]]) }, TOTALS, roots, known, none);
    expect(less.used.get(7)).toEqual({ cpu: 4.75, ram: 3.75 });
    expect(less.shares.cpu).toEqual({ total: 60, agents: 38, you: 22 });
  });

  it('says nothing of whose it is where the processes were not read, and no number for what was not', () => {
    const { shares, used } = split(undefined, TOTALS, [{ id: 7, roots: [at(340)] }], [], none);
    expect(shares.cpu).toEqual({ total: 60, agents: null, you: null });
    expect(shares.gpu).toBeNull();
    expect(used.size).toBe(0);
    const blind = split(undefined, { cores: 16, ramGb: 32 }, [], [], none);
    expect(blind.shares).toEqual({ cpu: null, ram: null, gpu: null });
  });

  it('counts no turn as using nothing before its processor time can be compared', () => {
    const untimed = { processes: COMPUTER.map(({ cores: _, ...each }) => each) };
    const { shares, used } = split(untimed, TOTALS, [{ id: 7, roots: [at(340)] }], [], none);
    expect(shares.cpu?.agents).toBeNull();
    expect(used.size).toBe(0);
  });

  it('never gives the agents more than the whole', () => {
    expect(share(10, 12)).toEqual({ total: 10, agents: 10, you: 0 });
    expect(share(100.4, 33.5)).toEqual({ total: 100, agents: 34, you: 66 });
  });
});
