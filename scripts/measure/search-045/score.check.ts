// Checks of the scorer and the decision, borders included:
//   node --test scripts/measure/search-045/score.check.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question, Shown } from './data.ts';
import {
  confirmD,
  type Hits,
  isAnswered,
  isHit,
  type Limits,
  limitsFailed,
  paired,
  step1,
  step2,
} from './score.ts';

const roots = new Map([
  ['1', 1],
  ['2', 1],
  ['3', 3],
  ['9', 9],
]);
const q = (id: string, more: Partial<Question> = {}): Question => ({
  id,
  kind: 'other words',
  lang: 'es',
  question: '',
  answers: [2],
  ...more,
});
const shown = (turns: number[], items: string[] = []): Shown => ({ turns, items });

test('a hit is the turn of the message, or the item', () => {
  assert.equal(isHit(q('a'), shown([1]), roots), true);
  assert.equal(isHit(q('a'), shown([3]), roots), false);
  assert.equal(isHit(q('a', { answers: ['TAS-1'] }), shown([], ['TAS-1']), roots), true);
});

test('needs asks for all its parts', () => {
  const split = q('b', { answers: [2, 3], needs: true });
  assert.equal(isHit(split, shown([1]), roots), false);
  assert.equal(isHit(split, shown([1, 3]), roots), true);
  const either = q('c', { answers: [2], needs: [[2, 'TAS-1'], 3] });
  assert.equal(isHit(either, shown([3], ['TAS-1']), roots), true);
  assert.equal(isHit(either, shown([3]), roots), false);
});

test('a split answer with no id that gives it whole is answered, and one that does is enough', () => {
  const split = q('f', { answers: [], needs: [[2], [3]] });
  assert.equal(isAnswered(split), true);
  assert.equal(isHit(split, shown([1]), roots), false);
  assert.equal(isHit(split, shown([1, 3]), roots), true);
  const whole = q('g', { answers: [9], needs: [[2], [3]] });
  assert.equal(isHit(whole, shown([9]), roots), true);
  assert.equal(isAnswered(q('h', { answers: [] })), false);
});

test('a changed decision counts only the latest, and never said is no hit', () => {
  assert.equal(isHit(q('d', { answers: [9], superseded: [2] }), shown([1]), roots), false);
  assert.equal(isHit(q('e', { answers: [] }), shown([1]), roots), false);
});

// 100 answered questions, 50 of them exact: a (ids under `n`) hits.
const questions = Array.from({ length: 100 }, (_, i) =>
  q(String(i), { kind: i >= 50 ? 'exact' : 'other words' }),
);
const hits = (found: (i: number) => boolean): Hits =>
  new Map(questions.map((each, i) => [each.id, found(i)]));
const upTo = (n: number) => hits((i) => i < n);

test('paired counts, and the same interval each time', () => {
  const first = paired(questions, upTo(60), upTo(50));
  assert.deepEqual([first.gained, first.lost, first.diff], [10, 0, 10]);
  assert.deepEqual(paired(questions, upTo(60), upTo(50)), first);
  assert.ok(first.low > 0 && first.low < 10 && first.high > 10);
});

test('step 1 borders: 5 of 100, 3 of 100 for B, one exact lost', () => {
  const a = upTo(20);
  assert.equal(step1(questions, a, upTo(25), upTo(25)).winner, 'A+');
  assert.equal(step1(questions, a, upTo(24), upTo(24)).winner, 'A');
  assert.equal(step1(questions, a, upTo(30), upTo(32)).pick, 'A+');
  assert.equal(step1(questions, a, upTo(30), upTo(33)).winner, 'B');
  // One exact question that A found is lost, then two.
  const exactA = hits((i) => i >= 50 && i < 60);
  const lose = (n: number) => hits((i) => (i >= 50 + n && i < 60) || i < 20);
  assert.equal(step1(questions, exactA, lose(1), lose(1)).winner, 'A+');
  assert.equal(step1(questions, exactA, lose(2), lose(2)).winner, 'A');
});

test('an interval that reaches 0 does not enter', () => {
  const a = upTo(50);
  // 20 gained, 15 lost: 5 more of 100, by chance as likely as not.
  const noisy = hits((i) => (i >= 15 && i < 50) || (i >= 50 && i < 70));
  const got = step1(questions, a, noisy, noisy);
  assert.equal(got.pickOverA.diff, 5);
  assert.ok(got.pickOverA.low <= 0);
  assert.equal(got.winner, 'A');
});

test('the picked one that loses exact ones, or whose interval reaches 0, gives way to the other', () => {
  // A finds 10 exact ones and 10 others; no gain makes up for the exact ones lost.
  const a = hits((i) => i < 10 || (i >= 50 && i < 60));
  const losesExact = hits((i) => i < 40 || (i >= 52 && i < 60));
  const keeps = hits((i) => i < 20 || (i >= 50 && i < 60));
  const got = step1(questions, a, keeps, losesExact);
  assert.deepEqual([got.pick, got.pickOverA.exactLost, got.winner], ['B', 2, 'A+']);
  assert.equal(step1(questions, a, losesExact, losesExact).winner, 'A');
  // 5 more by chance (interval over 0 not reached): the other is tried.
  const half = upTo(50);
  const noisy = hits((i) => (i >= 15 && i < 50) || (i >= 50 && i < 70));
  const other = step1(questions, half, noisy, upTo(56));
  assert.deepEqual([other.pick, other.winner], ['A+', 'B']);
  // Fewer than 5 more is no fall back: the ruling names the interval and the exact ones.
  assert.equal(step1(questions, upTo(20), upTo(24), upTo(24)).otherOverA, undefined);
  const fallback = step1(questions, half, noisy, upTo(50));
  assert.deepEqual([fallback.pick, fallback.winner], ['A+', 'A']);
  assert.ok(fallback.otherOverA);
});

test('A+ joins lists 20 deep, and A still shows the 5 of the product', async () => {
  const { engineA, engineAPlus, DEEP } = await import('./engine-a.ts');
  // Eight turns hold «glaze», the newest first; the turn with both words is 7th for «glaze» alone.
  const said = (id: number, text: string) => ({
    id,
    root: id,
    author: 'person',
    at: `2026-01-01T00:00:${String(id).padStart(2, '0')}Z`,
    text,
  });
  const corpus = {
    messages: [
      said(1, 'kiln'),
      said(2, 'glaze kiln'),
      ...[3, 4, 5, 6, 7, 8].map((id) => said(id, 'glaze')),
    ],
    items: [],
  };
  assert.equal(DEEP, 20);
  assert.deepEqual((await engineA(corpus, ['glaze'])).turns, [8, 7, 6, 5, 4]);
  // Turn 2 is the 7th of one list and the 1st of the other: only a list deeper than 5 joins them.
  assert.equal((await engineAPlus(corpus, ['glaze', 'kiln'])).turns[0], 2);
});

test('D goes on with 5 more of 100, the interval over 0 and at most 1 exact one lost', () => {
  const a = upTo(20);
  assert.equal(confirmD(questions, a, upTo(25)).goes, true);
  assert.equal(confirmD(questions, a, upTo(24)).goes, false);
  // 5 more by chance: the interval reaches 0.
  const half = upTo(50);
  const noisy = hits((i) => (i >= 15 && i < 50) || (i >= 50 && i < 70));
  assert.equal(confirmD(questions, half, noisy).goes, false);
  // Exact ones lost, whatever is gained beside them.
  const exact = hits((i) => i >= 50 && i < 60);
  const lose = (n: number) => hits((i) => (i >= 50 + n && i < 90) || i < 20);
  assert.equal(confirmD(questions, exact, lose(1)).goes, true);
  assert.equal(confirmD(questions, exact, lose(2)).goes, false);
});

test('D keeps the direct search first: its joins', async () => {
  const { D, join } = await import('./engine-d.ts');
  const lists = [
    ['a', 'b', 'c', 'd', 'e'],
    ['f', 'g', 'h', 'i', 'j'],
    ['f', 'g', 'h', 'i', 'j'],
  ];
  const held = { ...D };
  Object.assign(D, { weight: 1, keep: 0 });
  assert.deepEqual(join(lists), ['f', 'g', 'h', 'i', 'j']);
  Object.assign(D, { weight: 1, keep: 2 });
  assert.deepEqual(join(lists), ['a', 'b', 'f', 'g', 'h']);
  Object.assign(D, held);
});

const fine: Limits = {
  searchSeconds: 1.49,
  indexMessageSeconds: 0.9,
  downloadMB: 200,
  memoryMB: 500,
  freedAfter: true,
  proved: { windows: true, macos: true, linux: true },
};

test('step 2 borders: 10 of 100 and the limits', () => {
  const winner = upTo(40);
  assert.equal(step2(questions, winner, upTo(50), fine).enters, true);
  assert.equal(step2(questions, winner, upTo(49), fine).hitRule, false);
  assert.equal(step2(questions, winner, upTo(50), undefined).enters, false);
  const unproved = { ...fine, proved: { windows: true, macos: false, linux: true } };
  const got = step2(questions, winner, upTo(50), unproved);
  assert.deepEqual([got.hitRule, got.enters], [true, false]);
  assert.deepEqual(got.limitsFailed, ['proved on macos']);
});

test('a limit at its border', () => {
  assert.deepEqual(limitsFailed(fine), []);
  assert.deepEqual(limitsFailed({ ...fine, searchSeconds: 1.5 }), ['a search under 1.5 s']);
  assert.deepEqual(limitsFailed({ ...fine, memoryMB: 501 }), ['at most 500 MB while it searches']);
});
