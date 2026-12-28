// What a system says about its processes and its graphics cards, as text or numbers, turned into one
// shape. Pure: nothing here reads the computer. What cannot be read is absent, never zero.

const GIB = 2 ** 30;
const KIB_PER_GIB = 2 ** 20;
// Windows counts in 100 ns, from 1601.
const PER_MS = 10_000;
const FILETIME_EPOCH_MS = 11_644_473_600_000;

export type Proc = {
  pid: number;
  parent: number;
  name: string;
  // Epoch ms, where the system says it.
  started?: number;
  // Processor time used since it started (ms).
  cpuMs: number;
  // Memory that is its own (GB): see app/meter-system.ts for what each system counts.
  ramGb?: number;
};

// The time one process has kept one engine of a card busy, since it started using it (ms).
export type Engine = { card: string; engine: string; pid: number; busyMs: number };

// How busy a card is (percent), and each process's part of it where the system says it.
export type Card = { total: number; byPid?: ReadonlyMap<number, number> };

export type Snapshot = {
  processes?: { at: number; list: Proc[] };
  // Counters to compare with the snapshot before (Windows).
  engines?: { at: number; list: Engine[] };
  // Percentages as read (nvidia-smi).
  cards?: Card[];
  // The processor time the programs of each running turn have used (ms) since they were put in its
  // job, those that ended since included (Windows).
  jobs?: { turn: number; cpuMs: number }[];
};

export type Measured = {
  // `cores`: how many it kept busy since the snapshot before; absent without one.
  processes?: Array<Omit<Proc, 'cpuMs'> & { cores?: number }>;
  cards?: Card[];
  // The cores each running turn's job kept busy since the snapshot before.
  jobs?: ReadonlyMap<number, number>;
};

// The lines the reader kept open on Windows prints for one sample (app/meter-system.ts).
export function parseWindows(lines: readonly string[]): Snapshot {
  let at: number | undefined;
  let engineAt: number | undefined;
  const list: Proc[] = [];
  const engines: Engine[] = [];
  const jobs: { turn: number; cpuMs: number }[] = [];
  // Windows says times from 1601; here all of them are epoch ms, so that they can be compared.
  const epoch = (filetime: string | undefined) => Number(filetime) / PER_MS - FILETIME_EPOCH_MS;
  for (const line of lines) {
    const [kind, ...rest] = line.split('\t');
    if (kind === 'T') at = epoch(rest[0]);
    else if (kind === 'U') engineAt = epoch(rest[0]);
    else if (kind === 'J') jobs.push({ turn: Number(rest[0]), cpuMs: Number(rest[1]) / PER_MS });
    else if (kind === 'P') {
      const [pid, parent, cpu, memory, born, name] = rest;
      // Two of one program are `node` and `node#1`.
      const started = epoch(born);
      list.push({
        pid: Number(pid),
        parent: Number(parent),
        name: (name ?? '').replace(/#\d+$/, ''),
        cpuMs: Number(cpu) / PER_MS,
        ramGb: Number(memory) / GIB,
        ...(started > 0 ? { started: Math.round(started) } : {}),
      });
    } else if (kind === 'G') {
      const [busy, instance] = rest;
      const match = /^pid_(\d+)_(luid_.+?_phys_\d+)_(eng_.+)$/.exec(instance ?? '');
      if (!match) continue;
      const [, pid, card, engine] = match;
      engines.push({
        pid: Number(pid),
        card: card as string,
        engine: engine as string,
        busyMs: Number(busy) / PER_MS,
      });
    }
  }
  return {
    ...(at !== undefined && list.length > 0 ? { processes: { at, list } } : {}),
    // No instance at all: the counters say nothing of any card.
    ...(engineAt !== undefined && engines.length > 0
      ? { engines: { at: engineAt, list: engines } }
      : {}),
    ...(jobs.length > 0 ? { jobs } : {}),
  };
}

// One process from Linux's /proc/<pid>/stat and /proc/<pid>/status. `bootMs`: when the system booted.
// Times in stat are in ticks of 10 ms.
export function parseProc(stat: string, status: string, bootMs: number): Proc | undefined {
  const open = stat.indexOf('(');
  const close = stat.lastIndexOf(')');
  if (open < 0 || close < open) return undefined;
  const pid = Number(stat.slice(0, open));
  const fields = stat.slice(close + 2).split(' ');
  const parent = Number(fields[1]);
  const ticks = Number(fields[11]) + Number(fields[12]);
  const born = Number(fields[19]);
  if (![pid, parent, ticks, born].every(Number.isFinite)) return undefined;
  // What is its own and resident. A thread of the kernel has none.
  const own = /^RssAnon:\s+(\d+) kB/m.exec(status)?.[1];
  return {
    pid,
    parent,
    name: stat.slice(open + 1, close),
    started: bootMs + born * 10,
    cpuMs: ticks * 10,
    ...(own === undefined ? {} : { ramGb: Number(own) / KIB_PER_GIB }),
  };
}

// `[[dd-]hh:]mm:ss[.cc]`, as `ps -o time=` prints it.
function cpuTime(text: string): number {
  const [clock = '', days] = text.split('-').reverse();
  const seconds = clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return (Number(days ?? 0) * 86_400 + seconds) * 1000;
}

// `ps -A -o pid=,ppid=,rss=,time=,lstart=,comm=` with TZ=UTC0 and LC_ALL=C (macOS). The memory there
// is what is resident, with what is shared with others in it: there is no cheap way to take it out.
export function parsePs(text: string): Proc[] {
  return text.split('\n').flatMap((line) => {
    const match =
      /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d:.-]+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.+?)\s*$/.exec(
        line,
      );
    if (!match) return [];
    const [, pid, parent, rss, time, start, command] = match;
    const started = Date.parse(`${start} UTC`);
    return [
      {
        pid: Number(pid),
        parent: Number(parent),
        name: (command as string).split('/').at(-1) as string,
        cpuMs: cpuTime(time as string),
        ramGb: Number(rss) / KIB_PER_GIB,
        ...(Number.isNaN(started) ? {} : { started }),
      },
    ];
  });
}

// `nvidia-smi --query-gpu=index,utilization.gpu --format=csv,noheader,nounits`, and
// `nvidia-smi pmon -c 1 -s u` where it answered. A card it gives no number for is left out.
export function parseNvidia(query: string, pmon: string | undefined): Card[] | undefined {
  const rows = pmon?.split('\n').map((line) => line.trim().split(/\s+/)) ?? [];
  // The columns are named on the first comment line: `# gpu pid type sm …`.
  const header = rows.find((row) => row[0] === '#' && row.includes('sm'))?.slice(1);
  const cards = query.split('\n').flatMap((line): Card[] => {
    const match = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(line);
    if (!match) return [];
    const [, index, used] = match;
    const total = Math.min(100, Number(used));
    if (!header) return [{ total }];
    const byPid = new Map<number, number>();
    for (const row of rows) {
      if (row[header.indexOf('gpu')] !== index) continue;
      const pid = Number(row[header.indexOf('pid')]);
      const share = Number(row[header.indexOf('sm')]);
      if (pid > 0 && Number.isFinite(share)) byPid.set(pid, (byPid.get(pid) ?? 0) + share);
    }
    // Busy with no process named: whose it is was not read.
    return [total > 0 && byPid.size === 0 ? { total } : { total, byPid }];
  });
  return cards.length > 0 ? cards : undefined;
}

// The cards over the time between two readings of their counters: a card is as busy as its busiest
// engine, never the sum of them, and each process's part is its part of that engine.
function cardsBetween(
  before: NonNullable<Snapshot['engines']>,
  after: NonNullable<Snapshot['engines']>,
): Card[] | undefined {
  const passed = after.at - before.at;
  if (passed <= 0) return undefined;
  const key = (each: Engine) => `${each.pid} ${each.card} ${each.engine}`;
  const was = new Map(before.list.map((each) => [key(each), each.busyMs]));
  const engines = new Map<string, Map<string, Map<number, number>>>();
  const within = <T>(map: Map<string, T>, name: string, make: () => T): T => {
    const value = map.get(name) ?? make();
    map.set(name, value);
    return value;
  };
  // A counter may start anywhere, below zero too: only its growth says anything. One not there
  // before is taken as new only when all it says fits in the time passed.
  const grown = (each: Engine): number => {
    const before = was.get(key(each));
    if (before !== undefined) return Math.max(0, each.busyMs - before);
    return each.busyMs > 0 && each.busyMs <= passed ? each.busyMs : 0;
  };
  for (const each of after.list) {
    const share = (grown(each) / passed) * 100;
    const card = within(engines, each.card, () => new Map<string, Map<number, number>>());
    const engine = within(card, each.engine, () => new Map<number, number>());
    engine.set(each.pid, (engine.get(each.pid) ?? 0) + share);
  }
  return [...engines.values()].map((card) => {
    let busiest = { total: 0, byPid: new Map<number, number>() };
    for (const byPid of card.values()) {
      const total = [...byPid.values()].reduce((sum, share) => sum + share, 0);
      if (total > busiest.total) busiest = { total, byPid };
    }
    return { total: Math.min(100, busiest.total), byPid: busiest.byPid };
  });
}

// What was used between the snapshot before and this one.
export function usage(before: Snapshot | undefined, after: Snapshot): Measured {
  const measured: Measured = {};
  if (after.processes) {
    const prior = before?.processes;
    const was = new Map(prior?.list.map((each) => [each.pid, each]));
    const passed = prior ? after.processes.at - prior.at : 0;
    measured.processes = after.processes.list.map(({ cpuMs, ...each }) => {
      if (!prior || passed <= 0) return each;
      const old = was.get(each.pid);
      // The same process: an id handed out again has another start.
      const same = old !== undefined && Math.abs((old.started ?? 0) - (each.started ?? 0)) < 1;
      // One that started since: all its time is since. One that was there and was not read: unknown.
      const born = each.started !== undefined && each.started >= prior.at - 1000;
      if (!same && !born) return each;
      return { ...each, cores: Math.max(0, cpuMs - (same ? old.cpuMs : 0)) / passed };
    });
    // Read with the processes, so the same time passed for both.
    if (after.jobs && passed > 0) {
      const had = new Map(before?.jobs?.map((each) => [each.turn, each.cpuMs]));
      measured.jobs = new Map(
        after.jobs.flatMap(({ turn, cpuMs }) => {
          const old = had.get(turn);
          return old === undefined ? [] : [[turn, Math.max(0, cpuMs - old) / passed] as const];
        }),
      );
    }
  }
  if (after.cards) measured.cards = after.cards;
  else if (after.engines && before?.engines) {
    const cards = cardsBetween(before.engines, after.engines);
    // Read, and no process kept any engine: idle.
    if (cards) measured.cards = cards.length > 0 ? cards : [{ total: 0, byPid: new Map() }];
  }
  return measured;
}
