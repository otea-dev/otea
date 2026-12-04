// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedEvent } from '../activity.ts';
import { mount } from '../test-dom.tsx';
import { useQuestionNotice } from './question-notice.ts';

const raised = vi.hoisted(() => [] as { at?: string }[]);
vi.mock('../kit/pop/toast.tsx', async (actual) => ({
  ...(await actual<typeof import('../kit/pop/toast.tsx')>()),
  toast: (options: { at?: string }) => {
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

function Probe(o: { phone: boolean; talk: boolean }) {
  useQuestionNotice([asked(1)], {
    open: undefined,
    phone: o.phone,
    talk: o.talk,
    onAnswer: () => {},
  });
  return null;
}

// rc16 D-e448ca: on the phone the notice «te pregunta en CAM-1» stands under the top bar, which in
// Hablar is where its tabs and «Te toca ahora» are: it covered them until it went. There it stands
// above the composer, where every toast of Hablar stands.
describe('where the notice of an agent’s question stands on a phone', () => {
  it('is under the top bar on a page that keeps nothing there', () => {
    const view = mount(<Probe phone talk={false} />);
    expect(raised.map((r) => r.at)).toEqual(['top']);
    view.unmount();
  });

  it('is at the foot, above the composer, in Hablar', () => {
    const view = mount(<Probe phone talk />);
    expect(raised).toHaveLength(1);
    expect(raised[0]?.at).toBeUndefined();
    view.unmount();
  });

  it('is at the foot on the desk', () => {
    const view = mount(<Probe phone={false} talk={false} />);
    expect(raised[0]?.at).toBeUndefined();
    view.unmount();
  });
});
