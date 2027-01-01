// Checks of the scorer and the decision, borders included:
//   node --test scripts/measure/search-045/score.check.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question, Shown } from './data.ts';
import { type Hits, isHit, type Limits, limitsFailed, paired, step1, step2 } from './score.ts';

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
