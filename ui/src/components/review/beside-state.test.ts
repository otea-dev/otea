import { describe, expect, it } from 'vitest';
import type { Review, ReviewItem } from './model.ts';
import { besideState, stateWord } from './Rail.tsx';

// A file's header says its state once: what its view reports beside it is left out when it is the
// same word (a diagram with nothing before it reports «new»).

const review = { loaded: true, others: [], prior: 1 } as unknown as Review;
const item = { change: 'new' } as ReviewItem;

describe('what stands beside the state word', () => {
  it('is left out when it repeats it, and kept when it says something else', () => {
    expect(besideState(review, item, stateWord(review, item))).toBeUndefined();
    expect(besideState(review, item, '1200×940')).toBe('1200×940');
  });
});
