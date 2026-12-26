import type { ItemNote } from '../../../../src/core/board/notes.ts';
import {
  type HandInItem,
  markKey,
  progressOf,
  repeatsOf,
  type Verdict,
} from '../../../../src/core/hand-in.ts';
import { caseWords } from '../../../../src/core/pairing.ts';
import type { HandInView } from '../../api.ts';
import { pairIn, viewportOf } from '../../evidence.ts';
import type { Evidence } from '../../types.ts';
import { fileViewOf } from '../evidence/file-view.ts';
import { noteFrom, type ReviewNote, type Rounds } from './notes.ts';

// What the review looks at, out of the hand-in the server reads (GET /api/items/:id/hand-in: its
// files, what each answers from the round before, what changed and what the person judged) and the
// files the page holds. Pure: the server says what is paired and changed, this only says how it is
// laid out to be looked at.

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

// A file of the round an item stands for, and whether the person is asked to look at it. `repeat`:
// another file of the list says the same bytes first, and carries their «not seen» dot.
export type ItemFile = { id: number; sha256: string; changed: boolean; repeat?: true };

// A capture and the one it answers, when one item holds several (the same page at several sizes).
export type PicturePair = { before?: Evidence; after?: Evidence };

export type ReviewItem = {
  key: string;
  kind: Kind;
  title: string;
  // The file of this round and the one it is compared with.
  after: Evidence;
  before?: Evidence;
  // There was an earlier version and its contents were freed: nothing to compare with.
  beforeFreed?: true;
  // The same, where what is stored for it is no longer the file handed in.
  beforeChanged?: true;
  change: Change;
  // The round of each; no `priorRound` when `before` is of the same round (its before picture).
  round: number;
  priorRound?: number;
  pairs?: PicturePair[];
  // The files of the round it stands for (none for a file that is not of the round).
  files: ItemFile[];
  // Every one of them is a repeat: the name of the file it is equal to.
  sameAs?: string;
  // Not of the round (an earlier one's, another step's, the person's): said to be neither new nor
  // changed. `also`: other copies of this item's files, the same bytes, listed nowhere else.
  outside?: true;
  also?: number[];
};

// The round a reader names a file by: the item's, and for a file not of the round its own, or none
// when it was handed in no round (or it is not known). One reading for every view, desk and phone.
export function fileRound(
  item: Pick<ReviewItem, 'after' | 'round' | 'outside'>,
  roundOf: ReadonlyMap<number, number> | undefined,
): number | undefined {
  return (item.outside ? roundOf?.get(item.after.id) : item.round) || undefined;
}

// The files that are not of the round, apart by whose they are: the ones the person attached that
// stand in no part (the item page's «Your attachments») and the rest.
export function othersOf(review: Pick<Review, 'others'>): {
  yours: ReviewItem[];
  others: ReviewItem[];
} {
  const own = ({ after }: ReviewItem) => after.actor.kind === 'human' && after.module === null;
  return {
    yours: review.others.filter(own),
    others: review.others.filter((item) => !own(item)),
  };
}

// The earlier versions drawn beside this round's files, each with the item that draws it: no row of
// their own opens them, and they are of the item's other files, counted with them on the computer
// and on the phone.
export function besideOf(
  review: Pick<Review, 'changed' | 'folded' | 'others'>,
): { file: Evidence; item: ReviewItem }[] {
  const ofRound = [...review.changed, ...review.folded];
  const listed = new Set([
    ...ofRound.flatMap((i) => i.files.map((f) => f.id)),
    ...review.others.map((i) => i.after.id),
  ]);
  return [
    ...new Map(
      ofRound.flatMap((item) =>
        [item.before, ...(item.pairs ?? []).map((p) => p.before)].flatMap((file) =>
          file && !listed.has(file.id) ? [[file.id, { file, item }] as const] : [],
        ),
      ),
    ).values(),
  ];
}

// What a file with no earlier version to draw beside it says of that.
export const earlierKey = (item: Pick<ReviewItem, 'beforeFreed' | 'beforeChanged' | 'outside'>) => {
  if (item.beforeChanged) return 'earlier.changed';
  if (item.beforeFreed) return 'earlier.freed';
  return item.outside ? 'state.outside' : 'state.new';
};

export type Review = {
  // The round read and the one before it; `loaded` false while the server's reading is not there,
  // when nothing is said about what changed.
  round: number;
  prior?: number;
  loaded: boolean;
  items: ReviewItem[];
  // What is new or changed since the round before, in the rail's order; what came back as it was;
  // and the item's other files (an earlier step's, the ones the person attached), never counted.
  changed: ReviewItem[];
  folded: ReviewItem[];
  others: ReviewItem[];
};

const caseKey = (name: string) => [...caseWords(name)].sort().join(' ');

function changeOfList(list: readonly Change[]): Change {
  if (list.every((c) => c === 'same')) return 'same';
  return list.includes('changed') ? 'changed' : (list[0] ?? 'new');
}

type Entry = { hand: HandInItem; after: Evidence; before?: Evidence };

const plain = (file: Evidence, round: number): ReviewItem => ({
  key: `f${file.id}`,
  kind: kindOf(file),
  title: file.filename,
  after: file,
  change: 'new',
  round,
  files: [],
});

export function reviewOf(
  hand: HandInView | undefined,
  evidence: readonly Evidence[],
  // The file the review was asked to open on: always one of the items, never another in its place.
  wanted?: number,
): Review {
  if (!hand) {
    const items = evidence.map((file) => plain(file, 0));
    return { round: 0, loaded: false, items, changed: items, folded: [], others: [] };
  }
  const byId = new Map(evidence.map((e) => [e.id, e] as const));
  let entries: Entry[] = hand.items.flatMap((h): Entry[] => {
    const after = byId.get(h.evidence);
    if (!after) return [];
    const before = h.counterpart ? byId.get(h.counterpart.evidence) : undefined;
    return [{ hand: h, after, ...(before ? { before } : {}) }];
  });
  // A capture handed with its before picture in this same round, with nothing of an earlier round to
  // set it against: the two are one thing to look at, matched as every before and after of the desk
  // are (evidence.ts).
  const lone = entries.filter((e) => kindOf(e.after) === 'picture' && !e.before && !e.hand.blind);
  const within = new Map<number, Entry>();
  const taken = new Set<number>();
  for (const e of lone) {
    if (e.after.role !== 'after') continue;
    const free = lone.map((x) => x.after).filter((x) => !taken.has(x.id));
    const found = pairIn(free, e.after)?.before;
    const was = found && lone.find((x) => x.after.id === found.id);
    if (!was) continue;
    taken.add(was.after.id);
    within.set(e.after.id, was);
  }
  entries = entries.filter((e) => !taken.has(e.after.id));

  const fileOf = (h: HandInItem): ItemFile => ({
    id: h.evidence,
    sha256: h.sha256,
    changed: h.changed,
  });
  const prior = hand.earlier;
  const items: ReviewItem[] = [];
  for (const kind of KIND_ORDER) {
    const here = entries.filter((e) => kindOf(e.after) === kind);
    // The captures of one case at several sizes are one thing to decide.
    const groups = new Map<string, Entry[]>();
    for (const e of here) {
      const own = caseKey(e.after.filename);
      const key =
        kind === 'picture' && viewportOf(e.after.filename) && own !== '' && !e.hand.blind
          ? `p:${own}`
          : `f${e.after.id}`;
      groups.set(key, [...(groups.get(key) ?? []), e]);
    }
    for (const [key, list] of groups) {
      const [first] = list;
      if (!first) continue;
      const sides = list.map((e) => within.get(e.after.id));
      const before = first.before ?? sides[0]?.after;
      const changes = list.map((e) => (e.hand.change === 'blind' ? 'new' : e.hand.change));
      items.push({
        key: list.length > 1 ? `p${first.after.id}` : `f${first.after.id}`,
        kind,
        title: list.length > 1 ? key.slice(2) : first.after.filename,
        after: first.after,
        ...(before ? { before } : {}),
        change: changeOfList(changes),
        round: hand.round,
        ...(prior !== undefined && first.before ? { priorRound: prior } : {}),
        ...(kind === 'picture'
          ? {
              pairs: list.map((e, i) => {
                const was = e.before ?? sides[i]?.after;
                return { ...(was ? { before: was } : {}), after: e.after };
              }),
            }
          : {}),
        files: list.flatMap((e, i) => {
          const side = sides[i];
          return side ? [fileOf(side.hand), fileOf(e.hand)] : [fileOf(e.hand)];
        }),
      });
    }
  }
  const told = toldOnce(items, hand.items);
  // Every other file of the item stays within reach: what no item of the round shows, and the file
  // the review was asked to open on when it is only shown as something's earlier version.
  const shown = new Set(
    told.flatMap((i) => [
      ...i.files.map((f) => f.id),
      ...(i.before ? [i.before.id] : []),
      ...(i.pairs ?? []).flatMap((p) => (p.before ? [p.before.id] : [])),
    ]),
  );
  const own = new Set(told.flatMap((i) => i.files.map((f) => f.id)));
  // One file, one round: a copy whose bytes a card of this round holds is that card.
  const also = new Map<string, number[]>();
  for (const e of evidence) {
    if (own.has(e.id) || !e.sha256) continue;
    const item = told.find((i) => i.files.some((f) => f.sha256 === e.sha256));
    if (item) also.set(item.key, [...(also.get(item.key) ?? []), e.id]);
  }
  const copies = new Set([...also.values()].flat());
  const cards = told.map((i): ReviewItem => {
    const ids = also.get(i.key);
    return ids ? { ...i, also: ids } : i;
  });
  // Of the other files too, the same bytes are one card, as the item's page counts them.
  const once = new Map<string, ReviewItem>();
  const others: ReviewItem[] = [];
  for (const e of evidence) {
    if (copies.has(e.id) || (shown.has(e.id) && !(e.id === wanted && !own.has(e.id)))) continue;
    const kept = e.sha256 ? once.get(e.sha256) : undefined;
    if (kept) {
      kept.also = [...(kept.also ?? []), e.id];
      continue;
    }
    const item: ReviewItem = { ...plain(e, hand.round), outside: true };
    if (e.sha256) once.set(e.sha256, item);
    others.push(item);
  }
  return {
    round: hand.round,
    ...(prior === undefined ? {} : { prior }),
    loaded: true,
    items: [...cards, ...others],
    changed: cards.filter((i) => i.change !== 'same'),
    folded: cards.filter((i) => i.change === 'same'),
    others,
  };
}

// The same bytes are told once (`repeatsOf`), in the order the lists show them: what changed, then
// what came back as it was.
function toldOnce(items: ReviewItem[], files: readonly HandInItem[]): ReviewItem[] {
  const byId = new Map(files.map((h) => [h.evidence, h]));
  const listed = [
    ...items.filter((i) => i.change !== 'same'),
    ...items.filter((i) => i.change === 'same'),
  ];
  const repeats = repeatsOf(listed.flatMap((i) => i.files.flatMap((f) => byId.get(f.id) ?? [])));
  return items.map((item) => {
    if (!item.files.some((f) => repeats.has(f.id))) return item;
    const mine = item.files.map((f) => (repeats.has(f.id) ? { ...f, repeat: true as const } : f));
    const first = mine.every((f) => f.repeat) ? repeats.get(mine[0]?.id ?? 0) : undefined;
    return { ...item, files: mine, ...(first ? { sameAs: first.filename } : {}) };
  });
}

// The item a file belongs to: the one of the round that stands for it, else the one that shows it.
export function itemOfFile(review: Review, id: number | undefined): ReviewItem | undefined {
  if (id === undefined) return undefined;
  return (
    review.items.find((i) => i.files.some((f) => f.id === id)) ??
    review.items.find((i) => i.after.id === id || i.also?.includes(id)) ??
    review.items.find((i) => i.before?.id === id || i.pairs?.some((p) => p.before?.id === id))
  );
}

// The files of earlier rounds that each item of the round is a new version of, so the notes written
// on them are read where their place is now: what it is compared with, and the older files of the
// same case (name without its round marks) and size.
export function earlierVersions(
  review: Review,
  evidence: readonly Evidence[],
): Map<number, ReviewItem> {
  const current = [...review.changed, ...review.folded];
  const ofRound = new Set(current.flatMap((i) => i.files.map((f) => f.id)));
  const found = new Map<number, ReviewItem>();
  if (!review.loaded) return found;
  for (const item of current) {
    const afters = item.pairs?.flatMap((p) => (p.after ? [p.after] : [])) ?? [item.after];
    const befores = item.pairs?.flatMap((p) => (p.before ? [p.before] : [])) ?? [];
    for (const before of [...(item.before ? [item.before] : []), ...befores])
      if (!ofRound.has(before.id)) found.set(before.id, item);
    for (const after of afters) {
      const own = caseKey(after.filename);
      for (const e of evidence) {
        if (e.id >= after.id || ofRound.has(e.id) || found.has(e.id) || e.kind !== after.kind)
          continue;
        const sameName =
          e.filename === after.filename ||
          (own !== '' &&
            caseKey(e.filename) === own &&
            viewportOf(e.filename) === viewportOf(after.filename));
        if (sameName) found.set(e.id, item);
      }
    }
  }
  return found;
}

export const roundsOf = (item: ReviewItem | undefined): Rounds => ({
  round: item?.round ?? 0,
  ...(item?.priorRound ? { priorRound: item.priorRound } : {}),
});

// The person's notes as a review shows them: those still to go with it, those an agent at work has
// not answered, and those written on earlier versions of the round's files. One rule for the desk and
// the phone. `deciding`: the round waits for the person, so only what goes back with it is listed.
export function notesShown(
  review: Review,
  evidence: readonly Evidence[],
  left: readonly ItemNote[] | undefined,
  isPending: ((note: ItemNote) => boolean) | undefined,
  deciding: boolean,
): ReviewNote[] {
  const roundFiles = new Set(
    [...review.changed, ...review.folded].flatMap((i) => i.files.map((f) => f.id)),
  );
  const before = earlierVersions(review, evidence);
  const itemFor = (id: number) => {
    const item = before.get(id) ?? itemOfFile(review, id);
    return item ? { key: item.key, rounds: roundsOf(item) } : undefined;
  };
  return (left ?? []).flatMap((n): ReviewNote[] => {
    const pending = isPending?.(n) ?? false;
    const on = n.anchor?.evidence;
    if (!pending && on !== undefined && before.has(on))
      return [{ ...noteFrom(n, itemFor, false), earlier: true }];
    const open = !n.answer && !n.review && on !== undefined && roundFiles.has(on) && !deciding;
    return pending || open ? [noteFrom(n, itemFor, pending)] : [];
  });
}

// What the person has done with a file, by its bytes (as the server keeps it).
export type Mark = { seen?: boolean; verdict?: Verdict | null };

// The hand-in with what was done here since it was read laid over the server's marks.
export function markedItems(
  hand: HandInView | undefined,
  local: ReadonlyMap<string, Mark>,
): HandInItem[] {
  return (hand?.items ?? []).map((item) => {
    const said = local.get(markKey({ id: item.evidence, sha256: item.sha256 }));
    if (!said) return item;
    const verdict = said.verdict === undefined ? item.mark.verdict : said.verdict;
    return {
      ...item,
      mark: {
        ...item.mark,
        seen: item.mark.seen || said.seen === true || verdict === 'ok',
        verdict,
      },
    };
  });
}

// `unseen`: the files of the item still to be looked at, the ones the count of «not seen» holds. The
// same bytes are seen once any file of them is, and only the one that stands for them is listed here.
// `unopened`: the same files with the repeats too, to say which of an item's sizes are still to see.
export type Status = {
  seen: boolean;
  verdict: Verdict | null;
  unseen: readonly number[];
  unopened: readonly number[];
};

export const NONE: Status = { seen: false, verdict: null, unseen: [], unopened: [] };

// Where an item stands: seen once every file it asks to look at was; flagged when any of its files
// is; fine once all of them are said to be.
export function statusOf(item: ReviewItem, files: readonly HandInItem[]): Status {
  const mine = item.files.flatMap((f) => files.filter((h) => h.evidence === f.id));
  if (mine.length === 0) return NONE;
  const asked = mine.filter((h) => h.changed);
  const judged = asked.length > 0 ? asked : mine;
  const verdict = mine.some((h) => h.mark.verdict === 'fix')
    ? 'fix'
    : judged.every((h) => h.mark.verdict === 'ok')
      ? 'ok'
      : null;
  const keyOf = (h: HandInItem) => markKey({ id: h.evidence, sha256: h.sha256 });
  const had = new Set(files.filter((h) => h.mark.seen).map(keyOf));
  const repeats = new Set(item.files.filter((f) => f.repeat).map((f) => f.id));
  const left = asked.filter((h) => !had.has(keyOf(h)));
  return {
    seen: judged.every((h) => had.has(keyOf(h))),
    verdict,
    unseen: left.filter((h) => !repeats.has(h.evidence)).map((h) => h.evidence),
    unopened: left.map((h) => h.evidence),
  };
}

// «N de M sin ver»: the files of the round, counted as the server and the command line count them.
export const countOf = (files: readonly HandInItem[]) => progressOf(files);

// The item the walk goes to from `from`: the next (or previous) change not yet seen or judged, else
// the next one at all; null when there is none. `n` and `p` call it. A row that only repeats another
// has nothing of its own left to see.
export function walk(
  review: Review,
  status: (item: ReviewItem) => Status,
  from: string | undefined,
  dir: 1 | -1,
  onlyLeft = true,
): ReviewItem | null {
  const list = review.changed;
  if (list.length === 0) return null;
  const found = list.findIndex((i) => i.key === from);
  // From something that is not a change, «next» is the first and «previous» the last.
  const at = found >= 0 ? found : dir > 0 ? -1 : 0;
  const wrap = (n: number) => list[((n % list.length) + list.length) % list.length];
  for (let step = 1; step <= list.length; step++) {
    const item = wrap(at + dir * step);
    if (!item || item.key === from) continue;
    const s = status(item);
    if (!onlyLeft || (!item.sameAs && !s.seen && s.verdict === null)) return item;
  }
  // All looked at: the plain next one.
  const next = wrap(at + dir);
  return next && next.key !== from ? next : null;
}
