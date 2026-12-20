import { describe, expect, it } from 'vitest';
import type { Pending } from '../../../../src/core/pending.ts';
import { ago } from '../../derive/fixtures.ts';
import { renderIn, testApp } from '../../shell/test-app.ts';
import { QueueHold } from './QueueHold.tsx';

const pending = (blocks: Pending['blocks']): Pending => ({
  count: 1,
  entries: [],
  blocks,
  queues: [],
  assistant: null,
});

const hold = {
  first: 'CAM-2',
  title: 'Sort by recent',
  waitsFor: 'review' as const,
  since: ago(60),
  waiting: ['CAM-3', 'CAM-4', 'CAM-5'],
};

// F4 (field study 3): on a board that works straight on main, one review held the whole queue for
// 17 to 25 minutes and nothing said so but «lands after CAM-2» on each row.
describe('what holds a board’s queue', () => {
  it('says on the board which review holds it, and what waits behind it', () => {
    const html = renderIn(
      testApp({ pending: pending([hold]) }),
      <QueueHold ids={['CAM-2', 'CAM-3', 'CAM-4', 'CAM-5']} />,
    );

    expect(html).toContain('CAM-2 waits for your review');
    expect(html).toContain('CAM-3, CAM-4, and CAM-5 wait behind it');
    expect(html).toContain('this board takes one change at a time');
  });

  // Truth audit rc12 (D-6affee, D-de74cd): why an item waits is said as it is, not as the board's one
  // rule: the same files (the land order), or a link that blocks it.
  it('says why: the same files, or a link, never the one-at-a-time rule for them', () => {
    const files = renderIn(
      testApp({
        pending: pending([{ ...hold, why: 'files', waiting: ['CAM-3'] }]),
      }),
      <QueueHold ids={['CAM-2', 'CAM-3']} />,
    );
    expect(files).toContain('CAM-3 (approved) waits behind it because they change the same files');
    expect(files).toContain('comes back to you once, for that merge');
    expect(files).not.toContain('one change at a time');

    const linked = renderIn(
      testApp({ pending: pending([{ ...hold, why: 'link', waiting: ['CAM-3'] }]) }),
      <QueueHold ids={['CAM-2', 'CAM-3']} />,
    );
    expect(linked).toContain('waits for you to review 1 item');
    expect(linked).toContain('>CAM-2</a>');
    expect(linked).not.toContain('one change at a time');
  });

  // The same sentence said six times, once for each review that blocks the item (PRU-1 espera a PRU-2,
  // que espera tu revisión: ...): one line for the item that waits, each blocker a link.
  it('says one line for an item held by several reviews, each one linked', () => {
    const blocker = (first: string) => ({
      ...hold,
      first,
      why: 'link' as const,
      waiting: ['PRU-1'],
    });
    const html = renderIn(
      testApp({
        pending: pending(['PRU-2', 'PRU-3', 'PRU-4', 'PRU-5', 'PRU-6', 'PRU-7'].map(blocker)),
      }),
      <QueueHold ids={['PRU-1']} />,
    );
    expect(html.match(/<p>/g)).toHaveLength(1);
    expect(html).toContain('waits for you to review 6 items');
    for (const id of ['PRU-2', 'PRU-3', 'PRU-4'])
      expect(html).toContain(`href="#/i/${id}">${id}</a>`);
    expect(html).toContain('and 3 more');
    expect(html).not.toContain('PRU-7');
  });

  // The board says what Te espera and `otea pending` say: the lines are made from every block, then the
  // board keeps those of its items. Cut first, an item held by two reviews read as held by one.
  it('says the same line as Te espera for an item held from another board too', () => {
    const blocks = ['ART-2', 'CAM-2'].map((first) => ({
      ...hold,
      first,
      why: 'link' as const,
      waiting: ['CAM-3'],
    }));
    const html = renderIn(testApp({ pending: pending(blocks) }), <QueueHold ids={['CAM-3']} />);
    expect(html).toContain('waits for you to review 2 items');
    expect(html).toContain('>ART-2</a>');
    expect(html).toContain('>CAM-2</a>');

    // The blocker's own board never reads half of it («waits for you to review CAM-2» of the two).
    const blockers = renderIn(testApp({ pending: pending(blocks) }), <QueueHold ids={['CAM-2']} />);
    expect(blockers).toBe('');
  });

  it('says nothing on a board that holds none of the items', () => {
    const html = renderIn(
      testApp({ pending: pending([hold]) }),
      <QueueHold ids={['ART-1', 'ART-2']} />,
    );

    expect(html).toBe('');
  });

  it('says nothing before Otea has told, or when nothing holds a queue', () => {
    expect(renderIn(testApp(), <QueueHold ids={['CAM-2']} />)).toBe('');
    expect(renderIn(testApp({ pending: pending([]) }), <QueueHold ids={['CAM-2']} />)).toBe('');
  });
});
