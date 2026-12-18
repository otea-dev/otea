import { isClosed, positionOf } from '../core/board/engine.ts';
import { type BoardDefinition, SAME, type Target } from '../core/board/model.ts';
import {
  approvalReasons,
  movesAreSuggested,
  needsAcknowledgement,
  type Reason,
  suggestedMoves,
} from '../core/board/phone-approval.ts';
import type { Change, ItemEffects } from '../core/board/plan.ts';
import type { Problem } from '../core/board/problems.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { findBoard, findDraft } from '../store/boards.ts';
import { transaction } from '../store/database.ts';
import { findItem } from '../store/queries.ts';
import {
  type BoardRecord,
  closedRequest,
  getBoardRecord,
  type PublishPairResult,
  type PublishResult,
  type PublishSeen,
  publishBoard,
  publishedFrom,
  publishPair,
  publishPlan,
  type RestoreSeen,
  restoreBoard,
  restorePair,
} from './boards.ts';
import type { Context } from './context.ts';
import { liveBoardOf } from './next.ts';

// Reading and publishing a board an agent drafted from the phone (docs/security.md, «What a paired
// device may do»). The phone reaches the one act the person does with such a board: read what the
// agent handed in and publish it, and undo that publish. Drawing, saving, merging, discarding,
// creating, archiving, unarchiving and deleting stay on the computer's signed-in desk.
//
// What a phone may publish is a board an agent drafted and handed in whose Pedido waits for the
// person (`phoneSetOf`), alone or with the boards its template set made with it. The publish
// itself is `publishBoard` or `publishPair`, with a `check` that runs inside their transaction,
// so what was read is what is published: the draft's stamp must be sent and must still be the
// draft's, a change to a board in use needs the person's acknowledgement, and the items of a
// removed step go where the plan suggests.

const PERSON: Actor = { kind: 'human', name: 'human' };

export type PhoneWhy =
  | 'no_board'
  | 'no_draft'
  | 'not_handed_in'
  | 'not_waiting'
  | 'archived'
  // The person saved or merged into the draft on the computer: what they drew stays there.
  | 'drawn_on_desk';

export type PhoneSet =
  | {
      ok: true;
      // The board the agent drafted, on its Pedido.
      anchor: string;
      request: { id: string; title: string };
      // 'pair': the board and the one it divides into, published as one (publishPair); 'alongside':
      // the never-published boards its set made with it go live with it; 'single': just it.
      mode: 'single' | 'alongside' | 'pair';
      // The boards the publish takes, the anchor first.
      boards: string[];
    }
  | { ok: false; why: PhoneWhy };

// The boards a phone may publish for the draft of `id`, or why none (the page says it, the server
// refuses with it).
export function phoneSetOf(ctx: Context, id: string): PhoneSet {
  const row = findBoard(ctx.db, id);
  if (!row) return { ok: false, why: 'no_board' };
  if (row.archivedAt !== null) return { ok: false, why: 'archived' };
  const draft = findDraft(ctx.db, id);
  if (!draft) return { ok: false, why: 'no_draft' };
  if (draft.requestItem === null || draft.agentNote === null)
    return { ok: false, why: 'not_handed_in' };
  if (draft.personEdited) return { ok: false, why: 'drawn_on_desk' };
  const pedido = findItem(ctx.db, draft.requestItem);
  if (!pedido) return { ok: false, why: 'not_handed_in' };
  const at = positionOf(pedido.state);
  if (isClosed(at) || at.phase !== 'review') return { ok: false, why: 'not_waiting' };
  const step = liveBoardOf(ctx, pedido.collection)?.def.steps.find(({ id: s }) => s === at.step);
  if (step?.reviewer !== 'you') return { ok: false, why: 'not_waiting' };
  const definition = getBoardRecord(ctx, id).draft?.definition;
  // The agent writes madeWith into its own draft, so it decides nothing alone: a board goes live with
  // this one only if it is a never-published draft of the same set that no one has touched (no
  // Request of its own, nothing the person saved) and that names this board back.
  const mates = (definition?.madeWith ?? []).filter((other) => {
    const mate = findBoard(ctx.db, other);
    const theirs = findDraft(ctx.db, other);
    return (
      other !== id &&
      mate !== undefined &&
      mate.liveVersion === null &&
      mate.archivedAt === null &&
      theirs !== undefined &&
      !theirs.personEdited &&
      theirs.requestItem === null &&
      (getBoardRecord(ctx, other).draft?.definition.madeWith ?? []).includes(id)
    );
  });
  const child = definition?.split?.board;
  const pair = mates.length === 1 && child !== undefined && child !== SAME && mates[0] === child;
  return {
    ok: true,
    anchor: id,
    request: { id: pedido.id, title: pedido.title },
    mode: pair ? 'pair' : mates.length > 0 ? 'alongside' : 'single',
    boards: [id, ...mates],
  };
}

// One board of what is read.
export type PhoneBoard = {
  id: string;
  name: string;
  kind: 'new' | 'change';
  from: number | null;
  to: number;
  // The draft as it stands (what would be published) and the version it changes.
  definition: BoardDefinition;
  live: BoardDefinition | null;
  // The draft this was read from: the publish sends it back.
  draftStamp: string;
  changes: Change[];
  effects: ItemEffects;
  problems: Problem[];
  // Why this change to a board in use is better read on the computer: none for a new board.
  reasons: Reason[];
  // Where the items of each removed step go (sent explicitly); `missing` are the steps the plan has
  // no place for, which the phone cannot publish.
  moves: Record<string, Target>;
  missing: string[];
  // What the agent said it added.
  agentNote: string[] | null;
};

export type PhoneReview =
  | {
      ok: true;
      request: { id: string; title: string };
      mode: 'single' | 'alongside' | 'pair';
      // The anchor first. For a pair, the parent and the child as publishPair names them.
      boards: PhoneBoard[];
      pair?: { parent: string; child: string };
      needsAcknowledgement: boolean;
      // What stops the phone from publishing, from the same facts the publish checks.
      blocked: Array<'errors' | 'no_place'>;
    }
  | { ok: false; why: PhoneWhy };

function boardOf(ctx: Context, id: string): PhoneBoard {
  const plan = publishPlan(ctx, id);
  const record = getBoardRecord(ctx, id);
  const draft = record.draft;
  if (!draft) throw new OteaError('not_found', 'The board has no draft to publish');
  const live = record.live?.definition ?? null;
  const suggested = suggestedMoves(draft.definition, plan.effects);
  return {
    id,
    name: draft.definition.name,
    kind: live ? 'change' : 'new',
    from: plan.from,
    to: plan.to,
    definition: draft.definition,
    live,
    draftStamp: plan.draftStamp,
    changes: plan.changes,
    effects: plan.effects,
    problems: plan.problems,
    reasons: approvalReasons(live, draft.definition, plan.changes, plan.effects),
    moves: suggested.moves,
    missing: suggested.missing,
    agentNote: draft.agentNote,
  };
}

// What the page reads: the draft the agent handed in, each board's plan, the rule that says whether
// the person must acknowledge, and what stops them. One read, so the stamp, the plan and the
// definitions are of the same draft.
export function phoneReview(ctx: Context, id: string): PhoneReview {
  return readConsistently(ctx, () => {
    const set = phoneSetOf(ctx, id);
    if (!set.ok) return set;
    const boards = set.boards.map((board) => boardOf(ctx, board));
    const [first, second] = boards;
    return {
      ok: true as const,
      request: set.request,
      mode: set.mode,
      boards,
      ...(set.mode === 'pair' && first && second
        ? { pair: { parent: first.id, child: second.id } }
        : {}),
      needsAcknowledgement: boards.some(({ reasons }) => needsAcknowledgement(reasons)),
      blocked: [
        ...(boards.some(({ problems }) => problems.some(({ level }) => level === 'error'))
          ? ['errors' as const]
          : []),
        ...(boards.some(({ missing }) => missing.length > 0) ? ['no_place' as const] : []),
      ],
    };
  });
}

// A read that sees one state of the database without taking its write lock: a deferred transaction.
function readConsistently<T>(ctx: Context, read: () => T): T {
  if (ctx.db.isTransaction) return read();
  ctx.db.exec('BEGIN');
  try {
    return read();
  } finally {
    ctx.db.exec('ROLLBACK');
  }
}

// ---- the guards the server's publish and restore run inside their transactions ----

export type PublishAsk = {
  // The boards this publish takes, the main one first: the set the phone read, checked inside the
  // transaction against the set as it is now.
  boards: readonly string[];
  // The draft each board was read from; a board without a stamp is refused.
  stamps: Readonly<Record<string, string | null | undefined>>;
  moves: Readonly<Record<string, Readonly<Record<string, Target>>>>;
  acknowledged: boolean;
};

const notHere = (why: PhoneWhy) =>
  new OteaError('forbidden', 'This board is read and published on the computer', {
    kind: 'desk_only',
    why,
  });

function publishCheck(ctx: Context, anchor: string, ask: PublishAsk) {
  // The set is judged once, before the first board of the act goes live: the boards published first
  // inside the transaction would no longer be never-published drafts when the next is checked.
  let judged: PhoneSet | undefined;
  return (seen: PublishSeen) => {
    judged ??= phoneSetOf(ctx, anchor);
    const set = judged;
    if (!set.ok) throw notHere(set.why);
    if (!set.boards.includes(seen.id)) throw notHere('not_handed_in');
    const same =
      set.boards.length === ask.boards.length &&
      [...set.boards].sort().join('\n') === [...ask.boards].sort().join('\n');
    if (!same)
      throw new OteaError(
        'board_conflict',
        'The boards drafted together changed since you read them: read them again',
        { kind: 'draft_changed' },
      );
    const stamp = ask.stamps[seen.id];
    if (typeof stamp !== 'string')
      throw new OteaError('invalid_board', 'The phone sends the stamp of the draft it read', {
        kind: 'stamp_required',
      });
    if (stamp !== seen.draftStamp)
      throw new OteaError(
        'board_conflict',
        'The draft changed since you read it (an agent handed in another): read it again',
        { kind: 'draft_changed' },
      );
    const reasons = approvalReasons(seen.live, seen.draft, seen.changes, seen.effects);
    if (needsAcknowledgement(reasons) && !ask.acknowledged)
      throw new OteaError(
        'board_conflict',
        `This changes a board in use (${reasons.map(({ kind }) => kind).join(', ')}): the person acknowledges it first`,
        { kind: 'needs_understanding', reasons },
      );
    const suggested = suggestedMoves(seen.draft, seen.effects);
    const asked = ask.moves[seen.id] ?? {};
    if (suggested.missing.length > 0 || !movesAreSuggested(asked, suggested.moves))
      throw new OteaError(
        'board_conflict',
        'The phone moves the items of a removed step only where the plan suggests',
        {
          kind: 'phone_moves',
          steps: suggested.missing.length
            ? suggested.missing
            : seen.effects.moves.map(({ name }) => name),
        },
      );
  };
}

function ownAsk(by: Actor) {
  return { by, surface: 'phone' as const };
}

// Publishes the board of `id` (and the ones its set made with it) as the person, from the phone.
// The Pedido closes with it: publishing is the person taking the draft.
export function publishFromPhone(
  ctx: Context,
  id: string,
  ask: PublishAsk,
  alongside: readonly string[] = [],
): PublishResult & { repeated?: true } {
  const stamp = ask.stamps[id];
  // A retry of a publish that went through: the same answer, nothing done twice.
  const done = typeof stamp === 'string' ? publishedFrom(ctx, id, stamp) : null;
  if (done) return { version: done.version, moved: [], record: done.record, repeated: true };
  return publishBoard(ctx, id, {
    ...ownAsk(PERSON),
    moves: ask.moves[id] ?? {},
    closeRequest: true,
    ...(alongside.length ? { alongside } : {}),
    check: publishCheck(ctx, id, ask),
  });
}

export function publishPairFromPhone(
  ctx: Context,
  input: { parent: string; child: string },
  ask: PublishAsk,
): PublishPairResult & { repeated?: true } {
  // A retry of a pair that went through: the board whose Pedido closed with it has the draft's stamp
  // on that event, and both boards are live.
  const done = (role: string) => {
    const stamp = ask.stamps[role];
    return typeof stamp === 'string' ? publishedFrom(ctx, role, stamp) : null;
  };
  if (done(input.parent) || done(input.child)) {
    const live = (role: string) => {
      const version = findBoard(ctx.db, role)?.liveVersion;
      return version == null
        ? null
        : { version: version, moved: [], record: getBoardRecord(ctx, role) };
    };
    const [parent, child] = [live(input.parent), live(input.child)];
    if (parent && child) return { parent, child, repeated: true };
  }
  // The Pedido waits on one of the two: that is the anchor the guard reads the set from.
  const anchor =
    [input.parent, input.child].find((role) => {
      const draft = findDraft(ctx.db, role);
      return draft?.requestItem != null && draft.agentNote !== null;
    }) ?? input.parent;
  // Only the stamps that were sent: a missing one is refused by the guard, not read as «no draft».
  return publishPair(ctx, {
    parent: input.parent,
    child: input.child,
    moves: { parent: ask.moves[input.parent] ?? {}, child: ask.moves[input.child] ?? {} },
    closeRequests: { parent: anchor === input.parent, child: anchor === input.child },
    ...ownAsk(PERSON),
    check: publishCheck(ctx, anchor, ask),
  });
}

// ---- undoing it ----

export type UndoAsk = {
  // The version each board has live that this undoes: an undo of something else is refused (a retry
  // after it already went through never undoes the publish before).
  undoes: Readonly<Record<string, number>>;
};

function undoCheck(ctx: Context, ask: UndoAsk, set: readonly string[]) {
  // The board the Pedido closed with is the one a phone published as itself; the boards its set made
  // with it were first-version publishes of the same act.
  const phoned = (id: string) => {
    const live = findBoard(ctx.db, id)?.liveVersion;
    return live != null && closedRequest(ctx, id, live)?.surface === 'phone';
  };
  const anchored = set.some(phoned);
  // The boards the phone's own act published with the one whose Pedido it closed (recorded on that
  // event): a board published on the computer, before or after, is never in it.
  const together = new Set(
    set.flatMap((id) => {
      const live = findBoard(ctx.db, id)?.liveVersion;
      const closing = live == null ? null : closedRequest(ctx, id, live);
      return closing?.surface === 'phone' ? closing.with : [];
    }),
  );
  return (seen: RestoreSeen) => {
    if (ask.undoes[seen.id] !== seen.live)
      throw new OteaError('not_undoable', 'That publish was undone already', {
        kind: 'publish_undone',
      });
    if (!set.includes(seen.id)) throw notHere('not_handed_in');
    // The board whose Pedido the phone closed, or a board of its set that went live with it (a first
    // version, no Pedido of its own); never a board published from the desk.
    const mine = seen.closing?.surface === 'phone';
    const mate = seen.closing === null && seen.live === 1 && together.has(seen.id);
    if (!anchored || !(mine || mate)) throw notHere('not_waiting');
  };
}

// Whether every board named exists: the route's first look before an undo (what may be undone is
// decided inside its transaction, where a retry of an undo that went through says so).
export function boardsExist(ctx: Context, ids: readonly string[]): boolean {
  return ids.every((id) => findBoard(ctx.db, id) !== undefined);
}

// The version a restore from the phone returns to: the one before, never another.
export function previousOf(ctx: Context, id: string): number | null {
  const record = getBoardRecord(ctx, id);
  const live = record.live?.version;
  if (live === undefined) return null;
  const earlier = record.versions.map(({ version }) => version).filter((version) => version < live);
  return earlier.length ? Math.max(...earlier) : null;
}

// A retry of an undo that went through finds the board no longer on the version it asked to undo.
function assertStillLive(ctx: Context, ask: UndoAsk): void {
  for (const [board, version] of Object.entries(ask.undoes))
    if (findBoard(ctx.db, board)?.liveVersion !== version)
      throw new OteaError('not_undoable', 'That publish was undone already', {
        kind: 'publish_undone',
      });
}

export function restoreFromPhone(
  ctx: Context,
  id: string,
  ask: UndoAsk,
  alongside: readonly string[] = [],
): BoardRecord {
  assertStillLive(ctx, ask);
  return restoreBoard(ctx, id, {
    ...ownAsk(PERSON),
    version: previousOf(ctx, id),
    ...(alongside.length ? { alongside } : {}),
    check: undoCheck(ctx, ask, [id, ...alongside]),
  });
}

export function restorePairFromPhone(
  ctx: Context,
  input: { parent: string; child: string },
  ask: UndoAsk,
) {
  assertStillLive(ctx, ask);
  const versions = {
    parent: previousOf(ctx, input.parent),
    child: previousOf(ctx, input.child),
  };
  return restorePair(ctx, {
    ...input,
    versions,
    ...ownAsk(PERSON),
    check: undoCheck(ctx, ask, [input.parent, input.child]),
  });
}

// Whether undoing a publish from the phone is possible now, and if not, why: the restore itself is
// tried and rolled back, so the page never promises an undo the server would refuse.
class Rehearsal extends Error {}

export type PhoneUndo =
  | { can: true; version: number; previous: number | null }
  | { can: false; why: string; details?: unknown };

export function phoneUndo(
  ctx: Context,
  input: { id: string; alongside?: readonly string[]; pair?: { parent: string; child: string } },
): PhoneUndo {
  const { id, alongside = [], pair } = input;
  const ids = pair ? [pair.parent, pair.child] : [id, ...alongside];
  const undoes: Record<string, number> = {};
  for (const board of ids) {
    const live = findBoard(ctx.db, board)?.liveVersion;
    if (live == null) return { can: false, why: 'not_published' };
    undoes[board] = live;
  }
  const live = undoes[id] ?? 0;
  try {
    transaction(ctx.db, () => {
      if (pair) restorePairFromPhone(ctx, pair, { undoes });
      else restoreFromPhone(ctx, id, { undoes }, alongside);
      throw new Rehearsal();
    });
  } catch (error) {
    if (error instanceof Rehearsal)
      return { can: true, version: live, previous: previousOf(ctx, id) };
    if (error instanceof OteaError)
      return {
        can: false,
        why: error.code,
        ...(error.details === undefined ? {} : { details: error.details }),
      };
    throw error;
  }
  return { can: true, version: live, previous: previousOf(ctx, id) };
}
