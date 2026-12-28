// Who may start a heavy task now, by rules that are fixed and can be said in a sentence. Nothing here
// reads the computer or a clock: the computer, its load and how long each one waited are passed in.
//
// A request enters when it fits what is left: of each resource, the smaller of what the running turns
// have not reserved and what is really free. A smaller one passes a big one that does not fit; one that
// waited STARVED_MS starts to have room kept, so the small ones do not pass it for ever. The card is for
// one at a time.
//
// A number asked for is exact. A size is an estimate of Otea's: with no turn running or about to, so
// that no turn will give room back, it enters with what is there, never below small. One at a time: the
// one that entered is a turn for those after it.

// How long a request waits before room is kept for it.
export const STARVED_MS = 10 * 60_000;

// `present`: the person is using the computer. `all`: it is the agents'.
export type Mode = 'present' | 'all';

export type Size = 'small' | 'medium' | 'large';

export type Amount = { cpu: number; ram: number };

// `cpu` in cores, `ram` in GB. `least`: the smallest it may be cut to; without it, it is exact.
export type Need = Amount & { gpu: boolean; least?: Amount };

export type Computer = { cores: number; ramGb: number };

// What the computer is doing now: cores busy and memory really free (GB). One that could not be read
// is absent, and limits nothing: it is never taken as zero.
export type Load = { cpuBusy?: number; ramFreeGb?: number };

// A running turn; `used` is what its processes take now, where something measures it, and `ageMs` how
// long it has run.
export type Holder = Need & { used?: Amount; ageMs?: number };

// How long a turn takes to get to what it uses. Past it, what one that nothing measures takes is in
// the computer's load already.
export const SETTLED_MS = 2 * 60_000;

// A waiting request. `id` is the order it asked in; `silent`: it stopped looking.
export type Candidate = Need & { id: number; waitedMs: number; silent?: boolean };

// `_others`: no turn runs, so only other programs can free it. `behind`: it goes after one that asked
// first. `kept`: room is kept for one that waited STARVED_MS.
export type Why = 'card' | 'cpu' | 'ram' | 'cpu_others' | 'ram_others' | 'mode' | 'behind' | 'kept';

export type Reason = { why: Why; needs?: number; has?: number };

// `given`: what it enters with, where that is less than what it asked for.
export type Verdict = { admitted: true; given?: Amount } | { admitted: false; reason: Reason };

const SIZES: Readonly<Record<'small' | 'medium', Amount>> = {
  small: { cpu: 1, ram: 1 },
  medium: { cpu: 4, ram: 4 },
};

// What always stays free: a core and 2 GB, less on a computer that small.
const headroom = ({ cores, ramGb }: Computer): Amount => ({
  cpu: cores > 1 ? 1 : 0,
  ram: Math.min(2, ramGb / 4),
});

// What a mode keeps for the person: a quarter while they use the computer, and never less than the
// headroom.
export function keptFor(computer: Computer, mode: Mode): Amount {
  const least = headroom(computer);
  if (mode === 'all') return least;
  return {
    cpu: Math.max(least.cpu, computer.cores / 4),
    ram: Math.max(least.ram, computer.ramGb / 4),
  };
}

const minus = (a: Amount, b: Amount): Amount => ({ cpu: a.cpu - b.cpu, ram: a.ram - b.ram });
const whole = ({ cores, ramGb }: Computer): Amount => ({ cpu: cores, ram: ramGb });
const round = (value: number): number => Math.floor(value * 10) / 10;
const EPSILON = 1e-9;
const larger = (a: number, b: number) => a > b + EPSILON;

// The most any mode gives one task.
export const largest = (computer: Computer): Amount => minus(whole(computer), headroom(computer));

// Why a request is more than this computer can ever give, with the numbers; nothing when it fits.
export function tooBig(computer: Computer, need: Amount): string | undefined {
  const most = largest(computer);
  if (larger(need.cpu, most.cpu)) {
    return `This computer can give one task ${round(most.cpu)} cores at most (it has ${computer.cores}), and ${need.cpu} were asked for`;
  }
  if (larger(need.ram, most.ram)) {
    return `This computer can give one task ${round(most.ram)} GB of memory at most (it has ${round(computer.ramGb)}), and ${need.ram} were asked for`;
  }
  return undefined;
}

// What is asked for: the numbers given, else the size's. A size that was asked for is fitted to what
// the person's mode leaves; with none it is medium, and never more than a quarter of the computer. A
// request with no estimate is so never refused or left waiting for the mode on a small computer.
export function needOf(
  computer: Computer,
  asked: { cpu?: number; ram?: number; gpu?: boolean; size?: Size },
): Need {
  const named =
    asked.size === 'large'
      ? { cpu: Math.floor(computer.cores / 2), ram: round(computer.ramGb / 2) }
      : SIZES[asked.size ?? 'medium'];
  const limit =
    asked.size === undefined
      ? { cpu: Math.floor(computer.cores / 4), ram: Math.round(computer.ramGb / 4) }
      : minus(whole(computer), keptFor(computer, 'present'));
  const fitted = (value: number, most: number) => Math.max(1, Math.min(value, round(most)));
  return {
    cpu: asked.cpu ?? fitted(named.cpu, limit.cpu),
    ram: asked.ram ?? fitted(named.ram, limit.ram),
    gpu: asked.gpu === true,
    least: { cpu: asked.cpu ?? SIZES.small.cpu, ram: asked.ram ?? SIZES.small.ram },
  };
}

const shown = (value: number): number => Math.max(0, round(value));
// Cores are said whole: a measured processor leaves parts of one, which nobody asks for.
const shownCores = (value: number): number => Math.max(0, Math.floor(value + EPSILON));

// What is left of each resource: the smaller of two accounts, what the turns did not reserve of what
// the mode gives them, and what is really free. What the person uses counts only in the second, so it
// counts inside what is kept for them and is not taken away twice. This is the one number that admits
// and the one every surface says.
function roomFor(computer: Computer, mode: Mode, running: readonly Holder[], load: Load): Amount {
  // What each takes: what it reserved, or what it uses when that is more.
  const taken = running.reduce(
    (sum, turn) => ({
      cpu: sum.cpu + Math.max(turn.cpu, turn.used?.cpu ?? 0),
      ram: sum.ram + Math.max(turn.ram, turn.used?.ram ?? 0),
    }),
    { cpu: 0, ram: 0 },
  );
  // What they reserved and are not known to use yet: it is free now and will not be. Where nothing
  // measures a turn, all it reserved while it is starting; then what it uses is taken to be in the
  // load, or it would be counted there and here for as long as it runs. Its reservation is its own
  // all along, in the first account.
  const coming = running.reduce(
    (sum, turn) => {
      if (turn.used === undefined && (turn.ageMs ?? 0) >= SETTLED_MS) return sum;
      return {
        cpu: sum.cpu + Math.max(0, turn.cpu - (turn.used?.cpu ?? 0)),
        ram: sum.ram + Math.max(0, turn.ram - (turn.used?.ram ?? 0)),
      };
    },
    { cpu: 0, ram: 0 },
  );
  const reserved = minus(minus(whole(computer), keptFor(computer, mode)), taken);
  // Cores have no headroom here: a busy processor slows, it breaks nothing, and the tasks run below
  // normal priority. Memory has one: with none left everything crawls.
  const freeCpu =
    load.cpuBusy === undefined
      ? Number.POSITIVE_INFINITY
      : computer.cores - load.cpuBusy - coming.cpu;
  const freeRam =
    load.ramFreeGb === undefined
      ? Number.POSITIVE_INFINITY
      : load.ramFreeGb - headroom(computer).ram - coming.ram;
  return { cpu: Math.min(reserved.cpu, freeCpu), ram: Math.min(reserved.ram, freeRam) };
}

function blocks(need: Need, room: Amount, cardTaken: boolean): Reason | undefined {
  if (need.gpu && cardTaken) return { why: 'card' };
  if (larger(need.cpu, room.cpu)) return { why: 'cpu', needs: need.cpu, has: shownCores(room.cpu) };
  if (larger(need.ram, room.ram)) return { why: 'ram', needs: need.ram, has: shown(room.ram) };
  return undefined;
}

const leastOf = ({ cpu, ram, gpu, least }: Need): Need => ({ cpu, ram, ...least, gpu });

// The request cut to what there is room for, never below its least.
function cut(need: Need, room: Amount): Need {
  const { cpu, ram, gpu } = need;
  const least = leastOf(need);
  return {
    cpu: larger(cpu, room.cpu) ? Math.max(least.cpu, Math.floor(room.cpu + EPSILON)) : cpu,
    ram: larger(ram, room.ram) ? Math.max(least.ram, round(room.ram + EPSILON)) : ram,
    gpu,
  };
}

// A verdict for every waiting request that still looks, as if each entered in its order: one that
// looks sees what those ahead of it are about to take.
export function judge(state: {
  computer: Computer;
  mode: Mode;
  running: readonly Holder[];
  waiting: readonly Candidate[];
  load: Load;
}): Map<number, Verdict> {
  const { computer, mode, running, waiting, load } = state;
  const starved = (candidate: Candidate) => candidate.waitedMs >= STARVED_MS;
  const order = waiting
    .filter((candidate) => !candidate.silent)
    .sort((a, b) => Number(starved(b)) - Number(starved(a)) || a.id - b.id);
  const limit = minus(whole(computer), keptFor(computer, mode));
  // What is left now, and what is left once those ahead take their share.
  const left = roomFor(computer, mode, running, load);
  let room = left;
  // Held by a running turn or by one ahead that is about to enter.
  let cardUsed = running.some((turn) => turn.gpu);
  let turns = running.length;
  // What is kept for those that waited long.
  const kept = { cpu: 0, ram: 0, gpu: false };
  const verdicts = new Map<number, Verdict>();

  // Said with what is left now, the same for every one that waits. One that fits that is held by what
  // those ahead of it are about to take, or by what is kept.
  const reasonOf = (candidate: Need, need: Need): Reason => {
    const alone = running.length === 0;
    const asked = alone ? leastOf(candidate) : need;
    const held = blocks(asked, left, cardUsed);
    if (held !== undefined) {
      if (!alone || (held.why !== 'cpu' && held.why !== 'ram')) return held;
      return { ...held, why: `${held.why}_others` };
    }
    const unkept = { cpu: room.cpu + kept.cpu, ram: room.ram + kept.ram };
    return { why: blocks(asked, unkept, cardUsed) === undefined ? 'kept' : 'behind' };
  };

  for (const candidate of order) {
    if (larger(candidate.cpu, limit.cpu) || larger(candidate.ram, limit.ram)) {
      const over = larger(candidate.cpu, limit.cpu) ? 'cpu' : 'ram';
      verdicts.set(candidate.id, {
        admitted: false,
        reason: { why: 'mode', needs: candidate[over], has: shown(limit[over]) },
      });
      continue;
    }
    const need = turns === 0 ? cut(candidate, room) : candidate;
    const reason = blocks(need, room, cardUsed || kept.gpu);
    if (reason === undefined) {
      const less = need.cpu !== candidate.cpu || need.ram !== candidate.ram;
      verdicts.set(candidate.id, {
        admitted: true,
        ...(less ? { given: { cpu: need.cpu, ram: need.ram } } : {}),
      });
      room = minus(room, need);
      cardUsed ||= need.gpu;
      turns++;
      continue;
    }
    verdicts.set(candidate.id, { admitted: false, reason: reasonOf(candidate, need) });
    // Room is kept only while turns run: with none, what holds it back is not Otea's to free, and
    // keeping room would stop everybody. One that waits for the card keeps its place for the card,
    // which its turn in the order gives it, and nothing else: cores kept for it would stay idle
    // until another turn lets the card go.
    if (starved(candidate) && turns > 0 && reason.why !== 'card') {
      kept.cpu += need.cpu;
      kept.ram += need.ram;
      kept.gpu ||= need.gpu;
      room = minus(room, need);
    }
  }
  return verdicts;
}

export const coresSaid = (cores: number): string => `${cores} ${cores === 1 ? 'core' : 'cores'}`;

// The reason in words, for a waiting command.
export function reasonText({ why, needs, has }: Reason): string {
  switch (why) {
    case 'card':
      return 'another turn has the card';
    case 'cpu':
      return `it needs ${coresSaid(needs as number)} and ${has} can be given now`;
    case 'ram':
      return `it needs ${needs} GB of memory and ${has} GB can be given now`;
    case 'cpu_others':
      return `it needs ${coresSaid(needs as number)} and ${has} can be given now: it waits for other programs to free the processor`;
    case 'ram_others':
      return `it needs ${needs} GB of memory and ${has} GB can be given now: it waits for other programs to free memory`;
    case 'mode':
      return `it needs ${needs} and the person's mode leaves ${has}: it waits until they change the mode`;
    case 'behind':
      return 'it goes after a task that asked before';
    case 'kept':
      return 'room is being kept for a task that has waited longer';
  }
}
