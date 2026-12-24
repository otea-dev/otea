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
import { Composer } from './Composer.tsx';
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
// `lost`: stored, and the answer never comes back. `cut`: stored, and the answer comes with no
// body. `refused` and `taken`: a 400 and a 409.
type How = 'ok' | 'refused' | 'lost' | 'cut' | 'taken';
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
    if (!made && (mine === 'ok' || mine === 'lost' || mine === 'cut')) {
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
    if (mine === 'cut') return new Response('', { status: 201 });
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

    // As a reload goes: the page says it is leaving.
    window.dispatchEvent(new Event('pagehide'));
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

const mine = () => thread.filter((m) => m.author === 'person').map((m) => m.text);
const press2 = async (root: HTMLElement) => {
  await press(root.querySelector('.hb-composer .hb-send'));
  await settle();
};
const attach = async (root: HTMLElement, ...names: string[]) => {
  const input = root.querySelector('.hb-composer input[type=file]') as HTMLInputElement;
  Object.defineProperty(input, 'files', {
    value: names.map((name) => new File(['abc'], name, { type: 'application/pdf' })),
    configurable: true,
  });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

// «Hola» goes, more is typed while it is on its way, and the answer never comes.
async function lost() {
  const root = await open();
  posts = gate();
  how = 'lost';
  await send(root, 'Hola');
  await typeInto(box(root), 'y más');
  await release(posts);
  expect(box(root).value).toBe('Hola\ny más');
  how = 'ok';
  posts = undefined;
  return root;
}

describe('a send whose answer was not heard', () => {
  it('keeps its key, whatever was typed while it was on its way', async () => {
    const root = await lost();
    await typeInto(box(root), 'Hola');
    await press2(root);

    expect(keys).toEqual([keys[0], keys[0]]);
    expect(mine()).toEqual(['Limpia los logs', 'Hola']);
    expect(box(root).value).toBe('');
  });

  it('goes again under it, and only what is new as another message', async () => {
    const root = await lost();
    await press2(root);

    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(mine()).toEqual(['Limpia los logs', 'Hola', 'y más']);
    expect(rowOf(root, 'Hola')).toHaveLength(1);
    expect(rowOf(root, 'y más')).toHaveLength(1);
    expect(box(root).value).toBe('');
  });

  it('keeps it after the page loads again', async () => {
    await lost();
    window.dispatchEvent(new Event('pagehide'));
    page?.unmount();
    forgetOutbox();
    const root = await open();
    expect(box(root).value).toBe('Hola\ny más');
    await press2(root);

    expect(mine()).toEqual(['Limpia los logs', 'Hola', 'y más']);
  });

  it('is left behind once the words are another message', async () => {
    const root = await lost();
    await typeInto(box(root), 'Adiós');
    await press2(root);

    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
    expect(mine()).toEqual(['Limpia los logs', 'Hola', 'Adiós']);
  });

  it('is nothing of a send the server refused: the words go as one', async () => {
    const root = await open();
    posts = gate();
    how = 'refused';
    await send(root, 'Hola');
    await typeInto(box(root), 'y más');
    await release(posts);
    how = 'ok';
    posts = undefined;
    await press2(root);

    expect(keys).toHaveLength(2);
    expect(mine()).toEqual(['Limpia los logs', 'Hola\ny más']);
  });
});

describe('a send and a second page', () => {
  // The other page is this one's module loaded anew, with the first still holding its send.
  const second = async () => {
    const root = await open();
    posts = gate();
    await send(root, 'Hola');
    const held = { ...localStorage };
    page?.unmount();
    forgetOutbox();
    for (const [key, value] of Object.entries(held)) localStorage.setItem(key, value as string);
  };

  it('leaves to the first the words it is sending', async () => {
    await second();
    const root = await open();
    expect(box(root).value).toBe('');
  });

  it('takes them once the first has gone without a word', async () => {
    await second();
    const later = Date.now() + 120_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    const root = await open();
    expect(box(root).value).toBe('Hola');
    vi.mocked(Date.now).mockRestore();
  });
});

// The box alone, at a topic the test moves it from.
function OneBox({
  carry,
  opened,
}: {
  carry: { current: ((from: string, to: string) => void) | null };
  opened: { go: (place: string) => void };
}) {
  const [value] = useState<App>(app);
  const [place, setPlace] = useState('a');
  opened.go = setPlace;
  return (
    <AppTestProvider value={value}>
      <Composer place={place} carry={carry} onSent={() => undefined} />
    </AppTestProvider>
  );
}

describe('a send on its way', () => {
  it('stays on its way when the same words come from somewhere else', async () => {
    const root = await open();
    thread = [...thread, message({ id: 3, author: 'person', text: 'Hola' })];
    posts = gate();
    await send(root, 'Hola');
    await begin([3]);
    await settle();

    // The server holds two by now (the other one and this one): one of them is still on its way.
    expect(rowOf(root, 'Hola').map(sending)).toEqual([false, true]);

    await release(posts);
    expect(rowOf(root, 'Hola').map(sending)).toEqual([false, false]);
  });

  it('gives the words back when its answer arrives with nothing in it', async () => {
    const root = await open();
    how = 'cut';
    await send(root, 'Hola');

    expect(box(root).value).toBe('Hola');
    expect(root.querySelector('.hb-err')).not.toBeNull();
  });

  it('is not taken for an older one when it went before the thread was read', async () => {
    thread = [message({ id: 1, author: 'person', text: 'ok' })];
    reads = gate();
    const root = await open();
    posts = gate();
    await send(root, 'ok');
    await release(reads);

    expect(rowOf(root, 'ok').map(sending)).toEqual([false, true]);
  });

  it('counts none of its files against the ones attached meanwhile', async () => {
    const root = await open();
    posts = gate();
    await attach(root, ...Array.from({ length: 10 }, (_, n) => `informe-${n}.pdf`));
    await send(root, 'Mira');
    await attach(root, 'otro.pdf');

    expect(root.querySelector('.hb-drafts')?.textContent).toContain('otro.pdf');
  });

  it('gives its words back to the box its topic was joined into', async () => {
    const carry: { current: ((from: string, to: string) => void) | null } = { current: null };
    const opened: { go: (place: string) => void } = { go: () => undefined };
    page = mount(<OneBox carry={carry} opened={opened} />);
    await settle();
    const root = page.root;
    posts = gate();
    how = 'refused';
    await send(root, 'Hola');
    await act(async () => {
      carry.current?.('a', 'b');
      opened.go('b');
    });
    await release(posts);
    await settle();

    expect(box(root).value).toBe('Hola');
  });

  it('offers nothing to do with a message the server has and has not named', async () => {
    const root = await open();
    reads = gate();
    how = 'taken';
    await send(root, 'Hola');

    const row = rowOf(root, 'Hola')[0];
    expect(row).toBeDefined();
    expect(row?.querySelector(`[aria-label="${t('topics.msg.menu')}"]`)).toBeNull();
  });

  it('lets go of the pictures it held once they are not shown', async () => {
    const made = vi.spyOn(URL, 'createObjectURL');
    const freed = vi.spyOn(URL, 'revokeObjectURL');
    const root = await open();
    await attach(root, 'bien.pdf');
    await send(root, 'Uno');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    // Still on the page: still held.
    expect(freed).not.toHaveBeenCalled();
    how = 'refused';
    await attach(root, 'mal.pdf');
    await send(root, 'Dos');
    page?.unmount();
    page = undefined;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(made.mock.results.length).toBeGreaterThanOrEqual(2);
    expect(freed.mock.calls.map(([url]) => url).sort()).toEqual(
      made.mock.results.map(({ value }) => value as string).sort(),
    );
  });
});
