import { describe, expect, it } from 'vitest';
import { listOrder, pageText, pairPages } from './pdf-compare.ts';

const line = (str: string, y: number, hasEOL = true) => ({
  str,
  hasEOL,
  height: 10,
  transform: [10, 0, 0, 10, 40, y],
});

describe('the text of a page', () => {
  it('keeps lines together and parts paragraphs by the gap between them', () => {
    expect(
      pageText([
        line('Returns are free', 700),
        line('for thirty days.', 688),
        line('Shipping', 650),
      ]),
    ).toBe('Returns are free for thirty days.\n\nShipping');
  });

  it('joins the pieces of a line the file splits', () => {
    expect(pageText([line('Free ', 700, false), line('returns', 700)])).toBe('Free returns');
  });
});

describe('the pages of a PDF against the round before', () => {
  it('marks only the pages whose content changed', () => {
    expect(pairPages(['a', 'b', 'c'], ['a', 'B', 'c'])).toEqual({
      pages: [
        { after: 0, before: 0, change: 'same' },
        { after: 1, before: 1, change: 'changed' },
        { after: 2, before: 2, change: 'same' },
      ],
      removed: [],
    });
  });

  it('says an inserted page is new, without calling every page after it changed', () => {
    const { pages, removed } = pairPages(['a', 'b', 'c'], ['a', 'x', 'b', 'c']);
    expect(pages.map((p) => [p.change, p.before])).toEqual([
      ['same', 0],
      ['new', null],
      ['same', 1],
      ['same', 2],
    ]);
    expect(removed).toEqual([]);
  });

  it('lists the pages that were taken out', () => {
    expect(pairPages(['a', 'b', 'c'], ['a', 'c']).removed).toEqual([1]);
  });

  it('lists the changed and new pages first', () => {
    const { pages } = pairPages(['a', 'b', 'c'], ['a', 'b', 'C', 'd']);
    expect(listOrder(pages).map((p) => p.after)).toEqual([2, 3, 0, 1]);
  });
});
