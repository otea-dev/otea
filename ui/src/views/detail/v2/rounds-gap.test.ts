// A round nobody handed in leaves a gap in the numbers: the round before is the one handed in.
import { expect, it } from 'vitest';
import type { PhoneRound } from '../phone-review.ts';
import { roundInFront } from './Rounds.tsx';

const rounds = [{ n: 4 }, { n: 3 }, { n: 1 }] as unknown as PhoneRound[];

it('compares with the round handed in before, whatever its number', () => {
  expect(roundInFront(rounds, 3).prior?.n).toBe(1);
  expect(roundInFront(rounds, { compare: 3 })).toMatchObject({ comparing: true });
  expect(roundInFront(rounds, 1).prior).toBeUndefined();
});
