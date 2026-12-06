// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MergeChecked } from '../../src/core/board/merge-check.ts';
import type { Pending, PendingEntry } from '../../src/core/pending.ts';
import { isChecking, waitsForPerson } from '../../src/core/waiting.ts';
import { AppTestProvider, useApp } from './app/context.tsx';
import { attentionTitle } from './attention.ts';
import { standfirst } from './components/Triage.tsx';
import { type AssistantView, chipOf } from './conversation.ts';
import { agent, ago, item, moved, NOW, you } from './derive/fixtures.ts';
import { useAttention } from './hooks.ts';
import { setLanguage } from './i18n/i18n.ts';
import { checkLine } from './merge-check.ts';
import { askedOf } from './orb/orb-state.ts';
import { bandejaAsking, waitingCount } from './pending.ts';
import { TabBar } from './phone/TabBar.tsx';
import { roundOf } from './rounds.ts';
import { Rail } from './shell/Rail.tsx';
import { testApp } from './shell/test-app.ts';
import { type Mounted, mount, settle } from './test-dom.tsx';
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

  it('counts the rail’s board pair the same way: what waits on the board, stuck included', async () => {
    const rail = await draw(<Rail />);
    const pair = rail.querySelector('.nrow[data-k="board:Errores"] .pair')?.textContent ?? '';
    // E-1, E-2, E-3 and the stuck E-4 wait on the board (the lapse of an agent still there does not).
    expect(num(pair)).toBe(4);
  });
});

describe('the assistant, on every surface', () => {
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
  // of the workers, and says the assistant is there while it is.
  describe('with no worker and the assistant listening', () => {
    const waiting = [item({ id: 'E-9', turn: 'agent', state: 'fixing' })];
    const alone = { all: waiting, agents: [] };

    it('says «no workers» beside the assistant on the header pill, never «no agents»', async () => {
      const { Topbar } = await import('./shell/Topbar.tsx');
      const bar = await draw(<Topbar />, alone);
      const pill = bar.querySelector('.apill')?.textContent ?? '';
      expect(pill).toContain('No worker is connected');
      expect(pill).toContain('assistant listening');
      expect(pill).not.toMatch(/no agents/i);
      // Without it (offline) the pill's words stand: no agent is there at all.
      const empty = await draw(<Topbar />, {
        ...alone,
        assistant: assistant({ state: 'offline' }),
      });
      expect(empty.querySelector('.apill')?.textContent).toContain('No agents');
    });

    it('says it on Your turn, in the notice of an item that waits for an agent, and on its row', async () => {
      const toca = await draw(<TocaView />, alone);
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

// Fact 49: what Otea checked of a merge of main into what you approved. The cause and the evidence
// are one reading of the item's own events (`mergeCheckIn`, served as `item.mergeCheck`): Te toca's
// row, Hablar's chip, Triage's card and the item's page say that cause, in the screen's language,
// and none of them has a cause of its own.
describe('what Otea checked of a merge of main is one reading', () => {
  const head = 'b'.repeat(40);
  const warned: MergeChecked = {
    carried: false,
    cause: 'failed',
    at: ago(5),
    evidence: {
      since: 'a'.repeat(40),
      tip: head,
      command: 'npm test',
      exit: 1,
      tail: 'expected 2 got 3',
      others: [{ commit: 'd'.repeat(40), subject: 'rename the toad', item: 'E-9' }],
      ahead: ['E-9'],
    },
  };
  const carried: MergeChecked = {
    carried: true,
    at: ago(5),
    approvedBy: 'you',
    evidence: { since: 'a'.repeat(40), tip: head, command: 'npm test', exit: 0, ms: 41_000 },
  };

  it('says the same cause on the row, the chip, the card and the page, in both languages', async () => {
    const open = item({ id: 'E-1', turn: 'human', mergeRound: { files: 0 }, mergeCheck: warned });
    const toca = await draw(<TocaView />, { all: [open] });
    expect(toca.textContent).toContain('the check failed on the result');
    expect(chipOf('E-1', new Map([['E-1', open]]), NOW).state).toBe('hablar.st.yoursWarned');

    // Triage's card reads the same fact from the item's events.
    const handoff = {
      ...moved('E-1', 'verify', agent('mender'), { reason: 'main merged in' }),
      data: {
        from: 'fixing',
        to: 'verify',
        reason: 'main merged in',
        tip: { commit: head },
        merge: { since: 'a'.repeat(40), tip: head, joined: 'c'.repeat(40), files: [] },
      },
    };
    const checked = {
      id: handoff.id + 1,
      itemId: 'E-1',
      type: 'merge_checked',
      actor: { kind: 'otea' as const, name: 'otea' },
      at: ago(4),
      data: { tip: head, carried: false, cause: 'failed', evidence: warned.evidence },
    };
    const words = cardWords(open, [handoff, checked]);
    expect(words.check?.cause).toBe('failed');
    const card = await draw(<p>{standfirst(words)}</p>);
    expect(card.textContent).toContain('the check failed on the result');

    // The item's page: the whole line, with the evidence.
    const line = checkLine(warned);
    expect(line.text).toContain('Otea could not carry your approval over this merge');
    expect(line.text).toContain('npm test, exit 1');
    expect(line.text).toContain('rename the toad" (E-9)');
    expect(line.output).toBe('expected 2 got 3');

    setLanguage('es');
    const es = await draw(<TocaView />, { all: [open] });
    expect(es.textContent).toContain('la prueba falló sobre el resultado');
    expect(checkLine(warned).text).toContain('Otea no pudo mantener tu aprobación');
  });

  // While Otea checks, the item is no wait of the person's: the one rule (core/waiting.ts) leaves it
  // out of every count, and every surface says «Otea is checking the merge», in both languages.
  it('says «Otea is checking the merge» on the row, the chip and the page, and counts it as no wait', async () => {
    const checking: MergeChecked = {
      carried: false,
      checking: true,
      at: ago(1),
      evidence: { since: 'a'.repeat(40), tip: head },
    };
    const open = item({
      id: 'E-3',
      turn: 'human',
      mergeRound: { files: 0 },
      mergeCheck: checking,
      waitingOn: { who: 'Otea', at: ago(1), checking: true },
    });
    expect(waitsForPerson(open, NOW)).toBe(false);
    expect(isChecking(open)).toBe(true);
    expect(chipOf('E-3', new Map([['E-3', open]]), NOW).state).toBe('hablar.st.checking');
    expect(checkLine(checking)).toMatchObject({ checking: true, carried: false });
    expect(checkLine(checking).text).toContain('Otea is checking the merge');

    const toca = await draw(<TocaView />, { all: [open] });
    expect(toca.textContent).toContain('Otea is checking the merge');
    expect(toca.querySelector('.sec[data-k="sec:revisiones"] .nv')?.getAttribute('data-v')).toBe(
      '0',
    );

    setLanguage('es');
    const es = await draw(<TocaView />, { all: [open] });
    expect(es.textContent).toContain('Otea está comprobando la fusión');
    expect(checkLine(checking).text).toContain('Otea está comprobando');
  });

  it('says an approval Otea carried over the merge on the chip and the page, never as a review', async () => {
    const approved = item({
      id: 'E-2',
      turn: 'agent',
      state: 'landing',
      landing: true,
      mergeCheck: carried,
    });
    expect(chipOf('E-2', new Map([['E-2', approved]]), NOW).state).toBe('hablar.st.landingCarried');
    const line = checkLine(carried);
    expect(line.carried).toBe(true);
    expect(line.text).toContain('npm test passed (41 s)');
    // A carried approval is no wait of the person's: Te toca lists no review for it.
    const toca = await draw(<TocaView />, { all: [approved] });
    expect(toca.querySelector('.sec[data-k="sec:revisiones"] .nv')?.getAttribute('data-v')).toBe(
      '0',
    );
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
