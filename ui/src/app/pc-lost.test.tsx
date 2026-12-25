// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOW } from '../derive/fixtures.ts';
import { resetSync } from '../offline/sync-state.ts';
import { useOrbState } from '../orb/use-orb-state.ts';
import { testApp } from '../shell/test-app.ts';
import { mount, settle } from '../test-dom.tsx';
import { AppTestProvider } from './context.tsx';
import { type LoadedData, useAppData } from './data.ts';

// With Otea gone from the desk, what was last read of the assistant is not news: after a cut that
// lasts, the desk says nothing of it. A cut of a second or two (a restart, a network change) passes
// without a word.

vi.mock('../orb/orb-loop.ts', () => ({
  orbLoop: () => ({ setState: () => undefined }),
}));

class FakeSource {
  static last: FakeSource;
  static CLOSED = 2;
  readyState = 1;
  listeners = new Map<string, () => void>();
  constructor() {
    FakeSource.last = this;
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

let down = false;
let seen: LoadedData | undefined;
let mark = '';

function Data() {
  seen = useAppData();
  return null;
}
function Mark() {
  mark = useOrbState();
  return null;
}

beforeEach(() => {
  down = false;
  resetSync();
  vi.stubGlobal('EventSource', FakeSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (down) throw new TypeError('Failed to fetch');
      const url = String(input);
      const body = url.includes('/api/assistant')
        ? { assistant: null, ownBoards: false }
        : url.includes('/api/pending')
          ? { count: 0, entries: [], blocks: [], queues: [], assistant: null }
          : url.includes('/api/agents')
            ? { agents: [] }
            : url.includes('/api/conversation')
              ? { messages: [], more: false, takeovers: [], noteOrders: [], assistant: null }
              : url.includes('/api/session')
                ? {}
                : [];
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSync();
});

describe('the desk that loses Otea', () => {
  it('counts it lost once the cut lasts, never for a second or two, and no more once back', async () => {
    const page = mount(createElement(Data));
    await act(async () => FakeSource.last.emit('ready'));
    await settle();
    expect(seen?.pcLost).toBe(false);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    down = true;
    await act(async () => FakeSource.last.emit('error'));
    await pass(2_000);
    expect(seen?.pcLost).toBe(false);
    await pass(10_000);
    expect(seen?.pcLost).toBe(true);

    vi.useRealTimers();
    down = false;
    await act(async () => FakeSource.last.emit('ready'));
    await settle();
    expect(seen?.pcLost).toBe(false);
    page.unmount();
  });

  it('shows the assistant’s mark as away, though the last read said it was there', async () => {
    const assistant = {
      name: 'quill',
      state: 'listening' as const,
      since: null,
      pending: 0,
      waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
    };
    const open = async (pcLost: boolean) => {
      const page = mount(
        <AppTestProvider value={testApp({ now: NOW, assistant, pcLost })}>
          <Mark />
        </AppTestProvider>,
      );
      await settle();
      page.unmount();
      return mark;
    };
    expect(await open(false)).toBe('listening');
    expect(await open(true)).toBe('offline');
  });
});
