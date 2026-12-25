// What the items already say, handed with a message of the person's to the program Otea holds, so it
// runs no command to learn it: how each board stands when they ask how things go, and the items that
// may already do what they ask. From the same readings the desk uses (listItems, isStuck).

import { type Item, listItems } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import type { Project } from '../app/project.ts';
import { stateName } from '../core/board/reading.ts';
import type { PendingDone } from '../core/pending.ts';
import { searchWords, wordsHeld } from '../core/search-words.ts';
import { isStuck } from '../core/waiting.ts';

const STANDS_CHARS = 1500;
const TITLE_CHARS = 90;
const DONE_AT_MOST = 6;
const ALREADY_AT_MOST = 3;

const named = ({ id, title }: { id: string; title: string }) =>
  `${id} «${title.length <= TITLE_CHARS ? title : `${title.slice(0, TITLE_CHARS - 1)}…`}»`;

const stepOf = (project: Project, { collection, state }: Item) => {
  const board = liveBoardOf(project, collection);
  return board === undefined ? state : stateName(board.def, state);
};

// Who is on it, or that nobody is though one was.
function on(item: Item, now: number): string {
  if (item.lease) return `worked by ${item.lease.holder}`;
  if (isStuck(item, now)) return `stuck: no news from ${item.expiredLease.holder}`;
  if (item.waitingOn) return 'waits on someone else';
  if (item.turn === 'human') return 'waits for me';
  return 'no agent on it';
}

export function howItStands(project: Project, done: readonly PendingDone[]): string[] {
  const now = Date.now();
  const open = listItems(project, {}).filter((item) => item.closes === undefined);
  const lines = ['How it stands now:'];
  for (const board of [...new Set(open.map(({ collection }) => collection))].sort()) {
    const items = open.filter(({ collection }) => collection === board);
    const steps = new Map<string, number>();
    for (const item of items) {
      const step = stepOf(project, item);
      steps.set(step, (steps.get(step) ?? 0) + 1);
    }
    const counts = [...steps].map(([step, count]) => `${step} ${count}`).join(', ');
    lines.push(`${board}: ${items.length} open (${counts})`);
    for (const item of items)
      lines.push(`  ${named(item)}: ${stepOf(project, item)}, ${on(item, now)}`);
  }
  if (open.length === 0) lines.push('Nothing is open.');
  const ended = done.slice(0, DONE_AT_MOST).map(named).join(', ');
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

// The items, open or done, that hold two or more of the telling words of a message.
export function mayAlreadyDo(project: Project, text: string, listed: readonly string[]): string[] {
  const searched = searchWords(text);
  const held = listItems(project, {}).flatMap((item) => {
    if (item.closes !== undefined && item.closes !== 'done') return [];
    if (listed.includes(item.id)) return [];
    const fields = Object.values(item.fields).filter((value) => typeof value === 'string');
    const score = wordsHeld([item.title, ...fields].join('\n'), searched);
    return score < 2 || wordsHeld(item.title, searched) === 0 ? [] : [{ item, score }];
  });
  return held
    .sort((a, b) => b.score - a.score)
    .slice(0, ALREADY_AT_MOST)
    .map(({ item }) => `May already do what I ask: ${named(item)} (${stepOf(project, item)})`);
}
