import type { FeedEvent } from '../../activity.ts';
import { mainPath } from '../../derive/path.ts';
import type { Item, State, TypeView } from '../../types.ts';

// What happened today, read from the feed (the dek and the agents column's colophon): what agents
// handed you, what you approved, what you sent back with notes.

export type TodayContext = {
  now: number;
  items: readonly Item[];
  types: (item: Item) => TypeView | undefined;
};

export type Today = { handed: number; approved: number; sent: number };

export function dayStart(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// The start of the day before `day`: by the calendar, so a day of 23 or 25 hours is one day.
export function dayBefore(day: number): number {
  const d = new Date(day);
  d.setDate(d.getDate() - 1);
  return d.getTime();
}

// The state an event moved an item into, from its type.
export function stateLookup(ctx: Pick<TodayContext, 'items' | 'types'>) {
  const byId = new Map(ctx.items.map((it) => [it.id, it]));
  return (itemId: string, state: string): State | undefined => {
    const it = byId.get(itemId);
    return it ? ctx.types(it)?.states.find((s) => s.name === state) : undefined;
  };
}

const reasonOf = (e: FeedEvent) =>
  typeof e.data.reason === 'string' && e.data.reason.trim() !== '' ? e.data.reason : '';

export type Recap = Today & { day: 'today' | 'yesterday' };

// The day the recap tells: today, or yesterday while nothing happened today. At four minutes past
// midnight «today you approved 0» was read as an error by someone who had approved just before it.
export function recapOf(feed: readonly FeedEvent[], ctx: TodayContext): Recap {
  const today = todayCounts(feed, ctx);
  const none = ({ handed, approved, sent }: Today) => handed + approved + sent === 0;
  if (!none(today)) return { ...today, day: 'today' };
  const start = dayStart(ctx.now);
  const before = todayCounts(feed, ctx, { from: dayBefore(start), to: start });
  return none(before) ? { ...today, day: 'today' } : { ...before, day: 'yesterday' };
}

export function todayCounts(
  feed: readonly FeedEvent[],
  ctx: TodayContext,
  { from, to: end }: { from: number; to: number } = {
    from: dayStart(ctx.now),
    to: Number.POSITIVE_INFINITY,
  },
): Today {
  const stateOf = stateLookup(ctx);
  const byId = new Map(ctx.items.map((it) => [it.id, it]));
  const paths = new Map<TypeView, string[]>();
  const pathOf = (itemId: string) => {
    const it = byId.get(itemId);
    const type = it ? ctx.types(it) : undefined;
    if (!type) return [];
    if (!paths.has(type)) paths.set(type, mainPath(type));
    return paths.get(type) ?? [];
  };
  // A move of yours to an agent's step is a send-back when it goes back along the main path, words
  // or not (a send-back with review comments only has no reason; an approval may carry a note).
  // Off the main path, the reason the move asks for still tells.
  const sentBack = (e: FeedEvent) => {
    const path = pathOf(e.itemId);
    const from = path.indexOf(String(e.data.from));
    const to = path.indexOf(String(e.data.to));
    return from >= 0 && to >= 0 ? to <= from : !!reasonOf(e);
  };
  // Who put each item on the step it stands on, read in the order things happened: an approval is
  // of what an agent handed you. An item you created or moved there yourself (Marcar hecho on your
  // own step) is work you did. Unknown (the feed is a window) counts as handed.
  const enteredBy = new Map<string, 'agent' | 'you'>();
  const chronological = [...feed].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id - b.id,
  );
  const out: Today = { handed: 0, approved: 0, sent: 0 };
  const handedItems = new Set<string>();
  // The three figures count the same thing, items: «handed over 6, approved 8» had rounds in one and
  // items in the other (D-5688b2, D-8be63e). An item sent back and approved later is in both.
  const approvedItems = new Set<string>();
  const sentItems = new Set<string>();
  for (const e of chronological) {
    const doneByAgent = e.actor.kind === 'agent' && typeof e.data.via !== 'string';
    // An agent that files an item straight onto a step of yours (the assistant's bug put on Triage)
    // handed over no work: that step is yours to do, as one you made there, and no approval.
    if (e.type === 'created') {
      const onYours = stateOf(e.itemId, String(e.data.state))?.turn === 'human';
      enteredBy.set(e.itemId, doneByAgent && !onYours ? 'agent' : 'you');
    }
    if (e.type !== 'transitioned') continue;
    // Otea reading an item onto its board is nobody's approval or send-back, and it changes
    // nobody's hand on the item: it is not recorded either.
    if (e.data.reason === 'migrate') continue;
    // Nor is publishing a board: the items it moves to their new steps, and the Pedido it closes.
    if (e.data.reason === 'publish' || typeof e.data.published_board === 'string') continue;
    // Nor any other move of Otea's own: landing what you approved, or giving it back to its agent.
    if (e.actor.kind === 'otea') continue;
    // A relayed move is your word carried by an agent, on work that agent did.
    const mine = enteredBy.get(e.itemId) === 'you' && typeof e.data.via !== 'string';
    enteredBy.set(e.itemId, doneByAgent ? 'agent' : 'you');
    const at = Date.parse(e.at);
    if (at < from || at >= end) continue;
    const to = stateOf(e.itemId, String(e.data.to));
    if (!to) continue;
    // A relayed move is an agent's word that the person said it (P1-F2): Otea cannot check it, so
    // it is neither an approval nor a send-back of yours, and the item reads as relayed.
    const relayed = typeof e.data.via === 'string';
    if (e.actor.kind === 'agent' && !relayed) {
      // An item is handed over once, however many rounds it took today (D-2663f1): the figure is
      // one the lists can be matched to.
      if (to.turn === 'human') handedItems.add(e.itemId);
      continue;
    }
    if (relayed) continue;
    if (to.closes === 'discarded') continue;
    if (to.turn === 'agent' && sentBack(e)) sentItems.add(e.itemId);
    else if (!mine) approvedItems.add(e.itemId);
  }
  out.handed = handedItems.size;
  out.approved = approvedItems.size;
  out.sent = sentItems.size;
  return out;
}
