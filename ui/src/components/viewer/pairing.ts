import { viewportOf } from '../../evidence.ts';
import type { Evidence } from '../../types.ts';

// Which capture of one round answers which of another, for the viewer to lay them together. It
// judges only pictures (a diff, a log or a note never takes a slot), and it judges by what each file
// is: the same bytes, the same name, the same case once the side, the viewport and the round marks
// are taken from the name («antes2.png» is «antes.png» again), the side it plays (before, after) and
// the viewport it was taken at. Never by where it stands in a list (a file of the person's in one
// round shifted every pair of the old way). Whatever it cannot tell, the person can change.

export type Pair = { before?: Evidence; after?: Evidence; how: PairHow };
// How a pair was made, for the viewer to say it and for a test to read: `chosen` is the person's.
export type PairHow = 'bytes' | 'name' | 'case' | 'words' | 'lone' | 'chosen' | 'none';

const SIDES = /^(?:antes|despues|before|after|pre|post|old|new|viejo|vieja|nuevo|nueva)$/;
const MARKS =
  /^(?:[rv]\d+|round|ronda|final|movil|mobile|phone|celular|cel|telefono|tablet|desktop|escritorio|compu|laptop|pc|px)$/;

// The words that say what a capture is of, in the order they come: without its extension, accents,
// sizes (1280x800), numbers that follow a side or a mark («antes2»), the side and the marks.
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
  // The number a name ends with is the round's («ficha2» is «ficha» again); a short code with a
  // number («a100») is a case's own.
  const last = words.at(-1);
  if (last !== undefined && /^[a-z]{3,}\d+$/.test(last))
    words[words.length - 1] = last.replace(/\d+$/, '');
  return words.filter(
    (word) => word !== '' && !SIDES.test(word) && !MARKS.test(word) && !/^\d{1,4}$/.test(word),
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

type Scored = { score: number; how: PairHow };

// How much `before` looks like what `after` replaced: 100 the same bytes, up to 90 the same name,
// 80 the same case, less for words in common. A mismatch of side or viewport takes away.
export function scoreOf(before: Evidence, after: Evidence, across: boolean): Scored {
  if (before.sha256 !== '' && before.sha256 === after.sha256) return { score: 100, how: 'bytes' };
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
  if (across) {
    const known = (e: Evidence) => e.role === 'before' || e.role === 'after';
    if (known(before) && known(after)) score += before.role === after.role ? 12 : -25;
  }
  const viewB = viewportOf(before.filename);
  const viewA = viewportOf(after.filename);
  if (viewB && viewA) score += viewB === viewA ? 8 : -40;
  if (before.module !== null && after.module !== null)
    score += before.module === after.module ? 6 : -6;
  return { score, how };
}

const ACCEPT = 30;

// The captures of two sets laid in pairs: `older` is what was there before, `newer` what replaced it
// (two rounds, or the before and the after of one). The newer ones stand in their order, each with
// its counterpart or alone; what is left of the older ones follows, alone.
export function pairCaptures(
  older: readonly Evidence[],
  newer: readonly Evidence[],
  across = true,
): Pair[] {
  return pairFiles(older, newer, across, (e) => e.kind === 'image');
}

// The same for the files of any one kind (the review pairs a guide with the guide it replaced, a
// diff with the diff before it): `keep` says which files take part.
export function pairFiles(
  older: readonly Evidence[],
  newer: readonly Evidence[],
  across: boolean,
  keep: (file: Evidence) => boolean,
): Pair[] {
  const before = older.filter(keep);
  const after = newer.filter(keep);
  const candidates = after.flatMap((a, i) =>
    before.map((b, j) => ({ a, b, i, j, ...scoreOf(b, a, across) })),
  );
  candidates.sort((x, y) => y.score - x.score || x.i - y.i || x.j - y.j);
  const takenB = new Set<Evidence>();
  const made = new Map<Evidence, { before: Evidence; how: PairHow }>();
  for (const c of candidates) {
    if (c.score < ACCEPT || takenB.has(c.b) || made.has(c.a)) continue;
    takenB.add(c.b);
    made.set(c.a, { before: c.b, how: c.how });
  }
  // One left on each side, and nothing tells them apart: they are the same thing.
  const restA = after.filter((a) => !made.has(a));
  const restB = before.filter((b) => !takenB.has(b));
  const [loneA] = restA;
  const [loneB] = restB;
  if (restA.length === 1 && restB.length === 1 && loneA && loneB) {
    made.set(loneA, { before: loneB, how: 'lone' });
    takenB.add(loneB);
  }
  return [
    ...after.map((a): Pair => {
      const found = made.get(a);
      return found ? { before: found.before, after: a, how: found.how } : { after: a, how: 'none' };
    }),
    ...before.filter((b) => !takenB.has(b)).map((b): Pair => ({ before: b, how: 'none' })),
  ];
}

// The person's choice: `after` goes with `before` (or with none). The one `before` was with is left
// alone, and so is what `after` was with before.
export function withChoice(
  pairs: readonly Pair[],
  after: Evidence,
  before: Evidence | null,
): Pair[] {
  const afters = pairs.flatMap((p) => (p.after ? [p.after] : []));
  const befores = pairs.flatMap((p) => (p.before ? [p.before] : []));
  const how = new Map(pairs.flatMap((p) => (p.after ? [[p.after, p.how] as const] : [])));
  const match = new Map(
    pairs.flatMap((p) => (p.after && p.before ? [[p.after, p.before] as const] : [])),
  );
  match.delete(after);
  if (before) {
    for (const [a, b] of match) if (b === before) match.delete(a);
    match.set(after, before);
  }
  const used = new Set(match.values());
  return [
    ...afters.map((a): Pair => {
      const b = match.get(a);
      const h: PairHow = a === after ? 'chosen' : (how.get(a) ?? 'none');
      return b
        ? { before: b, after: a, how: h }
        : { after: a, how: a === after ? 'chosen' : 'none' };
    }),
    ...befores.filter((b) => !used.has(b)).map((b): Pair => ({ before: b, how: 'none' })),
  ];
}

// What a pair is, for its mark in the strip and the words over it.
export type PairState = 'changed' | 'same' | 'new' | 'gone';

export function stateOf(pair: Pair): PairState {
  if (!pair.before) return 'new';
  if (!pair.after) return 'gone';
  return pair.before.sha256 !== '' && pair.before.sha256 === pair.after.sha256 ? 'same' : 'changed';
}
