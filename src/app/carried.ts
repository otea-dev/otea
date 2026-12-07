import { isClosed, positionOf } from '../core/board/engine.ts';
import { guardedBranch } from '../core/board/model.ts';
import { selectItems } from '../store/queries.ts';
import type { Context } from './context.ts';
import { liveBoards } from './next.ts';
import { lastHandoff } from './tips.ts';

// Commits an item's branch holds that are neither on the base nor its own work: a branch of
// someone else that its agent merged in (a colleague's, another item's). The diff the person reads
// shows their changes, not whose they are, and approving the item puts them in the base too. Worked
// out at the handoff from the branches this checkout can see (src/cli/carried-git.ts): a commit
// that came any other way (a cherry-pick, a deleted branch) is not listed, and nothing here says
// there are none. A merge of the base alone lists nothing.

// `branch`: the other branch; `count`: its commits that are not on the base (merges aside);
// `authors`: who made them, as git names them; `item`: the item whose branch it is, when one is.
export type Carried = {
  branch: string;
  count: number;
  authors: string[];
  item?: { id: string; title: string };
};

// How many authors a line names before it says how many more.
const AUTHORS_SHOWN = 3;

export function isCarried(value: unknown): value is Carried[] {
  return (
    Array.isArray(value) &&
    value.every((entry) => {
      if (entry === null || typeof entry !== 'object') return false;
      const { branch, count, authors } = entry as Record<string, unknown>;
      return (
        typeof branch === 'string' &&
        typeof count === 'number' &&
        Array.isArray(authors) &&
        authors.every((author) => typeof author === 'string')
      );
    })
  );
}

// The open item that works on `branch`, other than `except`: the work the branch holds is its own.
export function carriedOwner(ctx: Context, branch: string, except: string): Carried['item'] {
  for (const board of liveBoards(ctx)) {
    const part = guardedBranch(board.def);
    if (!part) continue;
    for (const other of selectItems(ctx.db, { collection: board.collection })) {
      if (other.id === except || other.fields[part.id] !== branch) continue;
      if (isClosed(positionOf(other.state))) continue;
      return { id: other.id, title: other.title };
    }
  }
  return undefined;
}

// What the item's last handoff recorded, each with the item that owns the branch now.
export function carriedOf(ctx: Context, id: string): Carried[] {
  const recorded = lastHandoff(ctx, id)?.data.carried;
  if (!isCarried(recorded)) return [];
  return recorded.map((entry) => {
    const owner = carriedOwner(ctx, entry.branch, id);
    return owner ? { ...entry, item: owner } : entry;
  });
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

// Who, as one phrase: up to three names, then how many more.
function authorsText(authors: readonly string[]): string {
  const names = authors.slice(0, AUTHORS_SHOWN).join(', ');
  const more = authors.length - AUTHORS_SHOWN;
  return more > 0 ? `${names} and ${more} more` : names;
}

// One entry, as a line for the command line and for agents.
export function carriedText(id: string, carried: Carried): string {
  const owner = carried.item ? `, the branch of ${carried.item.id} (${carried.item.title})` : '';
  const who = carried.authors.length > 0 ? ` by ${authorsText(carried.authors)}` : '';
  return `${id} carries ${plural(carried.count, 'commit', 'commits')}${who} from ${carried.branch}${owner}: not on the base yet and not ${id}'s own work, so approving ${id} puts them in the base too. Otea lists only the branches this checkout can see: commits that came another way are not listed.`;
}
