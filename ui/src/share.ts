// A new read with what did not change kept as it was: every part of `next` that says what the same
// part of `was` said is that very object, so what draws it can tell it has nothing to draw again.
// A read that says nothing new is `was` itself. Plain data only, as an answer of the server's is.
export function share<T>(was: unknown, next: T): T {
  if (Object.is(was, next)) return next;
  if (Array.isArray(next)) return Array.isArray(was) ? (shareList(was, next) as T) : next;
  if (!isPlain(next) || !isPlain(was)) return next;
  const keys = Object.keys(next);
  const out: Record<string, unknown> = {};
  let same = keys.length === Object.keys(was).length;
  for (const key of keys) {
    out[key] = share(was[key], next[key]);
    same &&= key in was && Object.is(out[key], was[key]);
  }
  return (same ? was : out) as T;
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

const idOf = (value: unknown): unknown =>
  typeof value === 'object' && value !== null ? (value as { id?: unknown }).id : undefined;

// Matched by `id` where the parts have one (a list that moved on or took one in keeps the rest), by
// their place otherwise.
function shareList(was: readonly unknown[], next: readonly unknown[]): readonly unknown[] {
  let byId: Map<unknown, unknown> | undefined;
  let same = was.length === next.length;
  const out = next.map((value, at) => {
    const id = idOf(value);
    let before = was[at];
    if (id !== undefined && idOf(before) !== id) {
      byId ??= new Map(was.map((each) => [idOf(each), each]));
      before = byId.get(id);
    }
    const kept = share(before, value);
    same &&= Object.is(kept, was[at]);
    return kept;
  });
  return same ? was : out;
}
