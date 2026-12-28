import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { openTurns } from '../store/turns.ts';
import type { Env } from './project.ts';
import {
  BEAT_MS,
  beatTurn,
  endTurn,
  holdingTurn,
  lookTurn,
  newTicket,
  POLL_MS,
  type Ticket,
  type TurnRequest,
  type TurnsSystem,
  turnsPath,
  turnsSettings,
} from './turns.ts';
import { needOf, reasonText } from './turns-judge.ts';

// The turn of a heavy process Otea starts itself (the project's checks at a handoff), asked only
// while the person's switch is on. It never stops the process from running for a reason of the
// turns' own: with no switch, inside a turn, or with a turns file that cannot be read, there is
// nothing to hold.

// What makes two requests the same one asked again.
export const againOf = (...parts: unknown[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);

export type Hold =
  // Nothing to hold. `token`: this process already runs inside that turn.
  | { kind: 'free'; token?: string }
  // Held: give it back with `release`. `waited`: it was not given at once.
  | { kind: 'held'; token: string; waited: boolean; release: () => void }
  // No room within the time given: it left the queue, its place kept (PLACE_KEPT_MS).
  | { kind: 'waiting'; why: string };

export type HoldAsk = {
  system: TurnsSystem;
  // How long to wait for room, at most.
  waitMs: number;
  signal: AbortSignal;
};

// SQLite's «busy» and «locked»: the file is fine, read it again.
const isBusy = (error: unknown): boolean => {
  const { errcode } = error as { errcode?: number };
  return errcode !== undefined && [5, 6].includes(errcode & 0xff);
};
// How many reads in a row may fail otherwise before the file is taken for one that cannot be read.
const TRIES = 5;

// A file too busy to say whether turns are on may well say they are: only an answer, or a file that
// cannot be read, lets the process run with no turn.
function switchedOff(env: Env): boolean {
  try {
    return !turnsSettings(env).enabled;
  } catch (error) {
    return !isBusy(error);
  }
}

// Ends the ticket's row, and tries again while the file will not take it: the row of a process that
// lives on (an MCP server) would hold its place, or its room, for ever.
function letGo(env: Env, ticket: Ticket, system: TurnsSystem, held?: DatabaseSync): void {
  let db = held;
  const ended = (): boolean => {
    try {
      db ??= openTurns(turnsPath(env));
      endTurn(db, ticket, system.now());
      return true;
    } catch {
      return false;
    } finally {
      db?.close();
      db = undefined;
    }
  };
  if (ended()) return;
  const again = setInterval(() => {
    if (ended()) clearInterval(again);
  }, POLL_MS);
  again.unref();
}

export async function holdTurn(
  env: Env,
  request: Pick<TurnRequest, 'project' | 'label' | 'program' | 'again'>,
  { system, waitMs, signal }: HoldAsk,
): Promise<Hold> {
  if (switchedOff(env)) return { kind: 'free' };
  let db: DatabaseSync | undefined;
  let ticket: Ticket | undefined;
  // Whether the file may hold a row of this ticket.
  let asked = false;
  // Takes the row out of the queue, on the handle that is open if any.
  const leave = () => {
    if (ticket && asked) letGo(env, ticket, system, db);
    else db?.close();
    db = undefined;
  };
  try {
    const token = env.OTEA_TURN;
    if (token && holdingTurn(env, token)) return { kind: 'free', token };
    ticket = await newTicket({ ...request, ...needOf(system.computer(), {}) }, system);
    const until = system.now() + waitMs;
    let why = 'the turns file is busy';
    let waited = false;
    let failed = 0;
    for (;;) {
      try {
        db ??= openTurns(turnsPath(env));
        asked = true;
        const look = await lookTurn(db, ticket, system);
        failed = 0;
        if (look.kind === 'off') break;
        if (look.kind === 'running') {
          const held = db;
          const mine = ticket;
          db = undefined;
          const beat = setInterval(() => {
            try {
              beatTurn(held, mine, system.now());
            } catch {
              // Busy for a moment: the next one says it.
            }
          }, BEAT_MS);
          return {
            kind: 'held',
            token: mine.token,
            waited,
            release: () => {
              clearInterval(beat);
              letGo(env, mine, system, held);
            },
          };
        }
        if (look.kind === 'waiting') {
          why = reasonText(look);
          waited = true;
        }
      } catch (error) {
        if (!isBusy(error) && ++failed >= TRIES) throw error;
      }
      if (signal.aborted || system.now() >= until) {
        leave();
        return { kind: 'waiting', why };
      }
      await pause(POLL_MS, undefined, { signal }).catch(() => undefined);
    }
    leave();
    return { kind: 'free' };
  } catch {
    leave();
    return { kind: 'free' };
  }
}
