import { harnessOf, isSystemProcess, isTerminalProgram, parentOf } from '../cli/owner.ts';
import type { Measured } from './meter-read.ts';
import { identityOf } from './process-start.ts';

// Whose is what is used: the agents' (the processes under a running turn or under a session Otea
// knows) and the person's (all the rest). Pure: it is given what was measured and who is who. Agents
// plus the person are always the total.

type Process = NonNullable<Measured['processes']>[number];

// A process noted as the root of something: its id and, where known, when it started.
export type Root = { pid: number; started: number | null };

// A running turn's roots: its supervisor, its command and what was seen under them before.
export type TurnRoots = { id: number; roots: readonly Root[] };

// What a project noted of one agent's session: its MCP server, or the harness its command line runs
// under (negated while a candidate) with when that started (0: seen gone).
export type KnownSession = {
  server: number | null;
  harness: number | null;
  harnessStarted: number | null;
};

// The processes of the sessions Otea knows. `beating`: the process said lately it still runs.
export function sessionRoots(
  processes: readonly Process[],
  sessions: readonly KnownSession[],
  beating: (pid: number) => boolean,
): Root[] {
  const byPid = new Map(processes.map((each) => [each.pid, each]));
  const roots: Root[] = [];
  // Never a window the person types in: who once ran an agent's command by hand is no agent. Nor a
  // program of the system's own.
  const add = (pid: number) => {
    const row = byPid.get(pid);
    if (row && !isSystemProcess(row) && !isTerminalProgram(row.name)) {
      roots.push({ pid, started: row.started ?? null });
    }
  };
  for (const { server, harness, harnessStarted } of sessions) {
    if (server !== null && beating(server)) {
      const own = byPid.get(server);
      if (!own) continue;
      // The harness that started the server, past the shells and wrappers between them.
      const above = parentOf(byPid, own);
      const start = above ? harnessOf(processes, above.pid) : undefined;
      add(start !== undefined && !isTerminalProgram(byPid.get(start)?.name ?? '') ? start : server);
    } else if (harness !== null && harness > 0) {
      const row = byPid.get(harness);
      if (!row || harnessStarted === 0) continue;
      // With no start noted only its own beat says the process under the id is still the session.
      if (harnessStarted === null ? !beating(harness) : isAnother(row, harnessStarted)) continue;
      add(harness);
    }
  }
  return roots;
}

const isAnother = (row: Process, noted: number): boolean =>
  identityOf(row.started, noted) === 'another';

// Which processes are under each turn, and which are the agents'. A process is of the nearest turn
// above it, so none is counted in two.
export function trees(
  processes: readonly Process[],
  turns: readonly TurnRoots[],
  sessions: readonly Root[],
): { agents: Set<number>; turns: Map<number, Process[]> } {
  const byPid = new Map(processes.map((each) => [each.pid, each]));
  // The roots that are still the process noted.
  const stands = ({ pid, started }: Root): boolean => {
    const row = byPid.get(pid);
    return row !== undefined && (started === null || !isAnother(row, started));
  };
  const turnAt = new Map<number, number>();
  for (const turn of turns) {
    for (const root of turn.roots) if (stands(root)) turnAt.set(root.pid, turn.id);
  }
  const sessionAt = new Set(sessions.filter(stands).map((root) => root.pid));
  const agents = new Set<number>();
  const under = new Map<number, Process[]>(turns.map((turn) => [turn.id, []]));
  for (const process of processes) {
    const seen = new Set<number>();
    let row: Process | undefined = process;
    while (row && !seen.has(row.pid)) {
      seen.add(row.pid);
      const turn = turnAt.get(row.pid);
      if (turn !== undefined) {
        agents.add(process.pid);
        under.get(turn)?.push(process);
        break;
      }
      if (sessionAt.has(row.pid)) agents.add(process.pid);
      row = parentOf(byPid, row) as Process | undefined;
    }
  }
  return { agents, turns: under };
}

// A part of a whole, in whole percent: `agents` and `you` are absent where nothing splits it.
export type Share = { total: number; agents: number | null; you: number | null };

export type Shares = { cpu: Share | null; ram: Share | null; gpu: Share | null };

const percent = (value: number): number => Math.max(0, Math.min(100, Math.round(value)));

export function share(total: number, agents: number | undefined): Share {
  const whole = percent(total);
  if (agents === undefined) return { total: whole, agents: null, you: null };
  const theirs = Math.min(whole, percent(agents));
  return { total: whole, agents: theirs, you: whole - theirs };
}

export type Totals = { cores: number; ramGb: number; cpuBusy?: number; ramUsedGb?: number };

// What the agents' processes take of each thing, and what each running turn takes (where both its
// processor and its memory were measured).
export function split(
  measured: Measured | undefined,
  totals: Totals,
  turns: readonly TurnRoots[],
  sessions: readonly KnownSession[],
  beating: (pid: number) => boolean,
): {
  shares: Shares;
  used: Map<number, { cpu: number; ram: number }>;
  under: Map<number, Process[]>;
} {
  const processes = measured?.processes;
  const tree = processes
    ? trees(processes, turns, sessionRoots(processes, sessions, beating))
    : undefined;
  const theirs = processes?.filter((each) => tree?.agents.has(each.pid));
  const sum = (list: readonly Process[], of: 'cores' | 'ramGb') =>
    list.reduce((total, each) => total + (each[of] ?? 0), 0);
  // Without a reading before there is no processor time to compare.
  const timed = processes?.some((each) => each.cores !== undefined) === true;
  const sized = processes?.some((each) => each.ramGb !== undefined) === true;

  // A turn's job also holds the programs that began and ended between two readings, which the list
  // never had; it lacks what ran before it was joined, so the larger of the two stands.
  const turnCores = new Map<number, number>();
  let unlisted = 0;
  for (const [id, list] of tree?.turns ?? []) {
    const listed = sum(list, 'cores');
    const cores = Math.max(listed, measured?.jobs?.get(id) ?? 0);
    turnCores.set(id, cores);
    unlisted += cores - listed;
  }

  const cpu =
    totals.cpuBusy === undefined
      ? null
      : share(
          (totals.cpuBusy / totals.cores) * 100,
          theirs && timed ? ((sum(theirs, 'cores') + unlisted) / totals.cores) * 100 : undefined,
        );
  const ram =
    totals.ramUsedGb === undefined
      ? null
      : share(
          (totals.ramUsedGb / totals.ramGb) * 100,
          theirs && sized ? (sum(theirs, 'ramGb') / totals.ramGb) * 100 : undefined,
        );

  // The busiest card, and the agents' part of it.
  const card = measured?.cards?.reduce((busiest, each) =>
    each.total > busiest.total ? each : busiest,
  );
  const gpu = card
    ? share(
        card.total,
        card.byPid && tree
          ? [...card.byPid].reduce(
              (total, [pid, part]) => total + (tree.agents.has(pid) ? part : 0),
              0,
            )
          : undefined,
      )
    : null;

  const used = new Map<number, { cpu: number; ram: number }>();
  if (timed && sized) {
    for (const [id, list] of tree?.turns ?? []) {
      if (list.length > 0) used.set(id, { cpu: turnCores.get(id) ?? 0, ram: sum(list, 'ramGb') });
    }
  }
  return { shares: { cpu, ram, gpu }, used, under: tree?.turns ?? new Map() };
}
