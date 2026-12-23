import { describe, expect, it } from 'vitest';
import type { Context } from './context.ts';
import { shotAdvice } from './shots.ts';

// The advice is read after the files were attached: whatever fails while reading it (a database
// busy, a record it cannot make sense of) says nothing and never fails the command that attached.
describe('the advice on captures just attached', () => {
  it('says nothing when it cannot tell', () => {
    const broken = {
      db: {
        prepare: () => {
          throw new Error('database is locked');
        },
      },
    } as unknown as Context;
    expect(shotAdvice(broken, 'CRI-12', [1])).toEqual([]);
  });
});
