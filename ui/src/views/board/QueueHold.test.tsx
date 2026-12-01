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
    expect(linked).toContain('CAM-3 waits for CAM-2, which waits for your review');
    expect(linked).toContain('no agent starts it yet');
    expect(linked).not.toContain('one change at a time');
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
