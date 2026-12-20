import type { BoardDefinition } from '../core/board/model.ts';
import { partOf, type Step } from '../core/board/model.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { findDraft, listBoards } from '../store/boards.ts';
import { hasOwnBoards } from './boards.ts';
import { collectionNamed } from './collections.ts';
import type { Context } from './context.ts';

// The boards drafted and not published yet, by their names (with the Pedido a draft waits on): any
// draft, one the person began in Studio too, since a second board for the same work helps nobody.
// `otea board` says it too while the project has no board, so an assistant never drafts it twice.
export type NotPublished = { name: string; item: string | null };

export function draftsNotPublished(ctx: Context): NotPublished[] {
  return listBoards(ctx.db).flatMap(({ id }) => {
    const draft = findDraft(ctx.db, id);
    if (!draft) return [];
    const { name } = JSON.parse(draft.definition) as BoardDefinition;
    return [{ name, item: draft.requestItem }];
  });
}

export const draftLabel = ({ name, item }: NotPublished): string =>
  item ? `"${name}" (${item})` : `"${name}"`;

export const waitingDrafts = (ctx: Context): string[] => draftsNotPublished(ctx).map(draftLabel);

// How work starts in a project nobody has set up. «Every request goes on a board first» sent it to
// the only board there is, the built-in Requests: a task nobody agreed how to do, approved or sent
// back with nothing defined. So an agent's item is refused there until the person has a board of
// their own, and the agent agrees with them how they work first. Only an agent's, only on Requests,
// only then: the person adds what they like, and a board's draft makes its own Pedido
// (agent-draft.ts), never through here.
export function assertAgreedHowToWork(
  ctx: Context,
  input: {
    collection: string;
    actor: Actor;
    // A part of an item that is there already: its work was asked for there.
    parent?: string | undefined;
    // The note it would refine: whoever refines it agrees nothing with the person, so asks on it.
    note?: string | undefined;
  },
): void {
  if (input.actor.kind !== 'agent' || input.parent !== undefined || hasOwnBoards(ctx)) return;
  const boards = listBoards(ctx.db);
  const requests = boards.find(({ builtin }) => builtin)?.collection;
  if (!requests || collectionNamed(ctx.db, input.collection) !== requests) return;
  if (input.note !== undefined)
    throw new OteaError(
      'invalid_transition',
      `Not created: the person has no board of their own yet, so there is none to file ${input.note} on. Ask them on the note what they want to do with it: otea ask ${input.note} "<question>" --option "<a>" --option "<b>" --recommend <n>. It waits for their answer, and nothing in it is lost.`,
    );
  const drafts = waitingDrafts(ctx);
  const waits = drafts.join(', ');
  throw new OteaError(
    'invalid_transition',
    drafts.length > 0
      ? `Not created: the person has no published board yet, and ${waits} waits for them to publish. Tell them so in one line, keep this request, and create it there as its first item once they have (the wait says so: landed), and tell them.`
      : `Not created: this project has no board of the person's own, and ${requests} is not where their work goes. First agree with them how they want to work here: read the project, say what you understood, ask one question at a time, and propose a board: otea board draft --new "<name>" --why "<what it is for, and the request they just made>" --template <key> (for something quick, a small board: one step an agent does and they approve). Tell them in one line that you keep this request as the first item of the board you agree, and create it there once they publish it (the wait says so: landed), and tell them. If they want no board at all, do it without Otea; the assistant, who never does the work, gives them the words for another agent's session.`,
  );
}

// The last thing a text says is a question of its own: not a quoted one, nor an address that ends so.
const asks = (text: unknown): boolean =>
  typeof text === 'string' && !/:\/\/\S*$/.test(text.trimEnd()) && /\?[\s)*_]*$/u.test(text);

// A question left in what is handed off waits for nobody: the person reads a finished step to
// approve, with no options to tap, and Your turn counts a review. It is asked on the item instead.
// Read in the note and in the field that tells what was done (`did` in every template), never in a
// text that is the work itself: an article may end with a question.
export function assertAsksNothing(
  def: BoardDefinition,
  step: Step | undefined,
  input: {
    id: string;
    fields: Readonly<Record<string, unknown>>;
    note: string | undefined;
  },
): void {
  const told = (step?.hand ?? []).flatMap(({ ref }) => {
    const part = partOf(def, ref);
    return part?.key === 'did' && asks(input.fields[ref]) ? [`"${part.name}"`] : [];
  });
  const where = [...told, ...(asks(input.note) ? ['the note'] : [])];
  if (where.length === 0) return;
  throw new OteaError(
    'invalid_transition',
    `Not handed off ${input.id}: ${where.join(' and ')} ends with a question, which the person would read as finished work, with nothing to answer it on. Ask it: otea ask ${input.id} "<question>" --option "<a>" --option "<b>" --recommend <n>; their answer wakes your wait. If it asks them nothing, say it as a statement and hand it off again.`,
  );
}
