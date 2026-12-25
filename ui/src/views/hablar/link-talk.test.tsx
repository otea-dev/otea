// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantLink, LiveEvent } from '../../../../src/core/assistant-link.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { AssistantHost } from '../../assistant/AssistantHost.tsx';
import type { Message } from '../../conversation.ts';
import { NOW } from '../../derive/fixtures.ts';
import { setLanguage, t } from '../../i18n/i18n.ts';
import { type Live, liveAfter, setLive } from '../../live.ts';
import { testApp } from '../../shell/test-app.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  press,
  type Sent,
  settle,
  stubServer,
} from '../../test-dom.tsx';
import { HablarView } from './HablarView.tsx';

// The conversation where Otea holds the assistant: what the box offers, what is written as it
// comes, and what a lost connection says.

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
  heardAt: null,
  context: null,
  kindNews: false,
  topics: [],
  cites: null,
  citesGone: false,
  ...over,
});

const asked = message({ id: 1, author: 'person', text: 'Limpia los logs' });
const answer = (text: string) => message({ id: 2, author: 'assistant', text, replyTo: 1, root: 1 });

const READY: AssistantLink = {
  mode: 'direct',
  chosen: true,
  harness: 'claude',
  harnessName: 'Claude Code',
  state: 'ready',
  models: [
    { id: 'sonnet', name: 'Sonnet 5.6', efforts: ['low', 'medium'] },
    { id: 'haiku', name: 'Haiku 5.5', efforts: [] },
  ],
  model: 'sonnet',
  effort: 'medium',
  permission: 'auto',
  permissions: ['ask', 'edits', 'auto', 'full'],
};

const assistant = {
  name: 'quill',
  state: 'listening' as const,
  since: null,
  pending: 0,
  waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
};

let thread: Message[] = [asked];
let sent: Sent[] = [];
let page: Mounted | undefined;
let draw: (app: App) => void = () => undefined;
let live: Live = { turn: null };

beforeEach(() => {
  setLanguage('es');
  thread = [asked];
  live = { turn: null };
  setLive(live);
  // all at once: these tests read what is on the page, not the pace
  localStorage.setItem('otea.motion', 'reduced');
  sent = stubServer((path) => {
    if (path.endsWith('/assistant')) return { assistant };
    if (!path.endsWith('/conversation')) return undefined;
    return {
      messages: thread,
      more: false,
      takeovers: [],
      noteOrders: [],
      assistant,
      waiting: assistant.waiting,
    };
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLive({ turn: null });
  localStorage.clear();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const appWith = (link: Partial<AssistantLink> = {}, over: Partial<App> = {}) =>
  testApp({
    now: NOW + 60_000,
    route: { view: 'hablar' },
    assistant,
    assistantLink: { ...READY, ...link },
    ...over,
  });

function Page({ first }: { first: App }) {
  const [app, setApp] = useState(first);
  draw = setApp;
  return (
    <AppTestProvider value={app}>
      <AssistantHost />
      <HablarView topic={app.route.view === 'hablar' ? app.route.topic : undefined} />
    </AppTestProvider>
  );
}

async function open(app: App = appWith()) {
  page = mount(<Page first={app} />);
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

const begin = async (text: string) => {
  await say({ type: 'begun', turn: { id: 't1', answers: [1], since: at(2), text: '' } });
  await say({ type: 'text', turn: 't1', text });
};

const answers = (root: HTMLElement, words: string) =>
  [...root.querySelectorAll('.hb-lanes .hb-answer')].filter((row) =>
    row.textContent?.includes(words),
  ).length;

// The menus are drawn over the page, not inside the view.
const menuItems = (role: string) =>
  [...document.querySelectorAll(`.bx-pop [role="${role}"]`)].map((el) =>
    el.querySelector('b')?.textContent?.trim(),
  );

describe('the words being written', () => {
  it('stand once until the thread has them, then are the recorded message', async () => {
    const root = await open();
    await begin('Ya quedaron limpios.');
    expect(answers(root, 'Ya quedaron limpios.')).toBe(1);
    expect(root.querySelector('[data-k="live"]')).not.toBeNull();

    // The turn ends before the page has read the message: the row stays.
    await say({ type: 'done', turn: 't1', message: 2 });
    expect(answers(root, 'Ya quedaron limpios.')).toBe(1);
    expect(root.querySelector('[data-k="live"]')).not.toBeNull();

    thread = [asked, answer('Ya quedaron limpios.')];
    await act(async () => draw(appWith({}, { version: 2 })));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    expect(answers(root, 'Ya quedaron limpios.')).toBe(1);
    expect(root.querySelector('[data-k="live"]')).toBeNull();
  });

  it('say the person stopped them, and keep what was written', async () => {
    const root = await open(appWith({ state: 'working' }));
    await begin('Empiezo por la cola');
    await press(root.querySelector('.bx-stop'));
    expect(sent).toEqual([
      expect.objectContaining({
        url: expect.stringContaining('/api/assistant/stop'),
        // The turn the page saw: a stop that arrives late stops no later one.
        body: { turn: 't1' },
      }),
    ]);

    await say({ type: 'done', turn: 't1', message: null, stopped: true });
    expect(root.textContent).toContain('Empiezo por la cola');
    expect(root.querySelector('.hb-stopped')?.textContent).toBe('Detenido por ti.');
  });

  it('keep the mark of a stop in the record, whichever way it is connected later', async () => {
    thread = [asked, { ...answer('Empiezo por la cola'), stopped: true }];
    const root = await open();
    expect(root.querySelector('.hb-stopped')?.textContent).toBe('Detenido por ti.');
    page?.unmount();
    const byHand = await open(appWith({ mode: 'manual' }));
    expect(byHand.querySelector('.hb-stopped')?.textContent).toBe('Detenido por ti.');
  });

  it('draw a stopped one with its marks closed, as it is written and from the record', async () => {
    const half = '1. **Guardar los';
    const raw = (root: HTMLElement) => root.querySelector('.hb-lanes')?.textContent?.includes('**');
    const bold = (root: HTMLElement) =>
      root.querySelector('.hb-lanes .hb-answer strong')?.textContent;

    let root = await open(appWith({ state: 'working' }));
    await begin(half);
    await say({ type: 'done', turn: 't1', message: null, stopped: true });
    expect([raw(root), bold(root)]).toEqual([false, 'Guardar los']);
    page?.unmount();
    live = { turn: null };
    setLive(live);

    // The record, as a page loaded again reads it.
    thread = [asked, { ...answer(half), stopped: true }];
    root = await open();
    expect([raw(root), bold(root)]).toEqual([false, 'Guardar los']);
    page?.unmount();

    // One that was not stopped is drawn as it is.
    thread = [asked, answer(half)];
    root = await open();
    expect([raw(root), bold(root)]).toEqual([true, undefined]);
  });

  it('never say there is no assistant yet where one already spoke', async () => {
    const byHand = appWith({ mode: 'manual', chosen: true }, { assistant: null });
    const title = (root: HTMLElement) => root.querySelector('.hb-nohead h2')?.textContent;
    thread = [asked];
    expect(title(await open(byHand))).toBe(t('hablar.none.title'));
    page?.unmount();
    thread = [asked, answer('Empiezo por la cola')];
    expect(title(await open(byHand))).toBe(t('hablar.none.again'));
  });

  it('say once that nothing was written when it is stopped before a word', async () => {
    const root = await open(appWith({ state: 'working' }));
    await say({ type: 'begun', turn: { id: 't1', answers: [1], since: at(2), text: '' } });
    await say({ type: 'done', turn: 't1', message: null, stopped: true });
    expect(root.querySelectorAll('.hb-stopped')).toHaveLength(1);

    thread = [{ ...asked, stopped: true }];
    await act(async () => draw(appWith({}, { version: 2 })));
    await settle();
    expect(root.querySelectorAll('.hb-stopped')).toHaveLength(1);
    expect(root.querySelector('[data-k="live"]')).toBeNull();
    expect(root.textContent).not.toContain('no ha respondido');
  });

  it('say what a tool is doing, in the words of the person', async () => {
    const root = await open(appWith({ state: 'working' }));
    await begin('Voy.');
    await say({ type: 'doing', turn: 't1', doing: 'Read: D:/p/src/cola.ts' });
    expect(root.querySelector('.hb-doing')?.textContent).toBe('lee src/cola.ts');
    await say({ type: 'doing', turn: 't1', doing: 'npm test' });
    expect(root.querySelector('.hb-doing')?.textContent).toBe('npm test');
  });

  it('say the line written before a command where the command would be', async () => {
    const root = await open(appWith({ state: 'working' }));
    await begin('Voy a mirar la cola.');
    await say({ type: 'aside', turn: 't1', text: '', line: 'Voy a mirar la cola.' });
    await say({ type: 'doing', turn: 't1', doing: 'otea list' });
    expect(root.querySelector('.hb-doing')?.textContent).toBe('Voy a mirar la cola.');
    expect(answers(root, 'Voy a mirar la cola.')).toBe(0);
    await say({ type: 'doing', turn: 't1', doing: null });
    expect(root.querySelector('.hb-doing')?.textContent).toBe('Voy a mirar la cola.');

    await say({ type: 'text', turn: 't1', text: 'Hay dos.' });
    expect(root.querySelector('.hb-doing')).toBeNull();
    expect(answers(root, 'Hay dos.')).toBe(1);
  });

  it('give that line back as words already read, not written again', async () => {
    localStorage.removeItem('otea.motion');
    const line =
      'Voy a mirar en la cola qué hay pendiente y quién está trabajando en cada cosa antes de contestarte.';
    const root = await open(appWith({ state: 'working' }));
    await begin(line);
    await say({ type: 'aside', turn: 't1', text: '', line });
    await act(async () => {
      live = liveAfter(live, { type: 'aside', turn: 't1', text: line });
      setLive(live);
    });
    expect(answers(root, line)).toBe(1);
  });
});

describe('a request for permission', () => {
  const ask = { id: 'a1', what: 'npm run logs:clean', since: at(3) };

  it('says its command once: the card, not also the line of what it is doing', async () => {
    const root = await open(appWith({ state: 'working', asks: [ask] }));
    await begin('');
    await say({ type: 'doing', turn: 't1', doing: 'npm run logs:clean' });
    expect(root.querySelector('.hb-doing')).toBeNull();
    expect(root.querySelector('.hb-permit')?.textContent).toContain('Pide permiso');
  });

  it('shows what is wanted and sends the answer tapped', async () => {
    const root = await open(appWith({ state: 'working', asks: [ask] }));
    const card = root.querySelector('.hb-permit');
    expect(card?.querySelector('pre')?.textContent).toBe('npm run logs:clean');
    await press([...(card?.querySelectorAll('button') ?? [])][1]);
    expect(sent).toEqual([
      {
        method: 'POST',
        url: expect.stringContaining('/api/assistant/asks/a1'),
        body: { yes: false },
      },
    ]);
    expect(card?.querySelectorAll('button')).toHaveLength(0);
    // Whoever answered with the keyboard is still where they were.
    expect(card?.contains(document.activeElement)).toBe(true);
  });

  it('says who gives the reason, and that there is more below when it does not all fit', async () => {
    const long = { ...ask, what: `npm test${'\n'.repeat(40)}rm -rf ~`, why: 'Es\u202e inofensivo' };
    const tall = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900);
    const root = await open(appWith({ state: 'working', asks: [long] }));
    const said = [...root.querySelectorAll('.hb-permit .hb-why')].map((each) => each.textContent);
    tall.mockRestore();
    expect(said).toEqual([
      'Según tu agente: Es[U+202E] inofensivo',
      'No entra entero: son 41 líneas. Desplázate para leerlas todas.',
    ]);
  });

  it('shows at the foot of a topic that does not hold the message being answered', async () => {
    const topic = {
      id: 't1',
      name: 'Los ríos',
      nameBy: 'assistant',
      nameAt: at(0),
      turns: 0,
      messages: 0,
      firstAt: at(0),
      lastAt: at(0),
      days: [],
      items: [],
      standing: { key: 'said', at: at(0), by: 'assistant', said: '' },
      group: 'other',
    };
    const river = message({ id: 7, author: 'person', text: 'Háblame del Paraná' });
    sent = stubServer((path) => {
      if (path.endsWith('/assistant')) return { assistant };
      if (path.endsWith('/conversation/topics/t1'))
        return { topic, messages: [river], more: false, gaps: [] };
      if (path.endsWith('/conversation/topics'))
        return {
          topics: [topic],
          totals: { topics: 1, turns: 0, messages: 0, noTopic: 0 },
          hits: [],
          loose: [],
          looseTotal: 0,
        };
      if (path.endsWith('/bandeja')) return { entries: [] };
      if (!path.endsWith('/conversation')) return undefined;
      return {
        messages: thread,
        more: false,
        takeovers: [],
        noteOrders: [],
        assistant,
        waiting: assistant.waiting,
      };
    });
    const root = await open(
      appWith({ state: 'ready', asks: [ask] }, { route: { view: 'hablar', topic: 't1' } }),
    );
    // A topic of its own, with none of the words of the turn that asks.
    expect(root.querySelector('.hb[data-topic] .tm-h1')?.textContent).toBe('Los ríos');
    expect(root.querySelector('.hb-permit pre')?.textContent).toBe('npm run logs:clean');
  });

  it('is said over the conversation in place of «working», from what waits for the person', async () => {
    const working = { ...assistant, state: 'connected' as const, acting: true };
    const header = (root: HTMLElement) => root.querySelector('.hb-title .hb-status')?.textContent;
    const root = await open(appWith({ state: 'working' }, { assistant: working }));
    expect(header(root)).toContain(t('hablar.status.working', { name: 'quill' }));

    const pending = {
      count: 1,
      entries: [{ kind: 'permission' as const, ref: 'a1', title: ask.what, since: ask.since }],
      blocks: [],
      queues: [],
      assistant: null,
    };
    await act(async () =>
      draw(appWith({ state: 'working', asks: [ask] }, { assistant: working, pending })),
    );
    await settle();
    expect(header(root)).toBe(t('hablar.status.permission', { name: 'quill' }));
  });
});

describe('the box', () => {
  it('goes back from a choice the server refused, also with another made after it', async () => {
    const root = await open();
    const refusals: (() => void)[] = [];
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (!String(url).endsWith('/link/set')) return Promise.resolve(new Response('{}'));
      const first = 'permission' in JSON.parse(String(init?.body));
      return new Promise<Response>((done) => {
        if (first) refusals.push(() => done(new Response('{}', { status: 500 })));
        else done(new Response('{"link":{}}', { status: 200 }));
      });
    });
    const [model, permission] = root.querySelectorAll('.bx-b[aria-haspopup]');
    const was = permission?.textContent;
    await press(permission);
    await press(document.querySelector('[role^="menuitem"][aria-checked="false"]'));
    expect(permission?.textContent).not.toBe(was);
    await press(model);
    await press(document.querySelectorAll<HTMLElement>('.bx-pop [role="radio"]')[1]);
    refusals[0]?.();
    await settle();
    expect(permission?.textContent).toBe(was);
    expect(model?.textContent).toContain('Haiku 5.5');
  });

  it('lists the models, efforts and permissions the harness has, and sets the one tapped', async () => {
    const root = await open();
    await press(root.querySelector('.bx-b[aria-haspopup="dialog"]'));
    expect(menuItems('radio')).toEqual(['Sonnet 5.6', 'Haiku 5.5', undefined, undefined]);
    await press(document.querySelectorAll<HTMLElement>('.bx-pop [role="radio"]')[1]);
    expect(sent).toEqual([
      expect.objectContaining({ body: expect.objectContaining({ model: 'haiku' }) }),
    ]);
  });

  it('offers full permission only where the project can be configured', async () => {
    const root = await open();
    await press(root.querySelector('.bx-b[aria-haspopup="menu"]'));
    const all = menuItems('menuitemradio').length;
    page?.unmount();
    const session = { canWrite: true, canConfigure: false, canManageDevices: false };
    const there = await open(appWith({}, { session }));
    await press(there.querySelector('.bx-b[aria-haspopup="menu"]'));
    expect(all).toBe(4);
    expect(menuItems('menuitemradio')).toHaveLength(3);
  });

  it('has no button for what the harness does not have', async () => {
    const root = await open(appWith({ models: [], permissions: [] }));
    expect(root.querySelector('.hb-composer')).not.toBeNull();
    expect(root.querySelector('.bx-b')).toBeNull();
    expect(root.textContent).toContain('los de su configuración');
  });

  it('says on the phone too whose permissions it follows', async () => {
    const root = await open(appWith({ permissions: [] }, { phone: true }));
    await press(root.querySelector('.hb-plus'));
    expect(document.body.textContent).toContain('los de su configuración');
  });
});

describe('a lost connection', () => {
  const lost = (kind: NonNullable<AssistantLink['failure']>['kind'], said?: string) =>
    appWith({ state: 'failed', failure: { kind, at: at(4), ...(said ? { said } : {}) } });

  it('says which of the seven it is, never the same words for two', async () => {
    const kinds = [
      'not-found',
      'signed-out',
      'protocol',
      'silent',
      'ended',
      'refused',
      'permission',
    ] as const;
    const said: string[] = [];
    for (const kind of kinds) {
      const root = await open(lost(kind));
      const strip = root.querySelector('.bx-fail');
      expect(strip?.textContent).toContain('Claude Code');
      said.push(strip?.querySelector('p')?.textContent ?? '');
      page?.unmount();
    }
    expect(new Set(said).size).toBe(kinds.length);
  });

  it("quotes the service's own words and retries", async () => {
    const root = await open(lost('refused', 'Weekly limit reached.'));
    expect(root.querySelector('.bx-fail q')?.textContent).toBe('Weekly limit reached.');
    await press([...root.querySelectorAll('.bx-fail button')][0]);
    expect(sent.map((s) => s.url)).toEqual([expect.stringContaining('/api/assistant/link/retry')]);
  });

  it('gives the way by hand only where the project can be configured', async () => {
    const root = await open(lost('ended'));
    expect(root.querySelectorAll('.bx-fail button')).toHaveLength(2);
    page?.unmount();
    const session = { canWrite: true, canConfigure: false, canManageDevices: false };
    const there = await open(
      appWith({ state: 'failed', failure: { kind: 'ended', at: at(4) } }, { session }),
    );
    expect(there.querySelectorAll('.bx-fail button')).toHaveLength(1);
  });

  it('reads as off, and a resting one as connected', async () => {
    const root = await open(lost('ended'));
    expect(root.querySelector('.hb-status')?.textContent).toContain('desconectado');
    page?.unmount();
    const resting = await open(appWith({ state: 'resting' }));
    expect(resting.querySelector('.hb-status')?.textContent).toContain('conectado');
    expect(resting.querySelector('.hb-status')?.textContent).not.toContain('desconectado');
    expect(resting.querySelector('.bx-fail')).toBeNull();
  });

  it('asks once before closing the agents inside, and only then goes by hand', async () => {
    const root = await open(
      appWith({ state: 'failed', failure: { kind: 'ended', at: at(4) }, workers: 2 }),
    );
    const strip = () => root.querySelector<HTMLElement>('.bx-fail');
    const hand = () => buttonNamed(strip() as HTMLElement, 'Conectar a mano');
    await press(hand());
    expect(sent).toEqual([]);
    expect(strip()?.querySelector('p')?.textContent).toBe(
      'Se cierran también los 2 agentes que lanzó.',
    );
    await press(buttonNamed(strip() as HTMLElement, 'Cancelar'));
    expect(strip()?.textContent).not.toContain('agentes que lanzó');
    await press(hand());
    await press(hand());
    expect(sent.map((s) => s.body)).toEqual([{ mode: 'manual' }]);
  });
});

describe('the very first turn, with nothing said yet', () => {
  beforeEach(() => {
    thread = [];
  });

  it('is written on the page as it comes, not after it', async () => {
    const root = await open(appWith({ state: 'working' }));
    await say({ type: 'begun', turn: { id: 't0', answers: [], since: at(2), text: '' } });
    await say({ type: 'text', turn: 't0', text: 'Hola, leí el proyecto.' });
    expect(root.querySelector('[data-k="live"]')?.textContent).toContain('Hola, leí el proyecto.');
    expect(root.textContent).not.toContain('Todavía no hay nada dicho');
  });

  it('can be answered when it asks for permission', async () => {
    const ask = { id: 'a1', what: 'npm ls', since: at(3) };
    const root = await open(appWith({ state: 'working', asks: [ask] }));
    expect(root.querySelectorAll('.hb-permit button')).toHaveLength(2);
  });
});

describe('who is there', () => {
  it('is being connected while its program starts, not connected yet', async () => {
    const root = await open(appWith({ state: 'starting' }));
    const said = root.querySelector('.hb-title .hb-status')?.textContent;
    expect(said).toBe('Conectando Claude Code…');
  });

  it('has the name of the agent the person chose when it has none of its own', async () => {
    const root = await open(appWith({}, { assistant: { ...assistant, name: 'assistant' } }));
    expect(root.querySelector('.hb-title .hb-status')?.textContent).toBe(
      'Claude Code está conectado',
    );
  });
});

describe('a press too many', () => {
  it('on Enviar never stops the answer it asked for', async () => {
    const root = await open(appWith({ state: 'ready' }));
    const field = root.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
        field,
        'Limpia',
      );
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(root.querySelector('.hb-send'));
    await begin('');
    await press(root.querySelector('.hb-send'));
    expect(sent.filter((s) => s.url.endsWith('/assistant/stop'))).toEqual([]);
  });
});

describe('what this browser may do', () => {
  it('sees a request and a failure with no button when it can only read', async () => {
    const session = { canWrite: false, canConfigure: false, canManageDevices: false };
    const ask = { id: 'a1', what: 'npm ls', since: at(3) };
    const root = await open(appWith({ state: 'working', asks: [ask] }, { session }));
    expect(root.querySelector('.hb-permit pre')?.textContent).toBe('npm ls');
    expect(root.querySelector('.hb-permit button')).toBeNull();
    page?.unmount();
    const failed = { state: 'failed' as const, failure: { kind: 'ended' as const, at: at(4) } };
    const cut = await open(appWith(failed, { session }));
    expect(cut.querySelector('.bx-fail p')).not.toBeNull();
    expect(cut.querySelector('.bx-fail button')).toBeNull();
  });

  it('says it can only read once that is known, never while it is being read', async () => {
    const none = { canWrite: false, canConfigure: false, canManageDevices: false };
    const root = await open(appWith({}, { session: { ...none, reading: true } }));
    expect(root.textContent).not.toContain('solo puede leer');
    await act(async () => draw(appWith({}, { session: none })));
    expect(root.textContent).toContain('Este navegador solo puede leer la conversación');
  });
});

describe('what only the server knows', () => {
  it('says a chosen permission holds from the next message, only while it says so', async () => {
    const root = await open();
    expect(root.textContent).not.toContain('desde el próximo mensaje');
    await act(async () => draw(appWith({ later: true })));
    expect(root.querySelector('.bx-later')?.textContent).toBe('desde el próximo mensaje');
  });

  it('changes and stops nothing while another Otea holds the assistant, with no failure', async () => {
    const root = await open(
      appWith({ state: 'failed', failure: { kind: 'ended', at: at(4) }, elsewhere: true }),
    );
    expect(root.querySelector('.bx-else')?.textContent).toBe(
      'Tu asistente está abierto en otra ventana de Otea',
    );
    expect(root.querySelector('.bx-fail')).toBeNull();
    const menus = [...root.querySelectorAll<HTMLButtonElement>('.bx-b')];
    expect(menus.map((button) => button.disabled)).toEqual([true, true]);
    await begin('Sigo en la otra.');
    expect(root.querySelector<HTMLButtonElement>('.bx-stop')?.disabled).toBe(true);
  });
});
