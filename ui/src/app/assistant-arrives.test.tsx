// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, settle } from '../test-dom.tsx';
import { type LoadedData, useAppData } from './data.ts';

// The person pastes the assistant's text into an agent and watches the Assistant view. When the
// session takes the role, the server's stream says presence moved: the open desk reads the
// assistant again by itself and what it shows changes from «Todavía no hay asistente» (the card:
// `app.assistant === null`) to the assistant, with no reload. The server's half is
// src/server/stream.test.ts (a presence event when a session takes the role).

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

let taken = false;
const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

let seen: LoadedData | undefined;
function Probe() {
  seen = useAppData();
  return null;
}

beforeEach(() => {
  FakeSource.all = [];
  taken = false;
  seen = undefined;
  vi.stubGlobal('EventSource', FakeSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/assistant')) {
        return taken
          ? json({
              assistant: {
                name: 'sol',
                state: 'connected',
                since: null,
                pending: 0,
                waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
              },
              firstOpen: false,
              ownBoards: false,
            })
          : json({ assistant: null, firstOpen: true, ownBoards: false });
      }
      if (url.includes('/api/pending'))
        return json({ count: 0, entries: [], blocks: [], queues: [], assistant: null });
      if (url.includes('/api/agents')) return json({ agents: [] });
      if (url.includes('/api/session')) return json({});
      return json([]);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('an open desk when a session takes the assistant role', () => {
  it('goes from no assistant to the assistant on the stream’s presence event, with no reload', async () => {
    const page = mount(createElement(Probe));
    const source = FakeSource.all[0];
    act(() => source?.emit('ready'));
    await settle();
    expect(seen?.assistant).toBeNull();
    expect(seen?.firstOpen).toBe(true);

    // The session declares the role: the server sends change and presence.
    taken = true;
    act(() => {
      source?.emit('change');
      source?.emit('presence');
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_700));
    });
    await settle();

    expect(seen?.assistant?.name).toBe('sol');
    expect(seen?.firstOpen).toBe(false);
    page.unmount();
  });
});
