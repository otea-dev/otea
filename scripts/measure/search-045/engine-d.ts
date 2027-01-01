// D: A+ whose first search is the very one A makes («one»), then the several phrasings, all through
// the product's own search, 20 deep (PLAN.md, «Confirmation of the repaired design»). The queries
// arrive in that order.
import { AT_MOST, type Engine, fuse } from './data.ts';
import { searchDeep } from './engine-a.ts';

// How the lists are joined, settled on the spent and dev questions, and only that. Plain fusion lost
// 3 of 50 exact ones there, the direct list counted double 2, and 1, 2 or 3 of its results kept 2:
// 4 kept is the first join that loses at most 1.
export const D = {
  // The weight of the direct search's list in the fusion (only when none of its results is kept).
  weight: 1,
  // How many of the direct search's first results keep their places; the others fill the rest.
  keep: 4,
};

export function join<T>(lists: readonly (readonly T[])[]): T[] {
  const [direct = [], ...others] = lists;
  if (D.keep === 0) return fuse(lists, [D.weight, ...others.map(() => 1)]).slice(0, AT_MOST);
  const kept = direct.slice(0, D.keep);
  const rest = [...fuse(others), ...direct].filter((id) => !kept.includes(id));
  return [...kept, ...new Set(rest)].slice(0, AT_MOST);
}

export const engineD: Engine = async (corpus, queries) => {
  const each = queries.map((query) => searchDeep(corpus, query));
  return {
    turns: join(each.map(({ turns }) => turns)),
    items: join(each.map(({ items }) => items)),
  };
};
