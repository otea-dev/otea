// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LooseHit, TopicHit, TopicView } from '../../../../src/app/topics.ts';
import { AppTestProvider } from '../../app/context.tsx';
import type { ConversationView, Message } from '../../conversation.ts';
import { ago, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { ToastHost } from '../../kit/pop/toast.tsx';
import { testApp } from '../../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import type { TopicRead } from '../../topics.ts';
import { HablarView } from './HablarView.tsx';
import { TopicHead } from './TopicHead.tsx';

// Temas as a person meets it: the list the server read (never counted again here), a topic open in
// the conversation's place with only its turns and the time of each, the box that writes in it, a
// message cited, a turn moved and taken back, and the topic each turn shows in the whole thread.
// Invented matters throughout.

let seq = 0;
function say(o: Partial<Message> & { author: Message['author']; at: string }): Message {
  seq += 1;
  const id = o.id ?? seq;
  return {
    id,
    by: o.author === 'person' ? 'tú' : 'quill',
    text: 'hola',
    replyTo: null,
    root: id,
    kind: null,
    kindBy: null,
    links: [],
    made: [],
    attachments: [],
    delivery: o.author === 'person' ? 'read' : null,
    readAt: null,
    options: [],
    recommended: null,
    action: null,
    unverified: false,
    optionText: [],
    closed: null,
    choice: null,
    heardAt: null,
    context: null,
    kindNews: false,
    topics: [],
    cites: null,
    citesGone: false,
    ...o,
  };
}

function topic(o: Partial<TopicView> & { id: string; name: string }): TopicView {
  return {
    nameBy: 'assistant',
    nameAt: ago(60),
    turns: 2,
    messages: 4,
    firstAt: ago(60 * 24 * 90),
    lastAt: ago(30),
    days: [{ day: '2026-11-11', messages: 4 }],
    items: [],
    standing: { key: 'said', at: ago(30), by: 'assistant', said: 'Propongo Sapurro y Grilón' },
    group: 'other',
    ...o,
  };
}

const LISTENING = { name: 'quill', state: 'listening', since: null, pending: 0 } as const;

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };

function server(o: {
  messages?: Message[];
  topics: TopicView[];
  total?: number;
  read?: Record<string, TopicRead>;
  // Every read, by its path and query.
  reads?: string[];
  // A topic's read held until this resolves.
  hold?: Record<string, Promise<void>>;
  // What a search finds besides the topics' names: messages in topics, and turns with no topic.
  hits?: TopicHit[];
  loose?: LooseHit[];
  // The Bandeja's entries.
  entries?: unknown[];
  // A search that is held, or fails.
  searchHold?: Promise<void>;
  searchFails?: boolean;
  // A write held until this resolves, and the answer a message send gives.
  postHold?: Promise<void>;
  postAnswer?: unknown;
  // The send is refused (after the hold, if any).
  postFails?: boolean;
  // What a read that reaches a message (`reach`) answers; and topics whose first read fails (a 500).
  reachRead?: Record<string, TopicRead>;
  failFirst?: string[];
  looseTotal?: number;
}) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://x');
    const method = (init.method ?? 'GET').toUpperCase();
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (method === 'GET') {
      const path = url.pathname;
      o.reads?.push(`${path}${url.search}`);
      const view: ConversationView = {
        messages: o.messages ?? [],
        more: false,
        takeovers: [],
        renewals: [],
        noteOrders: [],
        assistant: LISTENING,
        waiting: { count: 0, since: null },
      };
      if (path.endsWith('/conversation/topics')) {
        const words = url.searchParams.get('search')?.toLowerCase();
        if (words !== undefined) {
          await o.searchHold;
          if (o.searchFails) return json({ error: { code: 'down' } }, 500);
        }
        const topics =
          words === undefined
            ? o.topics
            : o.topics.filter(
                (each) =>
                  each.name.toLowerCase().includes(words) ||
                  (o.hits ?? []).some((hit) => hit.topic === each.id),
              );
        return json({
          topics,
          totals: { topics: o.total ?? o.topics.length, turns: 0, messages: 0, noTopic: 0 },
          hits: words === undefined ? [] : (o.hits ?? []),
          loose: words === undefined ? [] : (o.loose ?? []),
          looseTotal: words === undefined ? 0 : (o.looseTotal ?? o.loose?.length ?? 0),
        });
      }
      const one = /\/conversation\/topics\/(t\d+)$/.exec(path);
      if (one) await o.hold?.[one[1] as string];
      if (one && o.failFirst?.includes(one[1] as string)) {
        o.failFirst = o.failFirst.filter((id) => id !== one[1]);
        return json({ error: { code: 'down', message: 'se cayó' } }, 500);
      }
      if (one && url.searchParams.has('reach') && o.reachRead?.[one[1] as string])
        return json(o.reachRead[one[1] as string]);
      if (one) return json(o.read?.[one[1] as string] ?? { error: { code: 'not_found' } }, 200);
      if (path.endsWith('/conversation')) return json(view);
      if (path.endsWith('/bandeja')) return json({ entries: o.entries ?? [] });
      return json({ error: { code: 'not_found' } }, 404);
    }
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : init.body;
    calls.push({
      method,
      url: url.pathname,
      headers: (init.headers ?? {}) as Record<string, string>,
      body,
    });
    if (url.pathname.endsWith('/conversation/messages')) {
      await o.postHold;
      if (o.postFails) return json({ error: { code: 'down', message: 'se cayó' } }, 500);
      return json(o.postAnswer ?? { id: 99 }, 201);
    }
    if (/\/(topic|name|join)$/.test(url.pathname))
      return json({
        act: { id: 7 },
        undo: { act: 7 },
        topic: o.topics[1],
        emptied: [],
        reused: false,
      });
    return json({ id: 99 }, 201);
  });
  return calls;
}

let page: Mounted | undefined;
let toasts: Mounted | undefined;

beforeEach(() => {
  // The box keeps unsent words on this browser: one test's must not be the next one's.
  window.localStorage.clear();
  window.sessionStorage.clear();
  setLanguage('es');
});
afterEach(() => {
  page?.unmount();
  toasts?.unmount();
  page = toasts = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function open(route: { topic?: string } = {}, went: unknown[] = []) {
  page = mount(
    <AppTestProvider
      value={testApp({
        now: NOW,
        assistant: {
          ...LISTENING,
          waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
        },
        go: (to) => went.push(to),
      })}
    >
      <HablarView {...route} />
    </AppTestProvider>,
  );
  await settle();
  await settle();
  return page.root;
}

const q = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector);
const all = (root: ParentNode, selector: string) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();

const music = topic({
  id: 't1',
  name: 'Música del bosque',
  group: 'waits',
  messages: 6,
  standing: { key: 'waits', item: 'MUS-1', at: ago(60), count: 1, asks: 'Elige: flauta o cuerdas' },
});
const names = topic({ id: 't2', name: 'Nombres de las criaturas', messages: 14 });
const cloud = topic({
  id: 't3',
  name: 'Guardado en la nube',
  messages: 9,
  lastAt: ago(60 * 24 * 40),
});

describe('the list of topics', () => {
  it('says each topic as the server read it: its group, where it stands, its messages, and the number on the tab', async () => {
    // The server holds 7 topics and lists 3: the tab says what the server counted, not the list's length.
    server({ topics: [music, names, cloud], total: 7 });
    const root = await open();

    const groups = all(root, '.tm-group').map((group) => group.dataset.group);
    expect(groups).toEqual(['waits', 'other']);
    const rows = all(root, '.tm-row').map((row) => text(row));
    expect(rows[0]).toContain('Música del bosque');
    expect(rows[0]).toContain('MUS-1 te pregunta: Elige: flauta o cuerdas');
    expect(rows[0]).toContain('6 mensajes');
    // A topic with no item says its last words and who said them, not that somebody did.
    expect(rows[1]).toContain('Tu asistente: «Propongo Sapurro y Grilón»');
    expect(all(root, '.hb-tabs [role=tab]').map((tab) => text(tab))).toEqual([
      'Conversación',
      'Temas · 7',
      'Reglas',
    ]);
  });

  it('searches by name and says when nothing holds the words', async () => {
    server({ topics: [music, names, cloud] });
    const root = await open();

    await typeInto(q(root, '.tm-search input'), 'criaturas');
    await vi.waitFor(() => expect(all(root, '.tm-row')).toHaveLength(1));
    expect(text(q(root, '.tm-row'))).toContain('Nombres de las criaturas');

    await typeInto(q(root, '.tm-search input'), 'zzz');
    await vi.waitFor(() => expect(text(q(root, '.hb-none'))).toContain('Nada con «zzz»'));
  });

  it('says there are no topics yet, with no list', async () => {
    server({ topics: [] });
    const root = await open();
    expect(text(q(root, '.hb-none'))).toContain('Todavía no hay temas');
  });
});

// The head of a topic whose name another hand can change.
function NamedHead({
  by,
  onRename,
}: {
  by: { rename: (name: string) => void };
  onRename: (name: string) => void;
}) {
  const [name, setName] = useState('Nombre de antes');
  by.rename = setName;
  return (
    <TopicHead
      topic={{ ...names, name }}
      items={new Map()}
      canWrite
      onRename={onRename}
      onJoin={() => undefined}
    />
  );
}

describe('a topic open in the conversation’s place', () => {
  const first = say({
    id: 10,
    author: 'person',
    at: ago(60 * 24 * 90),
    text: 'Hay que nombrar a los bichos',
    topics: ['t2'],
  });
  const reply = say({
    id: 11,
    author: 'assistant',
    at: ago(60 * 24 * 90 - 3),
    root: 10,
    replyTo: 10,
    text: 'Propongo Sapurro y Grilón',
    topics: ['t2'],
  });
  const later = say({
    id: 20,
    author: 'person',
    at: ago(30),
    text: '¿Y los del río?',
    topics: ['t2'],
  });
  const read: TopicRead = {
    topic: names,
    messages: [first, reply, later],
    more: false,
    gaps: [{ after: 10, before: 20, first: 15, days: 90, turns: 5, topics: 4 }],
  };

  it('puts what passed between two turns before the first message of the new stretch, not after it', async () => {
    const back = say({
      id: 30,
      author: 'person',
      at: ago(30),
      text: 'Vuelvo con los del río',
      topics: ['t2'],
    });
    const backReply = say({
      id: 31,
      author: 'assistant',
      at: ago(28),
      root: 30,
      replyTo: 30,
      text: 'Seguimos',
      topics: ['t2'],
    });
    const long: TopicRead = {
      topic: names,
      messages: [first, reply, back, backReply],
      more: false,
      gaps: [{ after: 10, before: 30, first: 15, days: 90, turns: 5, topics: 4 }],
    };
    server({
      topics: [music, names],
      read: { t2: long },
      messages: [first, reply, back, backReply],
    });
    const root = await open({ topic: 't2' });
    const lanes = q(root, '.hb-lanes') as HTMLElement;
    const order = [...lanes.children].map((el) =>
      el.classList.contains('tm-gap')
        ? 'gap'
        : el.id === 'hb-turn-30'
          ? 'back'
          : el.id === 'hb-turn-31'
            ? 'reply'
            : '',
    );
    expect(order.indexOf('gap')).toBeGreaterThan(-1);
    expect(order.indexOf('gap')).toBeLessThan(order.indexOf('back'));
  });

  it('shows only its turns, each with its date and time, and what lies between them', async () => {
    server({ topics: [music, names], read: { t2: read }, messages: [first, reply, later] });
    const root = await open({ topic: 't2' });

    expect(text(q(root, '.tm-h1'))).toBe('Nombres de las criaturas');
    const times = all(root, '.hb-who time').map((el) => text(el));
    expect(times).toHaveLength(3);
    for (const stamp of times) expect(stamp).toMatch(/\d{1,2} \S+, \d{2}:\d{2}$/);
    expect(text(q(root, '.tm-gap'))).toBe('90 días después. Entre medio hablaste de 4 otros temas');
    // The back way to the whole conversation is named.
    expect(text(q(root, '.tm-barback'))).toBe('Toda la conversación');
  });

  it('writes in it: the message carries the topic, and a cited message travels with it', async () => {
    const calls = server({
      topics: [music, names],
      read: { t2: read },
      messages: [first, reply, later],
    });
    const root = await open({ topic: 't2' });

    // Cite the first message from its menu.
    await press(all(root, '.tm-dots')[0]);
    await press(buttonNamed(document.body, 'Citar en un mensaje'));
    // The menu closes a moment after the pick, then the quote stands in the box.
    await vi.waitFor(() =>
      expect(text(q(root, '.tm-chip:last-child'))).toContain('Hay que nombrar a los bichos'),
    );

    await typeInto(q(root, '.hb-input textarea'), 'Sigamos con los del río');
    await press(q(root, '.hb-send'));
    await settle();

    const sent = calls.find((call) => call.url.endsWith('/conversation/messages'));
    expect(sent?.body).toEqual({ text: 'Sigamos con los del río', topic: 't2', cites: 10 });
    expect(sent?.headers['idempotency-key']).toBeTruthy();
  });

  it('moves a turn to another topic with a notice, and takes it back with Deshacer', async () => {
    toasts = mount(<ToastHost />);
    const calls = server({
      topics: [music, names],
      read: { t2: read },
      messages: [first, reply, later],
    });
    const root = await open({ topic: 't2' });

    await press(all(root, '.tm-dots')[2]);
    await press(buttonNamed(document.body, 'Mover a otro tema…'));
    await vi.waitFor(() => expect(all(document.body, '.tp-item').length).toBeGreaterThan(0));
    await press(
      all(document.body, '.tp-item').find((el) => text(el)?.includes('Música del bosque')),
    );
    await settle();

    const move = calls.find((call) => call.url.endsWith('/conversation/messages/20/topic'));
    expect(move?.body).toEqual({ to: 't1', from: 't2' });
    expect(move?.headers['idempotency-key']).toBeTruthy();
    expect(text(document.body)).toContain('Mensaje movido a «Nombres de las criaturas».');

    await press(buttonNamed(document.body, 'Deshacer'));
    await settle();
    expect(calls.map((call) => call.url)).toContain('/api/conversation/topic-acts/7/undo');
  });

  it('renames from the keyboard: the pencil opens the field, Enter saves, and the focus comes back to the pencil', async () => {
    const calls = server({
      topics: [music, names],
      read: { t2: read },
      messages: [first, reply, later],
    });
    const root = await open({ topic: 't2' });
    await press(q(root, '.tm-pen'));
    const field = q(root, '.tm-edit') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    await typeInto(field, 'Nombres de bichos');
    await act(async () => {
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    });
    await settle();
    const sent = calls.find((call) => call.url.endsWith('/conversation/topics/t2/name'));
    expect(sent?.body).toEqual({ name: 'Nombres de bichos' });
    expect(q(root, '.tm-edit')).toBeNull();
  });

  it('leaving the name field with nothing typed renames nothing, though the topic got another name meanwhile', async () => {
    const named: string[] = [];
    const by = { rename: (_name: string): void => undefined };
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <NamedHead by={by} onRename={(next) => named.push(next)} />
      </AppTestProvider>,
    );
    await press(q(page.root, '.tm-pen'));
    const field = q(page.root, '.tm-edit') as HTMLInputElement;
    // the assistant, or another window, renames it while the field stands open
    await act(async () => by.rename('Nombre de ahora'));
    expect(text(q(page.root, '#tm-title'))).toBe('Nombre de ahora');
    await act(async () => field.blur());
    expect(named).toEqual([]);
    expect(q(page.root, '.tm-edit')).toBeNull();
  });

  it('stays at the top the person went up to, in a topic barely taller than its pane, when its height changes', async () => {
    const resized: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(run: () => void) {
          resized.push(run);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      server({ topics: [music, names], read: { t2: read }, messages: [first, reply, later] });
      const root = await open({ topic: 't2' });
      const box = q(root, '.hb-chat') as HTMLElement;
      Object.defineProperty(box, 'clientHeight', { configurable: true, value: 400 });
      Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 500 });
      const to = (top: number) => {
        box.dispatchEvent(new Event('wheel', { bubbles: true }));
        box.scrollTop = top;
        box.dispatchEvent(new Event('scroll'));
      };
      // past the time the page takes to settle when it opens
      await new Promise((done) => setTimeout(done, 1100));
      to(100);
      to(0);
      for (const run of resized) run();
      expect(box.scrollTop).toBe(0);

      // Back at the foot, the foot stays in sight as the page grows.
      to(100);
      Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 700 });
      for (const run of resized) run();
      expect(box.scrollTop).toBeGreaterThan(100);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says a topic that is not there any more, and the way back', async () => {
    server({ topics: [music], read: {} });
    const root = await open({ topic: 't9' });
    expect(text(q(root, '.action-error'))).toContain('Este tema ya no está');
    expect(buttonNamed(root, 'Ir a toda la conversación')).toBeDefined();
  });
});

describe('the topic of each turn in the whole conversation', () => {
  const said = say({
    id: 1,
    author: 'person',
    at: ago(120),
    text: 'Música para el bosque',
    topics: ['t1'],
  });
  const answer = say({
    id: 2,
    author: 'assistant',
    at: ago(118),
    root: 1,
    replyTo: 1,
    text: 'Hay dos versiones',
    topics: ['t1'],
  });
  const loose = say({ id: 3, author: 'person', at: ago(100), text: 'Una cosa suelta' });
  const answerLoose = say({
    id: 4,
    author: 'assistant',
    at: ago(98),
    root: 3,
    replyTo: 3,
    text: 'Anotado',
  });
  const fresh = say({
    id: 5,
    author: 'person',
    at: ago(1),
    text: 'Recién enviado',
    delivery: 'pending',
  });

  it('names the topic on the turn, which opens it; says nothing of a turn with none; says the assistant sets one just sent', async () => {
    server({ topics: [music, names], messages: [said, answer, loose, answerLoose, fresh] });
    const went: unknown[] = [];
    const root = await open({}, went);

    const marks = all(root, '.tm-mark');
    expect(marks.map((mark) => text(mark))).toEqual(['Música del bosque']);
    expect(text(q(root, '#hb-turn-3'))).not.toContain('Música del bosque');
    expect(text(q(root, '.tm-pending'))).toBe('el tema lo pone tu asistente');
    // Set apart from «esperando», which stands just before.
    expect(q(root, '.tm-pending')?.previousElementSibling?.textContent).toBe('·');

    await press(marks[0]);
    expect(went).toEqual([{ view: 'hablar', topic: 't1' }]);
  });
});

describe('a long list and a long topic', () => {
  it('draws 40 topics of a group and says how many more, names of 60 characters included', async () => {
    const many = Array.from({ length: 200 }, (_, i) =>
      topic({
        id: `t${i + 1}`,
        name: `Asunto ${i + 1} ${'x'.repeat(50)}`.slice(0, 60),
        lastAt: ago(i),
      }),
    );
    server({ topics: many });
    const root = await open();
    expect(all(root, '.tm-row')).toHaveLength(40);
    await press(buttonNamed(root, 'Mostrar 160 temas más'));
    expect(all(root, '.tm-row')).toHaveLength(200);
  });

  it('reads a topic of 300 messages by pages: the latest 100, and 100 more on ask', async () => {
    const reads: string[] = [];
    const turns = Array.from({ length: 100 }, (_, i) =>
      say({
        id: 1000 + i,
        author: 'person',
        at: ago(100 - i),
        text: `mensaje ${i}`,
        topics: ['t2'],
      }),
    );
    server({
      topics: [music, names],
      read: { t2: { topic: names, messages: turns, more: true, gaps: [] } },
      reads,
    });
    const root = await open({ topic: 't2' });
    expect(reads.some((read) => read.endsWith('/topics/t2?limit=100'))).toBe(true);

    await press(buttonNamed(root, 'Mensajes anteriores de este tema'));
    await vi.waitFor(() =>
      expect(reads.some((read) => read.endsWith('/topics/t2?limit=200'))).toBe(true),
    );
  });
});

describe('the phone’s two tabs', () => {
  it('shows the list on the second tab and the conversation on the first', async () => {
    server({ topics: [music, names] });
    const root = await open();
    const [chat, out] = all(root, '[role=tab]');
    expect(chat?.getAttribute('aria-selected')).toBe('true');
    await press(out);
    expect(out?.getAttribute('aria-selected')).toBe('true');
    expect(q(root, '.hb')?.getAttribute('data-tab')).toBe('out');
    expect(all(root, '.tm-row')).toHaveLength(2);
  });
});

// ---- the address changes under the page: A then B, a hit, a joined topic ----

type Place = { topic?: string; turn?: number };
type Ctl = { set: (place: Place) => void; went: unknown[] };

function Switch({
  ctl,
  first,
  app,
}: {
  ctl: Ctl;
  first: Place;
  app?: Parameters<typeof testApp>[0];
}) {
  const [place, setPlace] = useState<Place>(first);
  ctl.set = setPlace;
  return (
    <AppTestProvider
      value={testApp({
        now: NOW,
        assistant: {
          ...LISTENING,
          waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
        },
        go: (to) => {
          ctl.went.push(to);
          const next = to as { topic?: string; turn?: number };
          setPlace({
            ...(next.topic ? { topic: next.topic } : {}),
            ...(next.turn ? { turn: next.turn } : {}),
          });
        },
        ...app,
      })}
    >
      <HablarView {...place} />
    </AppTestProvider>
  );
}

async function openSwitch(first: Place, app?: Parameters<typeof testApp>[0]) {
  const ctl: Ctl = { set: () => undefined, went: [] };
  page = mount(<Switch ctl={ctl} first={first} {...(app ? { app } : {})} />);
  await settle();
  await settle();
  return { root: (page as Mounted).root, ctl };
}

describe('the page is the topic of its address, never the one before it', () => {
  const said = (id: number, topicId: string, textOf: string, minutes = 30) =>
    say({ id, author: 'person', at: ago(minutes), text: textOf, topics: [topicId] });
  const aRead: TopicRead = {
    topic: names,
    messages: [said(10, 't2', 'Palabras de A')],
    more: false,
    gaps: [],
  };
  const bRead: TopicRead = {
    topic: music,
    messages: [said(20, 't1', 'Palabras de B')],
    more: false,
    gaps: [],
  };

  it('is loading while B is read: B’s address draws nothing of A, and nothing is sent to A', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = server({
      topics: [music, names],
      read: { t2: aRead, t1: bRead },
      hold: { t1: held },
      messages: [],
    });
    const { root, ctl } = await openSwitch({ topic: 't2' });
    expect(text(q(root, '.tm-h1'))).toBe('Nombres de las criaturas');

    await act(async () => ctl.set({ topic: 't1' }));
    await settle();
    // B is being read: A is not on the page, and a message written now goes nowhere.
    expect(text(root)).not.toContain('Palabras de A');
    expect(q(root, '.tm-h1')?.textContent).not.toBe('Nombres de las criaturas');
    await typeInto(q(root, '.hb-input textarea'), 'Mientras carga');
    await press(q(root, '.hb-send'));
    expect(calls.filter((call) => call.url.endsWith('/conversation/messages'))).toEqual([]);

    release();
    await settle();
    await settle();
    expect(text(q(root, '.tm-h1'))).toBe('Música del bosque');
    expect(text(root)).toContain('Palabras de B');
    await press(q(root, '.hb-send'));
    await settle();
    const sent = calls.find((call) => call.url.endsWith('/conversation/messages'));
    expect(sent?.body).toMatchObject({ topic: 't1' });
  });

  it('goes to the message a search found in B, which is read after the address changes', async () => {
    const calls = server({
      topics: [music, names],
      read: { t2: aRead, t1: bRead },
      hits: [{ topic: 't1', message: 20, by: 'tú', at: ago(30), said: 'Palabras de B' }],
      messages: [],
    });
    void calls;
    const { root } = await openSwitch({});
    await typeInto(q(root, '.tm-search input'), 'palabras');
    await vi.waitFor(() => expect(all(root, '.tm-hit').length).toBe(1));
    await press(q(root, '.tm-hit'));
    await vi.waitFor(() => expect(q(root, '#hb-turn-20')?.hasAttribute('data-found')).toBe(true));
  });

  it('says a topic that was joined into another is not there, and writes nowhere from it', async () => {
    const calls = server({ topics: [music], read: { t1: bRead }, messages: [] });
    const { root } = await openSwitch({ topic: 't2' });
    expect(text(q(root, '.action-error'))).toContain('Este tema ya no está');
    await typeInto(q(root, '.hb-input textarea'), 'Hacia ninguna parte');
    await press(q(root, '.hb-send'));
    expect(calls.filter((call) => call.url.endsWith('/conversation/messages'))).toEqual([]);
  });

  it('gives the focus to the title when the same topic is opened again', async () => {
    server({ topics: [music, names], read: { t2: aRead }, messages: [] });
    const { root, ctl } = await openSwitch({ topic: 't2' });
    await act(async () => ctl.set({}));
    await settle();
    await press(
      all(root, '.tm-row').find((row) => text(row)?.includes('Nombres de las criaturas')),
    );
    await settle();
    await settle();
    expect(document.activeElement?.id).toBe('tm-title');
  });
});

describe('going back from a topic', () => {
  it('puts the whole conversation where it was, and the foot’s own animation does not take it away', async () => {
    const turns = Array.from({ length: 6 }, (_, i) =>
      say({ id: 100 + i, author: 'person', at: ago(600 - i * 10), text: `mensaje ${i}` }),
    );
    server({
      topics: [music, names],
      read: {
        t2: {
          topic: names,
          messages: [say({ id: 10, author: 'person', at: ago(30), text: 'de A', topics: ['t2'] })],
          more: false,
          gaps: [],
        },
      },
      messages: turns,
    });
    const { root, ctl } = await openSwitch({});
    const box = q(root, '.hb-chat') as HTMLElement;
    box.scrollTop = 300;
    await press(
      all(root, '.tm-row').find((row) => text(row)?.includes('Nombres de las criaturas')),
    );
    await settle();
    await settle();
    await act(async () => ctl.set({}));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(q(root, '.hb-chat')?.scrollTop).toBe(300);
  });
});

describe('a note that asks you, with a topic open', () => {
  const asking = {
    id: 3,
    ref: 'B-3',
    text: 'mejorar esto',
    at: ago(30),
    by: 'human',
    attachments: [],
    state: 'asking',
    waitsFor: null,
    claimedBy: null,
    claimUntil: null,
    questions: [],
    asking: { question: 1, by: 'lia', at: ago(3), text: '¿Mejor en qué?', options: ['a', 'b'] },
    item: null,
    filedBy: null,
    filedAt: null,
    closedBy: null,
    closedAt: null,
    closeReason: null,
  };

  it('has its form in exactly one place: the thread of a topic holds none, so the Notes list does', async () => {
    server({
      topics: [music, names],
      read: {
        t2: {
          topic: names,
          messages: [say({ id: 10, author: 'person', at: ago(30), text: 'de A', topics: ['t2'] })],
          more: false,
          gaps: [],
        },
      },
      entries: [asking],
      messages: [],
    });
    const root = await open({ topic: 't2' });
    await press(q(root, '.tm-notesline'));
    await settle();
    expect(all(root, '.hb-turn[data-k="note-asks"] .hb-opt')).toHaveLength(0);
    expect(all(root, '.bn-row .hb-opt')).toHaveLength(2);
  });
});

describe('search in what was said', () => {
  const looseHit: LooseHit = {
    root: 70,
    message: 70,
    by: 'tú',
    at: ago(500),
    said: 'Quiero planear el viaje a Roma',
  };

  it('lists the turns with no topic under «Sin tema», each taking you to that turn of the whole conversation', async () => {
    server({ topics: [music, names], loose: [looseHit], messages: [] });
    const went: unknown[] = [];
    const root = await open({}, went);
    await typeInto(q(root, '.tm-search input'), 'viaje');
    await vi.waitFor(() => expect(all(root, '[data-group="loose"] .tm-loose')).toHaveLength(1));
    expect(text(q(root, '[data-group="loose"] h3'))).toContain('Sin tema');
    // Nothing is said to be not found while turns hold the words.
    expect(text(root)).not.toContain('Nada con');
    await press(q(root, '.tm-loose'));
    expect(went).toEqual([{ view: 'hablar', turn: 70 }]);
  });

  it('says it is searching while the answer is on its way, never that nothing says it', async () => {
    let release: () => void = () => undefined;
    const searchHold = new Promise<void>((resolve) => {
      release = resolve;
    });
    server({ topics: [music, names], loose: [looseHit], searchHold, messages: [] });
    const root = await open();
    await typeInto(q(root, '.tm-search input'), 'viaje');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(text(root)).toContain('Buscando…');
    expect(text(root)).not.toContain('Nada con');
    release();
    await vi.waitFor(() => expect(all(root, '.tm-loose')).toHaveLength(1));
    expect(text(root)).not.toContain('Buscando…');
  });

  it('says the search failed when the PC refuses it, and that nothing was said only when it answers none', async () => {
    server({ topics: [music, names], searchFails: true, messages: [] });
    const root = await open();
    await typeInto(q(root, '.tm-search input'), 'viaje');
    await vi.waitFor(() => expect(text(root)).toContain('No se pudo buscar'));
    expect(text(root)).not.toContain('Nada con');
    page?.unmount();

    server({ topics: [music, names], messages: [] });
    const again = await open();
    await typeInto(q(again, '.tm-search input'), 'viaje');
    await vi.waitFor(() => expect(text(again)).toContain('Nada con «viaje»'));
  });
});

describe('the assistant at work, with a topic open', () => {
  const working = {
    name: 'quill',
    state: 'connected' as const,
    since: null,
    pending: 0,
    waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
  };
  const held = (id: number, topicId: string) =>
    say({
      id,
      author: 'person',
      at: ago(1),
      text: 'Una pregunta que sigue en curso',
      delivery: 'read',
      readAt: ago(0),
      topics: [topicId],
    });
  const read = (messages: Message[]): TopicRead => ({
    topic: names,
    messages,
    more: false,
    gaps: [],
  });
  const mountWith = async (whole: Message[], inTopic: Message[]) => {
    server({ topics: [music, names], read: { t2: read(inTopic) }, messages: whole });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW, assistant: working })}>
        <HablarView topic="t2" />
      </AppTestProvider>,
    );
    await settle();
    await settle();
    return (page as Mounted).root;
  };

  it('says it holds a message of this topic, from the same judgement as the whole conversation', async () => {
    const mine = held(40, 't2');
    const root = await mountWith([mine], [mine]);
    expect(text(q(root, '.hb-thinking'))).toBe('leído · pensando…');
  });

  it('says nothing of a message that belongs to another topic', async () => {
    const other = held(41, 't1');
    const mine = say({ id: 10, author: 'person', at: ago(300), text: 'de A', topics: ['t2'] });
    const answered = say({
      id: 11,
      author: 'assistant',
      at: ago(299),
      root: 10,
      replyTo: 10,
      text: 'Listo',
      topics: ['t2'],
    });
    const root = await mountWith([mine, answered, other], [mine, answered]);
    expect(q(root, '.hb-thinking')).toBeNull();
  });
});

describe('a correction made inside a topic', () => {
  it('reads the topic’s page again at once, so what was set shows', async () => {
    const ask = say({
      id: 10,
      author: 'person',
      at: ago(60),
      text: '¿Y los del río?',
      topics: ['t2'],
    });
    const answer = say({
      id: 11,
      author: 'assistant',
      at: ago(59),
      root: 10,
      replyTo: 10,
      text: 'Más tarde.',
      topics: ['t2'],
    });
    const reads: string[] = [];
    const calls = server({
      topics: [music, names],
      read: { t2: { topic: names, messages: [ask, answer], more: false, gaps: [] } },
      messages: [ask, answer],
      reads,
    });
    const root = await open({ topic: 't2' });
    const before = reads.filter((read) => read.includes('/topics/t2')).length;
    await press(q(root, '.hb-kind.fix'));
    await press(buttonNamed(document.body, 'pedido'));
    await vi.waitFor(() =>
      expect(calls.some((call) => call.url.endsWith('/conversation/messages/10/kind'))).toBe(true),
    );
    await vi.waitFor(() =>
      expect(reads.filter((read) => read.includes('/topics/t2')).length).toBeGreaterThan(before),
    );
  });
});

describe('Enter in the picker', () => {
  const trip = topic({ id: 't9', name: 'Viaje a Roma' });
  const own = say({ id: 20, author: 'person', at: ago(30), text: '¿Y el hotel?', topics: ['t2'] });
  const pickerOpen = async () => {
    const calls = server({
      topics: [music, names, trip],
      read: { t2: { topic: names, messages: [own], more: false, gaps: [] } },
      messages: [own],
    });
    const root = await open({ topic: 't2' });
    await press(q(root, '.tm-dots'));
    await press(buttonNamed(document.body, 'Mover a otro tema…'));
    await vi.waitFor(() => expect(all(document.body, '.tp-search').length).toBe(1));
    return { calls, field: q(document.body, '.tp-search') as HTMLInputElement };
  };
  const enter = (field: HTMLElement) =>
    act(async () => {
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    });

  it('chooses nothing for a name that is only the start of another, and the exact name when it is typed', async () => {
    const { calls, field } = await pickerOpen();
    await typeInto(field, 'Viaje');
    await enter(field);
    await settle();
    expect(calls.filter((call) => call.url.endsWith('/topic'))).toEqual([]);

    await typeInto(field, 'viaje a roma');
    expect(q(document.body, '.tp-item[data-active]')?.textContent).toContain('Viaje a Roma');
    await enter(field);
    await settle();
    const moved = calls.find((call) => call.url.endsWith('/conversation/messages/20/topic'));
    expect(moved?.body).toEqual({ to: 't9', from: 't2' });
  });

  it('creates the new topic only when it is the one thing listed, and says so by marking it', async () => {
    const { calls, field } = await pickerOpen();
    await typeInto(field, 'Algo nuevo');
    expect(q(document.body, '.tp-new[data-active]')).not.toBeNull();
    await enter(field);
    await settle();
    const moved = calls.find((call) => call.url.endsWith('/conversation/messages/20/topic'));
    expect(moved?.body).toEqual({ name: 'Algo nuevo', from: 't2' });
  });
});

describe('the box keeps what is written per place', () => {
  const mine = say({
    id: 10,
    author: 'person',
    at: ago(30),
    text: 'Palabras de A',
    topics: ['t2'],
  });
  const aRead: TopicRead = { topic: names, messages: [mine], more: false, gaps: [] };

  it('does not carry the words of the main conversation into a topic, and brings them back', async () => {
    server({ topics: [music, names], read: { t2: aRead }, messages: [] });
    const { root, ctl } = await openSwitch({});
    await typeInto(q(root, '.hb-input textarea'), 'Para la conversación');
    await act(async () => ctl.set({ topic: 't2' }));
    await settle();
    await settle();
    expect((q(root, '.hb-input textarea') as HTMLTextAreaElement).value).toBe('');
    await typeInto(q(root, '.hb-input textarea'), 'Para el tema');
    await act(async () => ctl.set({}));
    await settle();
    expect((q(root, '.hb-input textarea') as HTMLTextAreaElement).value).toBe(
      'Para la conversación',
    );
    await act(async () => ctl.set({ topic: 't2' }));
    await settle();
    await settle();
    expect((q(root, '.hb-input textarea') as HTMLTextAreaElement).value).toBe('Para el tema');
  });

  it('keeps the quote chosen while a send was on its way: its answer clears only what it carried', async () => {
    const second = say({
      id: 11,
      author: 'person',
      at: ago(20),
      text: 'Otra palabra',
      topics: ['t2'],
    });
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    server({
      topics: [music, names],
      read: { t2: { topic: names, messages: [mine, second], more: false, gaps: [] } },
      messages: [],
      postHold: hold,
    });
    const root = await open({ topic: 't2' });
    await press(all(root, '.tm-dots')[0]);
    await press(buttonNamed(document.body, 'Citar en un mensaje'));
    await vi.waitFor(() => expect(text(q(root, '.tm-chip:last-child'))).toContain('Palabras de A'));
    await typeInto(q(root, '.hb-input textarea'), 'Va con la primera');
    await press(q(root, '.hb-send'));
    // While it is on its way the person quotes another message.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 600)));
    await press(all(root, '.tm-dots')[1]);
    await press(buttonNamed(document.body, 'Citar en un mensaje'));
    await vi.waitFor(() => expect(text(q(root, '.tm-chip:last-child'))).toContain('Otra palabra'));
    release();
    await settle();
    await settle();
    expect(text(q(root, '.tm-chip:last-child'))).toContain('Otra palabra');
  });

  it('says what the server left out of a message in the person’s language, from its code', async () => {
    toasts = mount(<ToastHost />);
    server({
      topics: [music, names],
      read: { t2: aRead },
      messages: [],
      postAnswer: {
        id: 99,
        noteCodes: [{ code: 'topic_joined', topic: 't2', into: 't5' }],
        notes: ['Topic t2 was joined into t5: the message went there'],
      },
    });
    const root = await open({ topic: 't2' });
    await typeInto(q(root, '.hb-input textarea'), 'Hola');
    await press(q(root, '.hb-send'));
    await settle();
    expect(text(document.body)).toContain('El tema t2 se unió a t5: tu mensaje quedó allí.');
    expect(text(document.body)).not.toContain('was joined');
  });
});

describe('a send belongs to the place that made it', () => {
  const inA = say({ id: 10, author: 'person', at: ago(30), text: 'de A', topics: ['t1'] });
  const inB = say({ id: 20, author: 'person', at: ago(30), text: 'de B', topics: ['t2'] });
  const reads = {
    t1: { topic: music, messages: [inA], more: false, gaps: [] } as TopicRead,
    t2: { topic: names, messages: [inB], more: false, gaps: [] } as TopicRead,
  };
  const draftOf = (topicId: string) => window.localStorage.getItem(`otea.talk.hm.${topicId}`);

  it('drops its own draft when the answer lands after the person went elsewhere, so Enter sends nothing twice', async () => {
    let release: () => void = () => undefined;
    const postHold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = server({ topics: [music, names], read: reads, messages: [], postHold });
    const { root, ctl } = await openSwitch({ topic: 't1' });
    await typeInto(q(root, '.hb-input textarea'), 'x');
    await press(q(root, '.hb-send'));
    await act(async () => ctl.set({ topic: 't2' }));
    await settle();
    await settle();
    release();
    await settle();
    await settle();
    // The draft of A is gone, and B's box is B's own.
    expect(draftOf('t1')).toBeNull();
    expect((q(root, '.hb-input textarea') as HTMLTextAreaElement).value).toBe('');
    await act(async () => ctl.set({ topic: 't1' }));
    await settle();
    await settle();
    expect((q(root, '.hb-input textarea') as HTMLTextAreaElement).value).toBe('');
    await press(q(root, '.hb-send'));
    expect(calls.filter((call) => call.url.endsWith('/conversation/messages'))).toHaveLength(1);
  });

  it('says a failure where it happened: not in the other place, and in its own when it opens again, words kept', async () => {
    let release: () => void = () => undefined;
    const postHold = new Promise<void>((resolve) => {
      release = resolve;
    });
    server({ topics: [music, names], read: reads, messages: [], postHold, postFails: true });
    const { root, ctl } = await openSwitch({ topic: 't1' });
    await typeInto(q(root, '.hb-input textarea'), 'x');
    await press(q(root, '.hb-send'));
    await act(async () => ctl.set({ topic: 't2' }));
    await settle();
    await settle();
    release();
    await settle();
    await settle();
    expect(q(root, '.hb-err')).toBeNull();
    await act(async () => ctl.set({ topic: 't1' }));
    await settle();
    await settle();
    expect(text(q(root, '.hb-err'))).toContain('se cayó');
    expect((q(root, '.hb-input textarea') as HTMLTextAreaElement).value).toBe('x');
  });

  it('carries the words of a joined topic to the other, after its own, and leaves nothing under its key', async () => {
    window.localStorage.setItem('otea.talk.hm.t2', 'de B');
    server({ topics: [music, names], read: reads, messages: [] });
    const { root } = await openSwitch({ topic: 't1' });
    await typeInto(q(root, '.hb-input textarea'), 'de A');
    await press(q(root, '.tm-join'));
    await vi.waitFor(() => expect(all(document.body, '.tp-item').length).toBeGreaterThan(0));
    await press(all(document.body, '.tp-item').find((el) => text(el)?.includes('Nombres')));
    await settle();
    await settle();
    expect((q(root, '.hb-input textarea') as HTMLTextAreaElement).value).toBe('de B\n\nde A');
    expect(draftOf('t1')).toBeNull();
  });

  it('keeps a tag chosen in the main conversation when a message is sent in that same topic', async () => {
    server({ topics: [music, names], read: reads, messages: [] });
    const { root, ctl } = await openSwitch({});
    await press(q(root, '.tm-resume'));
    await vi.waitFor(() => expect(all(document.body, '.tp-item').length).toBeGreaterThan(0));
    await press(all(document.body, '.tp-item').find((el) => text(el)?.includes('Nombres')));
    await vi.waitFor(() => expect(text(q(root, '.tm-chip'))).toContain('Nombres'));
    await act(async () => ctl.set({ topic: 't2' }));
    await settle();
    await settle();
    await typeInto(q(root, '.hb-input textarea'), 'hola');
    await press(q(root, '.hb-send'));
    await settle();
    await act(async () => ctl.set({}));
    await settle();
    expect(text(q(root, '.tm-chip'))).toContain('Nombres');
  });
});

describe('a hit inside the topic already open, and a deep one', () => {
  const at = (id: number, minutes: number, textOf: string) =>
    say({ id, author: 'person', at: ago(minutes), text: textOf, topics: ['t2'] });
  const recent = [at(30, 30, 'Reciente uno'), at(31, 20, 'Reciente dos')];
  const deep = at(5, 900, 'Palabra muy vieja');

  it('goes to the message of a hit in the topic that is open, without a new address', async () => {
    server({
      topics: [music, names],
      read: { t2: { topic: names, messages: recent, more: false, gaps: [] } },
      hits: [{ topic: 't2', message: 31, by: 'tú', at: ago(20), said: 'Reciente dos' }],
      messages: [],
    });
    const { root } = await openSwitch({ topic: 't2' });
    await typeInto(q(root, '.tm-search input'), 'reciente');
    await vi.waitFor(() => expect(all(root, '.tm-hit').length).toBe(1));
    await press(q(root, '.tm-hit'));
    await vi.waitFor(() => expect(q(root, '#hb-turn-31')?.hasAttribute('data-found')).toBe(true));
  });

  it('asks once for a page that reaches a deep hit, never page after page', async () => {
    const reads: string[] = [];
    server({
      topics: [music, names],
      read: { t2: { topic: names, messages: recent, more: true, gaps: [] } },
      reachRead: { t2: { topic: names, messages: [deep, ...recent], more: false, gaps: [] } },
      hits: [{ topic: 't2', message: 5, by: 'tú', at: ago(900), said: 'Palabra muy vieja' }],
      messages: [],
      reads,
    });
    const { root } = await openSwitch({ topic: 't2' });
    await typeInto(q(root, '.tm-search input'), 'vieja');
    await vi.waitFor(() => expect(all(root, '.tm-hit').length).toBe(1));
    await press(q(root, '.tm-hit'));
    await vi.waitFor(() => expect(q(root, '#hb-turn-5')?.hasAttribute('data-found')).toBe(true));
    expect(
      reads.filter((read) => read.includes('/topics/t2?') && read.includes('reach=5')),
    ).toHaveLength(1);
    expect(reads.filter((read) => read.includes('limit=200'))).toEqual([]);
  });
});

describe('a topic read that fails in passing', () => {
  it('is the failure of its own topic, offers «Reintentar» and gets the box back when it reads', async () => {
    const mine = say({ id: 10, author: 'person', at: ago(30), text: 'de A', topics: ['t2'] });
    server({
      topics: [music, names],
      read: { t2: { topic: names, messages: [mine], more: false, gaps: [] } },
      failFirst: ['t2'],
      messages: [],
    });
    const { root } = await openSwitch({ topic: 't2' });
    expect(text(q(root, '.action-error'))).toContain('No se pudo leer el tema');
    // Nothing is sent from a page that is not read; and it can be tried again.
    await typeInto(q(root, '.hb-input textarea'), 'hola');
    expect((q(root, '.hb-send') as HTMLButtonElement).disabled).toBe(true);
    await press(buttonNamed(root, 'Reintentar'));
    await vi.waitFor(() => expect(text(q(root, '.tm-h1'))).toBe('Nombres de las criaturas'));
    expect((q(root, '.hb-send') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('«Sin tema» says how many there are', () => {
  it('shows the real total and a way to the rest, not the cap as if it were all', async () => {
    const some = Array.from({ length: 8 }, (_, i) => ({
      root: 100 + i,
      message: 100 + i,
      by: 'tú',
      at: ago(500 - i),
      said: `viaje número ${i}`,
    }));
    const reads: string[] = [];
    server({ topics: [music], loose: some, looseTotal: 21, messages: [], reads });
    const root = await open();
    await typeInto(q(root, '.tm-search input'), 'viaje');
    await vi.waitFor(() => expect(all(root, '.tm-loose')).toHaveLength(8));
    expect(text(q(root, '[data-group="loose"] h3'))).toContain('21');
    await press(buttonNamed(root, 'Mostrar 13 turnos más'));
    await vi.waitFor(() => expect(reads.some((read) => read.includes('loose=all'))).toBe(true));
  });
});

describe('renaming a topic', () => {
  it('keeps the same title element in the page, so what watches it for the slim line keeps watching', async () => {
    const mine = say({ id: 10, author: 'person', at: ago(30), text: 'de A', topics: ['t2'] });
    server({
      topics: [music, names],
      read: { t2: { topic: names, messages: [mine], more: false, gaps: [] } },
      messages: [],
    });
    const root = await open({ topic: 't2' });
    const before = document.getElementById('tm-title');
    await press(q(root, '.tm-pen'));
    const field = q(root, '.tm-edit') as HTMLInputElement;
    await typeInto(field, 'Otro nombre');
    await act(async () => {
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    });
    await settle();
    expect(document.getElementById('tm-title')).toBe(before);
    expect(before?.hidden).toBe(false);
  });
});

describe('the tabs of Hablar', () => {
  it('keep Temas as the chosen tab while its search shows', async () => {
    server({ topics: [music, names], loose: [], messages: [] });
    const root = await open();
    const [chat, out] = all(root, '[role=tab]');
    await press(out);
    await typeInto(q(root, '.tm-search input'), 'viaje');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(out?.getAttribute('aria-selected')).toBe('true');
    expect(chat?.getAttribute('aria-selected')).toBe('false');
    expect(q(root, '.hb')?.getAttribute('data-tab')).toBe('out');
  });
});
