import { viewportOf } from '../../evidence.ts';
import type { Evidence } from '../../types.ts';
import { fileViewOf } from '../evidence/file-view.ts';
import { caseWords, type Pair, pairFiles } from '../viewer/pairing.ts';

// What a hand-in is, for the review: every file the round delivered as an item to look at, of the
// kind it is, set against the file it replaced in the round before. Pure; the review draws it and
// keeps what the person did (seen, ok, needs change, notes) beside it, never in it.

export type Kind = 'picture' | 'code' | 'prose' | 'diagram' | 'video' | 'pdf' | 'data' | 'other';

// The order the rail lists them in: what is judged by eye first, then what is read.
export const KIND_ORDER: readonly Kind[] = [
  'picture',
  'code',
  'prose',
  'diagram',
  'data',
  'video',
  'pdf',
  'other',
];

export function kindOf(file: Pick<Evidence, 'kind' | 'filename' | 'contentType'>): Kind {
  const name = file.filename.toLowerCase();
  if (file.kind === 'video') return 'video';
  if (file.kind === 'diagram') return 'diagram';
  if (file.kind === 'image') {
    if (/\.gif$/.test(name) || file.contentType === 'image/gif') return 'video';
    if (/\.svg$/.test(name) || file.contentType === 'image/svg+xml') return 'diagram';
    return 'picture';
  }
  if (file.kind === 'diff') return 'code';
  if (file.kind === 'file') {
    const view = fileViewOf(file);
    if (view === 'markdown') return 'prose';
    if (view === 'json' || view === 'table') return 'data';
    if (view === 'pdf') return 'pdf';
    if (view === 'text') return 'code';
  }
  return 'other';
}

export type Change = 'new' | 'changed' | 'same';

export type ReviewItem = {
  key: string;
  kind: Kind;
  title: string;
  // The file of this round and the one it replaced.
  after: Evidence;
  before?: Evidence;
  change: Change;
  // The round of each.
  round: number;
  priorRound?: number;
  // For a picture: every capture of the case (one for each viewport, when the same page was shot at
  // several sizes), each with its counterpart; the first is the one the rail names.
  pairs?: Pair[];
};

export type HandIn = {
  round: number;
  prior?: number;
  items: ReviewItem[];
  // What is new or changed since the round before, in the rail's order; and what came back as it was.
  changed: ReviewItem[];
  folded: ReviewItem[];
};

const same = (a: Evidence | undefined, b: Evidence | undefined) =>
  !!a && !!b && a.sha256 !== '' && a.sha256 === b.sha256;

function changeOf(before: Evidence | undefined, after: Evidence): Change {
  if (!before) return 'new';
  return same(before, after) ? 'same' : 'changed';
}

const caseKey = (name: string) => [...caseWords(name)].sort().join(' ');

// A hand-in out of the files of an item and the round each was handed in. `round` is the one under
// review (the newest, unless the caller says); the round before it is the newest earlier one that
// holds files.
export function handInOf(
  files: readonly Evidence[],
  roundOf: ReadonlyMap<number, number>,
  round?: number,
): HandIn {
  const n = (e: Evidence) => roundOf.get(e.id) ?? 0;
  const rounds = [...new Set(files.map(n))].sort((a, b) => a - b);
  const now = round ?? rounds.at(-1) ?? 0;
  const prior = rounds.filter((r) => r < now).at(-1);
  const here = files.filter((e) => n(e) === now);
  const before = prior === undefined ? [] : files.filter((e) => n(e) === prior);
  const items: ReviewItem[] = [];
  for (const kind of KIND_ORDER) {
    const theseHere = here.filter((e) => kindOf(e) === kind);
    if (theseHere.length === 0) continue;
    const pairs = pairFiles(
      before.filter((e) => kindOf(e) === kind),
      theseHere,
      true,
      () => true,
    ).filter((p) => p.after);
    if (kind === 'picture') {
      // The captures of one case at several sizes are one thing to decide.
      const groups = new Map<string, Pair[]>();
      for (const p of pairs) {
        const name = p.after?.filename ?? '';
        const own = caseKey(name);
        const key = viewportOf(name) && own !== '' ? own : `#${p.after?.id}`;
        groups.set(key, [...(groups.get(key) ?? []), p]);
      }
      for (const [key, list] of groups) {
        const [first] = list;
        if (!first?.after) continue;
        const change = list.every((p) => changeOf(p.before, p.after as Evidence) === 'same')
          ? 'same'
          : list.some((p) => changeOf(p.before, p.after as Evidence) === 'changed')
            ? 'changed'
            : changeOf(first.before, first.after);
        items.push({
          key: `p${first.after.id}`,
          kind,
          title: list.length > 1 ? key || first.after.filename : first.after.filename,
          after: first.after,
          ...(first.before ? { before: first.before } : {}),
          change,
          round: now,
          ...(prior === undefined ? {} : { priorRound: prior }),
          pairs: list,
        });
      }
      continue;
    }
    for (const p of pairs) {
      if (!p.after) continue;
      items.push({
        key: `f${p.after.id}`,
        kind,
        title: p.after.filename,
        after: p.after,
        ...(p.before ? { before: p.before } : {}),
        change: changeOf(p.before, p.after),
        round: now,
        ...(prior === undefined ? {} : { priorRound: prior }),
      });
    }
  }
  // With no round before, everything is new and nothing folds.
  return {
    round: now,
    ...(prior === undefined ? {} : { prior }),
    items,
    changed: items.filter((i) => i.change !== 'same'),
    folded: items.filter((i) => i.change === 'same'),
  };
}

// What the person has done with an item.
export type Status = { seen: boolean; verdict: 'ok' | 'fix' | null };

export const NONE: Status = { seen: false, verdict: null };

// How many of the changes are left to look at (an item is done once it is judged, or seen and not
// flagged); what Aprobar waits for.
export function progressOf(
  hand: HandIn,
  status: ReadonlyMap<string, Status>,
): { left: number; total: number; flagged: number; ready: boolean } {
  const of = (i: ReviewItem) => status.get(i.key) ?? NONE;
  const total = hand.changed.length;
  const left = hand.changed.filter((i) => !of(i).seen && of(i).verdict === null).length;
  const flagged = hand.items.filter((i) => of(i).verdict === 'fix').length;
  return { left, total, flagged, ready: left === 0 && flagged === 0 };
}

// The item the walk goes to from `from`: the next (or previous) change not yet seen or judged, else
// the next one at all; null when there is none. `n` and `p` call it.
export function walk(
  hand: HandIn,
  status: ReadonlyMap<string, Status>,
  from: string | undefined,
  dir: 1 | -1,
  onlyLeft = true,
): ReviewItem | null {
  const list = hand.changed;
  if (list.length === 0) return null;
  const at = list.findIndex((i) => i.key === from);
  for (let step = 1; step <= list.length; step++) {
    const item = list[(((at + dir * step) % list.length) + list.length) % list.length];
    if (!item || item.key === from) continue;
    const s = status.get(item.key) ?? NONE;
    if (!onlyLeft || (!s.seen && s.verdict === null)) return item;
  }
  // All looked at: the plain next one.
  const next = list[(((at + dir) % list.length) + list.length) % list.length];
  return next && next.key !== from ? next : null;
}
