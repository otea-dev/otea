import { constants, getPriority, setPriority } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import { openProject } from '../app/project.ts';
import {
  BEAT_MS,
  beatTurn,
  endTurn,
  holdingTurn,
  lookTurn,
  newTicket,
  noteChild,
  POLL_MS,
  type Ticket,
  type TurnsSystem,
  turnsPath,
  turnsSettings,
} from '../app/turns.ts';
import {
  endCommand,
  passSignal,
  programName,
  resolveCommand,
  type Started,
  startCommand,
} from '../app/turns-command.ts';
import { systemTurns } from '../app/turns-computer.ts';
import { againOf } from '../app/turns-hold.ts';
import { coresSaid, type Need, needOf, reasonText, type Size, tooBig } from '../app/turns-judge.ts';
import { onWrites } from '../store/database.ts';
import { NewerDatabaseError } from '../store/migrations.ts';
import { openTurns } from '../store/turns.ts';
import { type Command, CommandFailure, type Input, UsageError } from './command.ts';
import { isBusy } from './noted-sessions.ts';
import { watchOwner } from './owner.ts';
import { keepCaller } from './run-keep.ts';

// `otea run -- <command>`: asks for room on the computer, waits for its turn, runs the command and
// gives the turn back. With the switch off (or inside a turn) it only runs the command.

type Env = Readonly<Record<string, string | undefined>>;

const amount = (input: Input, name: 'cpu' | 'ram'): number | undefined => {
  const given = input.option(name);
  if (given === undefined) return undefined;
  const value = Number(given);
  if (!Number.isFinite(value) || value <= 0) {
    throw new UsageError(`--${name} takes a number above 0`);
  }
  return value;
};

// One cut to fit `most` says so with «…», inside that length, and never splits the pair that makes
// one character.
const words = (given: string | undefined, most: number): string | null => {
  const clean = given?.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  if (!clean) return null;
  if (clean.length <= most) return clean;
  const head = clean.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, '');
  return `${head.trimEnd()}\u2026`;
};

// The project of the folder the command runs in, one kept in its own folder too; who asks is not
// noted, since nothing proves it.
function projectOf(env: Env, cwd: string): string | null {
  try {
    const project = openProject(cwd, env);
    project.db.close();
    return project.identity.id;
  } catch {
    // No project here, or one that cannot be read: the turn needs none.
    return null;
  }
}

// How long a command that holds a turn has to end by itself once it is stopped.
const STOP_GRACE_MS = 10_000;

// What failed in the turns file, as the command is told: it was not run.
function unreadable(env: Env, error: unknown): CommandFailure {
  return new CommandFailure(
    'forbidden',
    `Otea cannot use ${turnsPath(env)} (${(error as Error).message}), so it cannot tell whose turn it is and did not run the command. If the file is damaged, delete it: turns are then off`,
  );
}

// Resolves after `ms`, or sooner when poked or stopped.
function sleeper(stop: AbortSignal) {
  let wake = () => {};
  stop.addEventListener('abort', () => wake(), { once: true });
  return {
    poke: () => wake(),
    sleep: (ms: number) =>
      new Promise<void>((resolve) => {
        if (stop.aborted) return resolve();
        const timer = setTimeout(resolve, ms);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      }),
  };
}

// Waits until the ticket holds a turn (true), or there is no turn to hold because the switch went
// off, or it was stopped (false).
async function waitFor(
  input: Input,
  env: Env,
  ticket: Ticket,
  need: Need,
  system: TurnsSystem,
  stop: AbortSignal,
  opened: { db?: DatabaseSync },
): Promise<boolean> {
  const { poke, sleep } = sleeper(stop);
  const asked = `${coresSaid(need.cpu)}, ${need.ram} GB${need.gpu ? ', the card' : ''}`;
  let said: string | undefined;
  let unwatch: (() => void) | undefined;
  let failed = 0;
  try {
    while (!stop.aborted) {
      try {
        opened.db ??= openTurns(turnsPath(env));
        unwatch ??= onWrites(opened.db, poke);
        const look = await lookTurn(opened.db, ticket, system);
        failed = 0;
        if (look.kind === 'running') {
          const { given } = look;
          if (given) {
            input.warn(
              `starting with ${coresSaid(given.cpu)}, ${given.ram} GB, which is what is free (it asked for ${asked})`,
            );
          }
          return true;
        }
        if (look.kind === 'off') {
          endTurn(opened.db, ticket, system.now());
          return false;
        }
        if (look.kind === 'waiting' && look.why !== said) {
          // Said at once, since a command cut later may print nothing more.
          const cut =
            said === undefined || said === 'file'
              ? '. If this command is stopped before it starts, run it again: within 3 minutes it keeps its place'
              : '';
          said = look.why;
          input.warn(`waiting for a turn (${asked}): ${reasonText(look)}${cut}`);
        }
      } catch (error) {
        if (error instanceof NewerDatabaseError) throw error;
        if (!isBusy(error)) {
          if (++failed >= TRIES) throw unreadable(env, error);
        } else if (said !== 'file') {
          said = 'file';
          input.warn(`waiting for a turn (${asked}): the turns file is busy`);
        }
      }
      await sleep(POLL_MS);
    }
    return false;
  } finally {
    unwatch?.();
  }
}

// How many times in a row a read may fail, other than as busy, before the file is taken for one that
// cannot be read: another process closing or recovering it fails a read for a moment.
const TRIES = 5;

// Reads the turns file, waiting while it is too busy to answer; nothing when stopped meanwhile.
async function steadily<T>(
  input: Input,
  env: Env,
  stop: AbortSignal,
  read: () => T,
): Promise<T | undefined> {
  const { sleep } = sleeper(stop);
  let said = false;
  let failed = 0;
  while (!stop.aborted) {
    try {
      return read();
    } catch (error) {
      if (error instanceof NewerDatabaseError) throw error;
      if (!isBusy(error)) {
        if (++failed >= TRIES) throw unreadable(env, error);
      } else if (!said) {
        said = true;
        input.warn('waiting: the turns file is busy');
      }
      await sleep(POLL_MS);
    }
  }
  return undefined;
}

const signalCode = (signal: NodeJS.Signals): number => 128 + (constants.signals[signal] ?? 0);

async function execute(input: Input) {
  const given = input.passthrough;
  if (given === undefined || given.argv.length === 0 || given.argv[0] === '') {
    throw new UsageError('Give the command after --: otea run [options] -- <command> [args...]');
  }
  const { argv, env } = given;
  const cpu = amount(input, 'cpu');
  const ram = amount(input, 'ram');
  const size = input.option('size') as Size | undefined;
  const gpu = input.flag('gpu');
  const done = (exit: number) => ({ data: {}, text: '', exit });

  // Found before any wait: a command that cannot start must not wait hours to say so.
  const resolved = resolveCommand(argv, input.cwd, env);
  if (!resolved.ok) {
    input.warn(resolved.why);
    return done(resolved.code === 'not_found' ? 127 : 126);
  }

  // What stops the wait, and then what a stop does to the command (`tell`, once it runs; `pass` is
  // the signal to send it where the system did not).
  const stop = new AbortController();
  let stoppedBy: NodeJS.Signals = 'SIGINT';
  let tell: ((pass: NodeJS.Signals | undefined) => void) | undefined;
  const stopped = (signal: NodeJS.Signals, pass?: NodeJS.Signals) => {
    stoppedBy = signal;
    if (tell) tell(pass);
    else stop.abort();
  };
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  if (process.platform === 'win32') signals.push('SIGBREAK');
  const heard = signals.map((signal) => [signal, () => stopped(signal, signal)] as const);
  for (const [signal, hear] of heard) process.on(signal, hear);
  // The program's own Ctrl+C.
  const interrupted = () => stopped('SIGINT');
  input.signal.addEventListener('abort', interrupted, { once: true });

  const opened: { db?: DatabaseSync } = {};
  let ticket: Ticket | undefined;
  let holds = false;
  let system: TurnsSystem | undefined;
  let owner: ReturnType<typeof watchOwner> | undefined;
  let beat: NodeJS.Timeout | undefined;
  let deadline: NodeJS.Timeout | undefined;
  let unkeep: (() => void) | undefined;
  try {
    let childEnv = env;
    const settings = await steadily(input, env, stop.signal, () => turnsSettings(env));
    if (settings?.enabled) {
      // While it waits and while its command runs.
      unkeep = keepCaller(input, env, input.turns?.keepMs);
      const token = env.OTEA_TURN;
      const outer = token
        ? await steadily(input, env, stop.signal, () => holdingTurn(env, token))
        : undefined;
      // No turn inside a turn: one that waited for another inside its own could wait for ever.
      if (outer && gpu && !outer.gpu) {
        throw new UsageError(
          'This command already runs inside a turn without the card: ask for it on the outer otea run (--gpu)',
        );
      }
      if (!outer) {
        system = input.turns ?? systemTurns();
        const computer = system.computer();
        const need = needOf(computer, {
          gpu,
          ...(cpu === undefined ? {} : { cpu }),
          ...(ram === undefined ? {} : { ram }),
          ...(size === undefined ? {} : { size }),
        });
        const over = tooBig(computer, need);
        if (over) throw new UsageError(over);
        // Whoever started this is gone: nobody waits for the command any more.
        owner = watchOwner(input.signal);
        const orphaned = () => {
          if (!input.signal.aborted) stopped('SIGINT', 'SIGTERM');
        };
        owner.signal.addEventListener('abort', orphaned, { once: true });
        ticket = await newTicket(
          {
            project: projectOf(env, input.cwd),
            label: words(input.option('label'), 80),
            program: programName(argv[0] as string),
            ...need,
            // The same command asked again in the same folder takes back the place it left.
            again: againOf('run', input.cwd, argv, need),
          },
          system,
        );
        holds = await waitFor(input, env, ticket, need, system, stop.signal, opened);
        if (holds) {
          childEnv = { ...env, OTEA_TURN: ticket.token };
          // Lowered on this process so that all the command starts takes it, from the first one.
          if (getPriority() < constants.priority.PRIORITY_BELOW_NORMAL) {
            setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
          }
        }
      }
    }
    if (stop.signal.aborted) return done(signalCode(stoppedBy));

    const name = programName(argv[0] as string);
    const notStarted = (error: NodeJS.ErrnoException) => {
      input.warn(`"${name}" could not be started (${error.code})`);
      return error.code === 'ENOENT' ? 127 : 126;
    };
    const atTerminal = [process.stdin, process.stdout, process.stderr].some((each) => each.isTTY);
    const where = { cwd: input.cwd, env: childEnv, name, held: holds, atTerminal };
    let child: Started;
    try {
      child = startCommand(resolved, where);
    } catch (error) {
      return done(notStarted(error as NodeJS.ErrnoException));
    }
    const ended = new Promise<number>((resolve) => {
      child.once('error', (error) => resolve(notStarted(error)));
      child.once('exit', (code, signal) => resolve(code ?? (signal ? signalCode(signal) : 1)));
    });
    // A watched command is apart from the terminal's and the caller's group: nothing reaches it
    // unless passed on. Any other has had what a terminal sends, so only SIGTERM, which is for this
    // process alone, is passed. With a turn it then has a while to end by itself; with none, what it
    // does about a signal is its own affair, as with no otea between.
    const watched = holds && !atTerminal;
    let killed = false;
    tell = (pass) => {
      if (pass && (watched || pass === 'SIGTERM')) passSignal(child, pass, watched);
      if (!holds || deadline) return;
      deadline = setTimeout(() => {
        killed = true;
        endCommand(child);
      }, system?.graceMs ?? STOP_GRACE_MS);
    };
    const db = opened.db;
    const held = holds ? ticket : undefined;
    const clock = system;
    if (db && held && clock && child.pid !== undefined) {
      // Noted at once: were this process killed, the command still holds the room while it runs.
      const started = process.platform === 'linux' ? await clock.startOf(child.pid) : clock.now();
      quietly(() => noteChild(db, held, child.pid as number, started ?? null));
      beat = setInterval(() => quietly(() => beatTurn(db, held, clock.now())), BEAT_MS);
    }
    const code = await ended;
    // Its own code when it gave one.
    return done(killed ? signalCode(stoppedBy) : code);
  } finally {
    unkeep?.();
    clearInterval(beat);
    clearTimeout(deadline);
    owner?.stop();
    input.signal.removeEventListener('abort', interrupted);
    for (const [signal, hear] of heard) process.removeListener(signal, hear);
    const { db } = opened;
    if (db) {
      // Not given back if the file stays busy: the next look finds this process gone and frees it.
      if (ticket && system) {
        const held = ticket;
        const now = system.now();
        quietly(() => endTurn(db, held, now));
      }
      db.close();
    }
  }
}

// A write that must not stop the command: tried again a few times while the file is busy.
function quietly(write: () => void): void {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      write();
      return;
    } catch (error) {
      if (!isBusy(error)) return;
    }
  }
}

export const runCommand: Command = {
  name: 'run',
  summary:
    'Run a heavy command when this computer has room. With turns on it waits for its turn, runs below normal priority and gives the turn back when it ends; with turns off it just runs it. Exits with the command\u2019s own code',
  details: [
    'For what is heavy: a full test run, a build, end-to-end tests, a render, a model, anything with the video card. Quick commands need none. Only what goes through otea run is counted and waits.',
    'The command and its arguments come after --, and are passed as they are, with no shell (in this folder, with this environment, input and output). For a line with && or pipes, give your shell: -- bash -c "a && b". Where the -- does not arrive (PowerShell takes it out of what it gives a .ps1 such as otea.ps1), the command starts at the first word that is not one of the options below.',
    'With no estimate it asks for 4 cores and 4 GB, and never more than a quarter of the computer; small is 1 core and 1 GB, medium 4 and 4, large half the computer. --cpu (cores) and --ram (GB) say it exactly, --gpu asks for the graphics card, which one task holds at a time. A size is an estimate: with no turn running, it starts with what is really free, never below small, and says the numbers. A request the computer can never give is refused at once (exit 2).',
    'While it waits, which can take long, it says why on stderr. Run it in the background where your environment tells you when it ends (with its longest time limit, if it has one), else in the foreground. Stopped while it waits, it leaves the queue and runs nothing: run the same command again, and within 3 minutes it keeps its place.',
    'An agent gives its name (--as <name>, or OTEA_AGENT): while this waits or runs, what its session holds stays its own.',
    'It exits with the command\u2019s own code (127: not found, 126: could not start). A command already inside a turn starts at once, with no second turn (--gpu there needs the outer one to have the card). Stopped while it holds a turn, the command has 10 seconds to end by itself; after that it and all it started are ended. One that ends by itself sooner may leave running what it started.',
  ].join('\n'),
  usage:
    'otea run [--cpu <cores>] [--ram <GB>] [--gpu] [--size <small|medium|large>] [--label <what>] -- <command> [args...]',
  args: [],
  options: {
    cpu: { placeholder: 'cores' },
    ram: { placeholder: 'GB' },
    gpu: { flag: true },
    size: { choices: ['small', 'medium', 'large'] },
    label: { placeholder: 'what', about: 'What the task is, as the person reads it' },
  },
  passthrough: true,
  execute,
};
