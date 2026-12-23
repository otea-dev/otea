import type { MessageContext } from '../conversation.ts';
import { t } from '../i18n/i18n.ts';
import { stateWord } from '../preset-words.ts';
import type { Route, ViewRoute } from '../selection.ts';
import type { Item, TypeView } from '../types.ts';

// What the person is looking at when they ask the assistant something: one small structured fact
// (the view, the item or the board, the filter), sent with the message and shown as a chip above the
// box. The chip and the payload are one fact: the chip's words are made from the payload and the
// project's data, never the other way round, so it never says what is not sent.

export type { MessageContext };

// The board's filters, as the person set them: a key and the values they keep.
export type BoardFilters = Readonly<Record<string, readonly string[]>>;

// The most the filter text carries: the payload's bound (src/core/conversation.ts).
export const FILTER_CHARS = 200;

// The view in sight as the payload says it, or null when nothing meaningful is in view (Hablar
// itself, settings, Studio, preferences…). An open item is the most specific thing in view; the
// board's filter counts only on a board.
export function contextOf(
  route: Route,
  filters?: BoardFilters,
  // The card on top of Review one by one, when that is the view.
  card?: string,
): MessageContext | null {
  if (route.view === 'hablar') return null;
  const listsItems =
    route.view === 'toca' ||
    route.view === 'atasco' ||
    route.view === 'board' ||
    route.view === 'triage';
  if (listsItems && route.item) return { view: 'item', items: [route.item] };
  switch (route.view) {
    case 'board': {
      const filter = filterText(filters);
      return { view: 'board', board: route.board, ...(filter ? { filter } : {}) };
    }
    case 'toca':
    case 'atasco':
      return { view: 'toca' };
    case 'triage':
      return card ? { view: 'triage', items: [card] } : { view: 'triage' };
    default:
      return null;
  }
}

// The filters as one line: `state: Review, Done · who: sol`, cut at the payload's bound.
export function filterText(filters: BoardFilters | undefined): string {
  const parts = Object.entries(filters ?? {})
    .filter(([, values]) => values.length > 0)
    .map(([key, values]) => `${key}: ${values.join(', ')}`);
  return parts.join(' · ').slice(0, FILTER_CHARS);
}

// The same context twice is the same chip: what the panel compares to tell «it moved» from «it is
// still the same page».
export function contextKey(context: MessageContext | null): string {
  return context ? JSON.stringify(context) : '';
}

export type ContextData = {
  items: readonly Item[];
  typeOf: (item: Item) => TypeView | undefined;
  // What waits for the person (the one number of Te toca).
  waiting: number;
};

// The chip's words and where a tap on it goes (the thread uses the same words and the same way).
export type ContextWords = { text: string; to: ViewRoute | { item: string } | null };

// The words that say a context. Made from the payload alone and the project's data: an item that is
// no longer there is still named by its id.
export function contextWords(
  context: MessageContext,
  data: ContextData,
  // `state: false` leaves out where the item stands now: a message in the thread says what the
  // person saw, not what is true at the moment of reading.
  options: { state?: boolean } = {},
): ContextWords {
  switch (context.view) {
    case 'item': {
      const id = context.items?.[0] ?? '';
      const item = data.items.find((each) => each.id === id);
      // The chip says all that is sent: the part of the item the words are about, too.
      const about = context.about ? ` · ${context.about}` : '';
      if (!item) return { text: `${id}${about}`, to: id ? { item: id } : null };
      if (options.state === false)
        return { text: `${item.id} · ${item.title}${about}`, to: { item: item.id } };
      const state = stateWord(data.typeOf(item), item.state);
      const turn =
        item.turn === 'human'
          ? t('turn.yours')
          : item.turn === 'agent' && item.lease
            ? t('turn.agent', { agent: item.lease.holder })
            : '';
      return {
        text: `${item.id} · ${item.title} (${turn ? `${state} · ${turn}` : state})${about}`,
        to: { item: item.id },
      };
    }
    case 'board': {
      const board = context.board ?? '';
      return {
        text: context.filter
          ? t('ctx.boardFilter', { board, filter: context.filter })
          : t('ctx.board', { board }),
        to: { view: 'board', board },
      };
    }
    case 'triage': {
      // The card on top, when the pass names it: the person says «this one» about it.
      const id = context.items?.[0];
      if (!id) return { text: t('toca.triage'), to: { view: 'triage' } };
      const card = data.items.find((each) => each.id === id);
      const text = card ? `${card.id} · ${card.title}` : id;
      return { text: `${t('toca.triage')} · ${text}`, to: { item: id } };
    }
    case 'toca':
      return {
        text: data.waiting > 0 ? t('ctx.toca', { count: data.waiting }) : t('nav.toca'),
        to: { view: 'toca' },
      };
  }
}
