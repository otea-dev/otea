import type { BoardDefinition } from '../core/board/model.ts';
import { partOf, type Step } from '../core/board/model.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { findDraft, listBoards } from '../store/boards.ts';
import { hasOwnBoards } from './boards.ts';
import { collectionNamed } from './collections.ts';
import type { Context } from './context.ts';

// How work starts in a project nobody has set up. «Every request goes on a board first» sent it to
// the only board there is, the built-in Requests: a task nobody agreed how to do, approved or sent
// back with nothing defined. So an agent's item is refused there until the person has a board of
// their own, and the agent agrees with them how they work first. Only an agent's, only on Requests,
// only then: the person adds what they like, and a board's draft makes its own Pedido
// (agent-draft.ts), never through here.
export function assertAgreedHowToWork(
  ctx: Context,
  input: { collection: string; actor: Actor },
): void {
  if (input.actor.kind !== 'agent' || hasOwnBoards(ctx)) return;
  const boards = listBoards(ctx.db);
  const requests = boards.find(({ builtin }) => builtin)?.collection;
  if (!requests || collectionNamed(ctx.db, input.collection) !== requests) return;
  const drafts = boards.flatMap(({ id }) => {
    const draft = findDraft(ctx.db, id);
    return draft?.requestItem
      ? [
          {
            name: (JSON.parse(draft.definition) as BoardDefinition).name,
            request: draft.requestItem,
          },
        ]
      : [];
  });
  const waits = drafts.map(({ name, request }) => `"${name}" (${request})`).join(', ');
  throw new OteaError(
    'invalid_transition',
    drafts.length > 0
      ? `Not created: the person has no published board yet, and ${waits} waits for them to publish. Tell them so, keep this request, and create it there as its first item once they have.`
      : `Not created: this project has no board of the person's own, and ${requests} is not where their work goes. First agree with them how they want to work here: read the project, say what you understood, ask one question at a time, and propose a board: otea board draft --new "<name>" --why "<what it is for, and the request they just made>" --template <key> (for something quick, a small board: one step an agent does and they approve). Keep this request, and create it there as its first item once they publish. If they want no board at all, do it without Otea; the assistant, who never does the work, gives them the words for another agent's session.`,
  );
}

// The last thing a text says is a question.
const asks = (text: unknown): boolean =>
  typeof text === 'string' && /\?[\s"'”’»)\]*_`.]*$/u.test(text);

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
