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

// A page: its signature (here, its words) and its words.
const pages = (...texts: string[]) => texts.map((text) => ({ sign: text, text }));

describe('the pages of a PDF against the round before', () => {
  it('marks only the pages whose content changed', () => {
    expect(pairPages(pages('a', 'b', 'c'), pages('a', 'B', 'c'))).toEqual({
      pages: [
        { after: 0, before: 0, change: 'same' },
        { after: 1, before: 1, change: 'changed' },
        { after: 2, before: 2, change: 'same' },
      ],
      removed: [],
    });
  });

  it('says an inserted page is new, without calling every page after it changed', () => {
    const { pages: out, removed } = pairPages(pages('a', 'b', 'c'), pages('a', 'x', 'b', 'c'));
    expect(out.map((p) => [p.change, p.before])).toEqual([
      ['same', 0],
      ['new', null],
      ['same', 1],
      ['same', 2],
    ]);
    expect(removed).toEqual([]);
  });

  it('tells an inserted page from the rewritten one beside it by the words they share', () => {
    const returns = 'Returns are free for thirty days from the delivery of the order';
    const { pages: out, removed } = pairPages(
      pages('cover', returns, 'end'),
      pages(
        'cover',
        'Shipping is free above forty euros in the whole country',
        'Returns are free for sixty days from the delivery of the order, with no label',
        'end',
      ),
    );
    expect(out.map((p) => [p.change, p.before])).toEqual([
      ['same', 0],
      ['new', null],
      ['changed', 1],
      ['same', 2],
    ]);
    expect(removed).toEqual([]);
  });

  it('lists the pages that were taken out', () => {
    expect(pairPages(pages('a', 'b', 'c'), pages('a', 'c')).removed).toEqual([1]);
  });

  it('claims no removal and no new page where only part of the documents was compared', () => {
    // A page put in at the start: the last page compared of the old one is further on in the new one.
    const inserted = pairPages(pages('a', 'b', 'c'), pages('x', 'a', 'b'), {
      before: true,
      after: true,
    });
    expect(inserted.removed).toEqual([]);
    // A page taken out at the start: the last page compared of the new one is further on in the old.
    const taken = pairPages(pages('a', 'b', 'c'), pages('b', 'c', 'd words of page four'), {
      before: true,
      after: true,
    });
    expect(taken.pages.at(-1)).toEqual({ after: 2, before: null, change: 'uncompared' });
    // What was taken out well before the cut is still said.
    expect(taken.removed).toEqual([0]);
  });

  it('lists the changed and new pages first, then the ones not compared', () => {
    const { pages: out } = pairPages(pages('a', 'b', 'c'), pages('a', 'b', 'C', 'd'));
    expect(
      listOrder([...out, { after: 4, before: null, change: 'uncompared' }]).map((p) => p.after),
    ).toEqual([2, 3, 4, 0, 1]);
  });
});
