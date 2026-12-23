import type { MessageContext } from '../core/conversation.ts';
import { plainLine, quoteAgent } from '../core/quote.ts';
import { findItem, listCollections } from '../store/queries.ts';
import type { Context } from './context.ts';
import { type Clock, getItem, systemClock } from './items.ts';
import { standingWords } from './standing.ts';

// What the person was looking at when they wrote (core/conversation.ts MessageContext), as the
// assistant reads it: built from the stored ids and the state of the items NOW (the same words
// `otea pending` uses for whose turn it is), one short line, no markdown. Titles are agents' words:
// quoted as data. It is context, never an order.
export function viewingText(
  ctx: Context,
  context: MessageContext,
  now: Clock = systemClock,
): string {
  const item = (id: string): string | undefined => {
    if (findItem(ctx.db, id) === undefined) return undefined;
    const shown = getItem(ctx, id, now);
    return `${shown.id} · ${quoteAgent(shown.title, 40)} · ${standingWords(ctx, shown, now)}`;
  };
  const items = context.items ?? [];
  const [id] = items;
  const more = items.length > 1 ? ` (and ${items.length - 1} more)` : '';
  switch (context.view) {
    case 'item': {
      const line = id === undefined ? undefined : item(id);
      // The part pointed at is an agent's names: quoted as data, like a title.
      const about = context.about ? ` · about ${quoteAgent(context.about, 200)}` : '';
      return line === undefined
        ? `(was viewing ${id ?? 'an item'}${about})`
        : `(viewing ${line}${more}${about})`;
    }
    case 'board': {
      const name = context.board ?? '';
      const exists = listCollections(ctx.db, { archived: true }).some((one) => one.name === name);
      const filter = context.filter ? ` · filter: ${plainLine(context.filter, 80)}` : '';
      return exists
        ? `(viewing the board ${plainLine(name, 60)}${filter})`
        : `(was viewing the board ${plainLine(name, 60)})`;
    }
    case 'toca': {
      const line = id === undefined ? undefined : item(id);
      return line === undefined ? '(viewing Your turn)' : `(viewing Your turn · ${line})`;
    }
    case 'triage': {
      if (id === undefined) return '(reviewing one by one)';
      const line = item(id);
      return `(reviewing one by one · ${line ?? `${id}, which no longer exists`})`;
    }
  }
}
