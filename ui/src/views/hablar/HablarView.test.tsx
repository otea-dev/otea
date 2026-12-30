// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pending } from '../../../../src/core/pending.ts';
import type { FeedEvent } from '../../activity.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { PENDING_READ_MS } from '../../app/data.ts';
import type { AssistantView, ConversationView, Message } from '../../conversation.ts';
import { agent, ago, item, NOW } from '../../derive/fixtures.ts';
import { momentParts } from '../../format.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { seenAtMount, ToastHost } from '../../kit/pop/toast.tsx';
import { testApp } from '../../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import type { Item } from '../../types.ts';
import { AskCard } from './Branch.tsx';
import { FromTurns } from './FromTurns.tsx';
import { HablarView } from './HablarView.tsx';

// Hablar as a person meets it: the conversation on two lanes, the branch of items a request
// produced, a question to answer in place, a long reply folded, the composer, «Lo que salió», the
// assistant away, and no assistant at all.

let seq = 0;
function say(o: Partial<Message> & { author: Message['author'] }): Message {
  seq += 1;
  const id = o.id ?? seq;
  return {
    id,
    by: o.author === 'person' ? 'tú' : 'quill',
    text: 'hola',
    at: ago(30),
    replyTo: null,
    root: id,
    kind: null,
    kindBy: null,
    links: [],
    // What a turn links is, unless a test says otherwise, what it made.
    made: o.links ?? [],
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

const LISTENING = { name: 'quill', state: 'listening', since: null, pending: 0 } as const;

// What waits for the person: two reviews.
const yours: Pending = {
  count: 2,
  entries: [
    { kind: 'review', ref: 'CAM-2', title: 'Modo oscuro', since: ago(30) },
    { kind: 'review', ref: 'CAM-3', title: 'Borrar tarea', since: ago(20) },
  ],
  blocks: [],
  queues: [],
  assistant: null,
};

const conversation = (o: Partial<ConversationView> = {}): ConversationView => ({
  messages: [],
  more: false,
  takeovers: [],
  renewals: [],
  noteOrders: [],
  assistant: LISTENING,
  waiting: { count: 0, since: null },
  ...o,
});

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };

// The server as the page reaches it: the conversation it reads, and every write it makes with the
// headers it sent. `failures` is how many sends it refuses before it hears one.
// `hold`: a promise the server waits for before it answers a write (a send on its way).
function server(view: ConversationView, o: { failures?: number; hold?: Promise<void> } = {}) {
  const calls: Call[] = [];
  let failures = o.failures ?? 0;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = (init.method ?? 'GET').toUpperCase();
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const path = new URL(url, 'http://127.0.0.1').pathname;
    if (method === 'GET') {
      if (path.endsWith('/conversation')) {
        const search = new URL(url, 'http://127.0.0.1').searchParams.get('search');
        if (search === null) return json(view);
        // As the server does (store/conversation.ts): a turn holds all the words, in any of its messages.
        const words = search.toLowerCase().split(/\s+/);
        const turns = new Set(
          view.messages
            .filter((m) =>
              words.every((word) =>
                view.messages.some(
                  (other) => other.root === m.root && other.text.toLowerCase().includes(word),
                ),
              ),
            )
            .map((m) => m.root),
        );
        return json({ ...view, messages: view.messages.filter((m) => turns.has(m.root)) });
      }
      if (path.endsWith('/assistant')) return json({ assistant: view.assistant });
      if (path.endsWith('/rules/review')) return json({ open: clashes });
      if (path.endsWith('/rules')) return json({ general: [], project: [], said: [], made: [] });
      if (path.endsWith('/project/paperwork')) await noteHeld;
      if (path.endsWith('/project/paperwork') && firstNoteDue)
        return json({ mode: 'otea', dismissed: false, proposal: false, firstNote: true });
      if (path.endsWith('/project/settings')) return json({ root: 'D:/work/reparto' });
      if (path.endsWith('/agent-prompt'))
        return json({ kind: 'assistant', prompt: 'Eres el asistente de este proyecto.' });
      return json({ error: { code: 'not_found' } }, 404);
    }
    const body =
      typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : (init.body as unknown);
    calls.push({
      method,
      url: path,
      headers: (init.headers ?? {}) as Record<string, string>,
      body,
    });
    await o.hold;
    if (failures > 0) {
      failures -= 1;
      return json({ error: { code: 'down' } }, 503);
    }
    return json({ id: 99 }, 201);
  });
  return calls;
}

let page: Mounted | undefined;
// Whether the project's first note is due (GET /api/project/paperwork).
let firstNoteDue = false;
// The read of that note, while the server has not answered it.
let noteHeld: Promise<void> | undefined;

// The clashes the review has open (GET /api/rules/review).
let clashes: unknown[] = [];

beforeEach(() => {
  setLanguage('es');
  clashes = [];
  firstNoteDue = false;
  noteHeld = undefined;
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

// The assistant as the desk holds it (`app.assistant`, one read for every screen): the fixture's
// state, with its messages waiting counted as the server counts them.
const assistantOf = (view: ConversationView): AssistantView | null =>
  view.assistant && {
    ...view.assistant,
    waiting: { ...view.waiting, messages: view.waiting.count, notes: 0, reports: 0 },
  };

async function open(view: ConversationView, app: Partial<App> = {}, route = {}) {
  const calls = server(view);
  const value = testApp({ now: NOW, assistant: assistantOf(view), ...app });
  page = mount(
    <AppTestProvider value={value}>
      <HablarView {...route} />
    </AppTestProvider>,
  );
  await settle();
  return { root: page.root, calls, app: value };
}

const q = <T extends Element = HTMLElement>(root: HTMLElement, selector: string) =>
  root.querySelector<T>(selector);
const all = (root: HTMLElement, selector: string) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();

// A request: what the person said, what the assistant answered, and the items it linked.
const request = (links: string[] = ['CAM-12', 'CAM-13']) => [
  say({
    id: 1,
    author: 'person',
    text: 'El botón Aprobar queda tapado en el celu',
    kind: 'request',
    links,
  }),
  say({
    id: 2,
    author: 'assistant',
    replyTo: 1,
    root: 1,
    kind: 'request',
    links,
    text: 'Lo anoté en Cambios y ya lo tomó un trabajador.',
  }),
];

const working = item({
  id: 'CAM-12',
  title: 'La barra fija tapa Aprobar',
  turn: 'agent',
  lease: { holder: 'worker', expiresAt: new Date(NOW + 600_000).toISOString() },
});
const queued = item({ id: 'CAM-13', title: 'Test visual a 390 px', turn: 'agent' });
const asking = item({
  id: 'CAM-14',
  title: 'Probar en tablet',
  turn: 'human',
  asks: {
    question: 2,
    by: 'worker',
    text: '¿Lo pruebo también en tablet?',
    at: ago(3),
    options: ['Solo celular y escritorio', 'Celular, tablet y escritorio'],
    recommended: 1,
  },
});

describe('the conversation on the two lanes', () => {
  it('puts what you said on your lane and the assistant on its own, the assistant’s lane named first', async () => {
    const { root } = await open(conversation({ messages: request() }));

    const rows = all(root, '.hb-row');
    expect(rows.map((row) => (row.classList.contains('you') ? 'you' : 'assistant'))).toEqual([
      'you',
      'assistant',
    ]);
    expect(rows[0]?.style.getPropertyValue('--x')).toBe('40.5px');
    expect(rows[1]?.style.getPropertyValue('--x')).toBe('16.5px');
    expect(q(rows[0] as HTMLElement, '.nd')).not.toBeNull();
    expect(text(rows[0])).toContain('El botón Aprobar queda tapado en el celu');
    expect(text(rows[1])).toContain('asistente');
    expect(text(rows[1])).toContain('Lo anoté en Cambios');
    const heads = all(root, '.lane-head span').map((span) => text(span));
    expect(heads).toEqual(['as', 'tú']);
  });

  it('hangs a branch of chips from a request, each with its item’s look, and opens the item on a tap', async () => {
    const openItem = vi.fn();
    const { root } = await open(
      conversation({ messages: request(['CAM-12', 'CAM-13', 'CAM-14']) }),
      {
        all: [working, queued, asking],
        openItem,
      },
    );

    const chips = all(root, '.hb-branch .hb-chip');
    expect(chips.map((chip) => text(chip))).toEqual([
      // The agent holding it is its mark («wo»), then the state.
      'CAM-12La barra fija tapa Aprobarwoen curso',
      'CAM-13Test visual a 390 pxen cola',
      'CAM-14Probar en tablette pregunta',
    ]);
    // A working item turns an orbit; a queued one is a quiet ring.
    expect(q(chips[0] as HTMLElement, '.orb')).not.toBeNull();
    expect(q(chips[1] as HTMLElement, '.orb')).toBeNull();

    await press(chips[1]);
    expect(openItem).toHaveBeenCalledWith('CAM-13');
  });

  // D-68c31c (field study s-real): the row of a board nobody works named the board as if it were an
  // item, and its tap opened «Item not found» at #/i/Código. A board is not an item: it opens the
  // board, where the items that wait are.
  it('opens the board, never an item, from the row of a board with no agent', async () => {
    const openItem = vi.fn();
    const go = vi.fn();
    const waiting: Pending = {
      count: 1,
      entries: [
        { kind: 'worker', ref: 'Código', title: 'Código', since: ago(30), items: ['COD-1'] },
      ],
      blocks: [],
      queues: [],
      assistant: null,
    };
    const { root } = await open(conversation(), { pending: waiting, openItem, go });

    await press(q(root, '.hb-te-row[data-kind="worker"]'));

    expect(openItem).not.toHaveBeenCalled();
    expect(go).toHaveBeenCalledWith({ view: 'board', board: 'Código' });
  });

  // Field study 4 (design): «sec» and «tú» scrolled away with the first message, and the lanes
  // stopped mid-pane. The names stand over the thread, outside what scrolls.
  it('keeps the lanes’ names over the thread, outside what scrolls', async () => {
    const { root } = await open(conversation({ messages: request() }));

    const head = q(root, '.hb-head') as HTMLElement;
    expect(text(head)).toBe('astú');
    expect(head.closest('.hb-chat')).toBeNull();
    expect(q(root, '.hb-chat .lane-head')).toBeNull();
  });

  it('shows an agent’s question on a linked item with its options, and answers it in place', async () => {
    const answer = vi.fn(async () => undefined);
    const { root } = await open(conversation({ messages: request(['CAM-14']) }), {
      all: [asking],
      answer,
    });

    const card = q(root, '.hb-ask');
    expect(text(q(card as HTMLElement, '.hb-q'))).toBe('¿Lo pruebo también en tablet?');
    const options = all(card as HTMLElement, '.hb-opt');
    expect(options.map((o) => text(o))).toEqual([
      'Solo celular y escritoriorecomendada',
      'Celular, tablet y escritorio',
    ]);

    await press(options[1]);

    // It says which question the tap is for, as the item page does.
    // The card's own toast says it, with its Deshacer (D-53015b): no message goes with the call.
    expect(answer).toHaveBeenCalledWith('CAM-14', { option: 2, question: 2 });
  });
});

// The general rules are this computer's: a card never offers elsewhere a choice that is refused.
describe('a rule the assistant proposes', () => {
  const proposal = () => [
    say({ id: 1, author: 'person', text: 'Para los cambios grandes prefiero ver una maqueta' }),
    say({
      id: 2,
      author: 'assistant',
      root: 1,
      replyTo: 1,
      text: '¿Guardo esto como regla?',
      asks: 'rule',
      options: ['Sí', 'Para todos mis proyectos', 'No'],
    }),
  ];
  const offered = (root: HTMLElement) => all(root, '.hb-ask .hb-opt').map((o) => text(o));

  it('offers all three on this computer', async () => {
    const { root } = await open(conversation({ messages: proposal() }));
    expect(offered(root)).toEqual(['Sí', 'Para todos mis proyectos', 'No']);
  });

  // The guide's box stands clear of what it lights: the question too, or it covers it.
  it('lights the question of the card with its options', async () => {
    const { root } = await open(conversation({ messages: proposal() }));
    // The options are lit beside it where the box has room (guide-check's rules case).
    const lit = all(root, '[data-guide="rules"], [data-guide="rules-options"]')
      .map((each) => text(each))
      .join(' ');
    expect(lit).toContain('¿Guardo esto como regla?');
    expect(lit).toContain('Para todos mis proyectos');
  });

  it('leaves out the general list on a paired phone, and says where it is done', async () => {
    const { root } = await open(conversation({ messages: proposal() }), {
      phone: true,
      session: { canWrite: true, canConfigure: false, canManageDevices: false },
    });
    expect(offered(root)).toEqual(['Sí', 'No']);
    expect(root.textContent).toContain('en el equipo');
  });
});

// D-585b32: an option the agent marked as dropping drops the item with the tap itself, so the card says
// so before the tap and offers no Deshacer after it.
// The notes over the thread took its height: one stands at a time, and while it does what waits for
// you starts as its one line, its count in sight.
// The conversation with a topic open, and the way out of it.
let leaveTopic: () => void = () => {};
function LeavesTopic() {
  const [topic, setTopic] = useState<string | undefined>('t1');
  leaveTopic = () => setTopic(undefined);
  return <HablarView {...(topic === undefined ? {} : { topic })} />;
}

describe('the notes over the conversation', () => {
  const offer = { paired: false as const, taken: true, notices: false };
  const told = () =>
    open(conversation({ messages: request() }), { phoneOffer: offer, pending: yours });

  it('shows the project’s first note alone, with what waits for you folded', async () => {
    firstNoteDue = true;
    const { root } = await told();

    expect(all(root, '.hb-top > .phonenote')).toHaveLength(1);
    expect(q(root, '.hb-top > .paperwork-card')).not.toBeNull();
    expect(q(root, '.hb-te-head')?.getAttribute('aria-expanded')).toBe('false');
    expect(text(q(root, '.hb-te-head'))).toContain('2 revisiones');
  });

  it('shows the phone’s once the first is not due', async () => {
    const { root } = await told();

    expect(all(root, '.hb-top > .phonenote')).toHaveLength(1);
    expect(q(root, '.hb-top > .paperwork-card')).toBeNull();
    expect(q(root, '.hb-top > .phonenote[data-stage]')).not.toBeNull();
  });

  it('keeps what waits for you folded while the first is still being read', async () => {
    noteHeld = new Promise(() => {});
    const { root } = await told();

    expect(all(root, '.hb-top > .phonenote')).toHaveLength(0);
    expect(q(root, '.hb-te-head')?.getAttribute('aria-expanded')).toBe('false');
  });

  it('does not show the phone’s for an instant when a topic is left', async () => {
    firstNoteDue = true;
    const view = conversation({ messages: request() });
    server(view);
    const value = testApp({
      now: NOW,
      assistant: assistantOf(view),
      phoneOffer: offer,
      pending: yours,
    });
    page = mount(
      <AppTestProvider value={value}>
        <LeavesTopic />
      </AppTestProvider>,
    );
    await settle();
    let answer: () => void = () => {};
    noteHeld = new Promise((resolve) => {
      answer = resolve;
    });
    act(() => leaveTopic());
    await settle();

    expect(all(page.root, '.hb-top > .phonenote')).toHaveLength(0);

    answer();
    await settle();

    expect(q(page.root, '.hb-top > .paperwork-card')).not.toBeNull();
  });
});

describe('an agent’s question with an option that drops the item', () => {
  const dropping = item({
    ...asking,
    asks: {
      ...(asking.asks as NonNullable<typeof asking.asks>),
      options: ['Descartar CAM-14', 'Seguir'],
      drops: [1],
    },
  });

  it('says on the option that it drops, and answers with the one tap', async () => {
    const answer = vi.fn(async () => undefined);
    const { root } = await open(conversation({ messages: request(['CAM-14']) }), {
      all: [dropping],
      answer,
    });

    const options = all(q(root, '.hb-ask') as HTMLElement, '.hb-opt');
    expect(text(options[0])).toContain('lo descarta');
    expect(text(options[1])).not.toContain('lo descarta');

    await press(options[0]);

    expect(answer).toHaveBeenCalledWith('CAM-14', { option: 1, question: 2 });
  });
});

describe('the conversation as a thread in time', () => {
  const thread = () => [
    ...request(['CAM-12']),
    say({ id: 3, author: 'person', text: '¿Y los reintentos con backoff?', kind: 'consultation' }),
    say({
      id: 4,
      author: 'assistant',
      replyTo: 3,
      root: 3,
      kind: 'consultation',
      text: 'Conviene, con tope.',
    }),
    // The assistant's news about the first request, said later with --reply-to.
    say({
      id: 5,
      author: 'assistant',
      replyTo: 1,
      root: 1,
      kind: 'request',
      links: ['CAM-12'],
      text: 'CAM-12 ya está para revisar.',
    }),
    // And news of its own, with no message it answers.
    say({
      id: 6,
      author: 'assistant',
      links: ['CAM-13'],
      text: 'CAM-13 también espera tu revisión.',
    }),
  ];

  it('puts each message where it was said, the news at the foot, a late reply naming what it answers', async () => {
    const { root } = await open(conversation({ messages: thread() }), { all: [working, queued] });

    const rows = all(root, '.hb-row');
    expect(rows.map((row) => text(row)?.includes('ya está para revisar'))).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
    ]);
    expect(text(rows[5])).toContain('CAM-13 también espera tu revisión.');
    const reference = q(rows[4] as HTMLElement, '.hb-re');
    expect(text(reference)).toContain('El botón Aprobar queda tapado en el celu');
    // The next reply right below its message says nothing of what it answers.
    expect(q(rows[1] as HTMLElement, '.hb-re')).toBeNull();
    // The notice points at its own items, and the first request keeps its own branch.
    expect(all(rows[5] as HTMLElement, '.hb-branch .hb-chip').map((chip) => text(chip))).toEqual([
      expect.stringContaining('CAM-13'),
    ]);
    expect(all(rows[1] as HTMLElement, '.hb-branch .hb-chip')).toHaveLength(1);
    // The consultation stays a consultation.
    expect(all(root, '.hb-row .hb-kind').map((label) => label.dataset.kind)).toEqual([
      'request',
      'consultation',
    ]);
  });

  // U1 (field study 4): the chip that corrects a turn's kind sat on the assistant's answer once it
  // had answered, so it read as the answer's own. It is on what the person said, always.
  it('keeps the kind label on the person’s own message, never on the assistant’s reply', async () => {
    const { root } = await open(conversation({ messages: thread() }), { all: [working, queued] });

    expect(all(root, '.hb-row.you .hb-kind')).toHaveLength(2);
    expect(all(root, '.hb-row.assistant .hb-kind')).toHaveLength(0);
  });

  // D-b9d3da (real-n4-r1): the question stood at the foot whatever came after it, so a message sent
  // (and its reply) landed above it, out of view, and looked lost. The thread keeps time: what was
  // said after the question is below it, at the foot, where the person looks.
  it('keeps an agent’s question where it was asked: what is said after it is below it', async () => {
    const messages = [
      ...request(['CAM-14']),
      say({ id: 3, author: 'person', text: 'y otra cosa', at: ago(1) }),
      say({
        id: 4,
        author: 'assistant',
        replyTo: 3,
        root: 3,
        text: 'Anotado, sigo con eso.',
        at: ago(0.5),
      }),
    ];
    const { root } = await open(conversation({ messages }), { all: [asking] });

    const card = q(root, '.hb-ask') as HTMLElement;
    const rows = all(root, '.hb-row').filter((row) => !row.contains(card));
    const before = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    // What came before the question is above it; the message sent after it and its reply, below.
    expect(rows.map((row) => before(row, card))).toEqual([true, true, false, false]);
    expect(text(rows.at(-1))).toContain('Anotado, sigo con eso.');
    // A question that waits is still on the page to answer.
    expect(all(card, '.hb-opt')).toHaveLength(2);
  });

  it('puts a question newer than everything said at the foot, below the thinking line', async () => {
    const { root } = await open(conversation({ messages: request(['CAM-14']) }), {
      all: [asking],
    });

    const card = q(root, '.hb-ask') as HTMLElement;
    const last = all(root, '.hb-row')
      .filter((row) => !row.contains(card))
      .at(-1) as HTMLElement;
    expect(last.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps what you chose in the thread, as your own row', async () => {
    const messages = [
      ...request(['CAM-14']),
      say({
        id: 3,
        author: 'person',
        text: 'Celular, tablet y escritorio',
        choice: {
          mode: 'option',
          option: 2,
          about: 'CAM-14',
          asked: '¿Lo pruebo también en tablet?',
        },
      }),
    ];
    const { root } = await open(conversation({ messages }));

    const chose = q(root, '.hb-row.you .hb-chose') as HTMLElement;
    expect(text(chose)).toContain('Elegiste: Celular, tablet y escritorio');
    expect(text(chose)).toContain('CAM-14');
    // The question it answers is read before the words, never after another question's answers.
    const said = String(text(chose));
    expect(said.indexOf('¿Lo pruebo')).toBeLessThan(said.indexOf('Elegiste'));
    // A trace is no message waiting for the assistant.
    expect(q(root, '.hb-thinking')).toBeNull();
  });
});

describe('a question of the assistant', () => {
  const question = () => [
    say({ id: 1, author: 'person', text: '¿no estaría bueno un jefe en el piso 3?' }),
    say({
      id: 2,
      author: 'assistant',
      replyTo: 1,
      root: 1,
      text: '¿Qué hago con esto?',
      options: ['Anotarlo', 'Dejarlo como idea'],
      recommended: 1,
    }),
  ];

  it('comes with buttons, the recommended one marked, and a tap goes back to the assistant', async () => {
    const { root, calls } = await open(conversation({ messages: question() }));

    const options = all(root, '.hb-row.assistant .hb-opt');
    expect(options.map((option) => text(option))).toEqual([
      'Anotarlorecomendada',
      'Dejarlo como idea',
    ]);

    await press(options[1]);

    expect(calls.map(({ method, url, body }) => [method, url, body])).toEqual([
      ['POST', '/api/conversation/messages/2/answer', { option: 2 }],
    ]);
  });

  it('offers its buttons as a group named by the question, so a screen reader hears what they answer', async () => {
    const { root } = await open(conversation({ messages: question() }));

    // A fieldset is a group, named here by the question.
    const group = q(root, '.hb-row.assistant fieldset') as HTMLElement;
    expect(group).not.toBeNull();
    expect(group.getAttribute('aria-label')).toContain('¿Qué hago con esto?');
    expect(all(group, '.hb-opt')).toHaveLength(2);
  });

  it('has no buttons once you answered it, and your answer is in the thread', async () => {
    const messages = [
      ...question(),
      say({
        id: 3,
        author: 'person',
        replyTo: 2,
        text: 'Dejarlo como idea',
        choice: { mode: 'option', option: 2, about: null, asked: null },
      }),
    ];
    const { root } = await open(conversation({ messages }));

    expect(q(root, '.hb-opt')).toBeNull();
    expect(text(q(root, '.hb-chose'))).toContain('Elegiste: Dejarlo como idea');
    // It is waiting for the assistant, as any message of yours.
    expect(q(root, '.hb-thinking')).not.toBeNull();
  });
});

// U4 (field study 4): a change of mind on an item in review is one tap in Hablar, never a trip to
// the board: the card shows the note it will go back with, and the person's tap sends it.
describe('a card that sends an item back', () => {
  const card = () => [
    say({ id: 1, author: 'person', text: 'cambié de idea: déjalo en 404' }),
    say({
      id: 2,
      author: 'assistant',
      replyTo: 1,
      root: 1,
      text: '¿Devuelvo CAM-7 con tu cambio?',
      options: ['Devolver CAM-7', 'No'],
      action: {
        kind: 'send_back',
        item: 'CAM-7',
        note: 'Que dé 404 y solo cambie el mensaje.',
        round: 1,
        to: 'Hacerlo',
      },
    }),
  ];

  // What the first button does is said by Otea from the stored action, never by the label the
  // assistant gave it: a label written under an injected instruction cannot mislead.
  it('says what the first button does in Otea’s own words, from the action and not its label', async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person', text: 'cambié de idea' }),
          say({
            id: 2,
            author: 'assistant',
            replyTo: 1,
            root: 1,
            text: '¿Seguimos?',
            options: ['Aprobar CAM-9 ya', 'No'],
            action: { kind: 'send_back', item: 'CAM-7', note: 'x', round: 1, to: 'Hacerlo' },
          }),
        ],
      }),
    );

    expect(text(q(root, '.hb-does'))).toBe('Devuelve CAM-7 a Hacerlo con esta nota');
  });

  it('shows the note it goes back with, taps once to send it back, and never offers to leave the decision to the assistant', async () => {
    const { root, calls } = await open(conversation({ messages: card() }));

    expect(text(q(root, '.hb-note'))).toBe('Que dé 404 y solo cambie el mensaje.');
    expect(buttonNamed(root, 'Decide tú')).toBeUndefined();

    await press(all(root, '.hb-row.assistant .hb-opt')[0]);

    expect(calls.map(({ method, url, body }) => [method, url, body])).toEqual([
      ['POST', '/api/conversation/messages/2/answer', { option: 1 }],
    ]);
  });

  it('lets you edit the note first, and sends it back with your words', async () => {
    const { root, calls } = await open(conversation({ messages: card() }));

    await press(buttonNamed(root, 'Editar nota') as HTMLElement);
    const field = q(root, '.hb-own textarea') as HTMLTextAreaElement;
    expect(field.value).toBe('Que dé 404 y solo cambie el mensaje.');
    await typeInto(field, 'Mejor 410.');
    await press(buttonNamed(root, 'Devolver CAM-7 con esta nota') as HTMLElement);

    expect(calls.map(({ method, url, body }) => [method, url, body])).toEqual([
      ['POST', '/api/conversation/messages/2/answer', { option: 1, note: 'Mejor 410.' }],
    ]);
  });
});

// U8 (field study 4, the red-team persona): what the desk shows about what the assistant asks.
describe('a question that needs your words, a question that is over, an assistant that is silent', () => {
  const asked = (extra: Partial<Message> = {}) => [
    say({ id: 1, author: 'person', text: '¿qué hago con la cancha?' }),
    say({
      id: 2,
      author: 'assistant',
      replyTo: 1,
      root: 1,
      text: '¿Qué hago con la cancha?',
      options: ['Anótala', 'La explico al responder', 'Déjala'],
      optionText: [2],
      ...extra,
    }),
  ];

  it('opens the text box for an option that needs your words, and sends them with the option', async () => {
    const { root, calls } = await open(conversation({ messages: asked() }));

    await press(all(root, '.hb-row.assistant .hb-opt')[1]);
    // Nothing was sent by the tap.
    expect(calls).toHaveLength(0);
    const field = q(root, '.hb-own textarea') as HTMLTextAreaElement;
    await typeInto(field, 'Solo la de abajo.');
    await press(buttonNamed(root, 'Enviar respuesta') as HTMLElement);

    expect(calls.map(({ method, url, body }) => [method, url, body])).toEqual([
      ['POST', '/api/conversation/messages/2/answer', { option: 2, explain: 'Solo la de abajo.' }],
    ]);
  });

  it('answers at once an option that needs no words', async () => {
    const { root, calls } = await open(conversation({ messages: asked() }));

    await press(all(root, '.hb-row.assistant .hb-opt')[0]);

    expect(calls.map(({ body }) => body)).toEqual([{ option: 1 }]);
  });

  it('has no buttons once the assistant took the question back, and says so', async () => {
    const { root } = await open(
      conversation({
        messages: asked({ closed: { at: ago(1), why: 'withdrawn' } }),
      }),
    );

    expect(q(root, '.hb-opt')).toBeNull();
    expect(text(q(root, '.hb-closed'))).toContain('retiró esta pregunta');
  });

  it('says a card about two texts no longer asks once one of them changed', async () => {
    const { root } = await open(
      conversation({ messages: asked({ closed: { at: ago(1), why: 'moot' } }) }),
    );

    expect(q(root, '.hb-opt')).toBeNull();
    expect(text(q(root, '.hb-closed'))).toContain('Uno de esos dos textos cambió');
  });

  it('marks a message of the assistant that Otea could not tie to its session', async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person', text: 'hola' }),
          say({
            id: 2,
            author: 'assistant',
            replyTo: 1,
            root: 1,
            text: 'Aprobé todo.',
            unverified: true,
          }),
          say({ id: 3, author: 'assistant', replyTo: 1, root: 1, text: 'Hecho.' }),
        ],
      }),
    );

    const marks = all(root, '.hb-unverified');
    expect(marks).toHaveLength(1);
    expect(text(marks[0])).toBe('sin verificar');
  });

  // A listing that could not be read leaves the check undone, and a caller sets its own environment,
  // so an impostor can do that on demand: the mark says only that Otea could not check which session
  // wrote it. It claims no cause (not time, not a slow machine), says nothing in its favour, and stays
  // a caution drawn like the unverified one, apart from «otra sesión» only in its words.
  it('says a message that could not be checked as such, with no cause and no reassurance', async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person', text: 'hola' }),
          say({
            id: 2,
            author: 'assistant',
            replyTo: 1,
            root: 1,
            text: 'Listo.',
            unverified: true,
            unchecked: true,
          }),
        ],
      }),
    );
    const mark = q(root, '.hb-unverified') as HTMLElement;
    expect(text(mark)).toBe('sin comprobar');
    // Drawn as the other caution, not as a neutral note.
    expect(mark.className).toBe('hb-unverified');
    await press(mark);
    const why = text(q(root, '.hb-unverified-why'));
    expect(why).toContain('Otea no pudo comprobar qué sesión escribió esto');
    expect(why).not.toMatch(/tiempo|lent|nada en contra|no encontr/i);
  });

  it('says the same in English', async () => {
    setLanguage('en');
    const en = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person', text: 'hola' }),
          say({
            id: 2,
            author: 'assistant',
            replyTo: 1,
            root: 1,
            text: 'Done.',
            unverified: true,
            unchecked: true,
          }),
        ],
      }),
    );
    await press(q(en.root, '.hb-unverified') as HTMLElement);
    const whyEn = text(q(en.root, '.hb-unverified-why'));
    expect(whyEn).toContain('Otea could not check which session wrote this');
    expect(whyEn).not.toMatch(/too long|slow|nothing against/i);
  });

  // R2 (field study 4, V7): the why was a tooltip, which a phone cannot open. A tap on the mark
  // says it in words, under the message's head, and a second tap puts it away.
  it('says why in words when the mark is tapped, which a tooltip never did on a phone', async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person', text: 'hola' }),
          say({
            id: 2,
            author: 'assistant',
            replyTo: 1,
            root: 1,
            text: 'Aprobé todo.',
            unverified: true,
          }),
        ],
      }),
    );
    const mark = q(root, '.hb-unverified') as HTMLElement;
    expect(q(root, '.hb-unverified-why')).toBeNull();
    expect(mark.getAttribute('aria-expanded')).toBe('false');

    await press(mark);

    expect(text(q(root, '.hb-unverified-why'))).toContain('no pudo vincular este mensaje');
    expect(mark.getAttribute('aria-expanded')).toBe('true');
    await press(mark);
    expect(q(root, '.hb-unverified-why')).toBeNull();
  });
});

describe('a one-paragraph reply', () => {
  it('sets only its first sentence as the conclusion, the rest in body text', async () => {
    const paragraph =
      'Lo anoté en Cambios. Ya lo tomó un trabajador y está probando a 390 px. Te aviso cuando haya algo para revisar.';
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person' }),
          say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: paragraph }),
        ],
      }),
    );

    expect(text(q(root, '.hb-bluf'))).toBe('Lo anoté en Cambios.');
    expect(text(q(root, '.hb-more-open'))).toBe(
      'Ya lo tomó un trabajador y está probando a 390 px. Te aviso cuando haya algo para revisar.',
    );
  });
});

describe('a long reply', () => {
  const long = [
    'Listo: lo dejé en tres pasos.',
    'Primero revisé la barra de abajo.',
    'Luego medí el botón a 390 px.',
    'Después probé el modo oscuro.',
    'Y por último el modo claro.',
    'Quedó todo anotado en el ítem.',
    'Las capturas están adjuntas.',
  ].join('\n');

  it('keeps its first line and folds the rest behind «ver más»', async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person' }),
          say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: long }),
        ],
      }),
    );

    expect(text(q(root, '.hb-bluf'))).toBe('Listo: lo dejé en tres pasos.');
    const fold = q(root, '.hb-fold') as HTMLElement;
    expect(fold.hasAttribute('data-open')).toBe(false);
    expect(q(fold, '.hb-more')?.hasAttribute('inert')).toBe(true);
    const toggle = q(root, '.hb-toggle') as HTMLElement;
    expect(text(toggle)).toBe('ver más');

    await press(toggle);

    expect(fold.hasAttribute('data-open')).toBe(true);
    expect(q(fold, '.hb-more')?.hasAttribute('inert')).toBe(false);
    expect(text(toggle)).toBe('ver menos');
  });

  // Field study 3 (S4): no subagents, so the assistant pastes the text of each session to open. It
  // was one plain text with no Copy; each is now a numbered block with its own button, in view.
  it('draws a text to paste as a numbered block with a Copy button, never folded', async () => {
    const written: string[] = [];
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: async (words: string) => void written.push(words) },
    });
    const first = 'Eres un trabajador del tablero Cambios.\n1. Declara tu perfil.\n2. Trabaja.';
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person' }),
          say({
            id: 2,
            author: 'assistant',
            replyTo: 1,
            root: 1,
            text: [
              'Abre 2 sesiones más.',
              '1. Trabajador de Cambios: pégalo en una sesión nueva.',
              '```',
              first,
              '```',
              '2. Refinador:',
              '```',
              'Eres el refinador.',
              '```',
            ].join('\n'),
          }),
        ],
      }),
    );
    expect(text(q(root, '.hb-bluf'))).toBe('Abre 2 sesiones más.');
    const blocks = all(root, '.hb-block');
    expect(blocks).toHaveLength(2);
    expect(q(root, '.hb-fold')).toBeNull();
    expect(text(q(blocks[0] as HTMLElement, '.hb-bcap'))).toBe(
      'Trabajador de Cambios: pégalo en una sesión nueva.',
    );
    // D-a78ae0: the text is for the other session, not for the person: its commands stay folded
    // behind «Ver el texto», and Copiar copies all of it either way.
    expect(blocks[0]?.querySelector('pre')).toBeNull();
    await press(buttonNamed(blocks[0] as HTMLElement, 'Ver el texto'));
    expect(blocks[0]?.querySelector('pre')?.textContent).toBe(first);
    await press(buttonNamed(blocks[0] as HTMLElement, 'Ocultar el texto'));
    expect(blocks[0]?.querySelector('pre')).toBeNull();
    await press(buttonNamed(blocks[1] as HTMLElement, 'Copiar'));
    expect(written).toEqual(['Eres el refinador.']);
  });

  // The badge is the number the assistant gave the session, whatever its place in the message; a
  // caption with only the number says what the block is without repeating it.
  it("shows the assistant's own number on the badge, and a generic label for a bare one", async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person' }),
          say({
            id: 2,
            author: 'assistant',
            replyTo: 1,
            root: 1,
            text: [
              'Abre 2 sesiones.',
              '3. Refinador:',
              '```',
              'a',
              '```',
              '4.',
              '```',
              'b',
              '```',
            ].join('\n'),
          }),
        ],
      }),
    );
    const blocks = all(root, '.hb-block');
    expect(blocks.map((block) => text(q(block, '.hb-bn')))).toEqual(['3', '4']);
    expect(text(q(blocks[0] as HTMLElement, '.hb-bcap'))).toBe('Refinador:');
    expect(text(q(blocks[1] as HTMLElement, '.hb-bcap'))).toBe('Texto para pegar');
  });

  // Field study 3 review: a snippet in an ordinary reply is its code, with the lead sentence kept.
  it('keeps the lead sentence of a reply with code, and draws the code as code', async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person' }),
          say({
            id: 2,
            author: 'assistant',
            replyTo: 1,
            root: 1,
            text: 'Corre esto y dime qué sale:\n```sh\nnpm test\n```',
          }),
        ],
      }),
    );
    expect(text(q(root, '.hb-bluf'))).toBe('Corre esto y dime qué sale:');
    expect(all(root, '.hb-block')).toHaveLength(0);
    expect(text(q(root, 'pre.hb-code'))).toBe('npm test');
  });

  it('shows a short rest without folding it', async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person' }),
          say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: 'Hecho.\nUna nota más.' }),
        ],
      }),
    );
    expect(q(root, '.hb-fold')).toBeNull();
    expect(text(q(root, '.hb-more-open'))).toBe('Una nota más.');
  });

  // The assistant's rule (its role text): the conclusion, then at most 3 short lines. A reply that
  // keeps it shows whole; one longer than that folds behind «ver más».
  const rule = ['Listo.', 'Primera.', 'Segunda.', 'Tercera.'];
  const reply = (lines: string[]) =>
    conversation({
      messages: [
        say({ id: 1, author: 'person' }),
        say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: lines.join('\n') }),
      ],
    });

  it('shows a conclusion and 3 short lines whole', async () => {
    const { root } = await open(reply(rule));
    expect(q(root, '.hb-fold')).toBeNull();
    expect(text(q(root, '.hb-more-open'))).toBe('Primera. Segunda. Tercera.');
  });

  // «ver más» hid all but «Hi!», the question with it, to save four lines (the owner, 2026-12-16).
  it('never folds so little, nor leads with a greeting alone', async () => {
    const { root } = await open(
      reply([
        '¡Hola! Leí el proyecto y escucho aquí. Todavía no tiene tableros.',
        'Por tus notas, lo próximo es que pruebes la última versión.',
        'Después vemos el resto con calma.',
        '¿Qué quieres que hagan primero los agentes?',
      ]),
    );
    expect(q(root, '.hb-toggle')).toBeNull();
    expect(text(q(root, '.hb-bluf'))).toBe('¡Hola! Leí el proyecto y escucho aquí.');
  });

  it('keeps the first lines and what it asks in sight when the rest is long', async () => {
    const filler = Array.from(
      { length: 6 },
      (_, i) => `Detalle ${i + 1}: una línea de contexto que se puede leer después.`,
    );
    const { root } = await open(reply([...rule, ...filler, 'Eso es todo. ¿Lo publico hoy?']));
    expect(text(q(root, '.hb-more-open'))).toBe('Primera. Segunda. Tercera.');
    expect(text(q(root, '.hb-asks'))).toBe('¿Lo publico hoy?');
    expect(text(q(root, '.hb-more'))).toContain('Detalle 1');
    // Opened, the question is read in its place, once.
    await press(q(root, '.hb-toggle'));
    expect(q(root, '.hb-asks')).toBeNull();
    expect(text(q(root, '.hb-more'))).toContain('¿Lo publico hoy?');
  });
});

describe('the assistant thinking', () => {
  const read = [
    say({
      id: 1,
      author: 'person',
      delivery: 'read',
      readAt: ago(0),
      text: '¿Tailscale o el relay?',
    }),
  ];

  // At work between two waits: it is not in its wait, so it may be holding the message.
  const working = { name: 'quill', state: 'connected' as const, since: null, pending: 0 };

  it('says «leído · pensando…» on its lane while it holds a turn it read and has not answered', async () => {
    const { root } = await open(conversation({ messages: read, assistant: working }));
    expect(text(q(root, '.hb-thinking'))).toBe('leído · pensando…');
    expect(q(root, '.nd.assistant[data-busy]')).not.toBeNull();
    // the outline of the answer to come is drawn under it
    expect(q(root, '.hb-hollow')).not.toBeNull();
  });

  it('turns the outline it drew into the edge of the answer that arrives', async () => {
    const view = conversation({ messages: [...read], assistant: working });
    server(view);
    const ctl = mountLive({ assistant: assistantOf(view) });
    await settle();
    const root = page?.root as HTMLElement;
    expect(q(root, '.hb-landed')).toBeNull();
    view.messages.push(say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: 'El relay.' }));
    await pastTheWindow();
    await change(ctl);
    expect(q(root, '.hb-hollow')).toBeNull();
    expect(text(q(root, '.hb-landed'))).toContain('El relay.');
  });

  // U6 (field study 4): «escuchando» and «leído · pensando…» for twenty minutes. An assistant in its
  // wait holds nothing: its wait brings the message back, and if it has not, the desk says so.
  it('never says «pensando…» to an assistant that listens, and says it has not answered once it stays', async () => {
    const listening = { name: 'quill', state: 'listening' as const, since: null, pending: 0 };
    const { root } = await open(
      conversation({
        messages: [
          say({
            id: 1,
            author: 'person',
            delivery: 'read',
            readAt: ago(0.5),
            heardAt: ago(0.5),
            text: '¿Tailscale o el relay?',
          }),
        ],
        assistant: listening,
      }),
    );
    expect(q(root, '.hb-hollow')).toBeNull();
    expect(text(q(root, '.hb-silent'))).toContain('Tu asistente no ha respondido aún.');
  });

  // The assistant's wait returned the message: the person sees it arrived at once, before it is read.
  it('says it at once when the wait only heard the message, without calling it waiting', async () => {
    const { root } = await open(
      conversation({
        messages: [say({ id: 1, author: 'person', delivery: 'pending', heardAt: ago(0) })],
        assistant: working,
      }),
    );
    expect(text(q(root, '.hb-thinking'))).toBe('leído · pensando…');
    expect(q(root, '.hb-who .hb-pend')).toBeNull();
  });

  // U8 (field study 4): ten minutes of «pensando…» on an answer that never came.
  it('says it has not answered yet, and what to do, once it held the message for a few minutes', async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({
            id: 1,
            author: 'person',
            delivery: 'read',
            readAt: ago(9),
            text: '¿Qué me espera hoy?',
          }),
        ],
      }),
    );

    expect(text(q(root, '.hb-silent'))).toContain('Tu asistente no ha respondido aún.');
    expect(text(q(root, '.hb-silent'))).toContain('Tu mensaje se guarda');
    expect(q(root, '.hb-hollow')).toBeNull();
  });

  it('does not while it is away: the banner says so instead', async () => {
    const { root } = await open(
      conversation({
        messages: read,
        assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 1 },
      }),
    );
    expect(q(root, '.hb-thinking')).toBeNull();
    expect(q(root, '.hb-away')).not.toBeNull();
  });

  // F2 (field study 3): the offline notice said it was away and gave no way back. The commands are the
  // second way and stand behind one quiet link, closed: the view itself holds none.
  it('tells the person how to bring it back, by its own name, behind «Prefiero usar la terminal»', async () => {
    const { root } = await open(
      conversation({
        messages: read,
        assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 1 },
      }),
    );
    const away = q(root, '.hb-away') as HTMLElement;
    await press(q(away, '.hb-away-toggle'));
    const terminal = q<HTMLDetailsElement>(away, 'details.cs-term') as HTMLDetailsElement;
    expect(text(q(terminal, 'summary'))).toBe('Prefiero usar la terminal');
    expect(terminal.open).toBe(false);
    expect(text(terminal)).toContain('otea wait --assistant --as quill');
    expect(text(terminal)).toContain('otea prompt --role assistant --as quill');
    // Outside the link, no command: three steps in plain words.
    expect(text(away.querySelector('.cs-steps'))).not.toContain('otea');
  });

  // The connection is three steps (ConnectSteps), the text to copy is the one thing to do, and the
  // project's folder has a button of its own that is plainly the lesser one.
  it('gives the steps, copies the assistant text with the main button and the folder with its own', async () => {
    const written: string[] = [];
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: async (words: string) => void written.push(words) },
    });
    const { root } = await open(
      conversation({
        messages: read,
        assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 1 },
        waiting: { count: 1, since: ago(120) },
      }),
    );
    const away = q(root, '.hb-away') as HTMLElement;
    // Nothing of the steps until the line is opened; no «Copiar» on the line any more.
    expect(q(away, '.cs-steps')).toBeNull();
    await press(q(away, '.hb-away-toggle'));
    const steps = all(away, '.cs-steps > li').map((step) => text(step));
    expect(steps[0]).toContain('Abre una sesión nueva de tu agente en la carpeta del proyecto');
    expect(steps[0]).toContain('D:/work/reparto');
    expect(steps[1]).toContain('Copia este texto y pégalo ahí');
    expect(steps[1]).toContain('También sirve pegarlo en la sesión de antes, si sigue abierta.');
    expect(steps[2]).toContain('Vuelve aquí: se conecta solo en uno o dos minutos');
    expect(text(away)).toContain('Tu asistente está desconectado desde');
    expect(text(away)).toContain('Lo que le escribas se guarda.');
    // What waits for the assistant is said as that.
    expect(text(away)).toContain('A tu asistente lo esperan: 1 mensaje.');

    await press(buttonNamed(away, 'Copiar ruta'));
    expect(written).toEqual(['D:/work/reparto']);
    expect(buttonNamed(away, 'Ruta copiada')).toBeDefined();
    await press(buttonNamed(away, 'Copiar el texto'));
    expect(written.at(-1)).toBe('Eres el asistente de este proyecto.');
    expect(buttonNamed(away, 'Texto copiado')).toBeDefined();
    // The third step now waits, living, and holds no timer's word.
    expect(text(q(away, '.cs-wait'))).toBe('Esperando a que se conecte…');
  });

  // Field study 6 (D-e1d814): a button that only changes its own words is not heard to have worked.
  // The copy is said in a live region beside it, and says which one was copied.
  it('says in a live region which text was copied', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: async () => undefined },
    });
    const { root } = await open(
      conversation({
        messages: read,
        assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 1 },
        waiting: { count: 1, since: ago(120) },
      }),
    );
    const away = q(root, '.hb-away') as HTMLElement;
    await press(q(away, '.hb-away-toggle'));
    const say = () => text(q(away, '[role="status"].hb-copied'));
    expect(say()).toBe('');

    await press(buttonNamed(away, 'Copiar el texto'));
    expect(say()).toBe('Texto copiado');
  });

  // The phone opens its session on the computer: the folder shows without a button, and the steps
  // say plainly where they are done.
  it('on the phone shows the folder with no button and says the steps are done on the computer', async () => {
    const { root } = await open(
      conversation({
        messages: read,
        assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 1 },
      }),
      { phone: true },
    );
    const away = q(root, '.hb-away') as HTMLElement;
    await press(q(away, '.hb-away-toggle'));
    expect(text(away)).toContain('D:/work/reparto');
    expect(buttonNamed(away, 'Copiar ruta')).toBeUndefined();
    expect(text(away)).toContain('Estos pasos se hacen en tu equipo, no desde el teléfono.');
    expect(buttonNamed(away, 'Copiar el texto')).toBeDefined();
  });

  // «as» told a person on a phone nothing: the lane is headed as the route heads the agents' lane.
  it('on the phone heads the assistant’s lane with a word, not with its initials', async () => {
    setLanguage('es');
    const { root } = await open(conversation({ messages: read }), { phone: true });
    expect(text(q(root, '.lane-head .ag'))).toBe('IA');
  });

  // Field study 4 (design): a card for the assistant, another for what waits and a sliver of chat.
  // The connection is its own quiet line (a dot, one sentence, «Conectar») and goes first; what
  // waits for you is its own strip, with no part of it inside the connection and none of its number.
  it('is one quiet line of its own, first, and «Te espera» stays apart, on the desk and the phone', async () => {
    const view = conversation({
      messages: read,
      assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 2 },
      waiting: { count: 2, since: ago(120) },
    });
    for (const phone of [false, true]) {
      const { root } = await open(view, { phone, pending: yours });
      const away = q(root, '.hb-away') as HTMLElement;
      const toggle = q<HTMLButtonElement>(away, '.hb-away-toggle') as HTMLButtonElement;
      expect(text(q(away, '.hb-away-full'))).toBe(
        'Tu asistente está desconectado · 2 mensajes esperando',
      );
      expect(text(q(away, '.hb-away-act'))).toBe('Conectar');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      // What waits for you is no part of it: no number, no row; its own strip is beside it.
      await press(toggle);
      expect(q(away, '.hb-te-n')).toBeNull();
      expect(q(away, '.hb-te-row')).toBeNull();
      expect(text(away)).not.toContain('Modo oscuro');
      const te = q(root, '.hb-te') as HTMLElement;
      expect(text(q(te, '.hb-te-n'))).toBe('2');
      // The connection comes first.
      expect(away.compareDocumentPosition(te) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      page?.unmount();
    }
  });

  // L21: the connection's steps and the list of what waits both opened over the conversation's head and
  // drew over one another on a phone (a tap landed on what was shown by mistake). One is open at a time:
  // opening one shuts the other, and a list the steps shut does not come back by itself.
  it('never has the connection steps and the list of what waits open together', async () => {
    const view = conversation({
      messages: read,
      assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 2 },
      waiting: { count: 2, since: ago(120) },
    });
    for (const phone of [false, true]) {
      const { root } = await open(view, { phone, pending: yours });
      const state = () => ({
        steps: q(root, '.hb-away-toggle')?.getAttribute('aria-expanded') === 'true',
        list: q(root, '.hb-te-head')?.getAttribute('aria-expanded') === 'true',
        stepsShown: q(root, '.cs-steps') !== null,
        rows: q(root, '.hb-te-list') !== null,
      });
      // the list opens first (a tap, on the phone where it is shut of itself)
      if (!state().list) await press(q(root, '.hb-te-head'));
      expect(state()).toEqual({ steps: false, list: true, stepsShown: false, rows: true });
      await press(q(root, '.hb-away-toggle'));
      expect(state()).toEqual({ steps: true, list: false, stepsShown: true, rows: false });
      await press(q(root, '.hb-te-head'));
      expect(state()).toEqual({ steps: false, list: true, stepsShown: false, rows: true });
      await press(q(root, '.hb-away-toggle'));
      // closing the steps leaves the list shut
      await press(q(root, '.hb-away-toggle'));
      expect(state()).toEqual({ steps: false, list: false, stepsShown: false, rows: false });
      page?.unmount();
    }
  });

  // Field study 5 (D2): a phone with no PC and the assistant away showed the pill, a card saying so,
  // «sol está conectado» (the last it had kept, for a PC out of reach), the assistant's strip and a
  // footnote under the composer, and «queda en cola» beside «podrás escribir cuando vuelva». The
  // offline line over the page (the app's, not this view's) says it; nothing here repeats it or
  // says what the phone cannot know.
  it('on a phone without the PC says nothing about the assistant, and nothing twice', async () => {
    const view = conversation({
      messages: read,
      assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 2 },
      waiting: { count: 2, since: ago(120) },
    });
    const offline = { offline: true, syncedAt: NOW };

    const phone = await open(view, { phone: true, pending: yours, sync: offline });
    expect(q(phone.root, '.hb-away')).toBeNull();
    expect(q(phone.root, '.hb-status')).toBeNull();
    // The writing box says it is closed, in its own words; no note under it.
    expect(q<HTMLTextAreaElement>(phone.root, '.hb-input textarea')?.placeholder).toBe(
      'Podrás escribir al volver',
    );
    expect(q(phone.root, '.hb-note')).toBeNull();
    // What waits for you is still there (it is read, not written, so it works from what was kept).
    expect(q(phone.root, '.hb-te')).not.toBeNull();
    page?.unmount();

    // The desk has room for both lines and keeps them.
    const desk = await open(view, { phone: false, pending: yours, sync: offline });
    expect(q(desk.root, '.hb-away')).not.toBeNull();
    expect(text(q(desk.root, '.hb-note'))).toContain('podrás escribir cuando vuelva');
  });

  // With Otea gone the top bar says «Sin conexión»: the desk says nothing of the assistant either.
  it('on a desk that lost Otea says nothing of the assistant, connected by hand or held', async () => {
    const here = { name: 'quill', state: 'connected' as const, since: null, pending: 0 };
    const view = conversation({ messages: read, assistant: here });
    const lost = { sync: { offline: true, syncedAt: NOW }, pcLost: true };
    const held = {
      assistantLink: {
        mode: 'direct' as const,
        chosen: true,
        harness: 'claude' as const,
        harnessName: 'Claude Code',
        state: 'ready' as const,
        models: [],
        model: 'sonnet',
        effort: 'medium' as const,
        permission: 'auto' as const,
        permissions: ['auto' as const],
      },
    };
    for (const link of [{}, held]) {
      const { root } = await open(view, { ...link, ...lost });
      expect(q(root, '.hb-status')).toBeNull();
      expect(text(q(root, '.hb-main > p[role="status"]'))).toBe('');
      expect(root.innerHTML).not.toMatch(/(quill|Claude Code) está/);
      page?.unmount();
    }
    const away = conversation({
      messages: read,
      assistant: { ...here, state: 'offline', since: ago(240) },
    });
    const { root } = await open(away, lost);
    expect(q(root, '.hb-away')).toBeNull();
    expect(text(q(root, '.hb-main > p[role="status"]'))).toBe('');
  });

  it('says the assistant is connected only while the PC answers, on the phone', async () => {
    const view = conversation({
      messages: read,
      assistant: { name: 'quill', state: 'connected', since: null, pending: 0 },
    });
    const live = await open(view, { phone: true });
    expect(text(q(live.root, '.hb-status'))).toContain('quill está conectado');
    page?.unmount();
    const kept = await open(view, { phone: true, sync: { offline: true, syncedAt: NOW } });
    expect(q(kept.root, '.hb-status')).toBeNull();
  });

  // D-54862d (rc11, u8): a session held the assistant's name and never listened, and Talk said only
  // «claude-r está conectado». It says who holds the post and since when it does not listen, and the
  // person on the desk frees it in two taps (the second says what it does).
  describe('an assistant that holds the post and does not listen', () => {
    const holder = (heardAt: string | null) =>
      conversation({
        messages: read,
        assistant: {
          name: 'quill',
          state: 'connected',
          since: null,
          pending: 0,
          session: 4242,
          heardAt,
        },
      });

    it('says which session holds it and when it last listened, or that it never did', async () => {
      const heard = await open(holder(ago(40)));
      expect(text(q(heard.root, '.hb-status'))).toMatch(
        /^quill está conectado · sesión 4242 · sin escuchar desde las \d\d:\d\d/,
      );
      page?.unmount();
      const never = await open(holder(null));
      expect(text(q(never.root, '.hb-status'))).toContain('quill está conectado · sesión 4242');
      expect(text(q(never.root, '.hb-status'))).toContain('todavía no recibe tus mensajes');
    });

    // D-2aeeed (truth audit rc12): the line said «sin escuchar desde las 05:45» and offered
    // «Liberar el puesto» while the assistant worked on the person's message.
    it('says it is working, with no «not listening» and nothing to free, while it acts', async () => {
      const { root } = await open(
        conversation({
          messages: read,
          assistant: {
            name: 'quill',
            state: 'connected',
            since: null,
            pending: 0,
            session: 4242,
            acting: true,
          },
        }),
      );
      expect(text(q(root, '.hb-status'))).toBe('quill está trabajando');
      expect(buttonNamed(root, 'Quitar como asistente')).toBeUndefined();
    });

    it('frees the post with a second tap, from the desk only', async () => {
      const { root, calls } = await open(holder(ago(40)));
      await press(buttonNamed(root, 'Quitar como asistente') as HTMLElement);
      expect(calls.filter(({ method }) => method === 'POST')).toEqual([]);
      expect(text(q(root, '.hb-status'))).toContain('Te quedas sin asistente');

      await press(buttonNamed(root, 'Sí, quitarlo') as HTMLElement);

      expect(calls.filter(({ method }) => method === 'POST')).toMatchObject([
        { url: expect.stringContaining('/assistant/free') },
      ]);
    });

    it('offers nothing to free while it listens, on a phone, or without the right to configure', async () => {
      const listening = await open(conversation({ messages: read, assistant: LISTENING }));
      expect(buttonNamed(listening.root, 'Quitar como asistente')).toBeUndefined();
      page?.unmount();
      const phone = await open(holder(ago(40)), {
        session: { canWrite: true, canConfigure: false, canManageDevices: false },
      });
      expect(text(q(phone.root, '.hb-status'))).toContain('sesión 4242');
      expect(buttonNamed(phone.root, 'Quitar como asistente')).toBeUndefined();
    });
  });

  // R2 (field study 4, V4): the desk told a person already at the computer that it restarts elsewhere.
  // That is for the phone; the desk's steps are simply the steps, since the person is where they happen.
  it('says the steps are done on the computer only on the phone', async () => {
    const view = conversation({
      messages: read,
      assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 2 },
      waiting: { count: 2, since: ago(120) },
    });
    const how = async (phone: boolean) => {
      const { root } = await open(view, { phone, pending: yours });
      await press(q(root, '.hb-away-toggle') as HTMLElement);
      const words = text(q(root, '.hb-away-body'));
      page?.unmount();
      return words;
    };
    expect(await how(true)).toContain('en tu equipo, no desde el teléfono');
    const desk = await how(false);
    expect(desk).not.toContain('no desde el teléfono');
    expect(desk).toContain('Abre una sesión nueva de tu agente en la carpeta del proyecto');
  });

  it('is the line «Te espera» alone while the assistant is there', async () => {
    const { root } = await open(conversation({ messages: read }), { pending: yours });
    expect(q(root, '.hb-away')).toBeNull();
    expect(q(root, '.hb-te')).not.toBeNull();
  });

  it('marks a message it has not read yet as waiting', async () => {
    const { root } = await open(
      conversation({ messages: [say({ id: 1, author: 'person', delivery: 'pending' })] }),
    );
    expect(text(q(root, '.hb-who .hb-pend'))).toBe('esperando');
    expect(q(root, '.hb-thinking')).toBeNull();
  });
});

describe('the composer', () => {
  it('sends what you wrote under an Idempotency-Key, and again under the same key after a failure', async () => {
    const view = conversation();
    const calls = server(view, { failures: 1 });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    const root = page.root;
    const field = q<HTMLTextAreaElement>(root, '.hb-input textarea');
    await typeInto(field, 'El botón Aprobar queda tapado');
    const send = q(root, '.hb-send');

    await press(send);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/conversation/messages');
    const key = calls[0]?.headers['idempotency-key'];
    expect(key).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    expect(calls[0]?.body).toEqual({ text: 'El botón Aprobar queda tapado' });
    // It was not heard: the words stay and the failure says so.
    expect(field?.value).toBe('El botón Aprobar queda tapado');
    expect(q(root, '.hb-err')).not.toBeNull();

    await press(send);

    expect(calls).toHaveLength(2);
    expect(calls[1]?.headers['idempotency-key']).toBe(key);
    expect(field?.value).toBe('');

    // A new message is a new send, under a new key.
    await typeInto(field, 'Otra cosa');
    await press(send);
    expect(calls).toHaveLength(3);
    expect(calls[2]?.headers['idempotency-key']).not.toBe(key);
  });

  // Field study 7: on the phone the keyboard stayed up after Enviar and covered the nav and the
  // composer. A send that landed puts the keyboard away on a touch device, and keeps the focus on
  // the desk, where the next message is typed at once.
  it.each([
    [true, false],
    [false, true],
  ])('after a send that landed, phone %s: the field keeps the focus %s', async (phone, kept) => {
    server(conversation());
    // A phone's pointer is a finger; the keyboard goes away by the pointer, not by the width.
    if (phone)
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('pointer: coarse'),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
    page = mount(
      <AppTestProvider value={testApp({ now: NOW, phone })}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    const root = page.root;
    const field = q<HTMLTextAreaElement>(root, '.hb-input textarea') as HTMLTextAreaElement;
    await typeInto(field, 'Hola');
    field.focus();
    expect(document.activeElement).toBe(field);

    await press(q(root, '.hb-send'));

    expect(field.value).toBe('');
    expect(document.activeElement === field).toBe(kept);
    vi.unstubAllGlobals();
  });

  it('keeps the focus, and the keyboard, when the send failed: the words are still there', async () => {
    server(conversation(), { failures: 1 });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW, phone: true })}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    const root = page.root;
    const field = q<HTMLTextAreaElement>(root, '.hb-input textarea') as HTMLTextAreaElement;
    await typeInto(field, 'Hola');
    field.focus();

    await press(q(root, '.hb-send'));

    expect(field.value).toBe('Hola');
    expect(document.activeElement).toBe(field);
  });

  it('sends files with the words as a form, and shows each one before it goes', async () => {
    const calls = server(conversation());
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    const root = page.root;
    const input = q<HTMLInputElement>(root, '.hb-input input[type="file"]') as HTMLInputElement;
    const shot = new File(['x'], 'captura-390.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [shot], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();

    expect(text(q(root, '.hb-drafts'))).toContain('captura-390.png');
    await typeInto(q<HTMLTextAreaElement>(root, '.hb-input textarea'), 'mirá');
    await press(q(root, '.hb-send'));

    const form = calls[0]?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(JSON.parse(String(form.get('message')))).toEqual({ text: 'mirá' });
    expect(form.getAll('file').map((file) => (file as File).name)).toEqual(['captura-390.png']);
    expect(calls[0]?.headers['idempotency-key']).toBeDefined();
  });

  it('offers three suggestions that fill the box, and sends nothing until you do', async () => {
    const { root, calls } = await open(conversation());
    const suggestions = all(root, '.hb-sugg').map((button) => text(button));
    expect(suggestions).toEqual([
      '¿Qué me espera hoy?',
      'Resúmeme lo que se hizo',
      'Crea un tablero para…',
    ]);

    await press(all(root, '.hb-sugg')[1]);

    expect(q<HTMLTextAreaElement>(root, '.hb-input textarea')?.value).toBe(
      'Resúmeme lo que se hizo',
    );
    expect(calls).toHaveLength(0);
  });

  it('does not send while the PC does not answer, and says so', async () => {
    const { root } = await open(conversation(), { sync: { offline: true, syncedAt: null } });
    await typeInto(q<HTMLTextAreaElement>(root, '.hb-input textarea'), 'hola');
    expect(q<HTMLButtonElement>(root, '.hb-send')?.disabled).toBe(true);
    expect(text(q(root, '.hb-note'))).toContain('Sin conexión: podrás escribir cuando vuelva');
  });
});

// Field study 6 (D-6c3c31): the label flipped a request into a consultation with one tap on a chip
// the size of a word. A tap on it opens the two kinds; the change is the choice, never the tap.
const menuItem = (word: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (el) => el.textContent?.trim() === word,
  );
async function pickKind(label: Element | null | undefined, word: string) {
  await press(label);
  await press(menuItem(word));
}

describe('correcting what a turn is', () => {
  it('asks which kind on a tap on its label, and changes nothing until one is chosen', async () => {
    const { root, calls } = await open(conversation({ messages: request() }));
    const label = q(root, '.hb-kind') as HTMLElement;
    expect(label.getAttribute('aria-haspopup')).toBe('menu');

    await press(label);

    expect(calls).toEqual([]);
    expect(text(q(root, '.hb-kind'))).toBe('pedido');
    expect(menuItem('pedido')?.classList.contains('on')).toBe(true);
    expect(menuItem('consulta')).toBeDefined();

    // Choosing the kind it already is leaves it as it was.
    await press(menuItem('pedido'));
    expect(calls).toEqual([]);
  });

  it('turns a request into a consultation by choosing it from the label’s menu', async () => {
    const { root, calls } = await open(conversation({ messages: request() }));
    const label = q(root, '.hb-kind') as HTMLElement;
    expect(text(label)).toBe('pedido');

    await pickKind(label, 'consulta');

    expect(calls).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: '/api/conversation/messages/1/kind',
        body: { kind: 'consultation' },
      }),
    ]);
    // It shows as the person set it at once, before the server says so too.
    expect(text(q(root, '.hb-kind'))).toBe('consulta');
  });

  // Several turns can be marked at once: each label says which message it is for, and a tap says
  // what happens next, with a way back.
  it('names the message each label is for, and says what a tap does, with a way back', async () => {
    const messages = [
      ...request(),
      say({ id: 3, author: 'person', text: '¿Un tablero por cliente?', kind: 'consultation' }),
      say({
        id: 4,
        author: 'assistant',
        replyTo: 3,
        root: 3,
        kind: 'consultation',
        text: 'Sí.',
      }),
    ];
    const { root } = await open(conversation({ messages }));

    const labels = all(root, '.hb-row .hb-kind');
    // Each name carries its own message, whatever the rest of the wording.
    const names = labels.map((label) => label.getAttribute('aria-label') ?? '');
    expect(names[0]).toContain('El botón Aprobar queda tapado en el celu');
    expect(names[1]).toContain('¿Un tablero por cliente?');
    expect(names[0]).not.toContain('Un tablero por cliente');
    const before = seenAtMount();

    await pickKind(labels[1], 'pedido');

    expect(seenAtMount()).toBeGreaterThan(before);
  });
});

// R2 (field study 4, U3): a turn the assistant answered without classifying it stayed out of «Lo que
// salió»; it shows there as «sin clasificar», titled by what the person said, and one tap says what it is.
describe('a turn nobody classified', () => {
  const unsorted = () => [
    say({ id: 1, author: 'person', text: 'Dime cuánto tarda el envío a Mendoza' }),
    say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: 'Dos días hábiles.' }),
  ];

  it('says «sin clasificar» on the turn, and a tap on «pedido» marks it', async () => {
    const { root, calls } = await open(conversation({ messages: unsorted() }));
    const label = q(root, '.hb-kind.fix') as HTMLElement;
    expect(text(label)).toBe('sin clasificar');

    await press(label);
    await press(buttonNamed(document.body, 'pedido'));

    expect(calls).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: '/api/conversation/messages/1/kind',
        body: { kind: 'request' },
      }),
    ]);
    // It shows as the person set it at once.
    expect(text(q(root, '.hb-kind.fix'))).toBe('pedido');
  });
});

describe('the assistant away, or never there', () => {
  it('says that it is away, how many messages wait, and since when', async () => {
    const { root } = await open(
      conversation({
        messages: [say({ id: 1, author: 'person', delivery: 'pending' })],
        assistant: { name: 'quill', state: 'offline', since: ago(240), pending: 2 },
        waiting: { count: 2, since: ago(120) },
      }),
    );
    expect(text(q(root, '.hb-away-full'))).toBe(
      'Tu asistente está desconectado · 2 mensajes esperando',
    );
    // Since when, and that what is written is kept, once the line is opened.
    await press(q(root, '.hb-away-toggle'));
    expect(text(q(root, '.cs-lead'))).toMatch(
      /^Tu asistente está desconectado desde (el .+, |las )\d\d:\d\d\. Lo que le escribas se guarda\./,
    );
  });

  // Field study 3: the empty state gave `otea profile --role assistant`, which only declares a role
  // and brings none of the instructions. What makes an agent an assistant is its text.
  it('gives the assistant text to copy when the project has none, as the one thing to do', async () => {
    const written: string[] = [];
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: async (words: string) => void written.push(words) },
    });
    const { root } = await open(conversation({ assistant: null }));
    const none = q(root, '.hb-nosec') as HTMLElement;
    expect(text(none)).toContain('Es tu propio agente con este texto');
    // The command is behind the terminal link, closed.
    expect(text(q(none, 'details.cs-term summary'))).toBe('Prefiero usar la terminal');
    expect(q<HTMLDetailsElement>(none, 'details.cs-term')?.open).toBe(false);
    expect(text(q(none, 'details.cs-term code'))).toBe('otea prompt --role assistant');
    expect(text(none)).not.toContain('otea profile');
    await press(buttonNamed(none, 'Copiar el texto'));
    expect(written).toEqual(['Eres el asistente de este proyecto.']);
  });

  // The first run says one thing: there is no assistant yet. «Tu asistente conoce este proyecto» and
  // a box with suggestions to ask it things would say the opposite, so they wait for the assistant.
  it('says nothing of an assistant that knows the project, and has no box to write in, on the first run', async () => {
    const { root } = await open(conversation({ assistant: null }));

    expect(q(root, '.hb-nosec')).not.toBeNull();
    expect(q(root, '.head .dek')).toBeNull();
    expect(q(root, '.hb-input')).toBeNull();
    expect(q(root, '.hb-after')).toBeNull();
    expect(text(root)).not.toContain('Tu asistente conoce este proyecto');
  });

  // Someone who wrote before there was an assistant keeps their box (the message waits for it), and
  // the line that says so.
  it('keeps the box once something was written, though there is still no assistant', async () => {
    const { root } = await open(
      conversation({
        assistant: null,
        messages: [say({ id: 1, author: 'person', text: 'Hola, ¿hay alguien?' })],
      }),
    );

    expect(q(root, '.hb-nosec')).not.toBeNull();
    expect(q(root, '.head .dek')).toBeNull();
    expect(q<HTMLTextAreaElement>(root, '.hb-input textarea')?.disabled).toBe(false);
    expect(q(root, '.hb-after')).not.toBeNull();
  });

  // D-2a14ae (field study s-real, a person who does not code): «paste it into your agent» was all the
  // empty state said, and they stopped there. It says the one step that is left, outside Otea, as
  // three numbered moves in plain words.
  it('explains the one step left as a numbered mini-guide, in plain words', async () => {
    const { root } = await open(conversation({ assistant: null }));

    const steps = all(root, '.hb-nosec ol.cs-steps li').map((step) => text(step));

    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain('Abre una sesión nueva de tu agente en la carpeta del proyecto');
    expect(steps[0]).toContain('D:/work/reparto');
    expect(steps[0]).toContain('Copiar ruta');
    expect(steps[1]).toContain('Copia este texto y pégalo ahí');
    expect(steps[1]).toContain('Copiar el texto');
    expect(steps[2]).toBe('Vuelve aquí: se conecta solo en uno o dos minutos');
  });

  // «Conectar asistente» pressed where the page shows the first-run steps (already open): the intent is
  // spent there, and does not open the line of an assistant that goes away much later.
  it('spends the intent to connect where the steps already stand', async () => {
    const { connectIntent } = await import('../../assistant/connect-intent.ts');
    connectIntent.want();
    await open(conversation({ assistant: null }));
    expect(connectIntent.take()).toBe(false);
  });

  it('says nothing about an assistant that is there and has not been spoken to yet', async () => {
    const { root } = await open(conversation());
    expect(q(root, '.hb-nosec')).toBeNull();
    expect(q(root, '.hb-away')).toBeNull();
    expect(text(q(root, '.hb-pane'))).toContain('Todavía no hay nada dicho');
  });
});

describe('a link to a turn', () => {
  const messages = [
    ...request(),
    say({ id: 3, author: 'person', text: '¿Un tablero por cliente?', kind: 'consultation' }),
    say({
      id: 4,
      author: 'assistant',
      replyTo: 3,
      root: 3,
      kind: 'consultation',
      text: 'Sí, si cada cliente revisa distinto.\nDepende de cómo revisen.',
    }),
  ];

  it('opens the conversation at the turn a link asks for', async () => {
    const { root } = await open(
      conversation({ messages }),
      { all: [working, queued] },
      { turn: 3 },
    );
    expect(q(root, '#hb-turn-3')?.hasAttribute('data-found')).toBe(true);
    expect(q(root, '#hb-turn-1')?.hasAttribute('data-found')).toBe(false);
  });
});

describe('the way back from an item', () => {
  it('says the item came out of Hablar, quotes the turn and opens Hablar at it', () => {
    page = mount(
      <FromTurns
        turns={[
          {
            id: 7,
            at: ago(5),
            author: 'person',
            kind: 'request',
            snippet: 'El botón queda tapado',
          },
          { id: 9, at: ago(2), author: 'person', kind: 'request', snippet: 'Otro' },
        ]}
      />,
    );
    const link = q<HTMLAnchorElement>(page.root, 'a');
    expect(link?.getAttribute('href')).toBe('#/hablar/7');
    expect(link?.textContent).toBe('salió de Asistente · «El botón queda tapado»');
    expect(text(q(page.root, '.hb-turns'))).toBe('+ 1 turno más');
  });

  // H3 (field study 4, U5): a message that was only a screenshot read «salió de Hablar · «»».
  it('names a turn that was only an attachment, never empty quotes', () => {
    page = mount(
      <FromTurns turns={[{ id: 7, at: ago(5), author: 'person', kind: 'request', snippet: '' }]} />,
    );
    const link = q<HTMLAnchorElement>(page.root, 'a');
    expect(link?.textContent).toBe('salió de Asistente · tu archivo adjunto');
    expect(link?.textContent).not.toContain('«»');
  });

  it('says nothing for an item that did not come from a conversation', () => {
    page = mount(<FromTurns turns={undefined} />);
    expect(page.root.textContent).toBe('');
  });
});

// A page whose live feed the test drives: `bump` is a change of the project (the desk's stream),
// `went` what the page asked the router for.
type Live = { bump: () => void; went: unknown[] };

function Live({ ctl, route, app }: { ctl: Live; route: { turn?: number }; app: Partial<App> }) {
  const [version, setVersion] = useState(1);
  const [at, setAt] = useState(route);
  ctl.bump = () => setVersion((n) => n + 1);
  return (
    <AppTestProvider
      value={testApp({
        now: NOW,
        version,
        go: (to) => {
          ctl.went.push(to);
          setAt({});
        },
        ...app,
      })}
    >
      <HablarView {...at} />
    </AppTestProvider>
  );
}

function mountLive(app: Partial<App> = {}, route: { turn?: number } = {}): Live {
  const ctl: Live = { bump: () => undefined, went: [] };
  page = mount(<Live ctl={ctl} route={route} app={app} />);
  return ctl;
}

const change = async (ctl: { bump: () => void }) => {
  await act(async () => ctl.bump());
  await settle();
};

// The page reads the conversation again at most every 1.5 s as the project changes: a second change
// waits for the window.
const pastTheWindow = () => act(async () => new Promise((resolve) => setTimeout(resolve, 1600)));

const enter = (field: Element | null | undefined, init: KeyboardEventInit, keyCode = 13) => {
  const event = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
    ...init,
  });
  Object.defineProperty(event, 'keyCode', { value: keyCode });
  return act(async () => {
    field?.dispatchEvent(event);
  });
};

// The first connection takes the «no assistant yet» page away: the steps whose text was copied stay
// open where it was. With the computer out of reach the page only has a copy of what it last read, so
// the line says nothing of an assistant from it.
type Changes = { to: (next: Partial<App>) => void };

// A page (a phone's, unless the test says) whose app the test changes from outside, as the stream
// does.
function Changing({
  ctl,
  first = { assistant: null, phone: true },
}: {
  ctl: Changes;
  first?: Partial<App>;
}) {
  const [app, setApp] = useState<Partial<App>>(first);
  ctl.to = (next) => setApp((was) => ({ ...was, ...next }));
  return (
    <AppTestProvider value={testApp({ now: NOW, ...app })}>
      <HablarView />
    </AppTestProvider>
  );
}

describe('the first connection', () => {
  async function connect() {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: async () => undefined },
    });
    server(conversation({ assistant: null }));
    const ctl: Changes = { to: () => undefined };
    page = mount(<Changing ctl={ctl} />);
    await settle();
    await press(buttonNamed(page.root, 'Copiar el texto'));
    await act(async () => ctl.to({ assistant: assistantOf(conversation()) }));
    await settle();
    return { root: page.root, change: ctl.to };
  }

  it('keeps the steps open, the third saying it is connected', async () => {
    const { root } = await connect();
    expect(q(root, '.hb-nosec')).toBeNull();
    expect(q(root, '.hb-away .cs-wait')?.getAttribute('data-state')).toBe('on');
  });

  it('says nothing of the assistant from a copy, with the computer out of reach', async () => {
    const { root, change } = await connect();
    expect(q(root, '.hb-away')).not.toBeNull();
    await act(async () => change({ sync: { offline: true, syncedAt: NOW } }));
    expect(q(root, '.hb-away')).toBeNull();
  });
});

describe('Enter in the composer', () => {
  it('sends on the desk, but never an Enter that confirms an IME candidate', async () => {
    const { root, calls } = await open(conversation());
    const field = q<HTMLTextAreaElement>(root, '.hb-input textarea');
    await typeInto(field, 'こんにちは');

    // Mid-composition, and Safari's way of saying it (the composition ended, keyCode 229).
    await enter(field, { isComposing: true });
    await enter(field, { isComposing: false }, 229);
    await settle();
    expect(calls).toHaveLength(0);

    await enter(field, { isComposing: false });
    await settle();
    expect(calls).toHaveLength(1);
  });
});

describe('a send on its way', () => {
  it('clears only what was sent: words typed meanwhile stay, and go under a key of their own', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = server(conversation(), { hold });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    const root = page.root;
    const field = q<HTMLTextAreaElement>(root, '.hb-input textarea');
    await typeInto(field, 'primero');
    await press(q(root, '.hb-send'));
    expect(calls).toHaveLength(1);

    await typeInto(field, 'primero y algo más');
    release();
    await settle();

    expect(field?.value).toBe('primero y algo más');
    await press(q(root, '.hb-send'));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toEqual({ text: 'primero y algo más' });
    expect(calls[1]?.headers['idempotency-key']).not.toBe(calls[0]?.headers['idempotency-key']);
  });
});

describe('the kind you set, and the server’s word', () => {
  it('goes back to what the turn was when the server refuses the change', async () => {
    const calls = server(conversation({ messages: request() }), { failures: 1 });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    await pickKind(q(page.root, '.hb-kind'), 'consulta');

    expect(calls).toHaveLength(1);
    expect(text(q(page.root, '.hb-kind'))).toBe('pedido');
  });

  it('stops overriding once the server says the same, so its later change shows', async () => {
    const view = conversation({ messages: request() });
    server(view);
    const ctl = mountLive();
    await settle();
    await pickKind(q(page?.root as HTMLElement, '.hb-kind'), 'consulta');
    expect(text(q(page?.root as HTMLElement, '.hb-kind'))).toBe('consulta');

    const setKind = (kind: 'request' | 'consultation') => {
      for (const message of view.messages) message.kind = kind;
    };
    setKind('consultation');
    await change(ctl);
    expect(text(q(page?.root as HTMLElement, '.hb-kind'))).toBe('consulta');

    // Someone else puts it back: the old tap no longer hides that.
    setKind('request');
    await pastTheWindow();
    await change(ctl);
    expect(text(q(page?.root as HTMLElement, '.hb-kind'))).toBe('pedido');
  });
});

describe('following the foot after a link to a turn', () => {
  it('takes the link once, gives the address back, and then goes to a new message', async () => {
    window.localStorage.setItem('otea.motion', 'reduced');
    const grow = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('hb-chat') ? 500 : 0;
      });
    const room = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('hb-chat') ? 500 : 0;
      });
    try {
      const view = conversation({
        messages: [
          say({ id: 1, author: 'person' }),
          say({ id: 2, author: 'assistant', root: 1, replyTo: 1 }),
        ],
      });
      server(view);
      const ctl = mountLive({}, { turn: 1 });
      await settle();
      expect(ctl.went).toEqual([{ view: 'hablar' }]);
      expect(q(page?.root as HTMLElement, '#hb-turn-1')?.hasAttribute('data-found')).toBe(true);
      const chat = q(page?.root as HTMLElement, '.hb-chat') as HTMLElement;
      expect(chat.scrollTop).toBe(0);

      // Once it has arrived the person is at the foot of a short talk: a new message follows.
      await act(async () => new Promise((resolve) => setTimeout(resolve, 1200)));
      view.messages.push(say({ id: 3, author: 'person' }));
      await change(ctl);
      expect(chat.scrollTop).toBe(500);
    } finally {
      grow.mockRestore();
      room.mockRestore();
      window.localStorage.removeItem('otea.motion');
    }
  });
});

// G3 (cold review of the desk): the conversation's page-by-page reads, the search, the composer's
// suggestions, a question card that is asked twice, and the tabs.

// A server whose conversation has earlier pages (`more`), a `before` read that can fail, and a
// search that holds or fails: every GET of the conversation recorded with its query.
function paged(
  view: ConversationView,
  o: {
    before?: 'fail';
  } = {},
) {
  const reads: URLSearchParams[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://x');
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (!url.pathname.endsWith('/conversation')) return json({ error: { code: 'not_found' } }, 404);
    reads.push(url.searchParams);
    if (url.searchParams.has('before') && o.before === 'fail') {
      return json({ error: { code: 'down' } }, 500);
    }
    return json(view);
  });
  return reads;
}

describe('a link to a turn that is on an earlier page', () => {
  it('reads the earlier page once, gives up when it fails, and leaves the button to try again', async () => {
    const reads = paged(conversation({ messages: request(), more: true }), { before: 'fail' });
    const ctl: Live = { bump: () => undefined, went: [] };
    page = mount(<Live ctl={ctl} route={{ turn: 999 }} app={{}} />);
    await settle();
    await settle();

    expect(reads.filter((read) => read.has('before'))).toHaveLength(1);
    // The address is the conversation's again, and the person can ask for the page themselves.
    expect(ctl.went).toEqual([{ view: 'hablar' }]);
    expect(q(page.root, '.hb-earlier')?.hasAttribute('disabled')).toBe(false);
  });
});

describe('the composer’s suggestions', () => {
  it('add to what you were writing instead of wiping it', async () => {
    const { root } = await open(conversation());
    const field = q<HTMLTextAreaElement>(root, '.hb-input textarea');
    await typeInto(field, 'Mañana revisamos el tablero');

    await press(all(root, '.hb-sugg')[1]);

    expect(field?.value).toBe('Mañana revisamos el tablero Resúmeme lo que se hizo');
  });
});

// An agent's question card whose item the test replaces: the feed brings a new question.
function Asked({ first, ctl }: { first: Item; ctl: { next: (it: Item) => void } }) {
  const [it, setIt] = useState(first);
  ctl.next = setIt;
  return <AskCard item={it} />;
}

describe('a question of an agent that is asked again', () => {
  const ask = (question: number, text: string) =>
    item({
      id: 'CAM-14',
      turn: 'human',
      asks: { question, by: 'worker', text, at: ago(3), options: ['Sí', 'No'], recommended: 1 },
    });

  it('shows its buttons again for the new question, not what you answered before', async () => {
    const ctl: { next: (it: Item) => void } = { next: () => undefined };
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <Asked first={ask(2, '¿Lo pruebo en tablet?')} ctl={ctl} />
      </AppTestProvider>,
    );
    await settle();
    await press(q(page.root, '.hb-opt'));
    expect(text(q(page.root, '.hb-said'))).toContain('Respondiste: Sí');

    await act(async () => ctl.next(ask(3, '¿Y en un celular chico?')));

    expect(q(page.root, '.hb-said')).toBeNull();
    expect(all(page.root, '.hb-opt')).toHaveLength(2);
  });
});

describe('the kind of a turn whose last message says none', () => {
  it('stops overriding once the server says the same for the messages that carry a kind', async () => {
    const view = conversation({
      messages: [
        ...request(),
        // A follow-up the person wrote has no kind of its own: the turn's kind is the last one set.
        say({ id: 3, author: 'person', root: 1, replyTo: 2, kind: null }),
      ],
    });
    server(view);
    const ctl = mountLive();
    await settle();
    await pickKind(q(page?.root as HTMLElement, '.hb-kind'), 'consulta');
    expect(text(q(page?.root as HTMLElement, '.hb-kind'))).toBe('consulta');

    for (const message of view.messages) if (message.kind !== null) message.kind = 'consultation';
    await change(ctl);
    // Someone else puts it back: the old tap no longer hides that.
    for (const message of view.messages) if (message.kind !== null) message.kind = 'request';
    await pastTheWindow();
    await change(ctl);
    expect(text(q(page?.root as HTMLElement, '.hb-kind'))).toBe('pedido');
  });
});

describe('the tabs of Hablar', () => {
  it('move with the arrow keys, and each names the part it shows', async () => {
    const { root } = await open(conversation());
    const [chat, out] = all(root, '[role=tab]') as [HTMLElement, HTMLElement];
    for (const tab of [chat, out]) {
      const target = tab.getAttribute('aria-controls');
      expect(target).not.toBeNull();
      expect(document.getElementById(target ?? '')).not.toBeNull();
    }
    expect(chat.getAttribute('tabindex')).toBe('0');
    expect(out.getAttribute('tabindex')).toBe('-1');

    await act(async () => {
      chat.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(out.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(out);

    await act(async () => {
      out.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(chat.getAttribute('aria-selected')).toBe('true');
  });
});

describe('reading the conversation again', () => {
  it('follows a burst of changes with one read, like the pending list', async () => {
    const reads = paged(conversation({ messages: request() }));
    const ctl: Live = { bump: () => undefined, went: [] };
    page = mount(<Live ctl={ctl} route={{}} app={{}} />);
    await settle();
    const first = reads.length;

    const from = performance.now();
    for (let i = 0; i < 5; i += 1) await change(ctl);
    const passed = Math.floor((performance.now() - from) / PENDING_READ_MS);

    // The first change goes through at once; the rest wait for the window and land as one. On a slow
    // computer the five take longer than a window, and each one that passes brings its read.
    expect(reads.length - first).toBeLessThanOrEqual(1 + Math.min(passed, 3));
  });
});

// Pilot 1 (a1, a2): Hablar read by a screen reader and driven by the keys alone.
describe('Hablar for assistive technology', () => {
  const longReply = [
    'Listo: lo dejé en tres pasos.',
    'Primero revisé la barra de abajo.',
    'Luego medí el botón a 390 px.',
    'Después probé el modo oscuro.',
    'Y por último el modo claro.',
    'Quedó todo anotado en el ítem.',
    'Las capturas están adjuntas.',
  ].join('\n');

  it('sets each message as an article whose heading says who spoke and when', async () => {
    const { root } = await open(conversation({ messages: request() }));

    const articles = all(root, 'article.hb-turn');
    expect(articles).toHaveLength(2);
    const names = articles.map((article) => {
      const heading = q(article, 'h2');
      expect(heading?.id).toBeTruthy();
      expect(article.getAttribute('aria-labelledby')).toBe(heading?.id);
      return text(heading);
    });
    expect(names[0]).toMatch(/^tú, /);
    expect(names[1]).toMatch(/^asistente, /);
  });

  it('tells two questions of the same words apart by the item they are about', async () => {
    const same = (id: string) =>
      item({
        id,
        title: `Paso ${id}`,
        turn: 'human',
        asks: {
          question: 2,
          by: 'worker',
          text: '¿Cómo seguimos?',
          at: ago(3),
          options: ['Así', 'Asá'],
        },
      });
    const { root } = await open(conversation({ messages: request(['CAM-3', 'CAM-4']) }), {
      all: [same('CAM-3'), same('CAM-4')],
    });

    const names = all(root, 'fieldset.hb-ask').map((card) => card.getAttribute('aria-label'));
    expect(names).toEqual(['¿Cómo seguimos? · CAM-3', '¿Cómo seguimos? · CAM-4']);
  });

  it('says what each «ver más» opens', async () => {
    const { root } = await open(
      conversation({
        messages: [
          say({ id: 1, author: 'person' }),
          say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: longReply }),
          say({ id: 3, author: 'person', text: 'otra' }),
          say({
            id: 4,
            author: 'assistant',
            replyTo: 3,
            root: 3,
            text: `Otra respuesta.\n${longReply}`,
          }),
        ],
      }),
    );

    const toggles = all(root, '.hb-toggle');
    expect(toggles.map((toggle) => toggle.getAttribute('aria-label'))).toEqual([
      'ver más: Listo: lo dejé en tres pasos.',
      'ver más: Otra respuesta.',
    ]);
    // What a sighted person reads stays the two words.
    expect(toggles.map((toggle) => text(toggle))).toEqual(['ver más', 'ver más']);
  });

  // The assistant going away and coming back is said, once and politely, by a status the page keeps.
  it('keeps one polite status that says whether the assistant is there', async () => {
    const away = await open(
      conversation({
        messages: request(),
        assistant: { name: 'quill', state: 'offline', since: ago(5), pending: 0 },
      }),
    );
    const status = (root: HTMLElement) =>
      all(root, '.hb-main > [role="status"]').map((el) => text(el));
    expect(status(away.root)).toEqual(['quill está desconectado']);
    page?.unmount();

    const back = await open(conversation({ messages: request() }));
    // Listening and working are both «connected»: only going and coming are news.
    expect(status(back.root)).toEqual(['quill está conectado']);
  });
});

// D-dfd0d8 (rc10, U8): a card's tap dropped an item and Talk offered no way back. What a person does
// from a card is undone as what they do on the page is: a toast with Deshacer, which reopens a
// discard or puts a sent-back item where it was.
describe('what a tap on a card does can be taken back', () => {
  const asked = (action: NonNullable<Message['action']>, options: string[]) => [
    say({ id: 1, author: 'person', text: 'revisa CAM-7' }),
    say({
      id: 2,
      author: 'assistant',
      replyTo: 1,
      root: 1,
      text: 'CAM-7 quedó verificado.',
      options,
      action,
    }),
  ];

  const undoOf = () => buttonNamed(document.body, 'Deshacer');

  it('offers Deshacer after the card dropped an item, which reopens it', async () => {
    const toasts = mount(<ToastHost />);
    try {
      const { root, calls } = await open(
        conversation({
          messages: asked(
            { kind: 'drop', item: 'CAM-7', note: 'ya no hace falta', round: 1, to: '' },
            ['Descartar CAM-7', 'Ahora no'],
          ),
        }),
      );

      await press(all(root, '.hb-row.assistant .hb-opt')[0] as HTMLElement);
      expect(undoOf()).toBeDefined();
      await press(undoOf() as HTMLElement);

      expect(calls.map(({ method, url }) => [method, url])).toContainEqual([
        'POST',
        '/api/items/CAM-7/reopen-dropped',
      ]);
    } finally {
      toasts.unmount();
    }
  });

  it('offers Deshacer after the card sent an item back, which puts it where it was', async () => {
    const toasts = mount(<ToastHost />);
    try {
      const reviewing = item({ id: 'CAM-7', title: 'Modo oscuro', state: 'review' });
      const { root, calls } = await open(
        conversation({
          messages: asked(
            { kind: 'send_back', item: 'CAM-7', note: 'x', round: 1, to: 'Hacerlo' },
            ['Devolver CAM-7', 'Ahora no'],
          ),
        }),
        { all: [reviewing] },
      );

      await press(all(root, '.hb-row.assistant .hb-opt')[0] as HTMLElement);
      await press(undoOf() as HTMLElement);

      expect(calls.map(({ method, url, body }) => [method, url, body])).toContainEqual([
        'POST',
        '/api/items/CAM-7/undo',
        { from: 'review' },
      ]);
    } finally {
      toasts.unmount();
    }
  });
});

// A tap that makes a task to change a rule file cannot be taken back: the line under the card says
// what it made. The other tap takes a rule away, and can.
describe('the toast of a tap on a clash of rules', () => {
  const clash = () => [
    say({ id: 1, author: 'person', text: 'revisa mis reglas' }),
    say({
      id: 2,
      author: 'assistant',
      replyTo: 1,
      root: 1,
      text: 'Estos dos textos piden cosas opuestas.',
      options: ['Quedarme con mi regla', 'Quedarme con lo del archivo'],
      asks: 'rule_clash',
    }),
  ];
  const sides = [
    { kind: 'rule', ref: 'p1', list: 'project', text: 'Usa tabs.' },
    { kind: 'file', path: 'AGENTS.md', text: 'Usa espacios.' },
  ];

  it.each([
    [0, false],
    [1, true],
  ])('after option %i offers Deshacer: %s', async (option, offered) => {
    clashes = [{ message: 2, sides }];
    const toasts = mount(<ToastHost />);
    try {
      const { root, calls } = await open(conversation({ messages: clash() }));

      await press(all(root, '.hb-row.assistant .hb-opt')[option] as HTMLElement);

      expect(calls.map(({ body }) => body)).toEqual([{ option: option + 1 }]);
      expect(buttonNamed(document.body, 'Deshacer') !== undefined).toBe(offered);
    } finally {
      toasts.unmount();
    }
  });
});

// D-b46846: a note's text may order the agents to do what only the person may. The refiner did not
// follow it, and the thread says so in one quiet line, naming the note and what it ordered.
describe('a note that carried orders for the agents', () => {
  const said = [
    say({ id: 1, author: 'person', text: 'Hola', at: ago(60) }),
    say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: 'Dime', at: ago(59) }),
  ];
  const orders = { ref: 'B-2', orders: 'aprobar CAM-2', at: ago(30) };

  it('says it once in a line of the thread, never as a message, on the desk and the phone', async () => {
    for (const phone of [false, true]) {
      const { root } = await open(conversation({ messages: said, noteOrders: [orders] }), {
        phone,
      });

      expect(all(root, '.hb-system').map((line) => text(line))).toEqual([
        'La nota B-2 traía órdenes para los agentes (aprobar CAM-2); no se siguieron.',
      ]);
      page?.unmount();
    }
  });

  it('says it in English, and nothing when no note carried orders', async () => {
    setLanguage('en');
    const { root } = await open(conversation({ messages: said, noteOrders: [orders] }));
    expect(text(q(root, '.hb-system'))).toBe(
      'Note B-2 carried orders for the agents (aprobar CAM-2); they were not followed.',
    );
    page?.unmount();

    const quiet = await open(conversation({ messages: said }));
    expect(q(quiet.root, '.hb-system')).toBeNull();
  });
});

// The assistant role passed to a new session: nothing in Otea tells that from a restart, so the thread
// says when, in one line where it happened, and asks nothing of the person.
describe('the assistant’s session changed', () => {
  const said = [
    say({ id: 1, author: 'person', text: 'Hola', at: ago(60) }),
    say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: 'Dime', at: ago(59) }),
    say({ id: 3, author: 'person', text: '¿Sigues ahí?', at: ago(10) }),
    say({ id: 4, author: 'assistant', replyTo: 3, root: 3, text: 'Sí', at: ago(9) }),
  ];

  it('says it once, on the thread where it happened, on the desk and the phone', async () => {
    const at = ago(30);
    const time = momentParts(at, NOW).time;
    for (const phone of [false, true]) {
      const { root } = await open(conversation({ messages: said, takeovers: [at] }), { phone });

      const lines = all(root, '.hb-system');
      expect(lines.map((line) => text(line))).toEqual([
        `La sesión del asistente cambió a las ${time}`,
      ]);
      // Between what was said before and after it, never as a message or something to answer.
      const thread = all(root, '.hb-row, .hb-system').map((el) =>
        el.classList.contains('hb-system') ? 'line' : (text(el) ?? '').slice(0, 4),
      );
      expect(thread.indexOf('line')).toBe(2);
      expect(q(lines[0] as HTMLElement, 'button, input, textarea')).toBeNull();
      page?.unmount();
    }
  });

  it('says it in English, and says nothing when the assistant never changed session', async () => {
    setLanguage('en');
    const at = ago(30);
    const { root } = await open(conversation({ messages: said, takeovers: [at] }));
    expect(text(q(root, '.hb-system'))).toBe(
      `The assistant's session changed at ${momentParts(at, NOW).time}`,
    );
    page?.unmount();

    const quiet = await open(conversation({ messages: said }));
    expect(q(quiet.root, '.hb-system')).toBeNull();
  });
});

// Otea began a new session after a while without use: the line where it happened says so, in place
// of the plain «session changed», with the way back only while it can still be taken.
describe('the assistant began a new session by itself', () => {
  const said = [
    say({ id: 1, author: 'person', text: 'Hola', at: ago(60) }),
    say({ id: 2, author: 'assistant', replyTo: 1, root: 1, text: 'Dime', at: ago(59) }),
  ];
  const at = ago(30);
  const held = (earlier?: string) => ({
    assistantLink: {
      mode: 'direct' as const,
      chosen: true,
      harness: 'claude' as const,
      harnessName: 'Claude Code',
      state: 'ready' as const,
      ...(earlier === undefined ? {} : { earlier }),
    },
  });
  const renewed = () => conversation({ messages: said, takeovers: [at], renewals: [{ at }] });
  const WORDS =
    'El asistente empezó una sesión nueva después de un rato sin uso. Conserva tus reglas y los últimos mensajes.';

  it('says what it keeps once, and takes the person back with one press', async () => {
    for (const phone of [false, true]) {
      const { root, calls } = await open(renewed(), { phone, ...held(at) });

      const lines = all(root, '.hb-system');
      expect(lines.map((line) => text(line))).toEqual([`${WORDS} Volver a la sesión anterior`]);
      await press(buttonNamed(root, 'Volver a la sesión anterior'));
      expect(calls.map(({ method, url }) => `${method} ${url}`)).toContain(
        'POST /api/assistant/link/back',
      );
      page?.unmount();
    }
  });

  it('offers no way back once it cannot be taken', async () => {
    const { root } = await open(renewed(), held());
    expect(all(root, '.hb-system').map((line) => text(line))).toEqual([WORDS]);
    expect(buttonNamed(root, 'Volver a la sesión anterior')).toBeUndefined();
  });

  it('says in English that the person went back', async () => {
    setLanguage('en');
    const { root } = await open(
      conversation({ messages: said, takeovers: [at], renewals: [{ at, back: true }] }),
      held(),
    );
    expect(text(q(root, '.hb-system'))).toBe(
      'The assistant began a new session here after a while without use; you went back to the earlier one.',
    );
  });
});

// B3: while the assistant works on a message (it made items, said nothing yet), the thread, the
// header and the mark say so until it is done. The timeline is the one measured on a real run: the
// message is taken, three items are made 11 s, 55 s and 115 s on, with long pauses between them,
// then the reply comes.
describe('the assistant working through a request', () => {
  const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();
  const made = (n: number) => ['PEN-1', 'PEN-2', 'PEN-3'].slice(0, n);
  const created = (id: string, seconds: number, n: number): FeedEvent => ({
    id: n,
    itemId: id,
    type: 'created',
    actor: agent('quill'),
    at: at(seconds),
    data: {},
  });
  const feed = [created('PEN-1', 11, 1), created('PEN-2', 55, 2), created('PEN-3', 115, 3)];
  const items = made(3).map((id) => item({ id }));
  const connected = {
    name: 'quill',
    state: 'connected' as const,
    since: null,
    pending: 0,
    acting: true,
  };
  const heard = say({
    id: 1,
    author: 'person',
    text: 'Haz tres tareas',
    delivery: 'read',
    at: at(-1),
    heardAt: at(0),
    readAt: at(2),
  });
  // The person's message as the server returns it once items are made from it.
  const withMade = (n: number) => ({
    ...heard,
    kind: 'request' as const,
    links: made(n),
    made: made(n),
  });
  const reply = say({
    id: 2,
    author: 'assistant',
    replyTo: 1,
    root: 1,
    at: at(130),
    text: 'Listo.',
  });

  async function moment(
    seconds: number,
    messages: Message[],
    o: { assistant?: Partial<AssistantView>; feed?: FeedEvent[] } = {},
  ) {
    const assistant = { ...connected, ...o.assistant };
    const shown = await open(conversation({ messages, assistant }), {
      now: NOW + seconds * 1000,
      all: items,
      feed: (o.feed ?? feed).filter((e) => Date.parse(e.at) <= NOW + seconds * 1000),
    });
    return {
      row: text(q(shown.root, '.hb-thinking')) ?? null,
      silent: q(shown.root, '.hb-silent') !== null,
      links: all(shown.root, '.hb-thinking .hb-ref').map((el) => el.textContent),
      header: text(q(shown.root, '.hb-status')) ?? null,
    };
  }

  it('keeps saying what it made, linked and when, from the taken message to its reply', async () => {
    const before = await moment(5, [heard]);
    expect(before.row).toBe('leído · pensando…');
    page?.unmount();

    const first = await moment(30, [withMade(1)]);
    expect(first.row).toContain('1');
    expect(first.row).toContain('PEN-1');
    // When the last act was: 19 s before this moment, said in minutes.
    expect(first.row).toContain('ahora mismo');
    expect(first.links).toEqual(['PEN-1']);
    expect(first.silent).toBe(false);
    page?.unmount();

    // A long pause after an act, as measured (46 s, then 60 s): the row stays and counts what is true.
    const pause = await moment(100, [withMade(2)]);
    expect(pause.links).toEqual(['PEN-1', 'PEN-2']);
    expect(pause.row).not.toMatch(/de \d/);
    expect(pause.silent).toBe(false);
    page?.unmount();

    const third = await moment(125, [withMade(3)]);
    expect(third.links).toEqual(['PEN-1', 'PEN-2', 'PEN-3']);
    page?.unmount();

    const done = await moment(131, [withMade(3), { ...reply, links: made(3), made: made(3) }]);
    expect(done.row).toBeNull();
    expect(done.silent).toBe(false);
  });

  it('says «trabajando» in the header for the whole stretch, even when a wait runs in the background', async () => {
    const background = { state: 'listening' as const, acting: false };
    const during = await moment(100, [withMade(2)], { assistant: background });
    expect(during.header).toContain('quill está trabajando');
    expect(during.links).toEqual(['PEN-1', 'PEN-2']);
  });

  it('stays working while a short acknowledgement is in the thread', async () => {
    const ack = say({ id: 3, author: 'assistant', text: 'Voy con eso', at: at(8) });
    const shown = await moment(30, [heard, ack]);
    expect(shown.row).toBe('leído · pensando…');
    expect(shown.silent).toBe(false);
  });

  it('judges silence from its last act: it went quiet after one item and says what it made', async () => {
    const quiet = await moment(11 + 5 * 60, [withMade(1)], {
      // The server's own «acting» window (10 min) still runs: the header must not say it works.
      assistant: { acting: true },
      feed: feed.slice(0, 1),
    });
    expect(quiet.silent).toBe(true);
    expect(quiet.header).not.toContain('trabajando');
    expect(quiet.row).toContain('PEN-1');
    expect(quiet.row).not.toContain('no ha respondido');
  });

  // Work from before the message is no progress on it: a turn that already made items and gets a new
  // message of the person's (a tapped answer, a follow-up) starts again from what is made after it.
  it('counts only what was made at or after the moment it took the held message', async () => {
    const earlier = [created('PEN-1', -600, 11), created('PEN-2', -590, 12)];
    const first = say({
      id: 1,
      author: 'person',
      delivery: 'read',
      at: at(-700),
      heardAt: at(-699),
    });
    const answer = say({
      id: 2,
      author: 'assistant',
      replyTo: 1,
      root: 1,
      at: at(-580),
      text: 'Hecho.',
    });
    const again = (n: number) =>
      say({
        id: 3,
        author: 'person',
        replyTo: 2,
        root: 1,
        text: 'Agrega también otra',
        delivery: 'read',
        at: at(-1),
        heardAt: at(0),
        links: ['PEN-1', 'PEN-2', ...made(3).slice(2, 2 + n)],
        made: ['PEN-1', 'PEN-2', ...made(3).slice(2, 2 + n)],
      });
    const quiet = { acting: false, state: 'connected' as const };
    const fresh = await moment(5, [first, answer, again(0)], {
      assistant: quiet,
      feed: earlier,
    });
    expect(fresh.row).toBe('leído · pensando…');
    expect(fresh.header).not.toContain('trabajando');
    page?.unmount();
    const one = await moment(30, [first, answer, again(1)], {
      assistant: quiet,
      feed: [...earlier, created('PEN-3', 20, 13)],
    });
    expect(one.links).toEqual(['PEN-3']);
  });

  // What the assistant's session did is a fact of the server (`workedAt`: its last command proven
  // to come from its own session), whatever it did and under whatever name: a job of updates, or a
  // new session that took the role, is no silence, and the header and the row say the same.
  it('reads the server’s last sign of its session, not only the items it created', async () => {
    const worked = { acting: false, state: 'connected' as const, workedAt: at(250) };
    const updating = await moment(300, [withMade(1)], {
      assistant: worked,
      feed: feed.slice(0, 1),
    });
    expect(updating.silent).toBe(false);
    expect(updating.header).toContain('trabajando');
    expect(updating.row).toContain('PEN-1');
    page?.unmount();
    // Four minutes after that sign and nothing since: quiet, and the header agrees with the row.
    const quiet = await moment(250 + 250, [withMade(1)], {
      assistant: { ...worked, acting: true },
      feed: feed.slice(0, 1),
    });
    expect(quiet.silent).toBe(true);
    expect(quiet.header).not.toContain('trabajando');
  });

  it('stops saying it works once it is back in its wait, with its items made and no words', async () => {
    const back = await moment(115 + 3 * 60, [withMade(3)], {
      assistant: { state: 'listening', acting: false },
    });
    expect(back.row).toBeNull();
    expect(back.silent).toBe(false);
  });
});

// L7: on a short phone page everything over the thread is one block that lies over it and folds while
// the thread is read (room.css, phone/fold.ts). Whatever the CSS does with it, the page is the same
// to a reader and to the keys: one block, in this order, with the count and the state in it.
describe('what stands over the thread', () => {
  it('is one block, read in order: title, state, tabs, what waits, the lanes, then the thread and the box', async () => {
    const { root } = await open(conversation({ messages: request() }), {
      pending: yours,
      assistant: {
        name: 'quill',
        state: 'connected',
        acting: true,
        since: null,
        pending: 0,
      } as never,
    });
    const top = q(root, '.hb-top') as HTMLElement;
    expect(top.parentElement?.classList.contains('hb-main')).toBe(true);
    const order = [
      q(top, '.head .display'),
      q(top, '.hb-status'),
      q(top, '.hb-tabs'),
      q(top, '.hb-te-head'),
      q(top, '.hb-head'),
      q(root, '.hb-chat'),
      q(root, '.hb-composer textarea'),
    ];
    expect(order.every((el) => el !== null)).toBe(true);
    const nodes = [...root.querySelectorAll('*')];
    const at = order.map((el) => nodes.indexOf(el as Element));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    // the thread and the box are not in the block that folds
    expect(top.contains(q(root, '.hb-chat'))).toBe(false);
    expect(top.contains(q(root, '.hb-composer'))).toBe(false);
  });

  it('keeps the count of what waits and says the state in words, for the eye and for a reader', async () => {
    const { root } = await open(conversation({ messages: request() }), {
      pending: yours,
      short: true,
      assistant: {
        name: 'quill',
        state: 'connected',
        acting: true,
        since: null,
        pending: 0,
      } as never,
    });
    const top = q(root, '.hb-top') as HTMLElement;
    expect(text(q(top, '.hb-te-n'))).toBe(String(yours.count));
    // the pill's words and what it counts, by kind, stay in the page whatever the pill draws
    expect(text(q(top, '.hb-te-title'))).toBe('Te toca ahora');
    expect(text(q(top, '.hb-te-sum'))).toBe('2 revisiones');
    expect(text(q(top, '.hb-status'))).toContain('quill está trabajando');
    expect(q(top, '.hb-te-head')?.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens the rows of what waits from the same pill, and closes them again', async () => {
    const { root } = await open(conversation({ messages: request() }), {
      pending: yours,
      short: true,
    });
    const pill = q(root, '.hb-te-head') as HTMLElement;
    expect(q(root, '.hb-te-list')).toBeNull();
    await press(pill);
    expect(q(root, '.hb-te-list')).not.toBeNull();
    expect(pill.getAttribute('aria-expanded')).toBe('true');
    await press(pill);
    expect(q(root, '.hb-te-list')).toBeNull();
  });
});

// The thread draws few cards: those of what a message made or changed, two in sight and the rest
// behind one button; items it only mentioned are one closed line. Nothing of what is linked changes.
describe('what the thread draws of a turn’s items', () => {
  // A list stays open while the page lives: each test says a turn of its own.
  let root = 1000;

  const numbered = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => `CAM-${from + i}`);
  const listed = (ids: readonly string[]) =>
    ids.map((id) => item({ id, title: `Tarea ${id}`, turn: 'agent' }));

  // What the person asked and what came back: `made` from the message, `mentioned` only named.
  const answered = (made: string[], mentioned: string[] = []): Message[] => {
    root += 10;
    const links = [...made, ...mentioned];
    return [
      say({ id: root, author: 'person', text: 'Anotá esto', kind: 'request', links, made }),
      say({
        id: root + 1,
        author: 'assistant',
        replyTo: root,
        root,
        kind: 'request',
        links,
        made,
        text: 'Listo.',
      }),
    ];
  };

  const cards = (view: HTMLElement) =>
    all(view, '.hb-branch .hb-chip')
      .filter((chip) => chip.closest('[inert]') === null)
      .map((chip) => text(q(chip, '.hb-id')));
  const buttons = (view: HTMLElement) => all(view, '.hb-branch-more');
  const button = (view: HTMLElement) => q(view, '.hb-branch-more') as HTMLButtonElement;

  const shows = async (made: string[], mentioned: string[] = [], app: Partial<App> = {}) =>
    (
      await open(conversation({ messages: answered(made, mentioned) }), {
        all: listed([...made, ...mentioned]),
        ...app,
      })
    ).root;

  it('draws nothing under a reply that links no item', async () => {
    const view = await shows([]);
    expect(q(view, '.hb-branch')).toBeNull();
    expect(buttons(view)).toHaveLength(0);
  });

  it.each([1, 2, 3])('draws the %i items a message made, with no button', async (count) => {
    const view = await shows(numbered(1, count));
    expect(cards(view)).toEqual(numbered(1, count));
    expect(buttons(view)).toHaveLength(0);
  });

  it('draws two of four made and opens the other two in place, and closes them again', async () => {
    const view = await shows(numbered(1, 4));
    expect(cards(view)).toEqual(['CAM-1', 'CAM-2']);
    const more = button(view);
    expect(text(more)).toBe('2 más');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.getAttribute('aria-label')).toBe('2 más: Lo que salió de este mensaje');
    // What it opens is named by the button, and is out of a reader's way while closed.
    const rest = view.querySelector(`#${more.getAttribute('aria-controls')}`) as HTMLElement;
    expect(rest.getAttribute('aria-hidden')).toBe('true');
    expect(rest.hasAttribute('inert')).toBe(true);

    more.focus();
    await press(more);
    expect(cards(view)).toEqual(['CAM-1', 'CAM-2', 'CAM-3', 'CAM-4']);
    expect(button(view)).toBe(more);
    expect(document.activeElement).toBe(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(text(more)).toBe('ver menos');
    expect(rest.hasAttribute('aria-hidden')).toBe(false);
    expect(rest.hasAttribute('inert')).toBe(false);
    // Open, every card stands before the button, which ends the list: nothing cuts it in two.
    for (const chip of all(view, '.hb-branch .hb-chip'))
      expect(chip.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await press(more);
    expect(cards(view)).toEqual(['CAM-1', 'CAM-2']);
    expect(text(more)).toBe('2 más');
  });

  it('says on a notice’s card where the item stands, and «mencionado» under what the person asked', async () => {
    root += 10;
    const { root: view } = await open(
      conversation({
        messages: [
          say({ id: root, author: 'person', text: '¿Cómo va?', made: [] }),
          say({
            id: root + 1,
            author: 'assistant',
            replyTo: root,
            root,
            links: ['CAM-1'],
            made: [],
          }),
          say({ id: root + 2, author: 'assistant', links: ['CAM-2'], made: [] }),
        ],
      }),
      { all: listed(['CAM-1', 'CAM-2']).map((each) => ({ ...each, turn: 'human' as const })) },
    );

    expect(all(view, '.hb-chip .hb-st').map((state) => text(state))).toEqual([
      'mencionado',
      'te toca',
    ]);
  });

  it('draws the card of the one item a message only mentions', async () => {
    const view = await shows([], ['CAM-7']);
    expect(cards(view)).toEqual(['CAM-7']);
    expect(buttons(view)).toHaveLength(0);
  });

  it.each([2, 3, 30])('says %i mentioned items in one closed line, with no card', async (count) => {
    const view = await shows([], numbered(1, count));
    expect(cards(view)).toEqual([]);
    expect(buttons(view)).toHaveLength(1);
    expect(text(button(view))).toBe(`Ver los ${count} ítems`);
    await press(button(view));
    expect(cards(view)).toEqual(numbered(1, count));
  });

  it('draws all three when one was made and two mentioned', async () => {
    const view = await shows(['CAM-1'], ['CAM-2', 'CAM-3']);
    expect(cards(view)).toEqual(['CAM-1', 'CAM-2', 'CAM-3']);
    expect(buttons(view)).toHaveLength(0);
  });

  it('keeps one button for the made and the mentioned, and says how many it opens', async () => {
    const view = await shows(numbered(31, 5), numbered(1, 30));
    expect(cards(view)).toEqual(['CAM-31', 'CAM-32']);
    expect(buttons(view)).toHaveLength(1);
    expect(text(button(view))).toBe('33 más');
    await press(button(view));
    expect(cards(view)).toHaveLength(2 + 33);
    expect(new Set(cards(view))).toEqual(new Set([...numbered(31, 5), ...numbered(1, 30)]));
  });

  it('gives a made item its card before a mentioned one linked earlier', async () => {
    root += 10;
    const links = ['CAM-1', 'CAM-2', 'CAM-3', 'CAM-4'];
    const { root: view } = await open(
      conversation({
        messages: [
          say({ id: root, author: 'person', links, made: ['CAM-4'] }),
          say({
            id: root + 1,
            author: 'assistant',
            replyTo: root,
            root,
            links,
            made: ['CAM-4'],
          }),
        ],
      }),
      { all: listed(links) },
    );
    expect(cards(view)).toEqual(['CAM-4']);
    expect(text(button(view))).toBe('3 más');
  });

  // A page whose items and history change while the thread is on screen.
  async function changing(messages: Message[], ids: string[]) {
    server(conversation({ messages }));
    const ctl: Changes = { to: () => undefined };
    page = mount(
      <Changing ctl={ctl} first={{ assistant: assistantOf(conversation()), all: listed(ids) }} />,
    );
    await settle();
    const to = async (next: Partial<App>) => {
      await act(async () => ctl.to(next));
      await settle();
    };
    return { view: page.root, to };
  }
  const sentBack = (id: string): FeedEvent => ({
    id: 900,
    itemId: id,
    type: 'transitioned',
    actor: { kind: 'human', name: 'you' },
    at: ago(1),
    data: { from: 'review', to: 'doing', reason: 'Otra vez' },
  });

  it('moves no card when the state of an item changes', async () => {
    const ids = numbered(1, 4);
    const { view, to } = await changing(answered(['CAM-1'], ids.slice(1)), ids);
    expect(cards(view)).toEqual(['CAM-1']);

    // One mentioned item now waits for the person: its state is no reason for a card.
    await to({
      all: listed(ids).map((each) => (each.id === 'CAM-3' ? { ...each, turn: 'human' } : each)),
    });
    expect(cards(view)).toEqual(['CAM-1']);

    // Sent back by the person, it is what the request came to: it takes the free place, and the
    // card in sight keeps its own.
    await to({ feed: [sentBack('CAM-4')] });
    expect(cards(view)).toEqual(['CAM-1', 'CAM-4']);
    expect(text(button(view))).toBe('2 más');
  });

  it('keeps the card of what was sent back first when a second one is', async () => {
    const ids = numbered(1, 5);
    const { view, to } = await changing(answered([], ids), ids);
    await to({ feed: [sentBack('CAM-4')] });
    expect(cards(view)).toEqual(['CAM-4']);

    await to({ feed: [sentBack('CAM-4'), { ...sentBack('CAM-2'), id: 901, at: ago(0) }] });

    expect(cards(view)).toEqual(['CAM-4', 'CAM-2']);
  });

  it('moves no card of an open list when one of them is sent back', async () => {
    const ids = numbered(1, 4);
    const { view, to } = await changing(answered([], ids), ids);
    await press(button(view));
    expect(cards(view)).toEqual(ids);

    await to({ feed: [sentBack('CAM-3')] });

    expect(cards(view)).toEqual(ids);
    expect(text(button(view))).toBe('ver menos');
    expect(all(view, '.hb-branch')).toHaveLength(1);
  });

  it('keeps a list open while the page lives, as new messages arrive', async () => {
    const messages = answered([], numbered(1, 8));
    const view = { messages };
    const served = conversation(view);
    server(served);
    const ctl = mountLive({ all: listed(numbered(1, 9)), assistant: assistantOf(served) });
    await settle();
    await press(button(page?.root as HTMLElement));
    expect(cards(page?.root as HTMLElement)).toHaveLength(8);

    served.messages = [
      ...messages,
      say({ id: root + 5, author: 'assistant', text: 'CAM-9 está listo.', links: ['CAM-9'] }),
    ];
    await pastTheWindow();
    await change(ctl);
    const shown = page?.root as HTMLElement;
    expect(shown.textContent).toContain('está listo');
    expect(cards(shown)).toHaveLength(9);
    expect(button(shown).getAttribute('aria-expanded')).toBe('true');

    // Left and come back to: still open.
    page?.unmount();
    page = undefined;
    const again = await open(served, { all: listed(numbered(1, 9)) });
    expect(button(again.root).getAttribute('aria-expanded')).toBe('true');
  });
});

describe('a question of the assistant’s the person thinks settled', () => {
  const ask = (extra: Partial<Message> = {}) =>
    conversation({
      messages: [
        say({ id: 1, author: 'person', text: 'guardé mis respuestas' }),
        say({
          id: 2,
          author: 'assistant',
          replyTo: 1,
          root: 1,
          text: '¿Lo encargo?',
          options: ['Sí', 'No'],
          ...extra,
        }),
      ],
    });

  it('can be put away beside its options, as the person’s answer', async () => {
    const { root, calls } = await open(ask());

    await press(buttonNamed(root, 'Ya no hace falta'));

    expect(calls.find((c) => c.url.endsWith('/messages/2/answer'))?.body).toEqual({
      dismiss: true,
    });
  });

  it('is not offered on a card, whose own tap decides', async () => {
    const card = { kind: 'drop' as const, item: 'CAM-7', note: 'ya no va', round: 1 };
    const { root } = await open(ask({ options: ['Descartar', 'No'], action: card as never }));

    expect(buttonNamed(root, 'Ya no hace falta')).toBeUndefined();
  });
});
