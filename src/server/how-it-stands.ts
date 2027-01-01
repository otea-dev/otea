// What the items already say, handed with a message of the person's to the program Otea holds, so it
// runs no command to learn it: how each board stands when they ask how things go, and the items that
// may already do what they ask. From the same readings the desk uses (listItems, isStuck).

import { startsAsked } from '../app/assistant.ts';
import type { Context } from '../app/context.ts';
import { type Clock, type Item, listItems, systemClock } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { doneOf } from '../app/pending.ts';
import { stateName } from '../core/board/reading.ts';
import type { Message } from '../core/conversation.ts';
import { searchWords, wordsHeld } from '../core/search-words.ts';
import { isStuck, waitsForPerson } from '../core/waiting.ts';
import { selectMessage } from '../store/conversation.ts';
import { selectEvents } from '../store/queries.ts';

const STANDS_CHARS = 1500;
const TITLE_CHARS = 90;
const DONE_AT_MOST = 6;
const ALREADY_AT_MOST = 3;
const ASKED_CHARS = 160;

const named = ({ id, title }: { id: string; title: string }) =>
  `${id} «${title.length <= TITLE_CHARS ? title : `${title.slice(0, TITLE_CHARS - 1)}…`}»`;

const stepOf = (ctx: Context, { collection, state }: Item) => {
  const board = liveBoardOf(ctx, collection);
  return board === undefined ? state : stateName(board.def, state);
};

// Whom it waits for and who is on it, by the judgements the desk reads: whether it is the person's
// (core/waiting.ts) and whether its holder has gone quiet (`item.quiet`).
// `asked`: when Otea asked the assistant to start an agent for it, if a moment ago. Otea cannot tell
// whether it did (it may have been told to wait), and the assistant can: the line says both.
export function whoIsOn(item: Item, now: number, asked?: string): string {
  if (isStuck(item, now)) return `stuck: no news from ${item.expiredLease.holder}`;
  if (waitsForPerson(item, now)) return 'waits for me';
  if (item.lease && item.quiet) {
    const minutes = Math.floor((now - Date.parse(item.quiet.since)) / 60_000);
    return `no sign from ${item.lease.holder} for ${minutes} min`;
  }
  if (item.lease) return `worked by ${item.lease.holder}`;
  if (item.waitingOn) return 'waits on someone else';
  if (item.setAside) return 'set aside for later';
  if (asked !== undefined) {
    const seconds = Math.max(0, Math.round((now - Date.parse(asked)) / 1000));
    return `you were asked to start an agent for it ${seconds} s ago: if you did, it is on its way (say so, not that it has none); if you did not, no agent is on it`;
  }
  return 'no agent on it';
}

export function howItStands(ctx: Context, clock: Clock = systemClock): string[] {
  const now = Date.parse(clock());
  const items = listItems(ctx, {}, clock);
  const done = doneOf(ctx, items, clock);
  const asked = startsAsked(ctx, clock);
  const open = items.filter((item) => item.closes === undefined);
  const lines = ['How it stands now:'];
  for (const board of [...new Set(open.map(({ collection }) => collection))].sort()) {
    const items = open.filter(({ collection }) => collection === board);
    const steps = new Map<string, number>();
    for (const item of items) {
      const step = stepOf(ctx, item);
      steps.set(step, (steps.get(step) ?? 0) + 1);
    }
    const counts = [...steps].map(([step, count]) => `${step} ${count}`).join(', ');
    lines.push(`${board}: ${items.length} open (${counts})`);
    for (const item of items)
      lines.push(
        `  ${named(item)}: ${stepOf(ctx, item)}, ${whoIsOn(item, now, asked.get(item.id))}`,
      );
  }
  if (open.length === 0) lines.push('Nothing is open.');
  // The latest ones, oldest first as `otea pending` lists them.
  const ended = done.slice(-DONE_AT_MOST).map(named).join(', ');
  const last = ended === '' ? [] : [`Done in the last 24 hours: ${done.length} (${ended})`];
  // Cut by whole lines, what was done last kept.
  let size = [...lines, ...last].join('\n').length;
  let cut = false;
  while (size > STANDS_CHARS && lines.length > 2) {
    size -= (lines.pop() as string).length + 1;
    cut = true;
  }
  return [...lines, ...(cut ? ['(Cut here: `otea list` has the rest.)'] : []), ...last];
}

// The message of the person's that asked for an item, when one did and the session has not had it.
function askedWith(ctx: Context, id: string, had: ReadonlySet<number>): Message | undefined {
  const made = selectEvents(ctx.db, id).find(({ type }) => type === 'created')?.data.fromMessage;
  if (typeof made !== 'number' || had.has(made)) return undefined;
  const message = selectMessage(ctx.db, made);
  return message?.author === 'person' ? message : undefined;
}

// The day as this computer's clock reads it, as `2026-03-02`.
const dayOf = (at: string) => new Date(at).toLocaleDateString('en-CA');

// Cut at either end, never in the middle of a character of two halves.
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
const startOf = (text: string) => {
  const line = plain(text);
  if (line.length <= ASKED_CHARS) return line;
  return `${line.slice(0, ASKED_CHARS - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
};
const endOf = (text: string) => {
  const line = plain(text);
  if (line.length <= ASKED_CHARS) return line;
  return `…${line.slice(1 - ASKED_CHARS).replace(/^[\uDC00-\uDFFF]/, '')}`;
};

// What the person said that made an item. The words of a tap are the option's, which the assistant
// wrote, or Otea's own: it is said as what they chose, with the question, never quoted as theirs.
function requestOf(ctx: Context, message: Message): string {
  const { choice, replyTo, text } = message;
  const sent = `[${message.id}] of ${dayOf(message.at)}`;
  if (choice === null || choice.mode === 'text') return `message ${sent}: «${startOf(text)}»`;
  const asked =
    choice.asked ?? (replyTo === null ? undefined : selectMessage(ctx.db, replyTo)?.text);
  const about = asked ? ` to «${endOf(asked)}»` : '';
  const said =
    choice.mode === 'option'
      ? `I chose «${startOf(text)}»`
      : choice.mode === 'delegated'
        ? 'I left it to you'
        : 'I put the question away';
  return `answer ${sent}${about}: ${said}`;
}

// Said once where a request is quoted: a state is where the work is, never what was last decided.
const STATE_IS_NO_DECISION =
  'An item says where work stands, not what I decided: a done one may have been changed since, and one not done yet still says what I asked. Go by my latest words.';

// The items, open or done, that hold two or more of the telling words of a message, each with the
// words and the day the person asked for it, which tell the older request from the later one.
// `had`: the messages the session was handed; `quoted` collects the ones these lines hand it.
export function mayAlreadyDo(
  ctx: Context,
  text: string,
  {
    listed,
    had,
    quoted,
  }: { listed: readonly string[]; had: ReadonlySet<number>; quoted: Set<number> },
): string[] {
  const searched = searchWords(text);
  const held = listItems(ctx, {}).flatMap((item) => {
    if (item.closes !== undefined && item.closes !== 'done') return [];
    if (listed.includes(item.id)) return [];
    const fields = Object.values(item.fields).filter((value) => typeof value === 'string');
    const score = wordsHeld([item.title, ...fields].join('\n'), searched);
    return score < 2 || wordsHeld(item.title, searched) === 0 ? [] : [{ item, score }];
  });
  let asked = false;
  const lines = held
    .sort((a, b) => b.score - a.score)
    .slice(0, ALREADY_AT_MOST)
    .map(({ item }) => {
      const line = `May already do what I ask: ${named(item)} (${stepOf(ctx, item)})`;
      const message = askedWith(ctx, item.id, had);
      if (message === undefined) return line;
      asked = true;
      quoted.add(message.id);
      return `${line}, made from my ${requestOf(ctx, message)}`;
    });
  return asked ? [...lines, STATE_IS_NO_DECISION] : lines;
}
