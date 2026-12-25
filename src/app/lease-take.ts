import type { DatabaseSync } from 'node:sqlite';
import { unreadClause, unreadHowOf } from '../core/board/questions.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import {
  activeLease,
  assertMayWrite,
  DEFAULT_LEASE_TTL_MS,
  type Lease,
  leaseExpiry,
  leaseHeld,
} from '../core/lease.ts';
import { timeText } from '../core/time.ts';
import { findBoardOfCollection } from '../store/boards.ts';
import {
  appendEvent,
  clearLease,
  type ItemRecord,
  selectEvents,
  setNotice,
  takeLease,
} from '../store/queries.ts';
import type { Context } from './context.ts';
import { assertNotBehindInQueue } from './next.ts';
import { sessionEnded, sessionRuns } from './presence.ts';

// Why a claim of an item whose lease ran out is refused while its holder's session runs.
function stillWorking(id: string, lease: Lease): OteaError {
  const { holder } = lease;
  return new OteaError(
    'lease_held',
    `${id} is still ${holder}'s: its lease ran out at ${timeText(lease.expiresAt)}, but its session runs (an MCP server or wait of it), so it may be at work on a long step with no otea call. Take other work: otea next. If ${holder} is stuck, the person frees the item on the desk (Liberar).`,
  );
}

// The tips (full commit ids) of the base an item's board protects as the claiming checkout has them,
// which a claim records with its event. The claimer reads them from git BEFORE the claim's
// transaction opens and hands over only this lookup, so no git runs inside it.
export type BaseTips = (item: ItemRecord) => string[];

// Takes the lease on an item for the actor, inside the caller's transaction, once the caller has
// checked the item is the actor's to claim: refused while another holds it, unless that agent's
// session ended (P3C-R3-11): its lease is taken over, with `cause: ended`. Claiming it again
// extends it. A new holder writes a `claimed` event. Shared by otea claim and otea next --claim.
export function takeItem(
  db: DatabaseSync,
  item: ItemRecord,
  actor: Actor,
  at: string,
  ttlMs = DEFAULT_LEASE_TTL_MS,
  baseTipsOf?: BaseTips,
): Lease {
  const held = activeLease(item.lease, at);
  const other = held && held.holder !== actor.name ? held : null;
  // The lease is cleared on it for good: the start of a quiet session is asked for surely.
  const ended = other !== null && sessionEnded(db, other.holder, () => at, undefined, true);
  if (other && !ended) throw leaseHeld(item.id, other);
  // A lease that ran out is no proof its holder stopped (P1-R3-6): while its session runs, the item
  // stays its own.
  const ranOut = !held && item.lease && item.lease.holder !== actor.name ? item.lease : null;
  if (ranOut && sessionRuns(db, ranOut.holder, () => at)) throw stillWorking(item.id, ranOut);
  if (ended) clearLease(db, item.id);
  const lease = { holder: actor.name, expiresAt: leaseExpiry(at, ttlMs) };
  if (!takeLease(db, item.id, lease, at)) throw new OteaError('lease_held', `${item.id} is held`);
  // A claim starts a step: what the holder said of the one before is no more (heartbeat --doing).
  setNotice(db, item.id, null);
  if (!held || ended) {
    const previous = item.lease && item.lease.holder !== actor.name ? item.lease.holder : null;
    // Where the base stood when the item was taken (P1-F3): what it held is not this item's work.
    // Always written by a claim that has a checkout, even as [], so the first claim of an item is
    // told from one that recorded nothing.
    const data = {
      ...lease,
      // A lease taken over after it ran out says when it did: the handover says until when.
      ...(previous
        ? { previous, ...(ended ? { cause: 'ended' } : { ranOut: item.lease?.expiresAt }) }
        : {}),
      ...(baseTipsOf ? { baseTips: baseTipsOf(item) } : {}),
    };
    appendEvent(db, { itemId: item.id, type: 'claimed', actor, at, data });
  }
  return lease;
}

// Whether the actor may write the item now: no other agent holds it (assertMayWrite), and an agent
// whose own lease ran out, or that the person freed it from, claims it again first. Its work may
// have gone to another agent meanwhile; writing on as if it still held it would hand off over them.
export function assertMayWriteItem(
  ctx: Context,
  item: ItemRecord,
  actor: Actor,
  at: string,
  // The assistant telling a worker what the person changed goes over a live lease, and only over
  // that: every other check below still holds (app/relay-change.ts).
  overLease = false,
): void {
  const { db } = ctx;
  const lease = activeLease(item.lease, at);
  if (!overLease) assertMayWrite(item.id, lease, actor);
  if (actor.kind !== 'agent' || lease) return;
  const again = `claim it again before you write: otea claim ${item.id}`;
  if (item.lease?.holder === actor.name) {
    throw new OteaError(
      'not_lease_holder',
      `Your lease on ${item.id} ran out at ${timeText(item.lease.expiresAt)}; ${again}`,
    );
  }
  const last = selectEvents(db, item.id).findLast(
    ({ type }) => type === 'claimed' || type === 'released',
  );
  if (last?.type === 'released' && last.actor.kind === 'human' && last.data.holder === actor.name) {
    throw new OteaError(
      'not_lease_holder',
      `The person freed ${item.id} from you at ${timeText(last.at)}; ${again}`,
    );
  }
  // Otea gave the item back to the queue because the person's answer to this agent's question was
  // not read: what it writes now would be written with no lease, over whoever takes the item. It
  // says what happened, that nothing it did is lost, and how to take the item again.
  if (
    last?.type === 'released' &&
    last.actor.kind === 'otea' &&
    last.data.cause === 'answer_unread' &&
    last.data.holder === actor.name
  ) {
    throw new OteaError(
      'not_lease_holder',
      `Otea gave ${item.id} back to the queue at ${timeText(last.at)}: the person answered your question and ${unreadClause(unreadHowOf(last.data), 'you', 'you')}. Nothing you did on it is lost. If it is still free, take it again before you write: otea claim ${item.id}, then read the answer: otea show ${item.id}. If another agent took it, it is theirs now: take other work (otea next)`,
    );
  }
  // A lease another agent held ran out, but its session runs: the item is still its own, as for a
  // claim (P1-R3-6); a write on it would be a write over that agent.
  if (item.lease && sessionRuns(db, item.lease.holder, () => at)) {
    throw stillWorking(item.id, item.lease);
  }
  // Never claimed: the wait the claim keeps for an item that is not its turn to land is the
  // write's too. A claim the landing queue refused was got round by updating and handing off
  // anyway (P1-F1). An item of no board (a preset's) is queued by nothing.
  // The assistant telling a worker what the person changed does not do the item, so it has no turn
  // to wait for: a change of mind is not held behind the one on main (D-2da38e).
  if (overLease) return;
  const board = findBoardOfCollection(db, item.collection);
  if (board === undefined || board.liveVersion === null) return;
  assertNotBehindInQueue(ctx, item, actor.name, at);
}
