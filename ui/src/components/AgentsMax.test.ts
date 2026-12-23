import { describe, expect, it } from 'vitest';
import { stepMax } from './AgentsMax.tsx';

describe('the most agents at once', () => {
  it('runs from 1 to 9 and then no limit, both ways', () => {
    expect(stepMax(1, -1)).toBe(1);
    expect(stepMax(3, 1)).toBe(4);
    expect(stepMax(9, 1)).toBeNull();
    expect(stepMax(null, 1)).toBeNull();
    expect(stepMax(null, -1)).toBe(9);
  });
});
