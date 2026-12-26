import { lstatSync, realpathSync } from 'node:fs';
import path, { join } from 'node:path';
import { isClosed, positionOf } from '../core/board/engine.ts';
import { guardedBranch } from '../core/board/model.ts';
import { selectItems } from '../store/queries.ts';
import { liveBoardOf } from './next.ts';
import type { Project } from './project.ts';

// Which folder is an item's own copy: one judgement, read by the hand-in (which commits only there)
// and by the handover (which tells the files of no other folder).

// The same folder, as the system says it (a link, the case of a drive letter).
export function samePlace(a: string, b: string): boolean {
  const real = (folder: string) => {
    try {
      return realpathSync(folder);
    } catch {
      return path.resolve(folder);
    }
  };
  const [x, y] = [real(a), real(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

// Why `found` is not beyond doubt the item's own copy, or undefined when it is: the folder
// `<main>/.otea/worktrees/<id>` itself, with no link on the way (`.otea`, `worktrees` and the copy are
// real folders, and the copy's real path is where git says it is). A branch merely found checked out
// somewhere is not enough: the item's Branch is written by the agent.
export function notItsOwn(found: string, main: string, id: string): string | undefined {
  const home = join(main, '.otea', 'worktrees');
  const own = join(home, id);
  for (const folder of [join(main, '.otea'), home, own]) {
    try {
      if (lstatSync(folder).isSymbolicLink()) return `${folder} is a link`;
    } catch {
      return `${own} is not there`;
    }
  }
  return samePlace(found, own) ? undefined : `it is not ${own}`;
}

export type CopyJudgement =
  | { copy: string }
  | { not: 'none' }
  | { not: 'many'; found: string[] }
  | { not: 'bare' | 'main'; found: string }
  | { not: 'foreign'; found: string; why: string }
  | { not: 'named'; found: string; by: readonly string[] };

// The item's own copy among the folders that have its branch checked out (`found`): the only one,
// never the main checkout (the person's own folder), the item's beyond doubt (`notItsOwn`), and of
// a branch no other open item names (`namedBy`), whose work it could be.
export function judgeCopy(
  id: string,
  { main, found }: { main: string | undefined; found: readonly string[] },
  namedBy: readonly string[],
): CopyJudgement {
  const [only] = found;
  if (only === undefined) return { not: 'none' };
  if (found.length > 1) return { not: 'many', found: [...found] };
  if (main === undefined) return { not: 'bare', found: only };
  if (samePlace(only, main)) return { not: 'main', found: only };
  const why = notItsOwn(only, main, id);
  if (why !== undefined) return { not: 'foreign', found: only, why };
  if (namedBy.length > 0) return { not: 'named', found: only, by: namedBy };
  return { copy: only };
}

// The other open items of the project that name `branch` as their branch.
export function othersNaming(project: Project, id: string, branch: string): string[] {
  return otherBranches(project, id).flatMap((other) => (other.branch === branch ? [other.id] : []));
}

// The branch each other open item of the project names.
export function otherBranches(project: Project, id: string): { id: string; branch: string }[] {
  const boards = new Map<string, string | undefined>();
  const fieldOf = (collection: string): string | undefined => {
    if (!boards.has(collection)) {
      const board = liveBoardOf(project, collection);
      boards.set(collection, board && guardedBranch(board.def)?.id);
    }
    return boards.get(collection);
  };
  return selectItems(project.db, {}).flatMap((other) => {
    if (other.id === id || isClosed(positionOf(other.state))) return [];
    const field = fieldOf(other.collection);
    const named = field === undefined ? '' : String(other.fields[field] ?? '').trim();
    return named === '' ? [] : [{ id: other.id, branch: named }];
  });
}
