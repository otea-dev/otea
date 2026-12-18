import { createHash } from 'node:crypto';
import { compileBoard } from '../core/board/compile.ts';
import { isClosed, positionOf, stateOf } from '../core/board/engine.ts';
import { type IdSource, newId } from '../core/board/ids.ts';
import {
  type BoardDefinition,
  DONE,
  DROPPED,
  guardedBranch,
  type Target,
} from '../core/board/model.ts';
import {
  type Change,
  changePlan,
  type ItemEffects,
  type ItemState,
  itemEffects,
  itemMoves,
} from '../core/board/plan.ts';
import { type BoardRef, blocking, type Problem, problemsOf } from '../core/board/problems.ts';
import { stateName } from '../core/board/reading.ts';
import { parseDefinition, readDefinition, storedDefinition } from '../core/board/schema.ts';
import {
  blankBoard,
  boardLang,
  instantiate,
  instantiateSet,
  type Lang,
  listedTemplates,
  requestsBoard,
  requireTemplate,
  TEMPLATE_SETS,
  TEMPLATES,
  type TemplateView,
} from '../core/board/templates.ts';
import { OteaError } from '../core/errors.ts';
import { type Actor, isOteaActor, OTEA_ACTOR } from '../core/item.ts';
import type { Surface } from '../core/surface.ts';
import {
  type BoardRow,
  boardsStamp,
  deleteBoard,
  deleteDraft,
  findBoard,
  findBoardOfCollection,
  findDraft,
  findVersion,
  insertBoard,
  insertVersion,
  listBoards,
  listVersions,
  markPersonEdited,
  maxVersion,
  renameCollection,
  retireBoard,
  setBoardCollection,
  setLiveVersion,
  upsertDraft,
} from '../store/boards.ts';
import { joinTransaction, transaction } from '../store/database.ts';
import {
  appendEvent,
  clearLease,
  collectionTaken,
  deleteCollection,
  findItem,
  insertCollection,
  listCollections,
  selectEvents,
  selectItems,
  setCollectionPreset,
  updateItemContent,
  updateItemState,
} from '../store/queries.ts';
import type { Context } from './context.ts';
import { draftTitle } from './draft-request.ts';
import { type Clock, systemClock } from './items.ts';
import { linksOf, liveBoards } from './next.ts';
import type { LoadedPreset, PresetCatalog } from './presets.ts';
import { signalLanded } from './review-signal.ts';

// Boards with versions, as Studio makes them: a draft per board, published as a new version in one
// transaction (its collection, item moves and events), restorable, and compiled into the preset
// catalog the rest of Otea reads (core/board/compile.ts). Names are free text; ids are hidden.

export type BoardVersionInfo = { version: number; publishedAt: string; publishedBy: string };

export type BoardRecord = {
  id: string;
  collection: string | null;
  builtin: boolean;
  live: (BoardVersionInfo & { definition: BoardDefinition }) | null;
  draft: {
    definition: BoardDefinition;
    baseVersion: number | null;
    updatedAt: string;
    // The Pedido an agent drafts this board on, and what it added once its draft arrived.
    requestItem: string | null;
    agentNote: string[] | null;
  } | null;
  versions: BoardVersionInfo[];
};

// draft: never published; live: published, no changes; changed: published with a draft; waiting:
// an agent is drafting it.
export type BoardStatus = 'draft' | 'live' | 'changed' | 'waiting';

export type BoardSummary = {
  id: string;
  name: string;
  item: string;
  icon: string;
  builtin: boolean;
  status: BoardStatus;
  liveVersion: number | null;
  collection: string | null;
  // Open items on the live board.
  open: number;
  requestItem: string | null;
  // The definition the home draws the small route from: the draft, or else the live version.
  definition: BoardDefinition;
};

function versionInfo(row: { version: number; publishedAt: string; publishedBy: string }) {
  return { version: row.version, publishedAt: row.publishedAt, publishedBy: row.publishedBy };
}

function recordOf(ctx: Context, row: BoardRow): BoardRecord {
  const live = row.liveVersion === null ? undefined : findVersion(ctx.db, row.id, row.liveVersion);
  const draft = findDraft(ctx.db, row.id);
  return {
    id: row.id,
    collection: row.collection,
    builtin: row.builtin,
    live: live ? { ...versionInfo(live), definition: readDefinition(live.definition) } : null,
    draft: draft
      ? {
          definition: readDefinition(draft.definition),
          baseVersion: draft.baseVersion,
          updatedAt: draft.updatedAt,
          requestItem: draft.requestItem,
          agentNote: draft.agentNote === null ? null : (JSON.parse(draft.agentNote) as string[]),
        }
      : null,
    versions: listVersions(ctx.db, row.id).map(versionInfo),
  };
}

function requireRow(ctx: Context, id: string): BoardRow {
  const row = findBoard(ctx.db, id);
  if (!row) throw new OteaError('not_found', `There is no board ${id}`);
  return row;
}

// A board Studio may change: an archived one is read-only until it is restored (board-archive.ts).
function requireStanding(ctx: Context, id: string): BoardRow {
  const row = requireRow(ctx, id);
  if (row.archivedAt !== null) {
    const board = row.collection ?? id;
    throw new OteaError('board_archived', `${board} is archived: restore it to change it`, {
      kind: 'board_archived',
      board,
    });
  }
  return row;
}

// The stamp of a draft is what it says and the version it changes, not when it was written: the same
// draft handed in again is still the one the person read, and any other is not, nor is the same one
// over another version, whose changes they never saw (the phone sends it back to publish).
export function draftHash(definition: BoardDefinition, over: number | null): string {
  return createHash('sha256')
    .update(JSON.stringify([over, storedDefinition(definition)]))
    .digest('hex')
    .slice(0, 24);
}

export function getBoardRecord(ctx: Context, id: string): BoardRecord {
  return recordOf(ctx, requireRow(ctx, id));
}

function openCount(ctx: Context, collection: string | null): number {
  if (collection === null) return 0;
  return selectItems(ctx.db, { collection }).filter(({ state }) => !isClosed(positionOf(state)))
    .length;
}

function statusOf(record: BoardRecord): BoardStatus {
  if (record.draft?.requestItem && record.draft.agentNote === null) return 'waiting';
  if (!record.live) return 'draft';
  return record.draft ? 'changed' : 'live';
}

export function listBoardSummaries(ctx: Context): BoardSummary[] {
  return listBoards(ctx.db).map((row) => {
    const record = recordOf(ctx, row);
    const definition = (record.draft ?? record.live)?.definition;
    if (!definition)
      throw new OteaError('not_found', `Board ${row.id} has neither draft nor version`);
    return {
      id: row.id,
      name: definition.name,
      item: definition.item,
      icon: definition.icon,
      builtin: row.builtin,
      status: statusOf(record),
      liveVersion: record.live?.version ?? null,
      collection: row.collection,
      open: openCount(ctx, row.collection),
      requestItem: record.draft?.requestItem ?? null,
      definition,
    };
  });
}

// Whether the project has a board of its own: a published board other than the built-in Requests.
// An archived one counts (it was set up once, and the person archived it); a draft nobody has
// published does not (it is no board yet: it waits in Studio, as a Pedido in Requests). It is the one
// reading of «no boards yet»: the assistant's text, the prompts the desk and `otea prompt` give,
// `otea init`'s starting boards, the first open and the empty project page all read it (the desk
// from the server: `ownBoards` of GET /api/assistant), and `otea board` says the same of it: no
// board listed but Requests.
export function hasOwnBoards(ctx: Context, except: readonly string[] = []): boolean {
  return listBoards(ctx.db, { archived: true }).some(
    (row) => !row.builtin && row.collection !== null && !except.includes(row.id),
  );
}

// Every board name in the project but `except`'s, live and draft, plus collections not on a board.
function namesTaken(ctx: Context, except?: string): string[] {
  const names = listBoards(ctx.db, { archived: true })
    .filter(({ id }) => id !== except)
    .flatMap((row) => {
      const record = recordOf(ctx, row);
      return [record.live?.definition.name, record.draft?.definition.name].filter(
        (name): name is string => name !== undefined,
      );
    });
  const loose = listCollections(ctx.db)
    .filter(({ name }) => !findBoardOfCollection(ctx.db, name))
    .map(({ name }) => name);
  return [...names, ...loose];
}

const same = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

// Every board as a split reads it, by its draft (the person's latest words) or its live version;
// `as` stands in for board `id`'s own definition.
export function boardRefs(ctx: Context, id?: string, as?: BoardDefinition): BoardRef[] {
  return listBoards(ctx.db).flatMap((row) => {
    const record = recordOf(ctx, row);
    const definition = row.id === id && as ? as : (record.draft ?? record.live)?.definition;
    if (!definition) return [];
    return [
      {
        id: row.id,
        name: definition.name,
        ...(definition.split ? { split: definition.split } : {}),
      },
    ];
  });
}

export function boardProblems(ctx: Context, id: string, definition: BoardDefinition): Problem[] {
  return problemsOf(definition, {
    takenNames: namesTaken(ctx, id),
    id,
    boards: boardRefs(ctx, id, definition),
  });
}

export type CreateBoardInput = {
  name: string;
  item?: string;
  // A template key; without one the board starts blank.
  template?: string;
  lang: Lang;
  // The Pedido an agent drafts the board on.
  requestItem?: string;
};

export function createBoard(
  ctx: Context,
  input: CreateBoardInput,
  now: Clock = systemClock,
  ids: IdSource = newId,
): BoardRecord {
  return transaction(ctx.db, () => insertNewBoard(ctx, input, now, ids));
}

// Creates the board inside the caller's transaction, so it can go with what asked for it.
export function insertNewBoard(
  ctx: Context,
  input: CreateBoardInput,
  now: Clock = systemClock,
  ids: IdSource = newId,
): BoardRecord {
  const name = input.name.trim();
  if (name === '')
    throw new OteaError('invalid_name', 'A board needs a name', { kind: 'board_name_empty' });
  {
    if (namesTaken(ctx).some((taken) => same(taken, name)))
      throw new OteaError('already_exists', `There is already a board called ${name}`, {
        kind: 'board_name_taken',
        name,
      });
    const names = { name, ...(input.item?.trim() ? { item: input.item.trim() } : {}) };
    let definition: BoardDefinition;
    if (input.template !== undefined) {
      // A board that only comes in a set is never offered on its own.
      const template = TEMPLATES.find(({ key, hidden }) => key === input.template && !hidden);
      if (!template) throw new OteaError('not_found', `There is no template ${input.template}`);
      definition = instantiate(template, input.lang, names, ids);
    } else {
      definition = blankBoard(input.lang, names, ids);
    }
    const id = ids('b');
    const at = now();
    insertBoard(ctx.db, { id, createdAt: at, builtin: false });
    upsertDraft(ctx.db, {
      boardId: id,
      definition: storedDefinition(definition, input.lang),
      baseVersion: null,
      updatedAt: at,
      requestItem: input.requestItem ?? null,
      agentNote: null,
    });
    return getBoardRecord(ctx, id);
  }
}

// `draftStamp`: the draft's updatedAt as the writer last read it (null: it read no draft). When
// given, a draft written since (an agent's arriving, another tab) refuses the write instead of
// being lost under it.
export type SaveDraftInput = {
  definition: unknown;
  baseVersion: number | null;
  draftStamp?: string | null;
  // The person's own save (Studio): the draft is theirs from now on, and no agent replaces it.
  byPerson?: true;
};

function assertDraftUnchanged(ctx: Context, id: string, stamp: string | null | undefined): void {
  if (stamp === undefined) return;
  const current = findDraft(ctx.db, id)?.updatedAt ?? null;
  if (current !== stamp)
    throw new OteaError(
      'board_conflict',
      'The draft changed since you opened it (an agent handed in its board, or another window saved it): reload to see it',
      { kind: 'draft_changed' },
    );
}

// Writes the whole draft. `baseVersion` is the live version the editor started from: when another
// publish happened since, the write is refused, so nobody publishes over changes they never saw.
export function saveDraft(
  ctx: Context,
  id: string,
  input: SaveDraftInput,
  now: Clock = systemClock,
  agentNote?: string[],
): { record: BoardRecord; problems: Problem[]; notes?: string[] } {
  const reading = parseDefinition(input.definition);
  if (!reading.ok)
    throw new OteaError(
      'invalid_board',
      `The draft is not a board: ${reading.problems.join('; ')}`,
      { kind: 'draft_invalid' },
    );
  return transaction(ctx.db, () => {
    const row = requireStanding(ctx, id);
    if (row.liveVersion !== input.baseVersion)
      throw new OteaError(
        'board_conflict',
        `The board changed since this draft started: it is at version ${row.liveVersion ?? 'none'} now`,
        { kind: 'board_changed', version: row.liveVersion },
      );
    assertDraftUnchanged(ctx, id, input.draftStamp);
    const previous = findDraft(ctx.db, id);
    upsertDraft(ctx.db, {
      boardId: id,
      definition: storedDefinition(reading.definition),
      baseVersion: input.baseVersion,
      updatedAt: now(),
      requestItem: previous?.requestItem ?? null,
      agentNote: agentNote ? JSON.stringify(agentNote) : (previous?.agentNote ?? null),
    });
    if (input.byPerson) markPersonEdited(ctx.db, id);
    if (previous?.requestItem)
      retitleRequest(
        ctx,
        previous.requestItem,
        readDefinition(previous.definition),
        reading.definition,
        now,
      );
    return {
      record: getBoardRecord(ctx, id),
      problems: boardProblems(ctx, id, reading.definition),
      ...(reading.notes ? { notes: reading.notes } : {}),
    };
  });
}

// A board renamed, or moved to another language, while it waits on its Pedido: the Pedido's title
// names it as it is called now, in that language, unless someone gave the Pedido a title of their
// own (DR-22).
function retitleRequest(
  ctx: Context,
  item: string,
  before: BoardDefinition,
  after: BoardDefinition,
  now: Clock,
): void {
  const from = boardLang(before);
  const to = boardLang(after);
  if (before.name.trim() === after.name.trim() && from === to) return;
  const pedido = findItem(ctx.db, item);
  // Only a title Otea wrote, in the language the draft was in: one the person or an agent wrote
  // stays as they wrote it, whether the board is renamed or the project changes language.
  if (!pedido || pedido.title !== draftTitle(from, before.name)) return;
  if (isClosed(positionOf(pedido.state))) return;
  const title = draftTitle(to, after.name);
  const at = now();
  updateItemContent(ctx.db, item, {
    title,
    fields: pedido.fields,
    presetVersion: pedido.presetVersion,
    updatedAt: at,
  });
  appendEvent(ctx.db, {
    itemId: item,
    type: 'updated',
    // Otea follows the board's new name on its own: the person renamed the board, not the Pedido.
    actor: OTEA_ACTOR,
    at,
    data: { changes: { title: { from: pedido.title, to: title } } },
  });
}

// Discards the draft; a board that was never published goes with it.
export function discardDraft(
  ctx: Context,
  id: string,
  now: Clock = systemClock,
): { deleted: boolean } {
  return joinTransaction(ctx.db, () => {
    const row = requireStanding(ctx, id);
    // A board never published takes with it the drafts its template set made with it that were
    // never published either (Implementación with Ideas): none is left over on its own (P4-16).
    const mates =
      row.liveVersion === null ? (getBoardRecord(ctx, id).draft?.definition.madeWith ?? []) : [];
    const drop = (board: string) => {
      deleteDraft(ctx.db, board);
      if (maxVersion(ctx.db, board) === 0) deleteBoard(ctx.db, board);
      else retireBoard(ctx.db, board, now());
    };
    if (row.liveVersion === null) {
      drop(id);
      for (const mate of mates) {
        const other = findBoard(ctx.db, mate);
        if (other && other.liveVersion === null && other.archivedAt === null) drop(mate);
      }
      return { deleted: true };
    }
    deleteDraft(ctx.db, id);
    return { deleted: false };
  });
}

// What the Pedido of a draft says when the agent that made it draws the board again.
const REQUEST_REPLACED: Readonly<Record<Lang, (name: string) => string>> = {
  en: (name) => `Replaced by a new draft of the board ${name}`,
  es: (name) => `Reemplazado por un nuevo borrador del tablero ${name}`,
};

// An agent draws again the board it drafted (otea board draft --new --replace): the draft that is
// there under `name` goes, with its Pedido, which is dropped. Only the agent's own draft goes, one
// nobody published, and that the person never saved or merged into; a published board, another
// agent's draft and anything the person touched stay and the draft is refused. Inside the
// caller's transaction, ahead of the new draft's creation. Nothing there is nothing to replace.
export function replaceOwnDraft(
  ctx: Context,
  input: { name: string; by: Actor },
  now: Clock = systemClock,
): void {
  const { name, by } = input;
  const found = listBoards(ctx.db, { archived: true }).find((row) => {
    const record = recordOf(ctx, row);
    return [record.live?.definition.name, record.draft?.definition.name].some(
      (taken) => taken !== undefined && same(taken, name),
    );
  });
  if (!found) return;
  const refuse = (why: string): never => {
    throw new OteaError(
      'already_exists',
      `There is already a board called ${name.trim()}, and --replace takes only a draft you made that nobody has published or changed: ${why}`,
      { kind: 'board_name_taken', name: name.trim() },
    );
  };
  if (found.liveVersion !== null || found.archivedAt !== null)
    refuse('this one is published or archived');
  const draft = findDraft(ctx.db, found.id);
  const pedido = draft?.requestItem ? findItem(ctx.db, draft.requestItem) : undefined;
  if (!draft || !pedido || isClosed(positionOf(pedido.state)))
    refuse('it is not waiting on an open Pedido');
  if (!draft || !pedido) return;
  const history = selectEvents(ctx.db, pedido.id);
  const maker = history.find(({ type }) => type === 'created')?.actor;
  if (maker?.kind !== 'agent' || maker.name !== by.name)
    refuse(`it was made by ${maker?.name ?? 'someone else'}`);
  // Nobody but its agent (and Otea's own acts, like following a language) has done anything on the
  // Pedido: the person's note or send-back, or a file another agent handed in, make it theirs too.
  const other = history.find(
    ({ actor }) => !isOteaActor(actor) && !(actor.kind === 'agent' && actor.name === by.name),
  )?.actor;
  if (other)
    refuse(
      other.kind === 'human'
        ? `the person has acted on its Pedido (${other.name})`
        : `${other.name} has written on its Pedido`,
    );
  const definition = readDefinition(draft.definition);
  // The drafts made with it from a template set go with it, so none of them may be touched either.
  const mates = (definition.madeWith ?? []).map((mate) => findDraft(ctx.db, mate));
  if (draft.personEdited || mates.some((mate) => mate?.personEdited))
    refuse('the person has changed it in Studio');
  const at = now();
  moveItems(ctx, [{ id: pedido.id, from: pedido.state, to: DROPPED }], by, at, {
    reason: REQUEST_REPLACED[boardLang(definition)](definition.name.trim()),
  });
  discardDraft(ctx, found.id, now);
}

export type PublishPlan = {
  from: number | null;
  to: number;
  changes: Change[];
  effects: ItemEffects;
  problems: Problem[];
  // The open Pedido an agent drafted the board on: publishing offers to close it.
  request: { id: string; title: string } | null;
  // The other live boards that protect a branch. With none, and a board that protects none, no
  // push of the project is gated, which the dialog says when a repo has a remote.
  guardingBoards: Array<{ id: string; name: string }>;
  // The draft this plan was made from and the version it changes (draftHash): a publish that sends it is refused if the
  // draft changed since, in the same transaction, so what was read is what is published.
  draftStamp: string;
};

function requireDraft(ctx: Context, id: string): NonNullable<BoardRecord['draft']> {
  const draft = getBoardRecord(ctx, id).draft;
  if (!draft) throw new OteaError('not_found', 'The board has no draft to publish');
  return draft;
}

// Where each item of the board stands, with how many of its parts and its blockers are open (what
// a step that starts waiting for them would hold).
function itemStates(ctx: Context, collection: string | null): ItemState[] {
  if (collection === null) return [];
  return selectItems(ctx.db, { collection }).map(({ id, state }) => {
    const { parts, blockers } = linksOf(ctx, id);
    const open = (linked: readonly { closed: boolean }[]) =>
      linked.filter(({ closed }) => !closed).length;
    return { id, state, openParts: open(parts), openBlockers: open(blockers) };
  });
}

export function publishPlan(ctx: Context, id: string): PublishPlan {
  const record = getBoardRecord(ctx, id);
  const { definition: draft, requestItem, updatedAt } = requireDraft(ctx, id);
  const live = record.live?.definition ?? null;
  const items = itemStates(ctx, record.collection);
  return {
    draftStamp: draftHash(draft, record.live?.version ?? null),
    from: record.live?.version ?? null,
    to: maxVersion(ctx.db, id) + 1,
    changes: changePlan(live, draft, {
      boardName: (other) => boardRefs(ctx, id, draft).find((ref) => ref.id === other)?.name,
    }),
    effects: live
      ? itemEffects(live, draft, items)
      : { moves: [], needs: [], reopened: [], waiting: [], frozen: [] },
    problems: boardProblems(ctx, id, draft),
    request: openRequest(ctx, requestItem),
    guardingBoards: liveBoards(ctx)
      .filter((board) => board.id !== id && guardedBranch(board.def))
      .map((board) => ({ id: board.id, name: board.def.name })),
  };
}

// The Pedido a draft was asked on, while it is open.
function openRequest(ctx: Context, id: string | null): { id: string; title: string } | null {
  const item = id === null ? undefined : findItem(ctx.db, id);
  if (!item || isClosed(positionOf(item.state))) return null;
  return { id: item.id, title: item.title };
}

// What closing the Pedido on publish says, in the board's language.
const REQUEST_CLOSED: Readonly<Record<Lang, (name: string) => string>> = {
  en: (name) => `Published the board ${name}`,
  es: (name) => `Publicado el tablero ${name}`,
};

// Prefixes nobody wants on every id, in English or Spanish.
const AWKWARD = new Set(['ASS', 'CUL', 'FAG', 'FUC', 'FUK', 'KKK', 'NIG', 'PUT', 'SEX', 'TIT']);

// The first three letters of a word that do not read as an awkward word: the first letter kept,
// then the next letters in order (ASSET is ASE, PUTTER is PUE); the first three when every pick is.
function pleasantPrefix(word: string): string {
  const first = word.slice(0, 3);
  if (word.length <= 3 || !AWKWARD.has(first)) return first;
  for (let i = 1; i < word.length; i++)
    for (let j = i + 1; j < word.length; j++) {
      const pick = `${word[0]}${word[i]}${word[j]}`;
      if (!AWKWARD.has(pick)) return pick;
    }
  return first;
}

// A prefix for a new board's item ids: the first letters of what each item is called.
export function prefixOf(ctx: Context, item: string, name: string): string {
  const letters = (text: string) =>
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  const base = pleasantPrefix(letters(item) || letters(name) || 'ITM');
  const free = (prefix: string) => !collectionTaken(ctx.db, '\u0000', prefix);
  if (free(base)) return base;
  // Taken: the initials of the name's later words tell it apart (Cambios web is CAMW), words of
  // one or two letters (de, la) aside; then one letter more of the item (Camb is CAMB); then a
  // number.
  const initials = name
    .split(/\s+/)
    .slice(1)
    .map(letters)
    .filter((word) => word.length > 2)
    .map((word) => word[0])
    .join('');
  if (initials !== '' && free(`${base}${initials}`)) return `${base}${initials}`;
  const word = letters(item) || letters(name);
  const longer = `${base}${word.slice(base.length, base.length + 1)}`;
  if (longer.length > base.length && free(longer)) return longer;
  for (let n = 1; ; n++) {
    const prefix = n === 1 ? base : `${base}${n}`;
    if (!collectionTaken(ctx.db, '\u0000', prefix)) return prefix;
  }
}

// The prefix the person chose for a new board's ids: two to six letters or digits, starting with a
// letter, and no other board's.
function chosenPrefix(ctx: Context, wanted: string): string {
  const prefix = wanted.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,5}$/.test(prefix))
    throw new OteaError(
      'invalid_name',
      `The prefix ${wanted.trim() || '""'} is not 2 to 6 letters or digits starting with a letter`,
    );
  if (collectionTaken(ctx.db, '\u0000', prefix))
    throw new OteaError('already_exists', `Another board's ids already start with ${prefix}`);
  return prefix;
}

// `draftStamp`: the draft the plan was shown for; a draft changed since refuses the publish.
export type PublishInput = {
  moves: Readonly<Record<string, Target>>;
  by: Actor;
  draftStamp?: string | null;
  // On a first publish: the prefix the person chose for the board's ids (otea board add --prefix).
  prefix?: string;
  // Closes, as done, the open Pedido an agent drafted the board on: publishing is the person
  // taking the draft.
  closeRequest?: boolean;
  // The boards a template set made with this one (its madeWith) that were never published: they go
  // live first, in the same transaction, so Ideas never goes live without Implementación.
  alongside?: readonly string[];
  // Where the person acted from, kept on the events the publish writes (core/surface.ts).
  surface?: Surface;
  // Every board the one act publishes (the main board, those alongside, a pair): kept on the event
  // that closes the Pedido, so an undo takes back only what this act published.
  act?: readonly string[];
  // Asked once for every board the publish takes (the main one and those alongside), inside its
  // transaction, with the draft as it stands there: it throws to refuse. The phone's guard.
  check?: (seen: PublishSeen) => void;
};

// What a publish's `check` reads of a board, from the same transaction that publishes it.
export type PublishSeen = {
  id: string;
  live: BoardDefinition | null;
  draft: BoardDefinition;
  changes: Change[];
  effects: ItemEffects;
  draftStamp: string;
  requestItem: string | null;
  agentNote: string[] | null;
};

export type PublishResult = {
  version: number;
  moved: { id: string; from: string; to: string }[];
  record: BoardRecord;
  // The set's boards published with this one (PublishInput.alongside), in the order asked.
  alongside?: PublishResult[];
};

// `boards`: the definitions the moves leave and land in, whose step names the events keep, so the
// history still reads them once a step is deleted.
function moveItems(
  ctx: Context,
  moves: readonly { id: string; from: string; to: string }[],
  by: Actor,
  at: string,
  data: Record<string, unknown>,
  boards?: { from: BoardDefinition; to: BoardDefinition },
) {
  const held = new Map(
    itemsWithLease(
      ctx,
      moves.map(({ id }) => id),
    ).map(({ id, holder }) => [id, holder]),
  );
  for (const move of moves) {
    updateItemState(ctx.db, move.id, move.to, at);
    appendEvent(ctx.db, {
      itemId: move.id,
      type: 'transitioned',
      actor: by,
      at,
      data: {
        from: move.from,
        to: move.to,
        ...(boards
          ? { fromName: stateName(boards.from, move.from), toName: stateName(boards.to, move.to) }
          : {}),
        channel: 'ui',
        ...data,
      },
    });
    // The agent holding it was working on the step it left: the lease goes with that work.
    const holder = held.get(move.id);
    if (holder !== undefined) {
      clearLease(ctx.db, move.id);
      appendEvent(ctx.db, {
        itemId: move.id,
        type: 'released',
        actor: by,
        at,
        data: { holder, cause: String(data.reason ?? 'publish') },
      });
    }
  }
}

function itemsWithLease(ctx: Context, ids: readonly string[]): { id: string; holder: string }[] {
  if (ids.length === 0) return [];
  const rows = ctx.db
    .prepare(
      `SELECT id, lease_holder AS holder FROM items
       WHERE lease_holder IS NOT NULL AND id IN (${ids.map(() => '?').join(', ')})`,
    )
    .all(...ids);
  return rows.map((row) => ({ id: String(row.id), holder: String(row.holder) }));
}

// Publishes the draft as the next version, in one transaction: the board's collection (created on
// a first publish, renamed with the board), the version, the item moves and their events.
export function publishBoard(
  ctx: Context,
  id: string,
  input: PublishInput,
  now: Clock = systemClock,
): PublishResult {
  const { alongside = [], ...own } = input;
  const result = transaction(ctx.db, () => {
    assertMadeWith(ctx, id, alongside, 'publish');
    const mates = alongside.map((mate) =>
      publishWithin(
        ctx,
        mate,
        {
          moves: {},
          by: own.by,
          ...(own.closeRequest ? { closeRequest: true } : {}),
          ...(own.surface ? { surface: own.surface } : {}),
          ...(own.check ? { check: own.check } : {}),
          act: [id, ...alongside],
        },
        now,
      ),
    );
    const main = publishWithin(ctx, id, { ...own, act: [id, ...alongside] }, now);
    return mates.length ? { ...main, alongside: mates } : main;
  });
  syncBoardPresets(ctx);
  // Each record was read before the next publish finished: read them again.
  if (!result.alongside) return result;
  return {
    ...result,
    record: getBoardRecord(ctx, id),
    alongside: result.alongside.map((mate) => ({
      ...mate,
      record: getBoardRecord(ctx, mate.record.id),
    })),
  };
}

// The boards published or undone with `id`: each one its template set made with it, and each one
// not yet published (publish) or still on the first version it went live with (restore).
function assertMadeWith(
  ctx: Context,
  id: string,
  mates: readonly string[],
  action: 'publish' | 'restore',
): void {
  if (mates.length === 0) return;
  const record = getBoardRecord(ctx, id);
  const made = new Set((record.draft ?? record.live)?.definition.madeWith ?? []);
  for (const mate of mates) {
    const row = requireStanding(ctx, mate);
    if (mate === id || !made.has(mate))
      throw new OteaError('invalid_board', `Board ${mate} was not made with board ${id}`);
    if (action === 'publish' && row.liveVersion !== null)
      throw new OteaError('invalid_board', `Board ${mate} is already published`);
    if (action === 'restore' && row.liveVersion !== 1)
      throw new OteaError('not_undoable', `Board ${mate} is not on its first version`);
  }
}

// The body of a publish, inside a transaction the caller holds.
function publishWithin(ctx: Context, id: string, input: PublishInput, now: Clock): PublishResult {
  const row = requireStanding(ctx, id);
  const record = recordOf(ctx, row);
  assertDraftUnchanged(ctx, id, input.draftStamp);
  const { definition: draft, requestItem, agentNote, updatedAt } = requireDraft(ctx, id);
  if (input.check) {
    const before = record.live?.definition ?? null;
    input.check({
      id,
      live: before,
      draft,
      changes: changePlan(before, draft, {
        boardName: (other) => boardRefs(ctx, id, draft).find((ref) => ref.id === other)?.name,
      }),
      effects: before
        ? itemEffects(before, draft, itemStates(ctx, row.collection))
        : { moves: [], needs: [], reopened: [], waiting: [], frozen: [] },
      draftStamp: draftHash(draft, record.live?.version ?? null),
      requestItem,
      agentNote,
    });
  }
  const problems = boardProblems(ctx, id, draft);
  if (blocking(problems)) {
    const codes = problems.filter(({ level }) => level === 'error').map(({ code }) => code);
    throw new OteaError('not_publishable', `The draft has errors: ${codes.join(', ')}`, {
      kind: 'draft_errors',
      codes,
    });
  }
  // (the boards of a set are published one by one in the same act: none of them makes another later)
  const first = record.live === null && !hasOwnBoards(ctx, input.act);
  const version = maxVersion(ctx.db, id) + 1;
  compileBoard(id, version, draft);
  const at = now();
  const live = record.live?.definition ?? null;
  let moved: PublishResult['moved'] = [];
  if (live && row.collection !== null) {
    const plan = itemMoves(live, draft, itemStates(ctx, row.collection), input.moves);
    if (!plan.ok)
      throw new OteaError('invalid_board', `Items of ${plan.step} need a step that exists`);
    moved = plan.moves;
  }
  insertVersion(ctx.db, {
    boardId: id,
    version,
    definition: storedDefinition(draft),
    publishedAt: at,
    publishedBy: input.by.name,
  });
  setLiveVersion(ctx.db, id, version);
  let collection = row.collection;
  if (collection === null) {
    collection = draft.name.trim();
    insertCollection(ctx.db, {
      name: collection,
      prefix:
        input.prefix === undefined
          ? prefixOf(ctx, draft.item, draft.name)
          : chosenPrefix(ctx, input.prefix),
      preset: id,
      presetVersion: version,
      nextSeq: 1,
      icon: null,
    });
    setBoardCollection(ctx.db, id, collection);
  } else if (collection !== draft.name.trim()) {
    renameCollection(ctx.db, collection, draft.name.trim());
    collection = draft.name.trim();
  }
  setCollectionPreset(ctx.db, collection, id, version);
  const boards = live ? { from: live, to: draft } : undefined;
  const where = input.surface ? { surface: input.surface } : {};
  moveItems(
    ctx,
    moved,
    input.by,
    at,
    { reason: 'publish', board_version: version, ...where },
    boards,
  );
  const request = input.closeRequest ? openRequest(ctx, requestItem) : null;
  const from = request ? findItem(ctx.db, request.id)?.state : undefined;
  if (request && from !== undefined) {
    const reason = REQUEST_CLOSED[boardLang(draft)](draft.name.trim());
    // What undoing this publish needs to reopen the Pedido with its draft (closedRequest), and the
    // draft that was published (a retry of the same publish finds it: publishedFrom).
    moveItems(ctx, [{ id: request.id, from, to: DONE }], input.by, at, {
      reason,
      published_board: id,
      board_version: version,
      agent_note: agentNote,
      draft_stamp: draftHash(draft, record.live?.version ?? null),
      ...(input.act ? { published_with: input.act.filter((other) => other !== id) } : {}),
      ...where,
    });
  }
  // The first board of a project: the assistant that agreed it with the person hears it at once, and
  // makes there the request that started it (first-board.ts).
  if (request && first) signalLanded(ctx, request, 'done', at);
  deleteDraft(ctx.db, id);
  return { version, moved, record: getBoardRecord(ctx, id) };
}

export type RestoreInput = {
  version: number | null;
  by: Actor;
  // Undoing a first publish made alongside other boards of the set: they go back to drafts too.
  alongside?: readonly string[];
  surface?: Surface;
  // Asked for every board the restore takes, inside its transaction, before it changes anything: it
  // throws to refuse. The phone's guard (phone-board.ts).
  check?: (seen: RestoreSeen) => void;
};

// What a restore's `check` reads of a board: the version it undoes, the one it would return to, and
// the Pedido that publish closed (and where the person published from), while that still stands.
export type RestoreSeen = {
  id: string;
  live: number;
  previous: number | null;
  closing: { item: string; surface: string | null } | null;
  definition: BoardDefinition;
};

// Undoes a publish: `version` (the one before, or null to undo a first publish) is live again, the
// items the undone publish moved go back where they were, and the undone version's changes return
// to the draft.
export function restoreBoard(
  ctx: Context,
  id: string,
  input: RestoreInput,
  now: Clock = systemClock,
): BoardRecord {
  const { alongside = [], ...own } = input;
  joinTransaction(ctx.db, () => {
    if (alongside.length && own.version !== null)
      throw new OteaError('not_undoable', 'Only a first publish is undone with other boards');
    assertMadeWith(ctx, id, alongside, 'restore');
    restoreWithin(ctx, id, own, now);
    for (const mate of alongside)
      restoreWithin(
        ctx,
        mate,
        {
          version: null,
          by: own.by,
          ...(own.surface ? { surface: own.surface } : {}),
          ...(own.check ? { check: own.check } : {}),
        },
        now,
      );
  });
  syncBoardPresets(ctx);
  return getBoardRecord(ctx, id);
}

// The body of a restore, inside a transaction the caller holds.
function restoreWithin(ctx: Context, id: string, input: RestoreInput, now: Clock): BoardRecord {
  const row = requireStanding(ctx, id);
  if (row.liveVersion === null) throw new OteaError('not_undoable', 'The board is not published');
  const undone = findVersion(ctx.db, id, row.liveVersion);
  if (!undone) throw new OteaError('not_found', `Board ${id} lost version ${row.liveVersion}`);
  if (input.version !== null && !findVersion(ctx.db, id, input.version))
    throw new OteaError('not_found', `Board ${id} has no version ${input.version}`);
  const at = now();
  const collection = row.collection;
  const request = closedRequest(ctx, id, row.liveVersion);
  if (input.check) {
    const live = row.liveVersion;
    const earlier = listVersions(ctx.db, id)
      .map(({ version }) => version)
      .filter((version) => version < live);
    input.check({
      id,
      live,
      previous: earlier.length ? Math.max(...earlier) : null,
      closing: request ? { item: request.item, surface: request.surface } : null,
      definition: readDefinition(undone.definition),
    });
  }
  const where = input.surface ? { surface: input.surface } : {};
  if (input.version === null) {
    if (collection !== null && selectItems(ctx.db, { collection }).length > 0)
      throw new OteaError(
        'not_undoable',
        'Items were created on the board since it was published',
        { kind: 'restore_used' },
      );
    setLiveVersion(ctx.db, id, null);
    if (collection !== null) {
      ctx.db.prepare('UPDATE boards SET collection = NULL WHERE id = ?').run(id);
      deleteCollection(ctx.db, collection);
    }
  } else {
    const version = input.version;
    const back = readDefinition(findVersion(ctx.db, id, version)?.definition ?? '{}');
    const name = back.name.trim();
    if (collection !== null && !same(collection, name)) {
      if (namesTaken(ctx, id).some((taken) => same(taken, name)))
        throw new OteaError(
          'already_exists',
          `Another board is called ${name} now: rename it before you undo this`,
          { kind: 'restore_name_taken', name },
        );
    }
    if (collection !== null) {
      const states = new Map(
        itemStates(ctx, collection).map(({ id: item, state }) => [item, state]),
      );
      const moves = publishMoves(ctx, collection, row.liveVersion)
        .filter((move) => states.get(move.id) === move.to)
        .map(({ id: item, from, to }) => ({ id: item, from: to, to: from }));
      for (const move of moves) states.set(move.id, move.to);
      // Every open item must stand somewhere the restored version has, or it would be stuck.
      const undoneDef = readDefinition(undone.definition);
      const known = compiledStates(back);
      for (const [item, state] of states) {
        const position = positionOf(state);
        if (isClosed(position) || known.has(state)) continue;
        const step = undoneDef.steps.find((s) => s.id === position.step);
        throw new OteaError(
          'not_undoable',
          `${item} stands in ${step?.name ?? position.step}, which version ${version} does not have`,
          { kind: 'restore_step_lost', item, step: step?.name ?? position.step, version },
        );
      }
      setLiveVersion(ctx.db, id, version);
      if (collection !== name) renameCollection(ctx.db, collection, name);
      setCollectionPreset(ctx.db, name, id, version);
      const boards = { from: undoneDef, to: back };
      moveItems(
        ctx,
        moves,
        input.by,
        at,
        { reason: 'restore', board_version: version, ...where },
        boards,
      );
    } else {
      setLiveVersion(ctx.db, id, version);
    }
  }
  // The Pedido the undone publish closed opens again where it stood, its draft back on it.
  if (request) {
    const back = { id: request.item, from: DONE, to: request.from };
    moveItems(ctx, [back], input.by, at, { reason: 'restore', unpublished_board: id, ...where });
  }
  // A draft written since the publish is the person's newer work: it stays, on the restored base.
  const kept = findDraft(ctx.db, id);
  upsertDraft(ctx.db, {
    boardId: id,
    definition: kept?.definition ?? undone.definition,
    baseVersion: input.version,
    updatedAt: at,
    requestItem: kept?.requestItem ?? request?.item ?? null,
    agentNote: kept ? kept.agentNote : (request?.agentNote ?? null),
  });
  return getBoardRecord(ctx, id);
}

// The Pedido that publishing `version` of board `id` closed, while it still stands closed by it:
// where it stood before and the draft's agent note, to give back on undo.
export function closedRequest(
  ctx: Context,
  id: string,
  version: number,
): {
  item: string;
  from: string;
  agentNote: string | null;
  surface: string | null;
  with: string[];
} | null {
  const rows = ctx.db
    .prepare(
      `SELECT id, item_id AS item, data FROM events
       WHERE type = 'transitioned' AND data LIKE ? ORDER BY id DESC`,
    )
    .all(`%"published_board":${JSON.stringify(id)}%`);
  for (const row of rows) {
    const data = JSON.parse(String(row.data)) as Record<string, unknown>;
    if (data.published_board !== id || data.board_version !== version) continue;
    const item = String(row.item);
    if (findItem(ctx.db, item)?.state !== DONE) return null;
    const last = ctx.db
      .prepare(`SELECT MAX(id) AS id FROM events WHERE item_id = ? AND type = 'transitioned'`)
      .get(item);
    if (last?.id !== row.id) return null;
    const note = data.agent_note;
    return {
      item,
      from: String(data.from),
      agentNote: Array.isArray(note) ? JSON.stringify(note) : null,
      surface: typeof data.surface === 'string' ? data.surface : null,
      with: Array.isArray(data.published_with) ? data.published_with.map(String) : [],
    };
  }
  return null;
}

// The publish of this very draft, when it already went through: a retry of a publish whose answer
// never arrived (a double tap, a bad network) finds it and gets the same answer, never a second
// publish and never «the draft changed». The draft's stamp is on the event that closed its Pedido.
export function publishedFrom(
  ctx: Context,
  id: string,
  stamp: string,
): { version: number; record: BoardRecord } | null {
  const row = findBoard(ctx.db, id);
  if (!row || row.liveVersion === null) return null;
  const rows = ctx.db
    .prepare(`SELECT data FROM events WHERE type = 'transitioned' AND data LIKE ? ORDER BY id DESC`)
    .all(`%"published_board":${JSON.stringify(id)}%`);
  for (const found of rows) {
    const data = JSON.parse(String(found.data)) as Record<string, unknown>;
    if (data.published_board !== id) continue;
    if (data.board_version === row.liveVersion && data.draft_stamp === stamp)
      return { version: row.liveVersion, record: getBoardRecord(ctx, id) };
    return null;
  }
  return null;
}

// A board that "se divide en" another board and that board, published or undone as one: the
// joined workspace's Publicar and its Deshacer. A role is acted on when the request names it.
export type PairRoles<T> = { parent?: T; child?: T };

export type PublishPairInput = {
  parent: string;
  child: string;
  moves: PairRoles<Readonly<Record<string, Target>>>;
  draftStamps?: PairRoles<string | null>;
  // Closes, as done, the open Pedido an agent drafted each named board on (PublishInput).
  closeRequests?: PairRoles<boolean>;
  by: Actor;
  surface?: Surface;
  check?: PublishInput['check'];
};

export type PublishPairResult = { parent: PublishResult | null; child: PublishResult | null };

function assertPair(ctx: Context, parent: string, child: string): void {
  const record = getBoardRecord(ctx, parent);
  requireRow(ctx, child);
  const split = (record.draft ?? record.live)?.definition.split;
  if (split?.board !== child)
    throw new OteaError('invalid_board', `Board ${parent} is not split into board ${child}`);
}

function stamped(input: PublishPairInput, role: 'parent' | 'child', moves: PublishInput['moves']) {
  const stamp = input.draftStamps?.[role];
  const close = input.closeRequests?.[role] === true ? { closeRequest: true } : {};
  return {
    moves,
    by: input.by,
    ...(stamp === undefined ? {} : { draftStamp: stamp }),
    ...close,
    ...(input.surface ? { surface: input.surface } : {}),
    ...(input.check ? { check: input.check } : {}),
    act: [input.parent, input.child],
  };
}

// Publishes the pair's drafts in one transaction, the child first so the parent's split names a
// live board: both, or (when only one has changes) the one named, or nothing at all.
export function publishPair(
  ctx: Context,
  input: PublishPairInput,
  now: Clock = systemClock,
): PublishPairResult {
  const { parent: parentMoves, child: childMoves } = input.moves;
  if (!parentMoves && !childMoves)
    throw new OteaError('invalid_board', 'Name the boards to publish: nothing was asked for');
  const result = transaction(ctx.db, () => {
    assertPair(ctx, input.parent, input.child);
    const child = childMoves
      ? publishWithin(ctx, input.child, stamped(input, 'child', childMoves), now)
      : null;
    const parent = parentMoves
      ? publishWithin(ctx, input.parent, stamped(input, 'parent', parentMoves), now)
      : null;
    return { parent, child };
  });
  syncBoardPresets(ctx);
  // The parent's record was read before the child's publish finished: read both again.
  return {
    parent: result.parent && { ...result.parent, record: getBoardRecord(ctx, input.parent) },
    child: result.child && { ...result.child, record: getBoardRecord(ctx, input.child) },
  };
}

export type RestorePairInput = {
  parent: string;
  child: string;
  versions: PairRoles<number | null>;
  by: Actor;
  surface?: Surface;
  check?: RestoreInput['check'];
};

export type RestorePairResult = { parent: BoardRecord | null; child: BoardRecord | null };

// Undoes a joint publish in one transaction, the parent first (it names the child): both boards
// go back, or neither does.
export function restorePair(
  ctx: Context,
  input: RestorePairInput,
  now: Clock = systemClock,
): RestorePairResult {
  const { parent: parentVersion, child: childVersion } = input.versions;
  if (parentVersion === undefined && childVersion === undefined)
    throw new OteaError('invalid_board', 'Name the boards to restore: nothing was asked for');
  joinTransaction(ctx.db, () => {
    assertPair(ctx, input.parent, input.child);
    const own = {
      by: input.by,
      ...(input.surface ? { surface: input.surface } : {}),
      ...(input.check ? { check: input.check } : {}),
    };
    if (parentVersion !== undefined)
      restoreWithin(ctx, input.parent, { version: parentVersion, ...own }, now);
    if (childVersion !== undefined)
      restoreWithin(ctx, input.child, { version: childVersion, ...own }, now);
  });
  syncBoardPresets(ctx);
  return {
    parent: parentVersion === undefined ? null : getBoardRecord(ctx, input.parent),
    child: childVersion === undefined ? null : getBoardRecord(ctx, input.child),
  };
}

// The states a version's compiled workflow has for its steps (compile.ts phasesOf).
function compiledStates(def: BoardDefinition): Set<string> {
  return new Set(
    def.steps.flatMap((step) => {
      const doing = stateOf({ step: step.id, phase: 'doing' });
      if (step.reviewer === 'none') return [doing];
      return [doing, stateOf({ step: step.id, phase: 'review' })];
    }),
  );
}

// The moves a publish made, read back from its events.
function publishMoves(ctx: Context, collection: string, version: number) {
  const rows = ctx.db
    .prepare(
      `SELECT e.item_id AS id, e.data AS data FROM events e JOIN items i ON i.id = e.item_id
       WHERE i.collection = ? AND e.type = 'transitioned' ORDER BY e.id`,
    )
    .all(collection);
  return rows.flatMap((row) => {
    const data = JSON.parse(String(row.data)) as Record<string, unknown>;
    if (data.reason !== 'publish' || data.board_version !== version) return [];
    return [{ id: String(row.id), from: String(data.from), to: String(data.to) }];
  });
}

// The preset catalog with every published board compiled in, each in the language it was made in
// (the agent's, whatever the desk's screen says). `ctx.presets` answers with it, and it is compiled
// again only when a board was published since, which one query tells.
type Compiled = {
  base: PresetCatalog;
  built?: { stamp: string; catalog: PresetCatalog };
};

const compiled = new WeakMap<Context, Compiled>();

function compileCatalog(ctx: Context, base: PresetCatalog): PresetCatalog {
  const presets = new Map(base.presets);
  // An archived board's items are still read under it.
  for (const row of listBoards(ctx.db, { archived: true })) {
    if (row.liveVersion === null) continue;
    const version = findVersion(ctx.db, row.id, row.liveVersion);
    if (!version) continue;
    const preset: LoadedPreset = {
      ...compileBoard(row.id, row.liveVersion, readDefinition(version.definition)),
      origin: 'project',
    };
    presets.set(row.id, preset);
  }
  return { ...base, presets };
}

function catalogFor(ctx: Context, state: Compiled): PresetCatalog {
  const stamp = boardsStamp(ctx.db);
  if (state.built?.stamp === stamp) return state.built.catalog;
  const catalog = compileCatalog(ctx, state.base);
  state.built = { stamp, catalog };
  return catalog;
}

export function syncBoardPresets(ctx: Context): void {
  let state = compiled.get(ctx);
  if (!state) {
    const created: Compiled = { base: ctx.presets };
    state = created;
    compiled.set(ctx, created);
    Object.defineProperty(ctx, 'presets', {
      configurable: true,
      enumerable: true,
      get: () => catalogFor(ctx, created),
      set: (catalog: PresetCatalog) => {
        created.base = catalog;
        delete created.built;
      },
    });
  }
  catalogFor(ctx, state);
}

// The project's built-in board for loose requests, published once; returns its id.
export function ensureRequestsBoard(
  ctx: Context,
  lang: Lang,
  now: Clock = systemClock,
  ids: IdSource = newId,
): string {
  const builtin = () => listBoards(ctx.db).find((row) => row.builtin);
  const existing = builtin();
  if (existing) return existing.id;
  const id = transaction(ctx.db, () => {
    const other = builtin();
    if (other) return other.id;
    const definition = requestsBoard(lang, ids);
    const board = ids('b');
    const at = now();
    insertBoard(ctx.db, { id: board, createdAt: at, builtin: true });
    insertVersion(ctx.db, {
      boardId: board,
      version: 1,
      definition: storedDefinition(definition, lang),
      publishedAt: at,
      publishedBy: 'otea',
    });
    setLiveVersion(ctx.db, board, 1);
    insertCollection(ctx.db, {
      name: definition.name,
      prefix: prefixOf(ctx, definition.item, definition.name),
      preset: board,
      presetVersion: 1,
      nextSeq: 1,
      icon: null,
    });
    setBoardCollection(ctx.db, board, definition.name);
    return board;
  });
  syncBoardPresets(ctx);
  return id;
}

// What Studio's home offers: the listed single-board templates, then the sets.
export function listTemplates(lang: Lang): TemplateView[] {
  return listedTemplates(lang);
}

export type CreateSetInput = {
  // A template set key (Ideas → Tareas, Entregas con PR).
  set: string;
  lang: Lang;
  // The names the person typed for each board, in the set's order; empty keeps the template's.
  boards: readonly { name?: string | undefined; item?: string | undefined }[];
  // The Pedido an agent drafts the set on: the set's first board waits on it.
  requestItem?: string;
};

// Creates every board of a set as a draft, in one transaction: none, or all of them. A split
// names its child by the child's new board id.
export function createBoardSet(
  ctx: Context,
  input: CreateSetInput,
  now: Clock = systemClock,
  ids: IdSource = newId,
): BoardRecord[] {
  return transaction(ctx.db, () => insertNewBoardSet(ctx, input, now, ids));
}

// Creates the set's boards inside the caller's transaction, so they can go with what asked for them.
export function insertNewBoardSet(
  ctx: Context,
  input: CreateSetInput,
  now: Clock = systemClock,
  ids: IdSource = newId,
): BoardRecord[] {
  const set = TEMPLATE_SETS.find(({ key }) => key === input.set);
  if (!set) throw new OteaError('not_found', `There is no template ${input.set}`);
  {
    const boards = set.boards.map((_, index) => {
      const asked = input.boards[index] ?? {};
      return {
        id: ids('b'),
        ...(asked.name?.trim() ? { name: asked.name.trim() } : {}),
        ...(asked.item?.trim() ? { item: asked.item.trim() } : {}),
      };
    });
    const taken = namesTaken(ctx);
    const seen: string[] = [];
    const isTaken = (wanted: string) => [...taken, ...seen].some((name) => same(name, wanted));
    // Each board's name is settled before the boards are made, so every text of the set names
    // the boards of this set (a second Ideas set plans its tasks on Implementación 2).
    const named = set.boards.map((key, index) => {
      const given = boards[index]?.name;
      let name = given ?? requireTemplate(key).board[input.lang];
      // A later board nobody named keeps the template's name with the first number free (a second
      // Ideas set makes Implementación 2): only a name someone gave is refused when taken.
      if (index > 0 && given === undefined && isTaken(name)) {
        let n = 2;
        while (isTaken(`${name} ${n}`)) n++;
        name = `${name} ${n}`;
      }
      if (isTaken(name))
        throw new OteaError('already_exists', `There is already a board called ${name}`, {
          kind: 'board_name_taken',
          name,
        });
      seen.push(name);
      return { ...boards[index], id: boards[index]?.id ?? ids('b'), name };
    });
    const defs = instantiateSet(set, input.lang, named, ids);
    const at = now();
    return defs.map((definition, index) => {
      const id = boards[index]?.id ?? ids('b');
      insertBoard(ctx.db, { id, createdAt: at, builtin: false });
      upsertDraft(ctx.db, {
        boardId: id,
        definition: storedDefinition(definition, input.lang),
        baseVersion: null,
        updatedAt: at,
        requestItem: index === 0 ? (input.requestItem ?? null) : null,
        agentNote: null,
      });
      return getBoardRecord(ctx, id);
    });
  }
}

// Creates a board (from a template, or blank) and publishes it at once: what the home does, for the
// CLI.
export function addBoard(
  ctx: Context,
  input: CreateBoardInput & { by: Actor; prefix?: string },
  now: Clock = systemClock,
): PublishResult {
  const { by, prefix, ...create } = input;
  const record = createBoard(ctx, create, now);
  try {
    return publishBoard(
      ctx,
      record.id,
      { moves: {}, by, ...(prefix === undefined ? {} : { prefix }) },
      now,
    );
  } catch (error) {
    discardDraft(ctx, record.id, now);
    throw error;
  }
}

// Creates every board of a set and publishes them at once, a part board before the board that
// divides into it: what the home does, for the CLI and otea init.
export function addBoardSet(
  ctx: Context,
  input: CreateSetInput & { by: Actor },
  now: Clock = systemClock,
): PublishResult[] {
  const { by, ...create } = input;
  const records = createBoardSet(ctx, create, now);
  const published = [...records]
    .reverse()
    .map((record) => publishBoard(ctx, record.id, { moves: {}, by }, now));
  return published.reverse();
}
