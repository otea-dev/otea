import { describe, expect, it } from 'vitest';
import { type Box, look, type Trace } from './sight.ts';

// A screen 800 tall; a card is where the scroll left it.
const view: Box = { top: 0, bottom: 800 };
const at = (top: number, height: number): Box => ({ top, bottom: top + height });

// Looks at the card at each place the scroll passed through, and says whether it was ever seen.
function scrolled(tops: number[], height: number): boolean {
  let trace: Trace | undefined;
  let seen = false;
  for (const top of tops) {
    const out = look(trace, 'a', at(top, height), at(top, height), view);
    trace = out.trace;
    seen ||= out.seen;
  }
  return seen;
}

describe('what a card has shown', () => {
  it('is seen once half of it stays in sight, not at a single look', () => {
    expect(scrolled([0], 400)).toBe(false);
    expect(scrolled([0, 0], 400)).toBe(true);
    expect(scrolled([700, 700], 400)).toBe(false);
  });

  it('is not seen while part of a tall one has never been on screen', () => {
    expect(scrolled([0, 0, 0], 2000)).toBe(false);
    expect(scrolled([0, 0, -600, -600, -1200, -1200], 2000)).toBe(true);
  });

  it('does not count a part that flew past without standing', () => {
    expect(scrolled([0, 0, -600, -1200, -1200], 2000)).toBe(false);
  });

  it('starts again with another content', () => {
    let out = look(undefined, 'a', at(0, 400), at(0, 400), view);
    out = look(out.trace, 'b', at(0, 400), at(0, 400), view);
    expect(out.seen).toBe(false);
  });
});
