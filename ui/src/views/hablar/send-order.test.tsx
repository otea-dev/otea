// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantLink, LiveEvent } from '../../../../src/core/assistant-link.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import type { Message } from '../../conversation.ts';
import { NOW } from '../../derive/fixtures.ts';
import { setLanguage, t } from '../../i18n/i18n.ts';
import { type Live, liveAfter, setLive } from '../../live.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import { HablarView } from './HablarView.tsx';
import { forgetOutbox } from './outbox.ts';

// What the person writes where Otea holds the assistant: it is in the thread as they send it, at
// the foot, and nothing of the assistant's stands before it or moves it. The server's answers are
// held back and let go one by one, and the live events come in the worst order.

vi.mock('../../orb/orb-loop.ts', () => ({
  orbLoop: () => ({
    add: () => () => undefined,
    setState: () => undefined,
    state: () => 'listening',
    count: () => 0,
    running: () => false,
  }),
}));

const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();

const message = (over: Partial<Message> & Pick<Message, 'id' | 'author' | 'text'>): Message => ({
  by: over.author === 'person' ? 'tú' : 'quill',
  at: at(over.id),
  replyTo: null,
  root: over.id,
  kind: null,
  kindBy: null,
  links: [],
  made: [],
  attachments: [],
  delivery: over.author === 'person' ? 'read' : null,
  readAt: null,
  options: [],
  recommended: null,
  action: null,
  unverified: false,
  optionText: [],
  closed: null,
  choice: null,
  heardAt: over.author === 'person' ? (over.at ?? at(over.id)) : null,
  context: null,
  kindNews: false,
  topics: [],
  cites: null,
  citesGone: false,
  ...over,
});

const READY: AssistantLink = {
  mode: 'direct',
  chosen: true,
  harness: 'claude',
  harnessName: 'Claude Code',
  state: 'ready',
  models: [{ id: 'sonnet', name: 'Sonnet 5.6', efforts: ['low'] }],
  model: 'sonnet',
  effort: 'low',
  permission: 'auto',
  permissions: ['ask', 'auto', 'full'],
};

const assistant = {
  name: 'quill',
  state: 'listening' as const,
  since: null,
  pending: 0,
  waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
};

type Gate = { wait: Promise<void>; go: () => void };
const gate = (): Gate => {
  let go = () => {};
  const wait = new Promise<void>((done) => {
    go = done;
  });
  return { wait, go };
};

// The server: what it holds, what its next answers wait for, and how a send ends.
// `lost`: stored, and the answer never comes back. `refused` and `taken`: a 400 and a 409.
type How = 'ok' | 'refused' | 'lost' | 'taken';
let thread: Message[] = [];
let reads: Gate | undefined;
let posts: Gate | undefined;
let how: How = 'ok';
let keys: string[] = [];
let page: Mounted | undefined;
let live: Live = { turn: null };

const stored = new Map<string, Message>();

function serve() {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = (init.method ?? 'GET').toUpperCase();
    const path = new URL(url, 'http://127.0.0.1').pathname;
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (method === 'GET') {
      if (path.endsWith('/assistant')) return json({ assistant });
      if (!path.endsWith('/conversation')) return json({ error: { code: 'not_found' } }, 404);
      // What the server holds as it is asked, however long the answer takes.
      const messages = [...thread];
      await reads?.wait;
      return json({
        messages,
        more: false,
        takeovers: [],
        noteOrders: [],
        assistant,
        waiting: assistant.waiting,
      });
    }
    if (!path.endsWith('/conversation/messages')) return json({});
    const key = (init.headers as Record<string, string>)['idempotency-key'] ?? '';
    keys.push(key);
    const mine = how;
    const form = init.body instanceof FormData ? init.body : undefined;
    const body = JSON.parse(String(form ? form.get('message') : init.body)) as { text: string };
    let made = stored.get(key);
    const replayed = made !== undefined;
    if (!made && (mine === 'ok' || mine === 'lost')) {
      const id = Math.max(0, ...thread.map((m) => m.id)) + 1;
      const files = (form?.getAll('file') ?? []) as File[];
      made = message({
        id,
        author: 'person',
        text: body.text,
        // After the turns these tests begin, as the server's clock would have it.
        at: at(40 + id),
        delivery: 'pending',
        heardAt: null,
        attachments: files.map((file, index) => ({
          id: id * 100 + index,
          name: file.name,
          contentType: file.type,
          kind: 'file',
          size: file.size,
          sha256: 'x',
        })),
      });
      stored.set(key, made);
      thread = [...thread, made];
    }
    await posts?.wait;
    if (mine === 'refused') return json({ error: { code: 'invalid', message: 'no' } }, 400);
    if (mine === 'taken') return json({ error: { code: 'already_exists', message: 'taken' } }, 409);
    if (mine === 'lost') throw new TypeError('network');
    return json(made, replayed ? 200 : 201);
  });
}

const old = [
  message({ id: 1, author: 'person', text: 'Limpia los logs' }),
  message({ id: 2, author: 'assistant', text: 'Listo.', replyTo: 1, root: 1 }),
];

beforeEach(() => {
  setLanguage('es');
  forgetOutbox();
  localStorage.clear();
  // all at once: these tests read what is on the page, not the pace
  localStorage.setItem('otea.motion', 'reduced');
  thread = [...old];
  stored.clear();
  reads = undefined;
  posts = undefined;
  how = 'ok';
  keys = [];
  live = { turn: null };
  setLive(live);
  serve();
});
afterEach(() => {
  reads?.go();
  posts?.go();
  page?.unmount();
  page = undefined;
  setLive({ turn: null });
  localStorage.clear();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const app = () =>
  testApp({
    now: NOW + 60_000,
    route: { view: 'hablar' },
    assistant,
    assistantLink: READY,
    project: { id: 'p1', name: 'p1', icon: null },
  });

function Page() {
  const [value] = useState<App>(app);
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

const say = async (event: LiveEvent) => {
  await act(async () => {
    live = liveAfter(live, event);
    setLive(live);
  });
  await settle();
};
const begin = (answers: number[], since = 30) =>
  say({ type: 'begun', turn: { id: 't1', answers, since: at(since), text: '' } });

const box = (root: HTMLElement) =>
  root.querySelector('.hb-composer textarea') as HTMLTextAreaElement;
const send = async (root: HTMLElement, words: string) => {
  await typeInto(box(root), words);
  await press(root.querySelector('.hb-composer .hb-send'));
};
const release = async (held: Gate) => {
  held.go();
  await settle();
};

// The thread as it reads, top to bottom.
const rows = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.hb-lanes > .hb-turn')].map((row) => {
    if (row.dataset.k === 'live') return '(writing)';
    const mine = row.querySelector('.hb-mine');
    if (mine) return mine.textContent ?? '';
    return `a: ${row.querySelector('.hb-body')?.textContent?.includes('Listo.') ? 'Listo.' : 'answer'}`;
  });
const rowOf = (root: HTMLElement, words: string) =>
  [...root.querySelectorAll<HTMLElement>('.hb-lanes > .hb-turn')].filter((row) =>
    row.querySelector('.hb-mine')?.textContent?.includes(words),
  );
const sending = (row: HTMLElement | undefined) =>
  row?.textContent?.includes(t('hablar.sending')) ?? false;

describe('what the person sends', () => {
  it('is at the foot at once, marked as on its way, with the box empty', async () => {
    posts = gate();
    reads = undefined;
    const root = await open();
    reads = gate();
    await send(root, 'Hola');

    expect(rows(root)).toEqual(['Limpia los logs', 'a: Listo.', 'Hola']);
    expect(sending(rowOf(root, 'Hola')[0])).toBe(true);
    expect(box(root).value).toBe('');
    expect(box(root).disabled).toBe(false);
  });

  it('is never preceded by the assistant’s row, and the answer of the send takes its place', async () => {
    const root = await open();
    posts = gate();
    reads = gate();
    await send(root, 'Hola');
    const row = rowOf(root, 'Hola')[0];

    // The turn begins before the send is answered and before the thread is read again.
    await begin([3]);
    expect(root.querySelector('[data-k="live"]')).toBeNull();
    expect(rows(root).at(-1)).toBe('Hola');

    await release(posts);
    expect(rows(root)).toEqual(['Limpia los logs', 'a: Listo.', 'Hola', '(writing)']);
    expect(rowOf(root, 'Hola')).toHaveLength(1);
    expect(rowOf(root, 'Hola')[0]).toBe(row);
    expect(sending(row)).toBe(false);

    await release(reads);
    expect(rows(root)).toEqual(['Limpia los logs', 'a: Listo.', 'Hola', '(writing)']);
    expect(rowOf(root, 'Hola')[0]).toBe(row);
  });

  it('is one row when the thread brings it before the send is answered', async () => {
    const root = await open();
    posts = gate();
    await send(root, 'Hola');
    const row = rowOf(root, 'Hola')[0];
    // The turn reads the thread at once, which holds the message already.
    await begin([3]);

    expect(rowOf(root, 'Hola')).toHaveLength(1);
    expect(rowOf(root, 'Hola')[0]).toBe(row);
    expect(rows(root).at(-1)).toBe('(writing)');

    await release(posts);
    expect(rowOf(root, 'Hola')).toEqual([row]);
  });

  it('stands below the answer being written, which does not move', async () => {
    const root = await open();
    await begin([1]);
    await say({ type: 'text', turn: 't1', text: 'Estoy en ello.' });
    const writing = root.querySelector('[data-k="live"]');
    posts = gate();
    reads = gate();
    await send(root, 'Otra cosa');

    expect(rows(root)).toEqual(['Limpia los logs', 'a: Listo.', '(writing)', 'Otra cosa']);
    await release(posts);
    expect(rows(root)).toEqual(['Limpia los logs', 'a: Listo.', '(writing)', 'Otra cosa']);
    expect(root.querySelector('[data-k="live"]')).toBe(writing);
  });

  it('stays below that answer once it is recorded, and after the page loads again', async () => {
    thread = [message({ id: 1, author: 'person', text: 'Limpia los logs' })];
    const root = await open();
    await begin([1]);
    await say({ type: 'text', turn: 't1', text: 'Los limpié.' });
    await send(root, 'Otra cosa');
    expect(rows(root)).toEqual(['Limpia los logs', '(writing)', 'Otra cosa']);

    thread = [
      ...thread,
      message({ id: 3, author: 'assistant', text: 'Los limpié.', replyTo: 1, root: 1, at: at(50) }),
    ];
    await say({ type: 'done', turn: 't1', message: 3 });
    await send(root, 'Y otra');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(rows(root)).toEqual(['Limpia los logs', 'a: answer', 'Otra cosa', 'Y otra']);

    // Loaded again, with the message heard only after that answer was written.
    thread = thread.map((m) => (m.text === 'Otra cosa' ? { ...m, heardAt: at(90) } : m));
    page?.unmount();
    forgetOutbox();
    setLive({ turn: null });
    const again = await open();
    expect(rows(again).slice(0, 3)).toEqual(['Limpia los logs', 'a: answer', 'Otra cosa']);
  });

  it('is answered by the record as soon as the turn ends, with no news of a change', async () => {
    thread = [message({ id: 1, author: 'person', text: 'Limpia los logs' })];
    const root = await open();
    await begin([1]);
    await say({ type: 'text', turn: 't1', text: 'Los limpié.' });
    thread = [
      ...thread,
      message({ id: 2, author: 'assistant', text: 'Los limpié.', replyTo: 1, root: 1, at: at(50) }),
    ];
    await say({ type: 'done', turn: 't1', message: 2 });
    await settle();

    expect(rows(root)).toEqual(['Limpia los logs', 'a: answer']);
  });

  it('keeps the answer where it was when the next turn begins before the thread has it', async () => {
    thread = [message({ id: 1, author: 'person', text: 'Limpia los logs' })];
    const root = await open();
    await begin([1]);
    await say({ type: 'text', turn: 't1', text: 'Los limpié.' });
    await send(root, 'Otra cosa');
    reads = gate();

    // What was sent is message 2: the answer is recorded after it, as 3, and the next turn takes it.
    await say({ type: 'done', turn: 't1', message: 3 });
    await say({
      type: 'begun',
      turn: { id: 't2', answers: [2], since: at(60), text: '' },
    });

    expect(rows(root)).toEqual(['Limpia los logs', 'a: answer', 'Otra cosa', '(writing)']);
    const answer = root.querySelectorAll('.hb-lanes > .hb-turn')[1] as HTMLElement;
    expect(answer.textContent).toContain('Los limpié.');

    thread = [
      ...thread,
      message({ id: 3, author: 'assistant', text: 'Los limpié.', replyTo: 1, root: 1, at: at(50) }),
    ];
    await release(reads);
    expect(rows(root)).toEqual(['Limpia los logs', 'a: answer', 'Otra cosa', '(writing)']);
    expect(root.querySelectorAll('.hb-lanes > .hb-turn')[1]).toBe(answer);
  });

  it('waits for a message sent from somewhere else before drawing the answer to it', async () => {
    const root = await open();
    thread = [...thread, message({ id: 3, author: 'person', text: 'Desde el teléfono' })];
    reads = gate();
    await begin([3]);
    expect(root.querySelector('[data-k="live"]')).toBeNull();

    await release(reads);
    expect(rows(root).slice(-2)).toEqual(['Desde el teléfono', '(writing)']);
  });

  it('does not hide the answer for good when the message is not there to be read', async () => {
    const root = await open();
    await begin([9]);
    await settle();
    expect(root.querySelector('[data-k="live"]')).not.toBeNull();
  });

  it('gives the words back, before what was typed meanwhile, when it is refused', async () => {
    const root = await open();
    posts = gate();
    how = 'refused';
    await send(root, 'Hola');
    await typeInto(box(root), 'y además');
    await release(posts);

    expect(rowOf(root, 'Hola')).toHaveLength(0);
    expect(box(root).value).toBe('Hola\ny además');
    expect(root.querySelector('.hb-err')?.textContent).toContain('no');
  });

  it('is sent again under the same key, and is one message, when its answer was lost', async () => {
    const root = await open();
    how = 'lost';
    await send(root, 'Hola');
    expect(box(root).value).toBe('Hola');
    expect(root.querySelector('.hb-err')).not.toBeNull();

    // The thread has it meanwhile; the same send again.
    how = 'ok';
    posts = gate();
    await begin([3]);
    await press(root.querySelector('.hb-composer .hb-send'));
    expect(rowOf(root, 'Hola')).toHaveLength(1);
    await release(posts);
    expect(rowOf(root, 'Hola')).toHaveLength(1);
    expect(sending(rowOf(root, 'Hola')[0])).toBe(false);
    expect(box(root).value).toBe('');
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('is one row, with the box empty, when its key was taken already', async () => {
    const root = await open();
    how = 'lost';
    await send(root, 'Hola');
    how = 'taken';
    await press(root.querySelector('.hb-composer .hb-send'));
    await settle();

    expect(rowOf(root, 'Hola')).toHaveLength(1);
    expect(sending(rowOf(root, 'Hola')[0])).toBe(false);
    expect(box(root).value).toBe('');
  });

  it('keeps its words when the page loads again while it is on its way', async () => {
    const root = await open();
    posts = gate();
    await send(root, 'Hola');
    await typeInto(box(root), 'otra');

    page?.unmount();
    forgetOutbox();
    const again = await open();
    expect(box(again).value).toBe('Hola\notra');
    expect(root).not.toBe(again);
  });

  it('is not given back to the box while it is on its way, when the view is opened again', async () => {
    const root = await open();
    posts = gate();
    await send(root, 'Hola');

    page?.unmount();
    const again = await open();
    expect(box(again).value).toBe('');
    expect(rowOf(again, 'Hola')).toHaveLength(1);
    expect(root).not.toBe(again);
  });

  it('shows its file with it, and gives the file back when it is refused', async () => {
    const root = await open();
    posts = gate();
    how = 'refused';
    const input = root.querySelector('.hb-composer input[type=file]') as HTMLInputElement;
    Object.defineProperty(input, 'files', {
      value: [new File(['abc'], 'informe.pdf', { type: 'application/pdf' })],
      configurable: true,
    });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await send(root, 'Mira esto');

    expect(rowOf(root, 'Mira esto')[0]?.querySelector('.hb-file')?.textContent).toContain(
      'informe.pdf',
    );
    expect(root.querySelector('.hb-drafts')).toBeNull();

    await release(posts);
    expect(root.querySelector('.hb-drafts')?.textContent).toContain('informe.pdf');
    expect(rowOf(root, 'Mira esto')).toHaveLength(0);
  });
});
