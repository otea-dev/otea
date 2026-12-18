import {
  countOlderLeft,
  olderWasSorted,
  selectOlderTaken,
  selectTidy,
  TIDY_OFFERS,
  tidyMayBeWorth,
} from '../store/older.ts';
import { assistantStatus } from './assistant.ts';
import type { Context } from './context.ts';
import { type Clock, systemClock } from './items.ts';
import { held, tidyable, titled } from './older.ts';
import { processAlive } from './presence.ts';

// What the list of topics says about the conversation that existed before topics (src/app/older.ts),
// one reading for the desk and the phone, computed here from talk_older and talk_tidy by the same
// judgements that decide what is offered, never by the page:
//   working  the assistant took a batch (or the last step) and has not answered it
//   waiting  the assistant is connected and will offer it when nothing else waits
//   connect  there is something to sort and no assistant is connected
//   null     nothing is left that will be offered: a project with nothing older, the limits used up,
//            or all done. Nothing is said.
// It is no signal and no state of the person's: no badge, count, notice or unread mark reads it.
export type Sorting = 'working' | 'waiting' | 'connect';

// The judgement the last step itself makes before it is offered (older.ts tidyOf).
function worthTidying(ctx: Context, now: Clock): boolean {
  const topics = tidyable(ctx, now);
  return topics.length >= 2 || topics.some(titled);
}

// `exact: false` skips the one costly look (whether the last step has topics to tidy), for the clock's
// cheap signature: the page reads the exact one.
export function sortingOf(
  ctx: Context,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
  exact = true,
): Sorting | null {
  const { db } = ctx;
  const nowMs = Date.parse(now());
  const tidy = selectTidy(db);
  const taken =
    selectOlderTaken(db).some((turn) => held(turn.offeredAt, turn.takenBy, nowMs, alive)) ||
    (tidy.doneAt === null && held(tidy.offeredAt, tidy.takenBy, nowMs, alive));
  const left = countOlderLeft(db) > 0;
  const step =
    !left &&
    olderWasSorted(db) &&
    tidy.doneAt === null &&
    tidy.offers < TIDY_OFFERS &&
    tidyMayBeWorth(db) &&
    (!exact || worthTidying(ctx, now));
  if (!taken && !left && !step) return null;
  const assistant = assistantStatus(db, now, alive);
  if (assistant === undefined || assistant.state === 'offline') return 'connect';
  return taken ? 'working' : 'waiting';
}
