// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import type { Message } from '../../conversation.ts';
import { NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import { HablarView } from './HablarView.tsx';
import { forgetOutbox } from './outbox.ts';

// A long conversation: the server gives it a page at a time, newest first, and the page of the
// newest moves on with each message. What the person has on the page stays on it.

vi.mock('../../orb/orb-loop.ts', () => ({
  orbLoop: () => ({
    add: () => () => undefined,
    setState: () => undefined,
    state: () => 'listening',
    count: () => 0,
    running: () => false,
  }),
}));

// Each message's own menu is drawn with its row: a menu drawn is a row drawn.
const drawn = vi.hoisted(() => [] as number[]);
vi.mock('./TopicMarks.tsx', async (load) => {
  const real = await load<typeof import('./TopicMarks.tsx')>();
  return {
    ...real,
    MessageMenu: (props: Parameters<typeof real.MessageMenu>[0]) => {
      drawn.push(props.message.id);
      return <real.MessageMenu {...props} />;
    },
  };
});

const message = (id: number): Message => {
  const author = id % 2 === 1 ? 'person' : 'assistant';
  const at = new Date(NOW - 3_600_000 + id * 1000).toISOString();
  return {
    id,
    author,
    by: author === 'person' ? 'tú' : 'quill',
    text: `message ${id}`,
    at,
    replyTo: author === 'assistant' ? id - 1 : null,
    root: author === 'assistant' ? id - 1 : id,
    kind: null,
    kindBy: null,
    links: [],
    made: [],
    attachments: [],
    delivery: author === 'person' ? 'read' : null,
    readAt: author === 'person' ? at : null,
    options: [],
    recommended: null,
    action: null,
    unverified: false,
    optionText: [],
    closed: null,
    choice: null,
    heardAt: author === 'person' ? at : null,
    context: null,
    kindNews: false,
    topics: [],
    cites: null,
    citesGone: false,
  };
};

const assistant = {
  name: 'quill',
  state: 'listening' as const,
  since: null,
  pending: 0,
  waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
};

let thread: Message[] = [];
let page: Mounted | undefined;
let changed: () => void = () => undefined;
let ticked: () => void = () => undefined;

const say = (from: number, to: number) => {
  for (let id = from; id <= to; id++) thread = [...thread, message(id)];
};

beforeEach(() => {
  setLanguage('en');
  forgetOutbox();
  localStorage.clear();
  localStorage.setItem('otea.motion', 'reduced');
  thread = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://127.0.0.1');
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (url.pathname.endsWith('/assistant')) return json({ assistant });
    if (!url.pathname.endsWith('/conversation')) return json({ error: { code: 'not_found' } }, 404);
    const limit = Number(url.searchParams.get('limit') ?? 100);
    const before = Number(url.searchParams.get('before') ?? Number.POSITIVE_INFINITY);
    const since = url.searchParams.get('since');
    const held = thread.filter((each) => each.id < before && each.id > Number(since ?? 0));
    return json({
      // As the server: the ones after `since` come oldest first, else the newest.
      messages: since === null ? held.slice(-limit) : held.slice(0, limit),
      more: held.length > limit,
      takeovers: [],
      noteOrders: [],
      assistant,
      waiting: assistant.waiting,
    });
  });
});

afterEach(() => {
  page?.unmount();
  page = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

function Page() {
  const [value, setValue] = useState<App>(() =>
    testApp({
      now: NOW,
      route: { view: 'hablar' },
      assistant,
      project: { id: 'p1', name: 'p1', icon: null },
    }),
  );
  changed = () => setValue((was) => ({ ...was, version: was.version + 1 }));
  ticked = () => setValue((was) => ({ ...was, now: was.now + 30_000 }));
  return (
    <AppTestProvider value={value}>
      <HablarView />
    </AppTestProvider>
  );
}

async function open() {
  page = mount(<Page />);
  await settle();
  return page.root;
}

// The project changed: the page reads again.
async function change() {
  await act(async () => changed());
  await settle();
  await settle();
}

const shown = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.hb-lanes > article.hb-turn')].map((row) =>
    Number(row.dataset.k?.slice(2)),
  );
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe('a long conversation as new messages land', () => {
  it('keeps what was on the page: nothing above the reading goes', async () => {
    say(1, 150);
    const root = await open();
    expect(shown(root)).toEqual(range(51, 150));

    say(151, 152);
    await change();

    expect(shown(root)).toEqual(range(51, 152));
  });

  it('leaves no gap between the earlier pages asked for and the newest', async () => {
    say(1, 150);
    const root = await open();
    await press(root.querySelector('button.hb-earlier'));
    expect(shown(root)).toEqual(range(1, 150));

    say(151, 152);
    await change();

    expect(shown(root)).toEqual(range(1, 152));
    expect(root.querySelector('button.hb-earlier')).toBeNull();
  });

  it('takes away one the server no longer has', async () => {
    say(1, 150);
    const root = await open();
    thread = thread.filter((each) => each.id !== 150);
    await change();

    expect(shown(root)).not.toContain(150);
    expect(shown(root).at(-1)).toBe(149);
  });

  it('never stands two stretches as one: after more than a page at once, earlier ones are asked for', async () => {
    say(1, 120);
    const root = await open();
    say(121, 320);
    await change();

    expect(shown(root)).toEqual(range(221, 320));
    expect(root.querySelector('button.hb-earlier')).not.toBeNull();
  });

  it('shows what the server says now of the messages that left the newest hundred', async () => {
    say(1, 320);
    const root = await open();
    // Every earlier page: far more than one read brings.
    await press(root.querySelector('button.hb-earlier'));
    await press(root.querySelector('button.hb-earlier'));
    await press(root.querySelector('button.hb-earlier'));
    expect(shown(root)).toEqual(range(1, 320));

    thread = thread
      .filter((each) => each.id !== 7)
      .map((each) =>
        each.id === 3 || each.id === 215 ? { ...each, text: `said of ${each.id} since` } : each,
      );
    // Past every pace a read waits for.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      await act(async () => changed());
      for (let i = 0; i < 4; i++) {
        await act(async () => vi.advanceTimersByTimeAsync(5_000));
        await act(async () => new Promise((resolve) => setImmediate(resolve)));
      }
    } finally {
      vi.useRealTimers();
    }
    await settle();

    expect(root.textContent).toContain('said of 3 since');
    expect(root.textContent).toContain('said of 215 since');
    expect(shown(root)).toEqual(range(1, 320).filter((id) => id !== 7));
  });

  it('draws again only the rows that changed', async () => {
    say(1, 60);
    const root = await open();
    drawn.length = 0;

    await act(async () => ticked());
    expect(drawn).toEqual([]);

    say(61, 62);
    await change();
    expect(shown(root).at(-1)).toBe(62);
    expect(drawn.filter((id) => id < 59)).toEqual([]);
  });
});
