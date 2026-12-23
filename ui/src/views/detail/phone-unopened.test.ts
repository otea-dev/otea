import { describe, expect, it } from 'vitest';
import { unopenedOf } from './phone-review.ts';

const ev = (id: number) => ({ id });

describe('unopenedOf: the files of the round the person has not opened yet', () => {
  it('counts what was not opened in the reader', () => {
    expect(unopenedOf([ev(1), ev(2), ev(3)], new Set([2]))).toEqual({ unopened: 2, total: 3 });
  });

  it('counts the same content once: an agent’s diff and Otea’s branch diff are one attachment', () => {
    const twin = [
      { id: 1, sha256: 'aaa' },
      { id: 2, sha256: 'aaa' },
      { id: 3, sha256: 'bbb' },
    ];
    expect(unopenedOf(twin, new Set())).toEqual({ unopened: 2, total: 2 });
    // Opening either of the twins reads that content.
    expect(unopenedOf(twin, new Set([2]))).toEqual({ unopened: 1, total: 2 });
    // Without a hash, nothing is known to be the same: each one counts.
    expect(
      unopenedOf(
        [
          { id: 4, sha256: '' },
          { id: 5, sha256: '' },
        ],
        new Set(),
      ),
    ).toEqual({
      unopened: 2,
      total: 2,
    });
  });

  it('is nothing once every file was opened, or when there are none', () => {
    expect(unopenedOf([ev(1)], new Set([1]))).toEqual({ unopened: 0, total: 1 });
    expect(unopenedOf([], new Set())).toEqual({ unopened: 0, total: 0 });
  });
});
