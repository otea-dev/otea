import { isDeepStrictEqual } from 'node:util';

// The three-way merge of two JSON files that began as one (specs/2026-12-31-harness-accounts.md).
// `undefined` is «not there»: JSON has no such value.
//
// Objects are merged key by key at any depth. A list both sides changed is merged by element, so a
// permission rule or a hook added under one account is never lost to a change made under another:
// what either side added stays, what either side removed goes. Hook groups and keybinding blocks are
// matched by what names them (`matcher`, `context`, and among those of one name by their order) and
// merged inside; any other element is matched whole, so two edits of one element leave both.
//
// No partial object is ever written. A group or block removed on one side and changed on the other
// keeps its name, with what was added to it. Any other object removed against a change is a conflict,
// as two different values are: the side written last wins, whole. The permission rules are the
// exception: their lists are merged by element whatever either side removed.

export type Side = 'first' | 'clone';

type Obj = Record<string, unknown>;

const isObject = (value: unknown): value is Obj =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const own = (of: unknown, key: string): unknown =>
  isObject(of) && Object.hasOwn(of, key) ? of[key] : undefined;

export function merge(
  base: unknown,
  first: unknown,
  clone: unknown,
  wins: Side,
  conflicts: string[],
  at = '',
  // Inside a group, a block or the permissions: what one side added outlives a removal.
  within = false,
): unknown {
  if (isDeepStrictEqual(first, clone)) return first;
  if (isDeepStrictEqual(first, base)) return clone;
  if (isDeepStrictEqual(clone, base)) return first;
  const keeps = within || at === 'permissions' || at.startsWith('permissions.');
  // A side that removed a whole list, or a whole object of those above, removed what was in it, not
  // what the other added.
  const gone = (side: unknown, other: unknown) =>
    side === undefined &&
    base !== undefined &&
    (Array.isArray(other) || (keeps && isObject(other)));
  const a = gone(first, clone) ? (Array.isArray(clone) ? [] : {}) : first;
  const b = gone(clone, first) ? (Array.isArray(first) ? [] : {}) : clone;
  const emptied = a !== first || b !== clone;
  if (isObject(a) && isObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    const merged = Object.fromEntries(
      keys.flatMap((key) => {
        const value = merge(
          own(base, key),
          own(a, key),
          own(b, key),
          wins,
          conflicts,
          at === '' ? key : `${at}.${key}`,
          keeps,
        );
        return value === undefined ? [] : [[key, value]];
      }),
    );
    return emptied && Object.keys(merged).length === 0 ? undefined : merged;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const merged = mergeList(Array.isArray(base) ? base : [], a, b, wins, conflicts, at);
    return emptied && merged.length === 0 ? undefined : merged;
  }
  conflicts.push(at);
  return wins === 'first' ? first : clone;
}

// The kinds of element that have a name: a hook group, by its `matcher`, and a keybinding block, by
// its `context`. `holds`: what one is for, without which it is not one.
const KINDS = [
  {
    field: 'matcher',
    holds: 'hooks',
    name: (each: unknown) =>
      isObject(each) && Array.isArray(each.hooks) ? String(each.matcher ?? '') : undefined,
  },
  {
    field: 'context',
    holds: 'bindings',
    name: (each: unknown) =>
      isObject(each) && typeof each.context === 'string' && isObject(each.bindings)
        ? each.context
        : undefined,
  },
];

// The three lists as elements by an identity: the name, and which of that name it is. A side's element
// equal to one of the common copy is that one; the others of a name take the ones left, in order.
function identified(
  base: unknown[],
  sides: unknown[][],
  name: (each: unknown) => string | undefined,
): Map<string, unknown>[] | undefined {
  if ([base, ...sides].some((list) => list.some((each) => name(each) === undefined)))
    return undefined;
  const seen = new Map<string, number>();
  const nextOf = (counts: Map<string, number>, of: string) => {
    const n = counts.get(of) ?? 0;
    counts.set(of, n + 1);
    return `${of}\0${n}`;
  };
  const common = new Map(base.map((each) => [nextOf(seen, name(each) as string), each]));
  return [
    common,
    ...sides.map((list) => {
      const free = new Map(common);
      const ids: (string | undefined)[] = list.map((each) => {
        for (const [id, was] of free)
          if (isDeepStrictEqual(was, each)) {
            free.delete(id);
            return id;
          }
        return undefined;
      });
      const extra = new Map(seen);
      return new Map(
        list.map((each, at) => {
          let id = ids[at];
          if (id === undefined) {
            const of = name(each) as string;
            id = [...free.keys()].find((key) => key.startsWith(`${of}\0`));
            if (id === undefined) id = nextOf(extra, of);
            else free.delete(id);
          }
          return [id, each] as const;
        }),
      );
    }),
  ];
}

function mergeList(
  base: unknown[],
  first: unknown[],
  clone: unknown[],
  wins: Side,
  conflicts: string[],
  at: string,
): unknown[] {
  for (const kind of KINDS) {
    const named = identified(base, [first, clone], kind.name);
    if (!named) continue;
    const [b, f, c] = named as [Map<string, unknown>, Map<string, unknown>, Map<string, unknown>];
    const order = wins === 'first' ? [f, c] : [c, f];
    const ids = [...new Set(order.flatMap((each) => [...each.keys()]))];
    return ids.flatMap((id) => {
      const sides = [b.get(id), f.get(id), c.get(id)] as const;
      const label = `${at}[${id.slice(0, id.indexOf('\0'))}]`;
      const value = merge(...sides, wins, conflicts, label, true);
      // One side took it away and the other changed it: what was added is left, under its name.
      const half = sides[0] !== undefined && (sides[1] === undefined || sides[2] === undefined);
      if (!half || !isObject(value)) return value === undefined ? [] : [value];
      if (!(kind.holds in value)) return [];
      const named = (sides[1] ?? sides[2]) as Obj;
      return kind.field in named ? [{ [kind.field]: named[kind.field], ...value }] : [value];
    });
  }
  const count = (list: unknown[], of: unknown) =>
    list.filter((each) => isDeepStrictEqual(each, of)).length;
  // How many of it the result holds: what the side that changed it says.
  const wanted = (of: unknown): number => {
    const [b, f, c] = [count(base, of), count(first, of), count(clone, of)];
    if (f === c || c === b) return f;
    return f === b ? c : Math.max(f, c);
  };
  const [ahead, behind] = wins === 'first' ? [first, clone] : [clone, first];
  const result: unknown[] = [];
  for (const each of [...ahead, ...behind])
    if (count(result, each) < wanted(each)) result.push(each);
  return result;
}

// The merge of two files, either of which may not be there. The clone's taken away whole takes
// nothing from the first. The first's taken away, when there was a common copy, is a change like any
// other: its keys are removed, and what the clone changed stays. With no common copy nothing was
// taken away.
export function mergeFiles(
  base: unknown,
  first: unknown,
  clone: unknown,
  wins: Side,
  conflicts: string[],
): unknown {
  if (clone === undefined) return first;
  if (first === undefined) {
    if (base === undefined) return clone;
    if (isDeepStrictEqual(clone, base)) return undefined;
    const merged = merge(base, {}, clone, 'clone', conflicts) as Obj;
    return Object.keys(merged).length === 0 ? undefined : merged;
  }
  return merge(base, first, clone, wins, conflicts);
}
