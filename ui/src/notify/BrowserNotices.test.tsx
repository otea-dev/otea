// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount } from '../test-dom.tsx';
import { BrowserNotices } from './BrowserNotices.tsx';

// The browser gives up on a stream an answer refused: a session that ended, the app signing in
// again, a server away behind a proxy. The notices come back by themselves, as the page's own do.

vi.mock('../app/context.tsx', () => ({ useApp: () => ({}) }));
vi.mock('../pending.ts', () => ({ waitingCount: () => 0 }));
vi.mock('./browser-notify.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./browser-notify.ts')>()),
  browserEnv: () => ({ permission: 'granted', electron: false, storage: undefined }),
  readOn: () => true,
}));

class FakeSource {
  static all: FakeSource[] = [];
  static CLOSED = 2;
  readyState = 0;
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
  fail(readyState: number) {
    this.readyState = readyState;
    this.listeners.get('error')?.();
  }
}

let page: Mounted | undefined;
beforeEach(() => {
  FakeSource.all = [];
  vi.stubGlobal('EventSource', FakeSource);
  vi.useFakeTimers();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the stream of notices', () => {
  it('is opened again after a refusal ends it, and left to the browser while it retries', () => {
    page = mount(<BrowserNotices />);
    expect(FakeSource.all).toHaveLength(1);

    act(() => FakeSource.all[0]?.fail(0));
    act(() => void vi.advanceTimersByTime(60_000));
    expect(FakeSource.all).toHaveLength(1);

    act(() => FakeSource.all[0]?.fail(FakeSource.CLOSED));
    act(() => void vi.advanceTimersByTime(10_000));

    expect(FakeSource.all).toHaveLength(2);
    expect(FakeSource.all[1]?.url).toContain('/api/notify/stream');
  });

  it('is not opened again once the page is left', () => {
    page = mount(<BrowserNotices />);
    act(() => FakeSource.all[0]?.fail(FakeSource.CLOSED));

    page.unmount();
    page = undefined;
    act(() => void vi.advanceTimersByTime(60_000));

    expect(FakeSource.all).toHaveLength(1);
  });
});
