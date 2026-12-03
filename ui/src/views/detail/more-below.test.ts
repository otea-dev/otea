import { describe, expect, it } from 'vitest';
import { moreBelow } from './ReviewNotices.tsx';

// D-d3a77c (u5, phone): the advice beside Aprobar is held to a few lines and scrolls inside its own
// strip; a long one ended mid-sentence with nothing to say there was more. The strip's foot fades
// while there is more under it.
describe('a notice held to a height', () => {
  it('has more below while its words run past the box and it is not scrolled to the end', () => {
    expect(moreBelow({ scrollHeight: 300, scrollTop: 0, clientHeight: 140 })).toBe(true);
    expect(moreBelow({ scrollHeight: 300, scrollTop: 100, clientHeight: 140 })).toBe(true);
  });

  it('has none when it fits, or once scrolled to its end', () => {
    expect(moreBelow({ scrollHeight: 140, scrollTop: 0, clientHeight: 140 })).toBe(false);
    expect(moreBelow({ scrollHeight: 300, scrollTop: 160, clientHeight: 140 })).toBe(false);
  });
});
