import type { DatabaseSync } from 'node:sqlite';
import { QUIET_AFTER_MS } from '../core/agent-status.ts';
import { authorizeMove, type Channel, type Move, type Performer } from '../core/authority.ts';
import { type Advice, advicesAfterHandoff } from '../core/board/advice.ts';
import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import { type MergeRound, mergeRoundIn } from '../core/board/merge-round.ts';
import { guardedBranch } from '../core/board/model.ts';
import { openQuestion } from '../core/board/questions.ts';
import {
  type RequestChanged,
  requestChangedAfterApproval,
  requestChangedAfterHandoff,
} from '../core/board/request-changed.ts';
import { OteaError } from '../core/errors.ts';
import { assertCanLeave, type FieldValues, intake, revise } from '../core/fields.ts';
import { assertStandsAlone } from '../core/hierarchy.ts';
import { type Actor, formatItemId, OTEA_ACTOR } from '../core/item.ts';
import { activeLease, type Lease } from '../core/lease.ts';
import { type ItemType, typeFor, typeOf } from '../core/preset.ts';
import { type ProgressNote, progressIn } from '../core/progress.ts';
import { type ChildrenSummary, childrenSummary, type RelationRef } from '../core/relations.ts';
import type { Surface } from '../core/surface.ts';
import { itemMoves } from '../core/views.ts';
import { type Closing, closesOf, type Turn, turnOf, type Workflow } from '../core/workflow.ts';
import { selectRoles, settleEscalationsAbout } from '../store/assistant.ts';
import { findBoardOfCollection } from '../store/boards.ts';
import { closeQuestions } from '../store/conversation.ts';
import { joinTransaction, transaction } from '../store/database.ts';
import {
  appendEvent,
  archivedBoardOf,
  boardArchived,
  claimNextSeq,
  clearLease,
  collectionArchived,
  type EventRecord,
  type EvidenceRecord,
  findAgent,
  findItem,
  type ItemRecord,
  insertClientKey,
  insertItem,
  listCollections,
  selectEvents,
  selectEvidence,
  selectItems,
  selectRelations,
  selectStateEntries,
  updateItemContent,
  updateItemState,
} from '../store/queries.ts';
import { freeUnreadAnswers } from './answer-unread.ts';
import { approvalData } from './approval-wait.ts';
import { type Asks, askingItems, withAsks } from './asking.ts';
import { type Carried, carriedOf } from './carried.ts';
import { checksNotesOf, type NoChecks } from './checks-notes.ts';
import type { ChecksView } from './checks-run.ts';
import { assertPicked, type ChoiceInput, recordChoice } from './choices.ts';
import { collectionNamed, getCollection, presetOf, typeOfItem } from './collections.ts';
import type { Context } from './context.ts';
import { draftRequestOf } from './draft-request.ts';
import { presentEvidence } from './evidence.ts';
import { changedUnderReview, handInIdOf } from './hand-in-rounds.ts';
import {
  type HeldInMain,
  heldInMainsOf,
  type LandingView,
  landingOf,
  landingsOf,
  landsOnBoard,
} from './landing.ts';
import { assertMayWriteItem } from './lease-take.ts';
import {
  approves,
  assertBranchMayChange,
  assertLaterFieldsStay,
  assertMayStandAlone,
  assertMoveHandsOff,
  type BoardBlock,
  backWithComments,
  boardBlockOf,
  boardFieldInput,
  boardMoves,
  boardStart,
  boardState,
  liftWhenWaitsClose,
  liveBoardOf,
  relayAllowed,
} from './next.ts';
import { paperworkOf } from './paperwork.ts';
import { keepLeasesOfAgentsThere, leftAt, listAgents, sessionOpen } from './presence.ts';
import {
  addRelation,
  assertMayEnter,
  childIds,
  childrenOf,
  type RelatedItem,
  refsOf,
  relatedItems,
  withRelations,
} from './relations.ts';
import { type ResponsiveView, responsiveFileIds, responsiveOf } from './responsive.ts';
import { signalLanded, signalReview } from './review-signal.ts';
import { setAsideItems, setAsideOf } from './set-aside.ts';
import { type NoChange, noChangeOf } from './tips.ts';
import { type WaitingOn, waitingOnItems, waitingOnOf, withWaitingOn } from './waiting-mark.ts';

export type Clock = () => string;

// turn and closes are derived from the state: whose turn it is and, once closed, how it closed.
// Lists add the item's relations and, for a parent, how far its children got, when it has them.
export type Item = ItemRecord & {
  turn: Turn;
  closes?: Closing;
  // A lease that ran out with nobody releasing it (expiry is lazy, so it stays stored until a
  // release, a handoff or a new claim): readers see lease null and this, the abandoned hold.
  // `connected`: the holder is still connected (a short lease ran out while it works), so the item
  // is no stuck one: it only went back to the queue (field study 5, V2).
  // `gone`: its holder's session ended while the lease still ran (the lease is kept for the item's
  // exclusivity, and another agent may take it over): nobody is on it, so readers see no lease and
  // this, with `expiresAt` the moment the holder was last there (D-448242). It is stuck like any
  // lapse, unless another agent waits to take it (`connected`: back in the queue).
  // `session`: what Otea knows of the holder's session, said as far as it goes: `closed` (it ended),
  // `open` (a process it was heard through still runs: that is no proof this agent works, several
  // share one) or `unknown`.
  expiredLease?: Lease & {
    connected?: true;
    gone?: true;
    session?: 'open' | 'closed' | 'unknown';
  };
  // While its holder is read as working on what is known of its session alone (its parent's
  // process, for a subagent) and gave no sign for QUIET_AFTER_MS: since when, and what is known of
  // the session. It says how long, never that the agent works or that it stopped: no stuck item and
  // no count of the person's (core/agent-status.ts isQuiet; a step announced with `heartbeat
  // --doing` has its own words instead).
  quiet?: { since: string; session: 'open' | 'unknown' };
  // While the holder's lease is live: since when it has had the item (its claim), which rows say
  // in place of the lease.
  heldSince?: string;
  relations?: RelationRef[];
  children?: ChildrenSummary;
  // On a board, while an agent's question waits for the person (otea ask): the question; the turn
  // is the person's until they answer it.
  asks?: Asks;
  // While it waits for the person, who they marked it as waiting on instead («Waiting on Mara») and
  // since when: it is then no wait of theirs (core/waiting.ts) and agents read it (D-2e8543).
  waitingOn?: WaitingOn;
  // Where Otea lands what the person approved (the project has it do the paperwork) and the item
  // waits at its land step: who lands it and how far it is (app/landing.ts `landingOf`). Read by the
  // one rule of what waits for the person (core/waiting.ts) and by every surface, never recomputed.
  landingBy?: LandingView;
  // Main holds a change of this item although the person sent it back while Otea pushed it (the remote
  // took the push before the send-back reached it): their wait to settle until the item closes, read
  // by the same rule (core/waiting.ts) and told on the item's page and in Your turn.
  heldInMain?: HeldInMain;
  // An agent set it aside for later (`otea release --later`) and nothing lifted that since: no
  // agent takes it until the person, or an agent claiming it, takes it up. The desk says «set
  // aside», and so does every list on the command line (D-419521).
  setAside?: { by: string; at: string };
  // While it waits for the person: the round under review only brings main into what they approved
  // (an agent took it back because another change landed first). `files`: how many files the merge
  // itself changed when Otea checked it at the handoff (none: the rest is what they approved), or
  // null when only the agent's return said so and nothing says the round holds no more (D-4b7783).
  mergeRound?: MergeRound;
};

// The merge round of an item waiting for the person, read from its own events (core/board).
function withMergeRound<T extends Item>(item: T, events: () => readonly EventRecord[]): T {
  if (item.turn !== 'human') return item;
  const round = mergeRoundIn(events(), item.state);
  return round ? { ...item, mergeRound: round } : item;
}

// An item that is asked about is not parked: the question waits for the person, a decision of theirs
// that Your turn counts, so no list says «set aside» over it (D-8b6e86). The answer lifts the
// set-aside, or sets it again when they choose to leave it for later.
function withSetAside<T extends object>(item: T, aside: { by: string; at: string } | undefined): T {
  return aside && (item as { asks?: Asks }).asks === undefined
    ? { ...item, setAside: aside }
    : item;
}

export type ItemWithEvents = Item & { events: EventRecord[] };

export const systemClock: Clock = () => new Date().toISOString();

// The names of the states an event is about (`{ from, to }` gives fromName and toName), kept with
// it so its history still reads them once their step is deleted; none for a state known by its key.
export function stateNames(
  workflow: Workflow,
  states: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(states).flatMap(([key, state]) => {
      const label = workflow.states.find(({ name }) => name === state)?.label;
      return label === undefined ? [] : [[`${key}Name`, label]];
    }),
  );
}

// What readers see: the turn (and, once closed, how) derived from the state, and only a lease that
// is still active at `at`; one that ran out without a release is kept apart, as expiredLease.
export function present(item: ItemRecord, workflow: Workflow, at: string): Item {
  const lease = activeLease(item.lease, at);
  const { notice, ...rest } = item;
  const presented: Item = { ...rest, turn: turnOf(workflow, item.state), lease };
  // What the holder said of a long step stands while its lease does and the time it gave has not
  // run out; after that the normal rules read the item, and the words are not shown.
  if (lease && notice && Date.parse(notice.until) > Date.parse(at)) presented.notice = notice;
  // (a hold Otea took to land what the person approved is no agent's lease: when its time is over and
  // the landing's process is gone, it is a landing yet to do, which `landingBy` says, and no agent that
  // went quiet)
  if (item.lease && !lease && item.lease.holder !== OTEA_ACTOR.name)
    presented.expiredLease = item.lease;
  const closes = closesOf(workflow, item.state);
  if (closes !== undefined) presented.closes = closes;
  return presented;
}

export function requireItem(db: DatabaseSync, id: string): ItemRecord {
  const item = findItem(db, id);
  if (!item)
    throw new OteaError('not_found', `Item "${id}" not found`, { kind: 'item_missing', item: id });
  return item;
}

// An item a write acts on: one on an archived board is refused before anything else is checked.
export function requireWritableItem(db: DatabaseSync, id: string): ItemRecord {
  const item = requireItem(db, id);
  const board = archivedBoardOf(db, id);
  if (board !== undefined) throw boardArchived(id, board);
  return item;
}

// The workflow an item follows: its type's.
export function workflowOf(ctx: Context, item: Pick<ItemRecord, 'collection' | 'type'>): Workflow {
  return typeOfItem(ctx, item).workflow;
}

// `type` may be left out when the collection's preset has a single type. `parent` creates the item
// as a child of that item, in the same write; a type that may not stand alone needs one.
export type CreateItemInput = {
  collection: string;
  type?: string;
  title: string;
  fields?: FieldValues;
  parent?: string;
  actor: Actor;
  channel?: Channel;
  // Made at a terminal with no agent name, recorded as the person's: marked, since a terminal does
  // not prove a person typed.
  via?: 'terminal';
  // The client's key for this create (Idempotency-Key), kept with the item in the same write.
  clientKey?: string;
  // The turn of the conversation it was made from, as create --from-message said: the record that
  // ties the two for sure (a link to a turn can also be inferred).
  fromMessage?: number;
};

// Writes the item, its created event and its parent link, inside the caller's transaction.
export function insertNewItem(
  ctx: Context,
  input: CreateItemInput,
  at: string,
): { item: ItemRecord; created: Item } {
  const { db } = ctx;
  const collection = getCollection(db, input.collection);
  if (collectionArchived(db, collection.name))
    throw new OteaError(
      'board_archived',
      `${collection.name} is an archived board: it takes no new items until the person restores it in Studio`,
      { kind: 'board_archived', board: collection.name },
    );
  const preset = presetOf(ctx, collection);
  const type = typeFor(preset, input.type);
  if (input.parent === undefined) assertStandsAlone(preset, type);
  assertMayStandAlone(ctx, collection.name, input.parent);
  const given = boardFieldInput(ctx, collection.name, input.fields ?? {});
  const taken = intake(type, { ...given, title: input.title });
  const { title, fields } = taken;
  // On a board the engine says where the item starts.
  const state = boardStart(ctx, collection.name, { ...fields, title }) ?? taken.state;
  const seq = claimNextSeq(db, collection.name);
  const item: ItemRecord = {
    id: formatItemId(collection.prefix, seq),
    collection: collection.name,
    seq,
    type: type.name,
    title,
    fields,
    presetVersion: preset.version,
    state,
    createdAt: at,
    updatedAt: at,
    createdBy: input.actor,
    lease: null,
  };
  insertItem(db, item);
  if (input.clientKey !== undefined) insertClientKey(db, input.clientKey, item.id, at);
  const { channel } = input;
  const named = { state, ...stateNames(type.workflow, { state }) };
  const data = {
    ...named,
    ...(channel === undefined ? {} : { channel }),
    ...(input.via === undefined ? {} : { via: input.via }),
    ...(input.fromMessage === undefined ? {} : { fromMessage: input.fromMessage }),
  };
  appendEvent(db, { itemId: item.id, type: 'created', actor: input.actor, at, data });
  const created = present(item, type.workflow, at);
  if (input.parent === undefined) return { item, created };
  const parent = { kind: 'parent' as const, from: item.id, to: input.parent };
  addRelation(ctx, parent, { actor: input.actor, channel: channel ?? 'cli' }, at);
  return { item, created: { ...created, relations: refsOf([parent], item.id) } };
}

export function createItem(ctx: Context, input: CreateItemInput, now = systemClock): Item {
  return joinTransaction(ctx.db, () => insertNewItem(ctx, input, now()).created);
}

// `availableTo` hides items whose active lease is held by anyone other than that actor; `parent`
// keeps the children of that item; `fields` keeps the items whose fields hold every value given,
// exactly as stored (title included).
export type ListItemsFilter = {
  // Only these items: no relations or children are worked out for them (the topics read the state of
  // the items they hold, and nothing else).
  ids?: readonly string[];
  collection?: string;
  state?: string;
  type?: string;
  turn?: Turn;
  availableTo?: string;
  parent?: string;
  fields?: Record<string, string>;
};

function holdsFields(item: ItemRecord, fields: Record<string, string>): boolean {
  return Object.entries(fields).every(
    ([key, value]) => (key === 'title' ? item.title : item.fields[key]) === value,
  );
}

export function listItems(ctx: Context, filter: ListItemsFilter = {}, now = systemClock): Item[] {
  const presets = new Map(
    listCollections(ctx.db).map((record) => [record.name, presetOf(ctx, record)]),
  );
  const workflowFor = ({ collection, type }: ItemRecord): Workflow => {
    const preset = presets.get(collection);
    if (!preset) throw new OteaError('not_found', `Collection "${collection}" not found`);
    return typeOf(preset, type).workflow;
  };
  const { turn, availableTo, parent, fields, ...given } = filter;
  const { ids } = given;
  const stored =
    given.collection === undefined
      ? given
      : { ...given, collection: collectionNamed(ctx.db, given.collection) };
  if (parent !== undefined) requireItem(ctx.db, parent);
  const relations = selectRelations(ctx.db);
  const children = parent === undefined ? undefined : new Set(childIds(relations, parent));
  keepLeasesOfAgentsThere(ctx.db, now);
  freeUnreadAnswers(ctx, now);
  const at = now();
  const asking = askingItems(ctx.db);
  const marked = waitingOnItems(ctx.db);
  const aside = setAsideItems(ctx.db);
  const lapsed = connectedLapses(
    ctx,
    selectItems(ctx.db, stored)
      .map((item) =>
        withSetAside(
          withWaitingOn(
            withAsks(present(item, workflowFor(item), at), asking.get(item.id)),
            marked.get(item.id),
          ),
          aside.get(item.id),
        ),
      )
      .map((item) => withMergeRound(item, () => selectEvents(ctx.db, item.id)))
      .filter((item) => turn === undefined || item.turn === turn)
      .filter(({ lease }) => availableTo === undefined || !lease || lease.holder === availableTo)
      .filter(({ id }) => children === undefined || children.has(id))
      .filter((item) => fields === undefined || holdsFields(item, fields)),
    now,
  );
  const items = withLandings(ctx, heldSince(ctx, quietHolders(ctx, lapsed, now)), at);
  if (relations.length === 0 || ids !== undefined) return items;
  // A child may sit outside the filter, so the summaries read every item.
  const closings = new Map(
    selectItems(ctx.db, {}).map((item) => [item.id, present(item, workflowFor(item), at)]),
  );
  return withRelations(items, relations, (id) => closings.get(id) ?? {});
}

// The matching item that has waited longest: the first to enter its current state, ties going to
// the first created. Field updates and leases do not reset the wait.
// `keep` leaves out the items it refuses (those next would never offer the agent waiting).
export function oldestWaiting(
  ctx: Context,
  filter: ListItemsFilter,
  now = systemClock,
  keep: (item: Item) => boolean = () => true,
): Item | undefined {
  const entered = selectStateEntries(ctx.db);
  const since = (item: Item) => entered.get(item.id) ?? item.createdAt;
  return listItems(ctx, filter, now)
    .filter(keep)
    .reduce<Item | undefined>(
      (oldest, item) => (oldest === undefined || since(item) < since(oldest) ? item : oldest),
      undefined,
    );
}

export function getItem(ctx: Context, id: string, now = systemClock): ItemWithEvents {
  keepLeasesOfAgentsThere(ctx.db, now);
  freeUnreadAnswers(ctx, now);
  const item = requireItem(ctx.db, id);
  const workflow = workflowOf(ctx, item);
  const events = selectEvents(ctx.db, id);
  const lapsed = connectedLapses(
    ctx,
    [
      withMergeRound(
        withSetAside(
          withWaitingOn(
            withAsks(present(item, workflow, now()), openQuestion(events)),
            waitingOnOf(events),
          ),
          setAsideOf(events),
        ),
        () => events,
      ),
    ],
    now,
  );
  const [shown] = withLandings(ctx, heldSince(ctx, quietHolders(ctx, lapsed, now)), now());
  return { ...(shown as Item), events };
}

// Who lands what the person approved, and how far it is, on the items that wait at a land step where
// Otea does the paperwork: one reading (`landingOf`), carried by the item for every surface.
function withLandings<T extends Item>(ctx: Context, items: T[], at: string): T[] {
  const views = landingsOf(ctx, items, at);
  const held = heldInMainsOf(ctx, items);
  if (views.size === 0 && held.size === 0) return items;
  return items.map((item) => {
    const landingBy = views.get(item.id);
    const heldInMain = held.get(item.id);
    return landingBy === undefined && heldInMain === undefined
      ? item
      : {
          ...item,
          ...(landingBy === undefined ? {} : { landingBy }),
          ...(heldInMain === undefined ? {} : { heldInMain }),
        };
  });
}

// An item is «being worked by X» only while X's session is alive (D-448242, round 3: the desk said
// «on it» for agents whose harness was gone, with Stuck at 0). A lease whose holder's session ended
// is shown as what it is, a hold nobody is at: no lease, and an expired one marked `gone`, from the
// holder's last sign. The stored lease stays (a claim of the item by another agent takes it over, and
// the holder's own commands keep it); only what is shown and counted changes. When another agent
// waits in otea wait the item is not stuck: it goes to that one at once (`connected`). Reads the
// agents only when an item with an active lease exists.
function goneHolders<T extends Item>(ctx: Context, items: T[], now: Clock): T[] {
  const holders = new Set(
    items.flatMap((item) => (item.turn === 'agent' && item.lease ? [item.lease.holder] : [])),
  );
  if (holders.size === 0) return items;
  const left = new Map<string, string>();
  for (const holder of holders) {
    const at = leftAt(ctx.db, holder, now);
    if (at !== null) left.set(holder, at);
  }
  if (left.size === 0) return items;
  const taker = listAgents(ctx.db, now).some(
    (agent) => agent.waiting && agent.role !== 'refiner' && !left.has(agent.name),
  );
  return items.map((item) => {
    const lease = item.turn === 'agent' ? item.lease : null;
    const at = lease ? left.get(lease.holder) : undefined;
    if (!lease || at === undefined) return item;
    // Whatever it announced goes with its session: nobody is at that step.
    const { notice: _announced, ...rest } = item;
    return {
      ...rest,
      lease: null,
      expiredLease: {
        holder: lease.holder,
        expiresAt: at,
        gone: true as const,
        session: 'closed' as const,
        ...(taker ? { connected: true as const } : {}),
      },
    } as unknown as T;
  });
}

// A lease that ran out while its holder is still connected is no stuck item: a short lease (--ttl)
// lapses under an agent that is there, and the item only goes back to the queue. The desk says so
// plainly and neutral instead of «sin señales» in red, and `pending` does not list it as stuck
// (field study 5, V2). Reads the agents only when some lease ran out.
function connectedLapses<T extends Item>(ctx: Context, items: T[], now: Clock): T[] {
  const lapsed = goneHolders(ctx, items, now);
  if (!lapsed.some(({ expiredLease }) => expiredLease)) return lapsed;
  const connected = new Set(
    listAgents(ctx.db, now)
      .filter(({ live }) => live)
      .map(({ name }) => name),
  );
  return lapsed.map((item) => {
    const lapse = item.expiredLease;
    if (!lapse || lapse.gone) return item;
    if (connected.has(lapse.holder)) {
      return { ...item, expiredLease: { ...lapse, connected: true as const } };
    }
    // What Otea knows of the holder's session, no more: closed (it ended, which stays known after
    // its lease ran out), open (a process it was heard through runs or its harness is the one noted,
    // which says nothing of whether this agent works: several share one), or unknown.
    const session =
      leftAt(ctx.db, lapse.holder, now) !== null
        ? ('closed' as const)
        : sessionOpen(ctx.db, lapse.holder, now)
          ? ('open' as const)
          : ('unknown' as const);
    return { ...item, expiredLease: { ...lapse, session } };
  });
}

// Since when each live holder has had its item: its latest claim (a renewal writes none).
function heldSince<T extends Item>(ctx: Context, items: T[]): T[] {
  return items.map((item) => {
    const holder = item.turn === 'agent' ? item.lease?.holder : undefined;
    if (holder === undefined) return item;
    const claim = selectEvents(ctx.db, item.id).findLast(
      ({ type, data }) => type === 'claimed' && data.holder === holder,
    );
    return claim ? { ...item, heldSince: claim.at } : item;
  });
}

// The look of a holder the board calls working on what is known of its session alone, with no sign
// for QUIET_AFTER_MS (`item.quiet`): one judgement (`isQuiet`, read through `listAgents`), so the
// desk, the phone, `show`, `list`, `pending` and the agents menu say the same. The agents are read
// only when a holder's last sign is old enough to be one.
function quietHolders<T extends Item>(ctx: Context, items: T[], now: Clock): T[] {
  const at = Date.parse(now());
  const holders = new Set(
    items.flatMap((item) => (item.turn === 'agent' && item.lease ? [item.lease.holder] : [])),
  );
  const slow = [...holders].filter((name) => {
    const record = findAgent(ctx.db, name);
    if (!record) return false;
    const last = Math.max(Date.parse(record.lastSeen) || 0, Date.parse(record.actedAt ?? '') || 0);
    return at - last >= QUIET_AFTER_MS;
  });
  if (slow.length === 0) return items;
  const since = new Map(
    listAgents(ctx.db, now)
      .filter(({ name, quietSince }) => quietSince !== null && slow.includes(name))
      .map(({ name, quietSince }) => [name, quietSince as string]),
  );
  return items.map((item) => {
    const from = item.turn === 'agent' && item.lease ? since.get(item.lease.holder) : undefined;
    if (from === undefined || !item.lease) return item;
    const session = sessionOpen(ctx.db, item.lease.holder, now) ? 'open' : 'unknown';
    return { ...item, quiet: { since: from, session } };
  });
}

// `transitions` are the moves the performer may make, `relayable` the human decisions an agent
// may relay, `evidence` the files attached to the item, oldest first, each with the module that draws
// it, `relations` its links with where each other item stands, `children`, for a parent, how far
// its children got, and `gates`, when its workflow declares them, which actions its state allows.
export type ItemView = ItemWithEvents & {
  transitions: Move[];
  relayable: Move[];
  missing: string[];
  evidence: EvidenceRecord[];
  relations: RelatedItem[];
  gates?: Record<string, boolean>;
  // On a published board: its parts, blockers, round notes, branch and gates (PLAN §9.1).
  board?: BoardBlock;
  // On an archived board: read-only; the board by its name and its hidden id.
  archived?: { board: string; id: string };
  // While it waits for the person: its request was rewritten after the delivery was handed in.
  requestChanged?: RequestChanged;
  // While it waits for the person: what each agent said of this delivery (recommends sending it
  // back, or doubts it), the assistant's first. Advice, never a block.
  advice?: Advice[];
  // While it waits for the person: the commits of other branches its branch carries into the base,
  // as its handoff saw them (app/carried.ts). Said beside Aprobar, never a block.
  carried?: Carried[];
  // What the last holder left of what it tried and what is left, while the item was not handed on
  // since (core/progress.ts): its words, under its name, with its time.
  progress?: ProgressNote;
  // While it waits for the person: which hand-in this is (app/hand-in-rounds.ts). The page's moves
  // carry it, so one made of an older one is refused.
  handIn?: string;
  // While it waits for the person: the delivery changes no code, and why, as its handoff said
  // (otea handoff --no-changes). Said beside Aprobar.
  noChange?: NoChange;
  // While it waits for the person: what Otea's own run of the project's checks said of the commit
  // handed in (app/checks-run.ts): ran on it, which checks, whether one failed on this commit before,
  // and what the change edits of what the checks run. Absent when Otea ran none.
  checks?: ChecksView;
  // The same, when Otea ran none on it: that it ran none, and why (src/app/checks-notes.ts).
  noChecks?: NoChecks;
  // What a Width Lens run found, from the report the agent handed in (app/responsive.ts).
  responsive?: ResponsiveView;
  // On a board that lands a branch in a project where Otea does the paperwork: Otea lands what is
  // approved, and an agent only if Otea cannot (`landingBy` says how far, and why it could not).
  landsBy?: 'otea';
  landingBy?: LandingView;
};

// While the item waits for the person: what changed in its request after the delivery was handed
// in, each field by its name on the board (the title as `title`).
export function requestChangedOf(
  ctx: Context,
  item: Pick<Item, 'collection' | 'turn' | 'state'>,
  events: Parameters<typeof requestChangedAfterHandoff>[0],
): RequestChanged | undefined {
  const def = liveBoardOf(ctx, item.collection)?.def;
  // The person's approval, while an agent has yet to land it: it was of the request as it stood.
  const position = positionOf(item.state);
  const landing =
    item.turn === 'agent' &&
    def !== undefined &&
    !isClosed(position) &&
    position.phase === 'doing' &&
    isLandStep(def, position.step);
  if (item.turn !== 'human' && !landing) return undefined;
  // What the person asked for: the title and the board's form; off a board, the title and the
  // description. Anything else is bookkeeping.
  const asked = new Set(def ? def.form.map(({ ref }) => ref) : ['description']);
  const isRequest = (field: string) => field === 'title' || asked.has(field);
  const changed = landing
    ? requestChangedAfterApproval(events, isRequest)
    : requestChangedAfterHandoff(events, isRequest);
  const parts = def?.parts;
  if (!changed || !parts) return changed;
  return {
    ...changed,
    changes: changed.changes.map((change) => ({
      ...change,
      field: parts[change.field]?.name ?? change.field,
    })),
  };
}

export function showItem(
  ctx: Context,
  id: string,
  performer: Performer,
  now = systemClock,
): ItemView {
  const at = now();
  const item = getItem(ctx, id, () => at);
  const type = typeOfItem(ctx, item);
  const children = childrenOf(ctx, item.id, at);
  const { gates: stateGates, ...offered } = itemMoves(type, item.state, item.fields, performer);
  const gates = withBranchGates(ctx, item, stateGates);
  const changed = requestChangedOf(ctx, item, item.events);
  const advice =
    item.turn === 'human' ? withoutDroppedPartners(ctx, advicesAfterHandoff(item.events)) : [];
  const carried = item.turn === 'human' ? carriedOf(ctx, item.id) : [];
  const noChange = item.turn === 'human' ? noChangeOf(ctx, item.id) : undefined;
  // What Otea says of its own checks on the commit handed in: that it ran them, or that it ran none and why.
  const checksNotes = item.turn === 'human' ? checksNotesOf(ctx, item.id) : undefined;
  const checks = checksNotes?.ran;
  const noChecks = checksNotes?.none;
  // Who lands it, and how far it is: Otea, when the project has it do the paperwork (app/landing.ts).
  const landsBy =
    paperworkOf(ctx) === 'otea' && landsOnBoard(ctx, item) ? ('otea' as const) : undefined;
  const landingBy = landsBy === undefined ? undefined : landingOf(ctx, item.id, at);
  const moves = {
    ...offered,
    transitions: boardMoves(ctx, item, offered.transitions),
    // A board that turned relay off offers an agent no decision to relay.
    relayable: relayAllowed(ctx, item.collection) ? boardMoves(ctx, item, offered.relayable) : [],
  };
  // What a Width Lens run found, if the agent handed its report in: the Responsive card's (its files are
  // the card's, and the item's own list of files does not hold them).
  const responsive = responsiveOf(ctx, item.id);
  const cardFiles = responsive === undefined ? new Set<number>() : responsiveFileIds(ctx, item.id);
  const board = boardBlockOf(ctx, item);
  const archived = archivedBoardOf(ctx.db, item.id);
  const progress = progressIn(item.events);
  const archivedId =
    archived === undefined ? undefined : findBoardOfCollection(ctx.db, item.collection)?.id;
  return {
    ...item,
    ...moves,
    // An archived board's item is read-only: it offers no move to anyone.
    ...(archived === undefined
      ? {}
      : { archived: { board: archived, id: archivedId ?? '' }, transitions: [], relayable: [] }),
    // On a board, a file attached to no part stays outside the parts (the person's own).
    evidence: presentEvidence(
      type.layout,
      selectEvidence(ctx.db, item.id).filter(({ id: file }) => !cardFiles.has(file)),
      findBoardOfCollection(ctx.db, item.collection) !== undefined,
    ),
    ...(responsive === undefined ? {} : { responsive }),
    relations: relatedItems(ctx, item.id, at),
    ...(children.length > 0 ? { children: childrenSummary(children) } : {}),
    ...(gates === undefined ? {} : { gates }),
    ...(board === undefined ? {} : { board }),
    ...(changed === undefined ? {} : { requestChanged: changed }),
    ...(advice.length === 0 ? {} : { advice }),
    ...(carried.length === 0 ? {} : { carried }),
    ...(progress === undefined ? {} : { progress }),
    // Which hand-in the page shows, none yet too (the open step alone): a move made on it says so.
    handIn: handInIdOf(ctx, item),
    ...(noChange === undefined ? {} : { noChange }),
    ...(checks === undefined ? {} : { checks }),
    ...(noChecks === undefined ? {} : { noChecks }),
    ...(landsBy === undefined ? {} : { landsBy }),
    ...(landingBy === undefined ? {} : { landingBy }),
  };
}

// Advice about a delivery that names another item (a doubt: «approve only one of CHA-1 and CHA-4»)
// stops being said once the person drops that item: it is about something that is gone, and left
// beside Aprobar it contradicts what they just did (D-f8bb9a). Only an item dropped after the advice
// was given counts, and only a drop: one that closed as done is a thing that happened.
export function withoutDroppedPartners(ctx: Context, advice: Advice[]): Advice[] {
  return advice.filter(({ note, at }) =>
    [...note.matchAll(/\b[A-Z][A-Z0-9]*-\d+\b/g)].every(([id]) => {
      const named = id === undefined ? undefined : findItem(ctx.db, id);
      if (!named) return true;
      if (closesOf(workflowOf(ctx, named), named.state) !== 'discarded') return true;
      const closed = selectEvents(ctx.db, named.id).findLast(({ type }) => type === 'transitioned');
      return closed === undefined || closed.at < at;
    }),
  );
}

// The gates a board item's state allows, as its branch makes them true: an item that leaves its
// protected branch empty has no branch of its own to push, whatever its step allows (P5-R3-2).
function withBranchGates(
  ctx: Context,
  item: ItemRecord,
  gates: Record<string, boolean> | undefined,
): Record<string, boolean> | undefined {
  if (gates?.push !== true) return gates;
  const board = liveBoardOf(ctx, item.collection);
  const branch = board ? guardedBranch(board.def) : undefined;
  if (!branch || String(item.fields[branch.id] ?? '').trim() !== '') return gates;
  return { ...gates, push: false };
}

export type UpdateItemInput = {
  id: string;
  title?: string;
  fields?: FieldValues;
  actor: Actor;
  // The assistant changes what a worker holds, and tells it in the same act (app/relay-change.ts);
  // nothing else sets this.
  overLease?: true;
};

// While an item waits for the person's review no agent changes its request or the fields handed in
// (final red-team run, R8: `otea update <id> --field ... --as <any name>` rewrote them, and the desk
// only warned afterwards): the delivery answers the request the person reads. The person edits it on
// the desk, or sends it back, and the worker changes it then. An agent's own review (a step another
// agent checks) is not the person's, and closes nothing here. The fields a board lets be filled at
// any time (its estimates, `anytime`) are neither the request nor a handed field: an agent still
// estimates them, as the person corrects them.
// The files of the delivery are held the same way (app/evidence.ts), on any step: `changed` is then
// left out, and no field is exempt.
export function assertNotInPersonsReview(
  ctx: Context,
  item: ItemRecord,
  type: ItemType,
  actor: Actor,
  changed?: readonly string[],
): void {
  if (actor.kind !== 'agent' || turnOf(type.workflow, item.state) !== 'human') return;
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return;
  const position = positionOf(item.state);
  if (isClosed(position) || position.phase !== 'review') return;
  if (changed?.every((key) => board.def.anytime.includes(key))) return;
  const assistant = selectRoles(ctx.db).get(actor.name) === 'assistant';
  const way = assistant
    ? `Ask them in one tap, with a card: otea say "<question>" --send-back ${item.id} --note "<their change, in their words>" --option "<send it back>" --option "<leave it>"`
    : 'Ask them, or let them send it back: the worker changes it then';
  throw new OteaError(
    'forbidden',
    `${item.id} waits for the person's review: it does not change under them. ${way}`,
  );
}

export function updateItem(ctx: Context, input: UpdateItemInput, now = systemClock): Item {
  const { db } = ctx;
  return joinTransaction(db, () => {
    const item = requireWritableItem(db, input.id);
    const preset = presetOf(ctx, getCollection(db, item.collection));
    const type: ItemType = typeOf(preset, item.type);
    const at = now();
    assertMayWriteItem(ctx, item, input.actor, at, input.overLease === true);
    if (turnOf(type.workflow, item.state) === 'none') {
      throw new OteaError(
        'item_closed',
        `${item.id} is ${item.state} (turn none) and can no longer be updated`,
        { kind: 'closed', item: item.id },
      );
    }
    const fields = boardFieldInput(ctx, item.collection, input.fields ?? {});
    assertBranchMayChange(ctx, item, fields, input.actor);
    assertLaterFieldsStay(ctx, item, fields);
    const changes = {
      ...fields,
      ...(input.title === undefined ? {} : { title: input.title }),
    };
    const revision = revise(type, item, changes);
    if (Object.keys(revision.changes).length === 0) return present(item, type.workflow, at);
    assertNotInPersonsReview(ctx, item, type, input.actor, Object.keys(revision.changes));
    const content = {
      title: revision.title,
      fields: revision.fields,
      presetVersion: preset.version,
      updatedAt: at,
    };
    updateItemContent(db, item.id, content);
    appendEvent(db, {
      itemId: item.id,
      type: 'updated',
      actor: input.actor,
      at,
      data: { changes: revision.changes },
    });
    return present({ ...item, ...content }, type.workflow, at);
  });
}

export type MoveItemInput = {
  id: string;
  to: string;
  actor: Actor;
  channel: Channel;
  // Where the person's request came from (core/surface.ts), kept on the move's event.
  surface?: Surface;
  reason?: string;
  // On a board: the note of a handoff, kept with the round (a step that asks for one reads the
  // reason when no note is given).
  note?: string;
  // On a board item that carries options: the one the person picks, going on with this approval.
  choice?: ChoiceInput;
  // Done in the move's own transaction once the item has moved: what must hold the moment it does
  // (Otea taking the hold of an approved item it lands, app/landing.ts), never after a gap.
  within?: () => void;
  // The hand-off the person looked at (the hand-in's), given by a review's approval: the move is
  // refused when something else was handed in since.
  handoff?: string;
  // The files the person was told are no longer the ones handed in, given only by a page that says
  // so beside its approval (assertChangedShown).
  shownChanged?: readonly number[];
};

// Lands an authorized move: the new state, its transitioned event and the release of the lease it
// carried. `trail` (who relayed it) is recorded on both. Off a board a lease lasts while the item
// stays on the agent turn (todo, then in_progress). On a board (`board`) a lease is for one step's
// doing or review: every move ends it, live or run out, so it never blocks the next step or reads
// as someone working there. An agent that goes on to the next step itself claims it again. A move
// that closes the item lifts the set-aside of what waited for it (liftWhenWaitsClose, P7-R3-1).
export function landMove(
  ctx: Context,
  workflow: Workflow,
  item: ItemRecord,
  move: { to: string; actor: Actor; at: string; lease: Lease | null; board: boolean },
  data: Record<string, unknown>,
  trail: Record<string, unknown> = {},
): Item {
  const { db } = ctx;
  const { to, actor, at, board } = move;
  const lease = board ? item.lease : move.lease;
  updateItemState(db, item.id, to, at);
  appendEvent(db, {
    itemId: item.id,
    type: 'transitioned',
    actor,
    at,
    data: {
      from: item.state,
      to,
      ...stateNames(workflow, { from: item.state, to }),
      ...(board ? approvalData(ctx, item, to, actor) : {}),
      ...data,
      ...trail,
    },
  });
  const handoff = lease !== null && (board || turnOf(workflow, to) !== 'agent');
  if (handoff) {
    clearLease(db, item.id);
    const released = { holder: lease.holder, cause: 'handoff', ...trail };
    appendEvent(db, { itemId: item.id, type: 'released', actor, at, data: released });
  }
  if (turnOf(workflow, to) === 'none') liftWhenWaitsClose(ctx, item.id, actor, at);
  // What agents escalated about an item that landed or was dropped is done with: it would stay in
  // `otea pending` until dismissed by hand.
  if (closesOf(workflow, to) !== undefined) settleEscalationsAbout(ctx.db, item.id, at);
  // The person's review is news for the assistant, unless the person made the move themselves.
  if (actor.kind === 'agent') {
    signalReview(ctx, item, { to, turn: turnOf(workflow, to), board }, at);
    signalLanded(ctx, item, closesOf(workflow, to), at);
  }
  // What the person settled by moving the item is no longer asked: the assistant's questions about
  // it stop waiting for them (they kept counting in Te espera after the item was sent back). Only
  // the person's own move on the desk or the phone settles anything: a relay, or a terminal, says
  // nothing the person did.
  else if (data.channel === 'ui') closeQuestions(db, { item: item.id }, at, 'settled');
  // A moved step ends what the holder said of the one before (updateItemState cleared it).
  const { notice: _ended, ...kept } = item;
  const moved = { ...kept, state: to, updatedAt: at, lease: handoff ? null : item.lease };
  // A closed item's worktree, scratch and landed branch go once the move is kept: after the
  // transaction, never inside it, and never an error of the move (D-80d53b).
  const closes = closesOf(workflow, to);
  const { tidy } = ctx;
  if (closes !== undefined && tidy) {
    queueMicrotask(() => {
      try {
        tidy(item.id, closes);
      } catch {
        // The leftovers stay; the next close or `otea land sync` tries again.
      }
    });
  }
  return present(moved, workflow, at);
}

// A Pedido an agent drafts a board on closes as done when the person publishes the board, never
// by approving it while the board still waits as a draft (that closed the Pedido and left the
// board unpublished). Discarding it stays open to the person.
function assertDraftPublished(ctx: Context, id: string, closes: Closing | undefined): void {
  if (closes !== 'done') return;
  const request = draftRequestOf(ctx, id);
  if (!request || request.published) return;
  throw new OteaError(
    'invalid_transition',
    `Not closed ${id}: the board ${request.name} it drafts is not published yet. The person publishes it in Studio, which closes this Pedido.`,
    { kind: 'board_unpublished', item: id, board: request.name },
  );
}

// An approval or a send-back of a review is of the hand-off it read, never of a later one.
export function assertSameHandIn(ctx: Context, item: ItemRecord, handoff: string): void {
  const current = handInIdOf(ctx, item);
  if (handoff === current) return;
  // A hand-in is named by its step: one read of a step the item left is a move, whatever was
  // handed in on the way. A closed item with nothing handed in left it too.
  const read = handoff.slice(0, Math.max(0, handoff.indexOf(':')));
  const at = positionOf(item.state);
  const moved = read !== '' && (isClosed(at) ? current === '' : at.step !== read);
  const what = moved ? 'it went to another step' : 'something else was handed in';
  throw new OteaError(
    'invalid_transition',
    `Not moved ${item.id}: ${what} since it was read. Read it again.`,
    { kind: moved ? 'moved_since' : 'handed_again', item: item.id },
  );
}

// The person approves nothing of the round under review that is no longer the file handed in unless
// the page that asks says it told them which: a list, a tray or an old page cannot.
function assertChangedShown(
  ctx: Context,
  item: ItemRecord,
  workflow: Workflow,
  to: string,
  shown: readonly number[],
): void {
  const live = liveBoardOf(ctx, item.collection);
  const approval =
    (live !== undefined && approves(live.def, positionOf(item.state), positionOf(to))) ||
    (turnOf(workflow, item.state) === 'human' && closesOf(workflow, to) === 'done');
  if (!approval) return;
  const unseen = changedUnderReview(ctx, item).filter(({ id }) => !shown.includes(id));
  if (unseen.length === 0) return;
  const files = unseen.map((file) => `#${file.id} ${file.filename}`).join(', ');
  throw new OteaError(
    'file_changed',
    `Not approved ${item.id}: ${files} is not the file handed in (what Otea stored was changed afterwards), and this approval does not say you were told. Reload the page, then open ${item.id} again: beside Approve it names the file, and there you can approve all the same or send it back.`,
    { kind: 'changed_file', item: item.id, files: unseen.map((file) => file.filename) },
  );
}

export function moveItem(ctx: Context, input: MoveItemInput, now = systemClock): Item {
  const { db } = ctx;
  // Also part of a larger atomic act: a review's send-back to the way picked (app/send-back.ts).
  return joinTransaction(db, () => {
    const item = requireWritableItem(db, input.id);
    if (input.handoff !== undefined) assertSameHandIn(ctx, item, input.handoff);
    const type = typeOfItem(ctx, item);
    const { workflow } = type;
    const { actor, channel, reason } = input;
    const to = boardState(ctx, item.collection, input.to);
    const at = now();
    const lease = activeLease(item.lease, at);
    assertMayWriteItem(ctx, item, actor, at);
    // On a board, the step engine says first, in the board's words, why a move is not this actor's.
    const note = assertMoveHandsOff(ctx, item, to, actor, {
      ...(reason === undefined ? {} : { reason }),
      ...(input.note === undefined ? {} : { note: input.note }),
    });
    // A send-back that goes with the person's review comments needs no words of its own (P4-7).
    const commented = !reason?.trim() && backWithComments(ctx, item, to);
    authorizeMove(workflow, item.state, to, { actor, channel }, reason, commented);
    if (actor.kind === 'human')
      assertChangedShown(ctx, item, workflow, to, input.shownChanged ?? []);
    assertDraftPublished(ctx, item.id, closesOf(workflow, to));
    assertCanLeave(type, item.state, to, item.fields);
    assertMayEnter(ctx, item, workflow, to, at);
    const data = {
      ...(reason ? { reason } : {}),
      ...(note ? { note } : {}),
      channel,
      ...(input.surface === undefined ? {} : { surface: input.surface }),
    };
    const live = liveBoardOf(ctx, item.collection);
    if (live) assertPicked(live.def, item, { to, actor }, input.choice);
    if (input.choice) {
      if (!live)
        throw new OteaError('invalid_transition', `Not chosen on ${item.id}: it is on no board`);
      recordChoice(db, live.def, item, { to, actor, channel, at }, input.choice);
    }
    const board = live !== undefined;
    const moved = landMove(ctx, workflow, item, { to, actor, at, lease, board }, data);
    input.within?.();
    return moved;
  });
}
