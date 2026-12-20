// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedEvent } from '../../activity.ts';
import { fetchAssistant } from '../../api.ts';
import { AppTestProvider } from '../../app/context.tsx';
import { AssistantHost } from '../../assistant/AssistantHost.tsx';
import type { Message } from '../../conversation.ts';
import { agent, item, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { useOrbState } from '../../orb/use-orb-state.ts';
import { resetProgressClock } from '../../progress.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import { HablarView } from './HablarView.tsx';

// What the assistant's mark does is observed where it is set: the shared loop.
const marks = vi.hoisted(() => ({ states: [] as string[] }));
vi.mock('../../orb/orb-loop.ts', () => ({
  orbLoop: () => ({
    add: () => () => undefined,
    setState: (state: string) => marks.states.push(state),
    state: () => marks.states.at(-1) ?? 'listening',
    count: () => 0,
    running: () => false,
  }),
}));

// B3, one clock: the thread, the header and the mark read one progress, at one time, and a limit
// of the stretch ends it with no event (no message, no change, no beat of the desk's clock).

const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();
const person: Message = {
  id: 1,
  by: 'tú',
  author: 'person',
  text: 'Haz una tarea',
  at: at(-1),
  replyTo: null,
  root: 1,
  kind: 'request',
  kindBy: null,
  links: ['PEN-1'],
  made: ['PEN-1'],
  attachments: [],
  delivery: 'read',
  readAt: at(2),
  options: [],
  recommended: null,
  action: null,
  unverified: false,
  optionText: [],
  closed: null,
  choice: null,
  heardAt: at(0),
  context: null,
  kindNews: false,
  topics: [],
  cites: null,
  citesGone: false,
};
const created: FeedEvent = {
  id: 1,
  itemId: 'PEN-1',
  type: 'created',
  actor: agent('quill'),
  at: at(11),
  data: {},
};
// In its wait while it works (a harness may keep a wait running in the background).
const listening = {
  name: 'quill',
  state: 'listening' as const,
  since: null,
  pending: 0,
  waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
};

let thread: Message[] = [person];
const conversation = (path: string) =>
  path.endsWith('/conversation')
    ? {
        messages: thread,
        more: false,
        takeovers: [],
        noteOrders: [],
        assistant: listening,
        waiting: listening.waiting,
      }
    : undefined;

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  marks.states.length = 0;
  thread = [person];
  stubServer((path) =>
    path.endsWith('/assistant') ? { assistant: listening } : conversation(path),
  );
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.useRealTimers();
  resetProgressClock();
  vi.unstubAllGlobals();
  setLanguage('en');
});

function OrbMark() {
  useOrbState();
  return null;
}

const app = (seconds: number, route: { view: 'hablar' | 'toca' }) =>
  testApp({
    now: NOW + seconds * 1000,
    assistant: listening,
    all: [item({ id: 'PEN-1' })],
    feed: [created],
    route,
  });

describe('the stretch ends on its clock', () => {
  it('ends the row and the mark together at the limit, with no event and no beat', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW + 30_000);
    page = mount(
      <AppTestProvider value={app(30, { view: 'hablar' })}>
        <OrbMark />
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    const thread = () => page?.root.querySelector('.hb-thinking')?.textContent ?? '';
    expect(thread()).toContain('PEN-1');
    expect(marks.states.at(-1)).toBe('thinking');

    // 125 s: in its wait for 114 s after its last sign (11 s), under the 2 min limit.
    await act(async () => {
      vi.setSystemTime(NOW + 125_000);
      await vi.advanceTimersByTimeAsync(95_000);
    });
    expect(thread()).toContain('PEN-1');
    expect(marks.states.at(-1)).toBe('thinking');

    // 135 s: past the limit (131 s). Nothing was sent, nothing changed: the clock alone moved.
    await act(async () => {
      vi.setSystemTime(NOW + 135_000);
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(thread()).toBe('');
    expect(marks.states.at(-1)).toBe('listening');
  });
});

// A phone with no PC shows the last it kept. What the assistant was doing then is no news: «read ·
// thinking…» under a message of days ago, from a copy, said it worked on something now.
describe('a phone that cannot reach the PC', () => {
  it('never says the assistant works on a message from what it kept', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW + 30_000);
    const cached = {
      ...app(30, { view: 'hablar' }),
      phone: true,
      sync: { offline: true, syncedAt: NOW },
    };
    page = mount(
      <AppTestProvider value={cached}>
        <OrbMark />
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    expect(page.root.querySelector('.hb-thinking')).toBeNull();
    expect(marks.states).not.toContain('thinking');

    // The same phone with the PC back says it again.
    page.unmount();
    page = mount(
      <AppTestProvider value={{ ...cached, sync: { offline: false, syncedAt: null } }}>
        <OrbMark />
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    expect(page.root.querySelector('.hb-thinking')?.textContent).toContain('PEN-1');
  });
});

describe('the mark’s words', () => {
  it('say the same as the header: it works, and a light runs on the button’s edge', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW + 60_000);
    page = mount(
      <AppTestProvider value={app(60, { view: 'hablar' })}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    const header = page.root.querySelector('.hb-status')?.textContent ?? '';
    expect(header).toContain('quill está trabajando');
    page.unmount();

    page = mount(
      <AppTestProvider value={app(60, { view: 'toca' })}>
        <AssistantHost />
      </AppTestProvider>,
    );
    await settle();
    await settle();
    expect(page.root.ownerDocument.getElementById('ask-status')?.textContent).toContain(
      'quill está trabajando',
    );
    expect(page.root.querySelector('.ask-btn')?.getAttribute('data-light')).toBe('working');
  });
});

describe('the mark’s words, when the server says it acted lately', () => {
  it('say what the header says with nothing held: it works', async () => {
    thread = [
      person,
      {
        ...person,
        id: 2,
        author: 'assistant',
        replyTo: 1,
        delivery: null,
        text: 'Listo.',
        at: at(40),
      },
    ];
    const acting = { ...listening, state: 'connected' as const, acting: true };
    const value = (route: { view: 'hablar' | 'toca' }) => ({
      ...app(60, route),
      assistant: acting,
    });
    page = mount(
      <AppTestProvider value={value({ view: 'hablar' })}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    expect(page.root.querySelector('.hb-status')?.textContent).toContain('quill está trabajando');
    page.unmount();
    page = mount(
      <AppTestProvider value={value({ view: 'toca' })}>
        <AssistantHost />
      </AppTestProvider>,
    );
    await settle();
    await settle();
    expect(page.root.ownerDocument.getElementById('ask-status')?.textContent).toContain(
      'quill está trabajando',
    );
  });
});

describe('a device whose clock is off', () => {
  it('reads how long ago from the PC’s clock, which the server says', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const now = Date.now();
    stubServer((path) =>
      path.endsWith('/assistant')
        ? { assistant: listening, now: new Date(now + 300_000).toISOString() }
        : conversation(path),
    );
    const read = await fetchAssistant(new AbortController().signal);
    expect(Math.abs(read.skew - 300_000)).toBeLessThan(2_000);

    // The phone's clock says 30 s after the message; the PC's says 330 s: the stretch is over.
    vi.setSystemTime(NOW + 30_000);
    page = mount(
      <AppTestProvider value={{ ...app(30, { view: 'hablar' }), skew: 300_000 }}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    expect(page.root.querySelector('.hb-thinking')).toBeNull();
  });
});
