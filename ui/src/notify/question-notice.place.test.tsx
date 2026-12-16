// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedEvent } from '../activity.ts';
import { mount } from '../test-dom.tsx';
import { useQuestionNotice } from './question-notice.ts';

const raised = vi.hoisted(() => [] as { msg: unknown }[]);
vi.mock('../kit/pop/toast.tsx', async (actual) => ({
  ...(await actual<typeof import('../kit/pop/toast.tsx')>()),
  toast: (options: { msg: unknown }) => {
    raised.push(options);
  },
}));

afterEach(() => {
  raised.length = 0;
});

const asked = (id: number): FeedEvent => ({
  id,
  type: 'question_asked',
  actor: { kind: 'agent', name: 'kitop' },
  at: new Date(Date.now() + 1000).toISOString(),
  data: {},
  itemId: `CAM-${id}`,
});

function Probe(o: { listed: boolean; open?: string }) {
  useQuestionNotice([asked(1)], { open: o.open, listed: o.listed, onAnswer: () => {} });
  return null;
}

// «kitop te pregunta en CAM-1» tells the person who is elsewhere. On Te toca and Hablar the question
// is listed and counted already, and on its own page it is the page: no notice repeats it there.
describe('when the notice of an agent’s question stands', () => {
  it('stands where the question is not in view', () => {
    const view = mount(<Probe listed={false} />);
    expect(raised).toHaveLength(1);
    view.unmount();
  });

  it('does not stand where the page lists what waits (Te toca, Hablar)', () => {
    const view = mount(<Probe listed />);
    expect(raised).toHaveLength(0);
    view.unmount();
  });

  it('does not stand over the item it is about', () => {
    const view = mount(<Probe listed={false} open="CAM-1" />);
    expect(raised).toHaveLength(0);
    view.unmount();
  });
});
