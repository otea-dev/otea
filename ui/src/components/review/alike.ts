// Whether two captures were taken the same way, so that outlining what differs says something true.
// «Not taken alike» is said of a width, which is a fact of the two files; with one width, only what
// is known is said: almost everything differs, and they may have been taken differently.

export type Alike = { why: 'width'; before: number; after: number } | { why: 'most' };

// Why nothing is outlined between the two, or undefined when they may be compared. `before` and
// `after` are the widths of the files in their own pixels; `most`: what the comparison found
// (places.ts), undefined while it is not worked out.
export function alikeOf(before: number, after: number, most?: boolean): Alike | undefined {
  if (before !== after) return { why: 'width', before, after };
  return most ? { why: 'most' } : undefined;
}
