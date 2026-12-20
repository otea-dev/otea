import { describe, expect, it } from 'vitest';
import { type QueueBlock, queueLines } from './pending.ts';

const block = (first: string, waiting: string[], why?: QueueBlock['why']): QueueBlock => ({
  first,
  title: first,
  waitsFor: 'review',
  since: null,
  waiting,
  ...(why ? { why } : {}),
});

describe('what holds a board’s queue, said once for each thing that waits', () => {
  it('joins the blocks of one item linked as blocked by several into one line', () => {
    const lines = queueLines(
      ['PRU-2', 'PRU-3', 'PRU-4'].map((first) => block(first, ['PRU-1'], 'link')),
    );
    expect(lines).toEqual([
      {
        kind: 'held',
        item: 'PRU-1',
        by: [
          { first: 'PRU-2', waitsFor: 'review' },
          { first: 'PRU-3', waitsFor: 'review' },
          { first: 'PRU-4', waitsFor: 'review' },
        ],
      },
    ]);
  });

  it('gives each item its own line, and keeps a review that holds the queue as it was', () => {
    const lines = queueLines([
      block('A-1', ['A-2', 'A-3'], 'link'),
      block('A-4', ['A-3'], 'link'),
      block('A-5', ['A-6'], 'files'),
      block('A-7', ['A-8']),
    ]);
    expect(
      lines.map((line) =>
        line.kind === 'held' ? `${line.item}<-${line.by.length}` : line.block.first,
      ),
    ).toEqual(['A-2<-1', 'A-3<-2', 'A-5', 'A-7']);
  });
});
