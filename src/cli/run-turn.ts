import { constants, getPriority, setPriority } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import { projectAt, withRegistry } from '../app/home.ts';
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
import { endCommand, programName, resolveCommand, startCommand } from '../app/turns-command.ts';
import { systemTurns } from '../app/turns-computer.ts';
import { type Need, needOf, reasonText, type Size, tooBig } from '../app/turns-judge.ts';
import { onWrites } from '../store/database.ts';
import { NewerDatabaseError } from '../store/migrations.ts';
import { openTurns } from '../store/turns.ts';
import { type Command, CommandFailure, type Input, UsageError } from './command.ts';
import { isBusy } from './noted-sessions.ts';
import { watchOwner } from './owner.ts';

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

const words = (given: string | undefined, most: number): string | null =>
  given
    ?.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim()
    .slice(0, most) || null;

// The project and the item of the folder the command runs in, as far as the folder says.
function placeOf(env: Env, cwd: string): { project: string | null; item: string | null } {
  let project: string | null = null;
  try {
    project = withRegistry(env, (registry) => projectAt(registry, cwd)?.id) ?? null;
  } catch {
    // A list of projects that cannot be read names none: the turn needs no project.
  }
  const item = /[\\/]\.otea[\\/]worktrees[\\/]([\w-]+)/.exec(cwd)?.[1] ?? null;
  return { project, item };
}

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
  const asked = `${need.cpu} cores, ${need.ram} GB${need.gpu ? ', the card' : ''}`;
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
        if (look.kind === 'running') return true;
        if (look.kind === 'off') {
          endTurn(opened.db, ticket, system.now());
          return false;
        }
        if (look.why !== said) {
          said = look.why;
          input.warn(`waiting for a turn (${asked}): ${reasonText(look)}`);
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

  const stop = new AbortController();
  let stoppedBy: NodeJS.Signals = 'SIGINT';
  const stopWith = (signal: NodeJS.Signals) => () => {
    stoppedBy = signal;
    stop.abort();
  };
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  if (process.platform === 'win32') signals.push('SIGBREAK');
  const heard = signals.map((signal) => [signal, stopWith(signal)] as const);
  for (const [signal, hear] of heard) process.on(signal, hear);
  const interrupted = stopWith('SIGINT');
  input.signal.addEventListener('abort', interrupted, { once: true });

  const opened: { db?: DatabaseSync } = {};
  let ticket: Ticket | undefined;
  let holds = false;
  let system: TurnsSystem | undefined;
  let owner: ReturnType<typeof watchOwner> | undefined;
  let beat: NodeJS.Timeout | undefined;
  try {
    let childEnv = env;
    const settings = await steadily(input, env, stop.signal, () => turnsSettings(env));
    if (settings?.enabled) {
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
        owner.signal.addEventListener('abort', interrupted, { once: true });
        ticket = await newTicket(
          {
            ...placeOf(env, input.cwd),
            agent: words(input.agent, 60),
            label: words(input.option('label'), 80),
            program: programName(argv[0] as string),
            ...need,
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

    const child = startCommand(resolved, { cwd: input.cwd, env: childEnv });
    const ended = new Promise<number>((resolve) => {
      child.once('error', (error: NodeJS.ErrnoException) => {
        input.warn(`"${programName(argv[0] as string)}" could not be started (${error.code})`);
        resolve(error.code === 'ENOENT' ? 127 : 126);
      });
      child.once('exit', (code, signal) => resolve(code ?? (signal ? signalCode(signal) : 1)));
    });
    const end = () => endCommand(child, stoppedBy);
    stop.signal.addEventListener('abort', end, { once: true });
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
    return done(stop.signal.aborted ? signalCode(stoppedBy) : code);
  } finally {
    clearInterval(beat);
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
    'The command and its arguments come after --, and are passed as they are, with no shell (in this folder, with this environment, input and output).',
    'With no estimate it asks for medium (4 cores, 4 GB); small is 1 core and 1 GB, large half the computer. --cpu (cores) and --ram (GB) say it exactly, --gpu asks for the graphics card, which one task holds at a time.',
    'While it waits it says why on stderr, so run it in the background. A command already inside a turn starts at once.',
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
