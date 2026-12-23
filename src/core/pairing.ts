import { byWidth, type Viewport, viewportOf } from './viewport.ts';

// Which file of one round answers which file of the round before: the one reading the desk, the
// phone and the command line share (it replaces the three the desk and the phone had: pairing by
// name, by the earlier round of a picture and by pictures alone). A file is judged by what it is:
// its bytes, its name once the side, the viewport and the round marks are taken from it («antes2.png»
// is «antes.png» again), its kind, the side it plays (before, after) and the viewport it was taken
// at. Never by where it stands in a list (a file of the person's in one round shifted every pair of
// the old way), and a file that is not a picture never takes a picture's slot: only files of one
// kind are paired. What it cannot tell is left alone; the person can change it.

export type PairFile = {
  id: number;
  filename: string;
  sha256: string;
  kind: string;
  role?: 'before' | 'after' | 'single';
  module?: string | null;
  // A diagram's boxes, each as its id and words, and its arrows, each as the two ids it joins, when
  // whoever asks has read it.
  boxes?: readonly string[];
  links?: readonly string[];
};

// How a pair was made: the same bytes, the same name, the same case under another round mark, words
// in common, the only two of their kind, or the boxes of a diagram.
export type PairHow = 'bytes' | 'name' | 'case' | 'words' | 'lone' | 'boxes' | 'none';

export type Pairing<F extends PairFile> = { before?: F; after?: F; how: PairHow };

const SIDES = /^(?:antes|despues|before|after|pre|post|old|new|viejo|vieja|nuevo|nueva)$/;
const MARKS =
  /^(?:[rv]\d+|round|ronda|final|movil|mobile|phone|celular|cel|telefono|tablet|desktop|escritorio|compu|laptop|pc|px)$/;

// The words that say what a file is of, in the order they come: without its extension, accents,
// sizes (1280x800), numbers that follow a side or a mark («antes2»), the side and the marks. The
// other numbers stay.
export function caseWords(filename: string): string[] {
  const stem = filename
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\d{3,4}\s*[x×]\s*\d{3,4}/g, ' ');
  const words = stem.split(/[^a-z0-9]+/).map((word) => {
    const base = word.replace(/\d+$/, '');
    return base !== '' && (SIDES.test(base) || MARKS.test(base)) ? base : word;
  });
  // A number is part of what a file is («pantalla-1» is not «pantalla-3»): only the width of a
  // viewport, which the viewport says, goes with the marks.
  return words.filter(
    (word) =>
      word !== '' &&
      !SIDES.test(word) &&
      !MARKS.test(word) &&
      !(/^\d{3,4}$/.test(word) && byWidth(Number(word)) !== null),
  );
}

const keyOf = (words: readonly string[]): string => [...words].sort().join(' ');

function jaccard(a: readonly string[], b: readonly string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  const both = [...left].filter((word) => right.has(word)).length;
  const all = new Set([...left, ...right]).size;
  return all === 0 ? 0 : both / all;
}

const sameBytes = (a: PairFile, b: PairFile): boolean => a.sha256 !== '' && a.sha256 === b.sha256;

// Whether scoring itself says two files are not the same thing: another viewport, another side or
// another part. What it rejects, nothing else (the lone rule) may pair.
function rejected(before: PairFile, after: PairFile): boolean {
  const known = (e: PairFile) => e.role === 'before' || e.role === 'after';
  if (known(before) && known(after) && before.role !== after.role) return true;
  const viewB = viewportOf(before.filename);
  const viewA = viewportOf(after.filename);
  if (viewB && viewA && viewB !== viewA) return true;
  return before.module != null && after.module != null && before.module !== after.module;
}

// How much `before` looks like what `after` replaced: 100 the same bytes, up to 90 the same name, 80
// the same case, less for words in common. A mismatch of side or viewport takes away.
function scoreOf(before: PairFile, after: PairFile): { score: number; how: PairHow } {
  if (sameBytes(before, after)) return { score: 100, how: 'bytes' };
  const wordsB = caseWords(before.filename);
  const wordsA = caseWords(after.filename);
  let score: number;
  let how: PairHow;
  if (before.filename === after.filename) {
    score = 90;
    how = 'name';
  } else if (keyOf(wordsB) === keyOf(wordsA)) {
    // A name that says nothing but its side (antes / antes2) is the same case on both.
    score = wordsB.length === 0 ? 70 : 80;
    how = 'case';
  } else {
    score = jaccard(wordsB, wordsA) * 60;
    how = 'words';
  }
  const known = (e: PairFile) => e.role === 'before' || e.role === 'after';
  if (known(before) && known(after)) score += before.role === after.role ? 12 : -25;
  const viewB: Viewport | null = viewportOf(before.filename);
  const viewA: Viewport | null = viewportOf(after.filename);
  if (viewB && viewA) score += viewB === viewA ? 8 : -40;
  if (before.module != null && after.module != null)
    score += before.module === after.module ? 6 : -6;
  return { score, how };
}

const ACCEPT = 30;

// A diagram under another name is the one that kept its boxes. The person's places and looks go
// with the pair, so a false one is worse than none: the bar is over what a split in two or another
// view of one system share (half), and under what a round with one change asked keeps (0.9 and up).
const SAME_BOXES = 0.7;
const NEAR = 0.5;
const FEW = 3;

const sharedBoxes = (a: PairFile, b: PairFile): number => {
  const has = new Set(a.boxes);
  return (b.boxes ?? []).filter((box) => has.has(box)).length;
};

const alike = (a: PairFile, b: PairFile): number =>
  sharedBoxes(a, b) / Math.max(a.boxes?.length ?? 0, b.boxes?.length ?? 0, 1);

// Two views of one system draw the same boxes and join them another way. Where both have arrows,
// at least half of the larger set join the same two ids.
function joinedAlike(a: PairFile, b: PairFile): boolean {
  const [left, right] = [new Set(a.links), new Set(b.links)];
  if (left.size === 0 || right.size === 0) return true;
  const both = [...left].filter((link) => right.has(link)).length;
  return both / Math.max(left.size, right.size) >= NEAR;
}

// Of the diagrams nothing paired: one new name in its part, and one earlier name near it. Two that
// are near each other, on either side, pair nothing.
function pairByBoxes<F extends PairFile>(
  before: readonly F[],
  after: readonly F[],
  made: Map<F, { before: F; how: PairHow }>,
  taken: Set<F>,
): void {
  const newest = (list: readonly F[]) =>
    new Set(list.map(({ filename }) => filename)).size === 1
      ? list.reduce((a, b) => (b.id > a.id ? b : a))
      : undefined;
  const left = after.filter((a) => !made.has(a));
  for (const part of new Set(left.map((a) => a.module))) {
    const a = newest(left.filter((each) => each.module === part));
    if (!a) continue;
    const b = newest(
      before.filter((each) => !taken.has(each) && !rejected(each, a) && alike(each, a) >= NEAR),
    );
    if (!b || alike(b, a) < SAME_BOXES || sharedBoxes(b, a) < FEW || !joinedAlike(b, a)) continue;
    taken.add(b);
    made.set(a, { before: b, how: 'boxes' });
  }
}

// The files of one kind of two rounds laid in pairs.
function pairKind<F extends PairFile>(
  before: readonly F[],
  after: readonly F[],
): Map<F, { before: F; how: PairHow }> {
  // Diagrams that were read are told by what they hold: never by words of their names, nor by being
  // the only one.
  const read = [...before, ...after].some((e) => e.kind === 'diagram' && e.boxes !== undefined);
  // An earlier diagram whose name is still handed in is that name's and no other's: the person's
  // places are kept by name.
  const handedAgain = new Set(after.map(({ filename }) => filename));
  const free = (b: F, a: F) =>
    b.kind !== 'diagram' || b.filename === a.filename || !handedAgain.has(b.filename);
  const candidates = after
    .flatMap((a, i) => before.map((b, j) => ({ a, b, i, j, ...scoreOf(b, a) })))
    .filter(({ a, b, how }) => (!read || how === 'bytes' || how === 'name') && free(b, a));
  candidates.sort((x, y) => y.score - x.score || x.i - y.i || x.j - y.j);
  const taken = new Set<F>();
  const made = new Map<F, { before: F; how: PairHow }>();
  for (const c of candidates) {
    if (c.score < ACCEPT || taken.has(c.b) || made.has(c.a)) continue;
    // A viewport, a side or a part that differ say they are not the same file, unless the bytes do.
    if (c.how !== 'bytes' && rejected(c.b, c.a)) continue;
    taken.add(c.b);
    made.set(c.a, { before: c.b, how: c.how });
  }
  // The only file of its kind on each side, and nothing tells them apart: they are the same thing. A
  // file left over beside others is never taken for another's rename: that would say it changed.
  const [loneA] = after;
  const [loneB] = before;
  if (
    !read &&
    after.length === 1 &&
    before.length === 1 &&
    loneA &&
    loneB &&
    !made.has(loneA) &&
    !rejected(loneB, loneA)
  )
    made.set(loneA, { before: loneB, how: 'lone' });
  // The same bytes attached twice are one file that came back: what is left with bytes the round
  // before held goes with them, whoever took them first.
  for (const a of after) {
    if (made.has(a)) continue;
    const same = before.find((b) => sameBytes(b, a) && free(b, a));
    if (same) made.set(a, { before: same, how: 'bytes' });
  }
  if (read)
    pairByBoxes(
      before.filter(({ filename }) => !handedAgain.has(filename)),
      after,
      made,
      taken,
    );
  return made;
}

// The files of `newer` each with the file of `older` it answers, or alone; what is left of the older
// round follows, alone. Files of different kinds are never paired.
export function pairRounds<F extends PairFile>(
  older: readonly F[],
  newer: readonly F[],
): Pairing<F>[] {
  const kinds = [...new Set([...older, ...newer].map(({ kind }) => kind))];
  const made = new Map<F, { before: F; how: PairHow }>();
  for (const kind of kinds) {
    const found = pairKind(
      older.filter((e) => e.kind === kind),
      newer.filter((e) => e.kind === kind),
    );
    for (const [after, pair] of found) made.set(after, pair);
  }
  const used = new Set([...made.values()].map(({ before }) => before));
  return [
    ...newer.map((after): Pairing<F> => {
      const found = made.get(after);
      return found ? { before: found.before, after, how: found.how } : { after, how: 'none' };
    }),
    ...older
      .filter((before) => !used.has(before))
      .map((before): Pairing<F> => ({ before, how: 'none' })),
  ];
}

// How a file of a round stands against the file it answers.
export type Change = 'new' | 'changed' | 'same';

export function changeOf(pair: Pairing<PairFile>): Change {
  if (!pair.before) return 'new';
  return pair.after && sameBytes(pair.before, pair.after) ? 'same' : 'changed';
}

// Each file of a round marked against the round before, by its id; nothing on a first round.
// `blind`: the compare parts judged blind, by module id. Their files go unmarked: the old round's
// image read «igual» and gave away which was old (P5-R2-2).
export function marksOf<F extends PairFile>(
  older: readonly F[],
  newer: readonly F[],
  blind: ReadonlySet<string> = new Set(),
): Map<number, Change> {
  if (older.length === 0) return new Map();
  const open = (e: F) => e.module == null || !blind.has(e.module);
  const pairs = pairRounds(older.filter(open), newer.filter(open));
  return new Map(
    pairs.flatMap((pair) => (pair.after ? [[pair.after.id, changeOf(pair)] as const] : [])),
  );
}
