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
  type TurnRequest,
  type TurnsSystem,
  turnsAreOn,
  turnsPath,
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

export async function holdTurn(
  env: Env,
  request: Pick<TurnRequest, 'project' | 'label' | 'program' | 'again'>,
  { system, waitMs, signal }: HoldAsk,
): Promise<Hold> {
  if (!turnsAreOn(env)) return { kind: 'free' };
  let db: DatabaseSync | undefined;
  try {
    const token = env.OTEA_TURN;
    if (token && holdingTurn(env, token)) return { kind: 'free', token };
    const ticket = await newTicket({ ...request, ...needOf(system.computer(), {}) }, system);
    const until = system.now() + waitMs;
    let why = 'the turns file is busy';
    let waited = false;
    let failed = 0;
    for (;;) {
      try {
        db ??= openTurns(turnsPath(env));
        const look = await lookTurn(db, ticket, system);
        failed = 0;
        if (look.kind === 'off') break;
        if (look.kind === 'running') {
          const held = db;
          db = undefined;
          const beat = setInterval(() => {
            try {
              beatTurn(held, ticket, system.now());
            } catch {
              // Busy for a moment: the next one says it.
            }
          }, BEAT_MS);
          return {
            kind: 'held',
            token: ticket.token,
            waited,
            release: () => {
              clearInterval(beat);
              try {
                endTurn(held, ticket, system.now());
              } catch {
                // Not given back: the next look finds this process gone, or its beat old.
              } finally {
                held.close();
              }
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
        if (db) endTurn(db, ticket, system.now());
        return { kind: 'waiting', why };
      }
      await pause(POLL_MS, undefined, { signal }).catch(() => undefined);
    }
    endTurn(db as DatabaseSync, ticket, system.now());
    return { kind: 'free' };
  } catch {
    return { kind: 'free' };
  } finally {
    db?.close();
  }
}
