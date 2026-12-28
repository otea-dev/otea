import { THERE_FOR_MS } from '../core/agent-status.ts';
import { positionOf } from '../core/board/engine.ts';
import { placeText } from '../core/board/next.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import {
  activeLease,
  DEFAULT_LEASE_TTL_MS,
  heldText,
  leaseExpiry,
  NOTICE_MAX_MS,
  NOTICE_WORDS_MAX,
} from '../core/lease.ts';
import { turnOf } from '../core/workflow.ts';
import { transaction } from '../store/database.ts';
import {
  appendEvent,
  clearLease,
  type ItemRecord,
  setNotice,
  takeLease,
} from '../store/queries.ts';
import { freeUnreadAnswers } from './answer-unread.ts';
import { crowdedBoard } from './board-workers.ts';
import type { Context } from './context.ts';
import {
  type Item,
  present,
  requireItem,
  requireWritableItem,
  systemClock,
  workflowOf,
} from './items.ts';
import { type BaseTips, takeItem } from './lease-take.ts';
import { assertMayClaim, liveBoardOf, setAsideRefusal, wantedNowRefusal } from './next.ts';
import { sessionOpen } from './presence.ts';
import { appendProgress, progressWords } from './progress.ts';

// `later`: on a release, the agent sets the item aside for later (P3C-R2-4): next and wait leave it
// out for every agent, as the person's wish (P7-R3-6), until it moves, an agent claims it, or the
// set-aside lifts (app/set-aside.ts). `quote`: with `later`, the person's words asking for it later
// again, relayed after they took it up again (P7-R3-8).
export type LeaseInput = {
  id: string;
  actor: Actor;
  ttlMs?: number;
  // heartbeat: what the holder says it is doing at a long step (with the --ttl it says it lasts).
  doing?: string;
  // heartbeat and release: the holder's progress note (app/progress.ts).
  note?: string;
  later?: boolean;
  quote?: string;
};

function notHolder(item: ItemRecord, actor: Actor, at: string): OteaError {
  const lease = activeLease(item.lease, at);
  const message = lease
    ? `${heldText(item.id, lease)}, not by ${actor.name}: only ${lease.holder} can renew or release it`
    : `${item.id} is not held by ${actor.name}; claim it first`;
  return new OteaError('not_lease_holder', message);
}

// `baseTipsOf`: where the base stands in the claiming checkout, recorded with the claim (BaseTips).
// `tookOver`: the agent whose lease the claim took over, its session ended (takeItem).
export function claimItem(
  ctx: Context,
  input: LeaseInput & { baseTipsOf?: BaseTips },
  now = systemClock,
): Item & { tookOver?: string } {
  const { db } = ctx;
  return transaction(db, () => {
    // An answer nobody read in time frees the item before the claim is judged.
    freeUnreadAnswers(ctx, now);
    const item = requireWritableItem(db, input.id);
    const workflow = workflowOf(ctx, item);
    const turn = turnOf(workflow, item.state);
    if (turn !== 'agent') {
      const board = liveBoardOf(ctx, item.collection);
      const where = board ? placeText(board.def, positionOf(item.state)) : item.state;
      throw new OteaError(
        'not_claimable',
        `${item.id} is in ${where} (turn ${turn}); only items on the agent turn can be claimed`,
      );
    }
    const at = now();
    assertMayClaim(ctx, item, input.actor.name, at);
    const held = activeLease(item.lease, at)?.holder;
    // A worker beside a live one on the board it works: a board has one (code boards two).
    const board = liveBoardOf(ctx, item.collection);
    if (input.actor.kind === 'agent' && board && held !== input.actor.name) {
      const crowded = crowdedBoard(db, item, input.actor.name, board.def, at);
      if (crowded) throw crowded;
    }
    const lease = takeItem(db, item, input.actor, at, input.ttlMs, input.baseTipsOf);
    const claimed = present({ ...item, lease }, workflow, at);
    return held !== undefined && held !== input.actor.name
      ? { ...claimed, tookOver: held }
      : claimed;
  });
}

export function heartbeatItem(ctx: Context, input: LeaseInput, now = systemClock): Item {
  const { db } = ctx;
  return transaction(db, () => {
    const item = requireWritableItem(db, input.id);
    const at = now();
    const current = activeLease(item.lease, at);
    if (current?.holder !== input.actor.name) throw notHolder(item, input.actor, at);
    const note = input.note === undefined ? undefined : progressWords(input.note);
    const doing = input.doing?.trim();
    if (doing) {
      if (input.ttlMs === undefined) {
        throw new OteaError(
          'invalid_fields',
          'A notice says for how long: otea heartbeat <id> --ttl <duration> --doing "<what>"',
        );
      }
      if (input.ttlMs > NOTICE_MAX_MS) {
        throw new OteaError(
          'invalid_fields',
          `A notice may last up to ${NOTICE_MAX_MS / 3_600_000} h: run the step in the background and report again before it ends`,
        );
      }
      if (doing.length > NOTICE_WORDS_MAX || /[\r\n]/.test(doing)) {
        throw new OteaError(
          'invalid_fields',
          `--doing is a few words on one line (up to ${NOTICE_WORDS_MAX} characters): what you do, not why`,
        );
      }
    }
    // A notice nobody can check holds as long as an agent that is not there could have said it: when
    // Otea knows nothing of the session (no listener, no harness noted), at most THERE_FOR_MS, and
    // the agent is told to report again before then. With a session known, also a shared one, the
    // time it asked for (up to NOTICE_MAX_MS) stands, and the person can always free the item.
    const asked = input.ttlMs;
    const held =
      doing && asked !== undefined && !sessionOpen(db, input.actor.name, now)
        ? THERE_FOR_MS
        : asked;
    const ttlMs = asked === undefined || held === undefined ? asked : Math.min(asked, held);
    // A ttl given sets the lease from now; none extends it, never shortening a longer one.
    const extended = leaseExpiry(at, ttlMs ?? DEFAULT_LEASE_TTL_MS);
    const keep = ttlMs === undefined && current.expiresAt > extended;
    const lease = { holder: current.holder, expiresAt: keep ? current.expiresAt : extended };
    takeLease(db, item.id, lease, at);
    // What it says it is doing holds as long as the lease it asked for; a beat that says nothing is
    // the end of the long step, and any earlier notice goes with it. A note left beside one keeps it.
    if (doing || note === undefined)
      setNotice(db, item.id, doing ? { doing, at, until: lease.expiresAt } : null);
    if (note !== undefined)
      appendProgress(db, { itemId: item.id, actor: input.actor, at, text: note });
    return present(requireItem(db, item.id), workflowOf(ctx, item), at);
  });
}

// An item made for later is set aside as it is made (D-f2ee98): created and then set aside by a
// second command left a gap in which an idle worker claimed it and built what the person had said
// to keep for later. Called inside the transaction of the creation, so nobody sees the item in
// between. Why it cannot be set aside (it starts on the person's turn, or waits for something), or
// undefined when it was.
export function setAsideAtCreation(
  ctx: Context,
  input: { id: string; actor: Actor; quote?: string },
  now = systemClock,
): OteaError | undefined {
  const item = requireWritableItem(ctx.db, input.id);
  const refused = setAsideRefusal(ctx, item);
  if (refused) return refused;
  const quote = input.quote?.trim();
  appendEvent(ctx.db, {
    itemId: item.id,
    type: 'released',
    actor: input.actor,
    at: now(),
    data: { holder: input.actor.name, cause: 'later', ...(quote ? { quote } : {}) },
  });
  return undefined;
}

export function releaseItem(ctx: Context, input: LeaseInput, now = systemClock): Item {
  const { db } = ctx;
  return transaction(db, () => {
    const item = requireWritableItem(db, input.id);
    const at = now();
    const current = activeLease(item.lease, at);
    // An item nobody holds is set aside for later too: an agent that let it go with a plain release
    // when the person wanted it later sets it aside without claiming it again (P3C-R3-2).
    const aside = input.later === true && current === null;
    if (!aside && current?.holder !== input.actor.name) throw notHolder(item, input.actor, at);
    // The note says what its holder tried: setting aside an item nobody holds writes none.
    if (input.note !== undefined && current?.holder !== input.actor.name) {
      throw new OteaError(
        'not_lease_holder',
        `Only the agent that holds ${item.id} writes its progress note: set it aside without --note, or claim it first`,
      );
    }
    // What is not agent work right now comes back on its own: setting it aside would only hide it
    // once it does (P7-R3-1).
    const refused = input.later ? setAsideRefusal(ctx, item) : undefined;
    if (refused && current) {
      const plain = `${refused.message} To let go of it: otea release ${item.id}`;
      throw new OteaError(refused.code, plain);
    }
    if (refused) throw refused;
    const quote = input.later ? input.quote?.trim() : undefined;
    const wanted = input.later ? wantedNowRefusal(ctx, item, quote) : undefined;
    if (wanted) throw wanted;
    if (input.note !== undefined) {
      const text = progressWords(input.note);
      appendProgress(db, { itemId: item.id, actor: input.actor, at, text });
    }
    clearLease(db, item.id);
    const holder = current?.holder ?? input.actor.name;
    const data = { holder, cause: input.later ? 'later' : 'release', ...(quote ? { quote } : {}) };
    appendEvent(db, { itemId: item.id, type: 'released', actor: input.actor, at, data });
    return present({ ...item, lease: null }, workflowOf(ctx, item), at);
  });
}
