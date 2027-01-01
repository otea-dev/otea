// The scorer and the plan's decision for steps 1 and 2, worked out from the numbers alone
// (.local/backlog/search-045/PLAN.md, «Measure and decision»).
import type { Corpus, Question, Ref, Shown } from './data.ts';

// The parts a question needs: each part a list of ids any of which meets it.
export function partsOf(question: Question): Ref[][] {
  const { needs, answers } = question;
  if (Array.isArray(needs) && needs.length > 0)
    return needs.map((part) => (Array.isArray(part) ? part : [part]) as Ref[]);
  if (needs === true || (typeof needs === 'number' && needs > 1))
    return answers.map((answer) => [answer]);
  if (needs !== undefined && needs !== false && !Array.isArray(needs) && needs !== 1)
    throw new Error(`${question.id}: needs of a shape the scorer does not know`);
  return [answers];
}

// Whether a message's turn, or an item, is among what is shown.
function isShown(id: Ref, shown: Shown, roots: Map<string, number>): boolean {
  const root = roots.get(String(id));
  if (root !== undefined) return shown.turns.includes(root);
  return shown.items.includes(String(id));
}

export const rootsOf = (corpus: Corpus) =>
  new Map(corpus.messages.map(({ id, root }) => [String(id), root]));

// The ids of a question that name no message and no item of the corpus: a fault of the file.
export function unknownIds(question: Question, corpus: Corpus): Ref[] {
  const known = new Set([
    ...corpus.messages.map(({ id }) => String(id)),
    ...corpus.items.map(({ id }) => id),
  ]);
  return [...partsOf(question).flat(), ...question.answers].filter((id) => !known.has(String(id)));
}

// A changed decision's `answers` hold the latest; what it superseded never counts.
export function isHit(question: Question, shown: Shown, roots: Map<string, number>): boolean {
  if (!isAnswered(question)) return false;
  // With parts listed, an id in `answers` gives them all by itself.
  if (Array.isArray(question.needs) && question.answers.some((id) => isShown(id, shown, roots)))
    return true;
  return partsOf(question).every((part) => part.some((id) => isShown(id, shown, roots)));
}

export const isAnswered = (question: Question) =>
  question.answers.length > 0 || (Array.isArray(question.needs) && question.needs.length > 0);

export const isExact = (question: Question) => /exact|code|figure/i.test(question.kind);

// A seeded generator (mulberry32): the same numbers give the same interval.
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const RESAMPLES = 10000;

export type Paired = {
  n: number;
  // Questions the candidate finds and the reference does not, and the other way.
  gained: number;
  lost: number;
  // The difference in points of each 100, with its 95% percentile bootstrap interval.
  diff: number;
  low: number;
  high: number;
  exact: number;
  exactLost: number;
};

export function paired(
  questions: readonly Question[],
  candidate: ReadonlyMap<string, boolean>,
  reference: ReadonlyMap<string, boolean>,
  seed = 45,
): Paired {
  const of = questions.filter(isAnswered);
  const deltas = of.map((q) => Number(candidate.get(q.id)) - Number(reference.get(q.id)));
  const n = of.length;
  const next = random(seed);
  const means = Array.from({ length: RESAMPLES }, () => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += deltas[Math.floor(next() * n)] as number;
    return (100 * sum) / n;
  }).sort((a, b) => a - b);
  const exact = of.filter(isExact);
  return {
    n,
    gained: deltas.filter((d) => d > 0).length,
    lost: deltas.filter((d) => d < 0).length,
    diff: (100 * deltas.reduce((a, b) => a + b, 0)) / n,
    low: means[Math.floor(0.025 * (RESAMPLES - 1))] ?? 0,
    high: means[Math.ceil(0.975 * (RESAMPLES - 1))] ?? 0,
    exact: exact.length,
    exactLost: exact.filter((q) => reference.get(q.id) && !candidate.get(q.id)).length,
  };
}

// At least `points` more of each 100, compared in whole questions so a border is not lost to
// rounding.
const atLeast = (p: Paired, points: number) => 100 * (p.gained - p.lost) >= points * p.n;

export const enters = (p: Paired, points: number) =>
  atLeast(p, points) && p.low > 0 && p.exactLost <= 1;

export type Hits = ReadonlyMap<string, boolean>;

export type Step1 = {
  pick: 'A+' | 'B';
  winner: 'A' | 'A+' | 'B';
  bOverAPlus: Paired;
  pickOverA: Paired;
  // The other of A+ and B, tried when the picked one has its 5 more and fails on the interval or on
  // the exact ones lost.
  otherOverA?: Paired;
};

export function step1(questions: readonly Question[], a: Hits, aPlus: Hits, b: Hits): Step1 {
  const bOverAPlus = paired(questions, b, aPlus);
  const pick = atLeast(bOverAPlus, 3) ? 'B' : 'A+';
  const other = pick === 'B' ? 'A+' : 'B';
  const over = { 'A+': aPlus, B: b };
  const pickOverA = paired(questions, over[pick], a);
  const base = { pick, bOverAPlus, pickOverA } as const;
  if (enters(pickOverA, 5)) return { ...base, winner: pick };
  if (!atLeast(pickOverA, 5)) return { ...base, winner: 'A' };
  const otherOverA = paired(questions, over[other], a);
  return { ...base, otherOverA, winner: enters(otherOverA, 5) ? other : 'A' };
}

// The confirmation of the repaired design: D goes on to step 3 with at least 5 more of 100 than A,
// the interval wholly over 0 and at most 1 exact one lost. Else today's search stays.
export function confirmD(questions: readonly Question[], a: Hits, d: Hits) {
  const overA = paired(questions, d, a);
  return { overA, goes: enters(overA, 5) };
}

export type Limits = {
  // Seconds of a search with 5,000 messages over and above the program's start, the worse one.
  searchSeconds: number;
  indexMessageSeconds: number;
  downloadMB: number;
  memoryMB: number;
  freedAfter: boolean;
  proved: { windows: boolean; macos: boolean; linux: boolean };
};

// The limits C does not meet.
export function limitsFailed(limits: Limits): string[] {
  const failed: string[] = [];
  if (!(limits.searchSeconds < 1.5)) failed.push('a search under 1.5 s');
  if (!(limits.indexMessageSeconds < 1)) failed.push('a new message indexed under 1 s');
  if (!(limits.downloadMB <= 200)) failed.push('at most 200 MB downloaded');
  if (!(limits.memoryMB <= 500)) failed.push('at most 500 MB while it searches');
  if (!limits.freedAfter) failed.push('memory freed after');
  for (const [system, proved] of Object.entries(limits.proved))
    if (!proved) failed.push(`proved on ${system}`);
  return failed;
}

export type Step2 = {
  overWinner: Paired;
  // The hit rule alone, without the limits.
  hitRule: boolean;
  limitsFailed: string[];
  enters: boolean;
};

export function step2(
  questions: readonly Question[],
  winner: Hits,
  c: Hits,
  limits: Limits | undefined,
): Step2 {
  const overWinner = paired(questions, c, winner);
  const hitRule = enters(overWinner, 10);
  const failed = limits ? limitsFailed(limits) : ['the limits were not measured'];
  return { overWinner, hitRule, limitsFailed: failed, enters: hitRule && failed.length === 0 };
}
