// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeDrafts, forgetDraftsForTests, unsentIn } from '../components/review/unsent.ts';
import { mount, settle } from '../test-dom.tsx';
import { useAppData } from './data.ts';

// Words typed in a review and not sent are kept for as long as their item is open: once the app
// reads it closed (done or dropped) they are put away, and no other item's are.

class FakeSource {
  static CLOSED = 2;
  readyState = 1;
  addEventListener() {}
  close() {}
}

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

const item = (id: string, more: object = {}) => ({
  id,
  collection: 'Tasks',
  type: 'item',
  title: id,
  fields: {},
  state: 'do',
  turn: 'human',
  lease: null,
  ...more,
});

function Probe() {
  useAppData();
  return null;
}

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (/\/api\/project(\?|$)/.test(url)) return json({ id: 'p1', name: 'p', lang: 'en' });
      if (/\/api\/items(\?|$)/.test(url))
        return json([
          item('CAM-1', { state: 'done', turn: 'none', closes: 'done' }),
          item('CAM-2'),
        ]);
      if (url.includes('/api/agents')) return json({ agents: [] });
      if (url.includes('/api/assistant')) return json({ assistant: null });
      if (url.includes('/api/session')) return json({});
      return json([]);
    }),
  );
});
afterEach(() => {
  forgetDraftsForTests();
  vi.unstubAllGlobals();
});

describe('words kept for an item', () => {
  it('go once the app reads it closed, never one still open', async () => {
    for (const id of ['CAM-1', 'CAM-2'])
      changeDrafts('p1', id, (all) => all.set('a', { text: 'half a note' }));

    const page = mount(createElement(Probe));
    for (let i = 0; i < 20 && unsentIn('p1', 'CAM-1').drafts; i++) await settle();

    expect(unsentIn('p1', 'CAM-1').drafts).toBe(0);
    expect(unsentIn('p1', 'CAM-2').drafts).toBe(1);
    page.unmount();
  });
});
