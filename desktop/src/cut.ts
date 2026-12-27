// The `otea wait` and `otea mcp` that agents have running from this app's own files. On Windows the
// installer ends every process started from the install folder, these among them; on a Mac and a
// .deb the files are replaced under them and they go on as the earlier version. The window says
// which they are before a restart, and after it which of the ones ended are not running again.
// Only what the system's process table says is said: the name after --as, else the program that
// started the command. Never a name Otea would have to guess.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  isShell,
  isWrapper,
  listProcesses,
  type ProcessRow,
  parentOf,
} from '../../src/cli/owner.ts';
import { VALUE_OPTIONS } from '../../src/cli/value-options.ts';

export type Starter = { pid: number; started?: number };

export type Run = {
  kind: 'wait' | 'mcp';
  pid: number;
  // The agent, when the command says it (--as).
  name?: string;
  // The program it runs under (the first above it that is no shell), when the table reaches one.
  program?: string;
  starter?: Starter;
};

// A line of the window: the same words for several are one line, with how many they are.
export type CutLine = { kind: Run['kind']; who?: string; count: number };

export type Runs = { runs: Run[]; rows: readonly ProcessRow[] };

// `Otea\resources\bin\..\otea` (the .cmd shim's own words) is `Otea\resources\otea`, and Windows
// does not tell a slash from a backslash.
function straight(text: string): string {
  let out = text.replaceAll('\\', '/');
  for (let before = ''; before !== out; ) {
    before = out;
    out = out.replace(/\/(?!\.\.\/)[^/"]+\/\.\.(?=\/)/, '');
  }
  return out;
}

// What the command line asks of `script`, when it runs it.
function asked(
  command: string,
  script: string,
  windows: boolean,
): Pick<Run, 'kind' | 'name'> | undefined {
  const line = straight(command);
  const fold = (text: string) => (windows ? text.toLowerCase() : text);
  const wanted = fold(straight(script));
  const at = fold(line).indexOf(wanted);
  if (at < 0) return undefined;
  // The shim quotes the script, so what follows it starts with the quote that closes it.
  const rest = line.slice(at + wanted.length).replace(/^"/, '');
  const words = (rest.match(/(?:"[^"]*"|[^\s"])+/g) ?? []).map((word) => word.replaceAll('"', ''));
  // The command is the first word that is no option and no option's value, as the CLI reads it.
  const verb = words.find((word, at) => {
    const before = words[at - 1] ?? '';
    const value = before.startsWith('--') && VALUE_OPTIONS.has(before.slice(2));
    return !value && !word.startsWith('-');
  });
  // The words of `otea run` are another program's, its --wait too.
  const waits = verb === 'wait' || (verb !== 'run' && words.includes('--wait'));
  const kind = verb === 'mcp' ? 'mcp' : waits ? 'wait' : undefined;
  if (!kind) return undefined;
  const as = words.indexOf('--as');
  const name =
    as >= 0 ? words[as + 1] : words.find((word) => word.startsWith('--as='))?.slice('--as='.length);
  return { kind, ...(name ? { name } : {}) };
}

const PROGRAMS: [RegExp, string][] = [
  [/claude/, 'Claude Code'],
  [/codex/, 'Codex'],
  [/opencode/, 'OpenCode'],
  [/gemini/, 'Gemini CLI'],
  [/antigravity|(^|[\\/])agy(\.exe)?$/, 'Antigravity'],
];

// The program's name as the person knows it. One that runs on node is told by its script.
function programName(row: ProcessRow): string {
  const own = row.name.replace(/\.exe$/i, '');
  const script =
    own.toLowerCase() === 'node' ? (row.command?.match(/"[^"]*"|[^\s"]+/g)?.[1] ?? '') : '';
  const seen = `${own} ${script.replace(/"/g, '')}`.toLowerCase();
  return PROGRAMS.find(([word]) => word.test(seen))?.[1] ?? own;
}

function starterOf(
  byPid: ReadonlyMap<number, ProcessRow>,
  row: ProcessRow,
): ProcessRow | undefined {
  const seen = new Set<number>([row.pid]);
  let above = parentOf(byPid, row);
  while (above && !seen.has(above.pid)) {
    if (!isShell(above.name) && !isWrapper(above)) return above;
    seen.add(above.pid);
    above = parentOf(byPid, above);
  }
  return undefined;
}

export function appRuns(
  rows: readonly ProcessRow[],
  app: { script: string; windows: boolean },
): Run[] {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  return rows.flatMap((row) => {
    // A shell or a runner with the command in its own line is not one more process of the app's.
    if (isShell(row.name) || isWrapper(row)) return [];
    const what = row.command ? asked(row.command, app.script, app.windows) : undefined;
    if (!what) return [];
    const above = starterOf(byPid, row);
    return [
      {
        ...what,
        pid: row.pid,
        ...(above
          ? {
              program: programName(above),
              starter: {
                pid: above.pid,
                ...(above.started === undefined ? {} : { started: above.started }),
              },
            }
          : {}),
      },
    ];
  });
}

export function lines(runs: readonly Run[]): CutLine[] {
  const out = new Map<string, CutLine>();
  for (const run of runs) {
    const who = run.name ?? run.program;
    const key = `${run.kind} ${who ?? ''}`;
    const line = out.get(key) ?? { kind: run.kind, ...(who ? { who } : {}), count: 0 };
    line.count++;
    out.set(key, line);
  }
  return [...out.values()];
}

// Of the runs that were ended, those not running again while the program that started them still
// does. One whose program is gone was closed since (or cannot be told to be open), and is not said.
export function notBack(before: readonly Run[], now: Runs): Run[] {
  const open = new Map(now.rows.map((row) => [row.pid, row]));
  const again = [...now.runs];
  return before.filter((run) => {
    const { starter } = run;
    const still = starter && open.get(starter.pid);
    if (!starter || !still || still.started !== starter.started) return false;
    const back = again.findIndex(
      (other) =>
        other.kind === run.kind &&
        (other.starter?.pid === starter.pid || (!!run.name && other.name === run.name)),
    );
    // One running again stands for one ended, never for two.
    if (back >= 0) again.splice(back, 1);
    return back < 0;
  });
}

const isBash = (row: ProcessRow) => /^(ba)?sh(\.exe)?$/i.test(row.name);

const lostRuns = (rows: readonly ProcessRow[], app: { script: string; windows: boolean }) =>
  appRuns(rows, app).filter((run) => !run.starter);

// How many shells are asked, and for how long more are: each asking lists the processes again.
const SHELLS_ASKED = 3;
const REPAIR_MS = 2_500;

// The shells to ask about a run whose program the table does not reach: Windows names as parent a
// process whose own parent is gone (a stub of the shell, its `timeout`), and only a Git Bash's ps
// still links it. Which shell is Git Bash the table does not say (WSL's is a bash.exe too): those
// above a lost run first, then one of each program that started shells, then any other.
function lostShells(
  rows: readonly ProcessRow[],
  app: { script: string; windows: boolean },
): number[] {
  const lost = lostRuns(rows, app);
  if (lost.length === 0) return [];
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const above: number[] = [];
  for (const run of lost) {
    const seen = new Set<number>();
    let row = byPid.get(byPid.get(run.pid)?.parent ?? -1);
    while (row && !seen.has(row.pid)) {
      if (isBash(row)) above.push(row.pid);
      seen.add(row.pid);
      row = parentOf(byPid, row);
    }
  }
  const shells = rows.filter(isBash);
  const byParent = new Map(shells.toReversed().map((row) => [row.parent, row.pid]));
  const all = [...above, ...[...byParent.values()].toReversed(), ...shells.map((row) => row.pid)];
  return [...new Set(all)].slice(0, SHELLS_ASKED);
}

// The system's listing (owner.ts), asked from the process `start`: it names the program files of that
// one and of those above it, which is how a Git Bash is found and its ps asked.
type List = (signal: AbortSignal, start?: number) => Promise<{ rows: ProcessRow[] } | undefined>;

// The process table with this app's runs in it; undefined when the system does not say.
export async function listRuns(
  app: { script: string; windows: boolean; signal?: AbortSignal },
  list: List = listProcesses,
): Promise<Runs | undefined> {
  const signal = app.signal ?? AbortSignal.timeout(8_000);
  const table = await list(signal);
  if (!table) return undefined;
  let { rows } = table;
  const from = Date.now();
  let left = Number.POSITIVE_INFINITY;
  for (const shell of app.windows ? lostShells(rows, app) : []) {
    const linked = (await list(signal, shell))?.rows;
    const lost = linked ? lostRuns(linked, app).length : left;
    if (linked && lost < left) [rows, left] = [linked, lost];
    if (left === 0 || Date.now() - from > REPAIR_MS) break;
  }
  return { runs: appRuns(rows, app), rows };
}

// What was running when the app restarted into an update, kept until the window has told it.
type Kept = { from: string; runs: Run[] };

const isRun = (value: unknown): value is Run => {
  const run = value as Partial<Run> | null;
  return (
    !!run &&
    (run.kind === 'wait' || run.kind === 'mcp') &&
    typeof run.pid === 'number' &&
    (run.name === undefined || typeof run.name === 'string') &&
    (run.program === undefined || typeof run.program === 'string') &&
    (run.starter === undefined || typeof run.starter?.pid === 'number')
  );
};

// What a restart now would end (`ends`) or leave on the earlier version; `unknown`: the system gave
// no list, which is not the same as none.
export type Coming = { ends: boolean; lines: CutLine[]; unknown?: true };

export type Cut = {
  before(): Promise<Coming>;
  // Keeps what runs now, right before the installer ends it. Never throws.
  record(): Promise<void>;
  // The installer did not start: nothing was ended.
  forget(): void;
  // A quit that installs on its own ends them too: true when this one is to be held, and `quit`
  // is then called once the list is kept (or in QUIT_MS at most).
  holdQuit(quit: () => void): boolean;
  // After the update: what it ended and is not running again, as it stands when asked.
  after(): Promise<CutLine[]>;
};

// The longest a quit waits for the list.
const QUIT_MS = 5_000;

export function createCut(o: {
  userData: string;
  current: string;
  platform: NodeJS.Platform;
  list: () => Promise<Runs | undefined>;
}): Cut {
  const file = join(o.userData, 'update-cut.json');
  // Only the Windows installer ends them.
  const ends = o.platform === 'win32';
  const list = () => o.list().catch(() => undefined);
  const forget = () => {
    try {
      rmSync(file, { force: true });
    } catch {
      // A record of the version that still runs is never told.
    }
  };
  const read = (): Kept | undefined => {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<Kept>;
      return typeof raw.from === 'string' && Array.isArray(raw.runs)
        ? { from: raw.from, runs: raw.runs.filter(isRun) }
        : undefined;
    } catch {
      return undefined;
    }
  };
  // Read once, at the start, and gone: what is said after an update is said by the app that started
  // from it, never by a later one. The same version: the update did not happen and ended nothing.
  const found = read();
  const kept = found && found.from !== o.current ? found : undefined;
  forget();
  const record = async () => {
    if (!ends) return;
    forget();
    const runs = (await list())?.runs ?? [];
    if (runs.length === 0) return;
    try {
      writeFileSync(file, JSON.stringify({ from: o.current, runs } satisfies Kept));
    } catch {
      // Without the record the window only says nothing after the update.
    }
  };
  let held = false;
  return {
    before: async () => {
      const now = await list();
      return now ? { ends, lines: lines(now.runs) } : { ends, lines: [], unknown: true };
    },
    record,
    holdQuit: (quit) => {
      if (!ends || held) return false;
      held = true;
      let late: NodeJS.Timeout | undefined;
      const limit = new Promise<void>((done) => {
        late = setTimeout(done, QUIT_MS);
      });
      void Promise.race([record(), limit]).then(() => {
        clearTimeout(late);
        quit();
      });
      return true;
    },
    forget,
    after: async () => {
      const now = kept && (await list());
      return kept && now ? lines(notBack(kept.runs, now)) : [];
    },
  };
}
