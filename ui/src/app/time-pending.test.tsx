// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitingCount } from '../pending.ts';
import { mount, settle } from '../test-dom.tsx';
import { type LoadedData, useAppData } from './data.ts';

// Truth audit nb5: at the third minute of a board nobody works, the server's count went from 0 to 1
// and its stream sent a change; the open desk must read pending again on that event alone (no item
// moved, no reload) and show the new count. The server side of it is src/server/stream-time.test.ts.

class FakeSource {
  static all: FakeSource[] = [];
  static CLOSED = 2;
  readyState = 1;
  listeners = new Map<string, () => void>();
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSource.all.push(this);
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.readyState = 2;
  }
  emit(type: string) {
    this.listeners.get(type)?.();
  }
}

let served = 0;
const worker = {
  kind: 'worker',
  ref: 'cambios',
  title: 'cambios',
  since: '2026-11-30T10:00:00.000Z',
  items: ['CAM-1'],
};

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

let seen: LoadedData | undefined;
function Probe() {
  seen = useAppData();
  return null;
}

const countOf = (): number | undefined =>
  seen?.pending ? waitingCount({ all: [], now: Date.now(), pending: seen.pending }) : undefined;

beforeEach(() => {
  FakeSource.all = [];
  served = 0;
  seen = undefined;
  vi.stubGlobal('EventSource', FakeSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/pending')) {
        return json({
          count: served,
          entries: served === 0 ? [] : [worker],
          blocks: [],
          queues: [],
          assistant: null,
        });
      }
      if (url.includes('/api/agents')) return json({ agents: [] });
      if (url.includes('/api/assistant')) return json({ assistant: null });
      if (url.includes('/api/session')) return json({});
      return json([]);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('the open desk reads what waits for the person when the server says time moved it', () => {
  it('shows the new count after a change event and nothing else', async () => {
    const page = mount(createElement(Probe));
    const source = FakeSource.all[0];
    act(() => source?.emit('ready'));
    await settle();
    expect(countOf()).toBe(0);

    // The board's third minute passes on the server: its count is 1 and a change is sent.
    served = 1;
    act(() => source?.emit('change'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_700));
    });
    await settle();

    expect(countOf()).toBe(1);
    page.unmount();
  });
});
