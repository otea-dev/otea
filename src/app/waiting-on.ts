import type { Channel } from '../core/authority.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { WAITING_ON_WHO_MAX } from '../core/waiting.ts';
import { transaction } from '../store/database.ts';
import { appendEvent, selectEvents } from '../store/queries.ts';
import type { Context } from './context.ts';
import { type Clock, getItem, type Item, systemClock } from './items.ts';
import { WAITING_ON, WAITING_ON_CLEARED, waitingOnOf } from './waiting-mark.ts';

// The person's two acts on an item that waits for them: mark it as waiting on someone else, and take
// it back (what the mark says and how it ends is in waiting-mark.ts).

export type WaitingOnInput = { id: string; who: string; actor: Actor; channel: Channel };
export type ClearWaitingInput = { id: string; actor: Actor; channel: Channel };

const refuse = (id: string, text: string): never => {
  throw new OteaError('invalid_transition', `${id}: ${text}`);
};

function assertPerson(id: string, actor: Actor): void {
  if (actor.kind !== 'human')
    throw new OteaError(
      'forbidden',
      `${id}: only the person marks an item as waiting on someone else`,
    );
}

// «Waiting on Mara»: the person's own word, kept on one line.
export function whoText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function setWaitingOn(ctx: Context, input: WaitingOnInput, now: Clock = systemClock): Item {
  const { db } = ctx;
  const who = whoText(input.who);
  if (who === '' || who.length > WAITING_ON_WHO_MAX)
    throw new OteaError(
      'invalid_fields',
      `Say who it waits on, in up to ${WAITING_ON_WHO_MAX} characters`,
    );
  assertPerson(input.id, input.actor);
  return transaction(db, () => {
    const item = getItem(ctx, input.id, now);
    if (item.turn !== 'human')
      return refuse(item.id, 'it does not wait for you, so it cannot wait on someone else');
    appendEvent(db, {
      itemId: item.id,
      type: WAITING_ON,
      actor: input.actor,
      at: now(),
      data: { who, channel: input.channel },
    });
    return getItem(ctx, item.id, now);
  });
}

export function clearWaitingOn(
  ctx: Context,
  input: ClearWaitingInput,
  now: Clock = systemClock,
): Item {
  const { db } = ctx;
  assertPerson(input.id, input.actor);
  return transaction(db, () => {
    const item = getItem(ctx, input.id, now);
    const mark = waitingOnOf(selectEvents(db, item.id));
    if (!mark) return refuse(item.id, 'it is not waiting on anyone');
    appendEvent(db, {
      itemId: item.id,
      type: WAITING_ON_CLEARED,
      actor: input.actor,
      at: now(),
      data: { who: mark.who, channel: input.channel },
    });
    return getItem(ctx, item.id, now);
  });
}
