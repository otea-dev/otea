// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GUIDE_CHAIN, GUIDE_IDS, type GuideId, type GuideView } from '../../../src/core/guide.ts';
import type { BoardSummary } from '../board-studio/api.ts';
import { agent, ago, item, moved, NOW, you } from '../derive/fixtures.ts';
import type { Route } from '../selection.ts';
import { testApp } from '../shell/test-app.ts';
import { keepLook, LANES_KEY, LANES_PRESSED_KEY, markPressed } from '../views/hablar/sides-look.ts';
import {
  assistantDrafts,
  canBeDue,
  factsOf,
  type GuideFacts,
  MOMENTS,
  momentOf,
  WAIT_DAYS,
} from './moments.ts';

const guideOf = (o: Partial<GuideView> = {}): GuideView => ({
  on: true,
  seen: [],
  lastToldAt: null,
  updated: false,
  now: new Date(NOW).toISOString(),
  ...o,
});

// What each moment waits for, read from what the desk knows: a moment is due when its thing exists
// and no sooner, and stops being due when the thing is gone. One case for each of the later ones.

const board = (o: Partial<BoardSummary> = {}): BoardSummary =>
  ({
    id: 'b-cambios',
    name: 'Cambios',
    item: 'Cambio',
    icon: 'bug',
    builtin: false,
    status: 'live',
    liveVersion: 1,
    collection: 'Cambios',
    open: 0,
    requestItem: null,
    ...o,
  }) as BoardSummary;

const due = (id: GuideId, f: GuideFacts) => momentOf(id).due(f);

const facts = (
  over: Parameters<typeof testApp>[0] = {},
  boards: BoardSummary[] = [],
  win = { trayClosed: false, desktopApp: false },
) => factsOf(testApp({ now: NOW, ...over }), boards, win);

const open = (id: string) => ({ route: { view: 'board' as const, board: 'Cambios', item: id } });

const stuck = item({
  id: 'CAM-2',
  turn: 'agent',
  expiredLease: { holder: 'kiln', expiresAt: ago(90) } as never,
});

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  for (const el of document.querySelectorAll('[data-guide]')) el.remove();
});

describe('the board moment', () => {
  it('is for a board of their own, never the Requests board every project has', () => {
    const own = [board()];
    const requests = board({ id: 'b-req', name: 'Pedidos', collection: 'Pedidos', builtin: true });
    const route = (b: string) => ({ route: { view: 'board' as const, board: b } });
    expect(due('board', facts(route('Cambios'), [own[0] as BoardSummary, requests]))).toBe(true);
    expect(due('board', facts(route('Pedidos'), [own[0] as BoardSummary, requests]))).toBe(false);
    // A draft nobody published is not a published board.
    expect(
      due('board', facts(route('Cambios'), [board({ liveVersion: null, status: 'draft' })])),
    ).toBe(false);
    expect(facts({}, [requests, own[0] as BoardSummary]).firstBoard).toEqual({
      name: 'Cambios',
      id: 'b-cambios',
    });
  });
});

describe('the direct connection', () => {
  const assistant = { name: 'quill', state: 'connected', since: null, pending: 0 } as never;
  const session = { canConfigure: true, canWrite: true } as never;
  const manual = { mode: 'manual' as const, chosen: false };
  const offered = (over: Parameters<typeof testApp>[0] = {}, openable = true) =>
    due(
      'direct',
      factsOf(
        testApp({ now: NOW, assistant, assistantLink: manual, session, ...over }),
        [],
        { trayClosed: false, desktopApp: false },
        openable,
      ),
    );

  it('is for who connected by hand, never chose, and could be connected directly', () => {
    expect(offered()).toBe(true);
    // No agent on this computer that Otea can open: nothing to offer.
    expect(offered({}, false)).toBe(false);
    expect(offered({ assistant: null })).toBe(false);
    expect(offered({ assistantLink: { mode: 'manual', chosen: true } })).toBe(false);
    expect(offered({ assistantLink: { mode: 'direct', chosen: true } })).toBe(false);
    expect(offered({ assistantLink: { ...manual, elsewhere: true } })).toBe(false);
    // The choice is the signed-in desk's.
    expect(offered({ phone: true })).toBe(false);
    expect(offered({ session: { canConfigure: false, canWrite: true } as never })).toBe(false);
  });
});

const projectWith = (id: string, ...statuses: string[]) =>
  ({
    id,
    waiting: [],
    asking: [],
    agents: statuses.map((status, i) => ({ name: `a${i}`, status, holding: 1 })),
  }) as never;

const reading = (split: boolean) => {
  const share = { total: 60, agents: split ? 20 : null, you: split ? 40 : null };
  return { at: NOW, cpu: share, ram: share, gpu: null };
};

const turnsOff = { state: 'off' } as const;
const turnsOn = (now: unknown = reading(true)) => ({ state: 'on', now }) as never;

const factsWith = (computer: unknown, over: Parameters<typeof testApp>[0] = {}) =>
  factsOf(
    testApp({ now: NOW, ...over }),
    [],
    { trayClosed: false, desktopApp: false },
    false,
    computer as never,
  );

describe('the turns for heavy tasks', () => {
  const two = [projectWith('a', 'working'), projectWith('b', 'listening', 'working')];
  const offered = (computer: unknown, over: Parameters<typeof testApp>[0] = {}) =>
    due('turns', factsWith(computer, { projects: two, ...over }));

  it('is told while two projects have agents at work and the turns are off', () => {
    expect(offered(turnsOff)).toBe(true);
    // Agents at work in one project, or only waiting, connected or gone, fight with nobody.
    expect(offered(turnsOff, { projects: [projectWith('a', 'working', 'working')] })).toBe(false);
    expect(
      offered(turnsOff, {
        projects: [projectWith('a', 'working'), projectWith('b', 'listening', 'silent', 'away')],
      }),
    ).toBe(false);
    // The projects' list not read yet: nothing is known of who works.
    expect(due('turns', factsWith(turnsOff))).toBe(false);
  });

  it('is not told with the turns on, unread or unreadable, on a phone or to who cannot switch', () => {
    expect(offered(turnsOn())).toBe(false);
    expect(offered(undefined)).toBe(false);
    expect(offered({ state: 'unreadable' })).toBe(false);
    expect(offered(turnsOff, { phone: true })).toBe(false);
    const reader = { canConfigure: false, canWrite: true } as never;
    expect(offered(turnsOff, { session: reader })).toBe(false);
    // Already in Configuración, where the switch stands.
    expect(offered(turnsOff, { route: { view: 'settings' } })).toBe(false);
  });

  it('lights the way to Configuración by itself, and the switch when asked to be shown', () => {
    const m = momentOf('turns');
    expect(m.lights.desk).toEqual(['project-menu']);
    expect(m.shows?.desk).toEqual(['turns-switch']);
    expect(m.where(factsWith(turnsOff))).toEqual({ route: { view: 'settings' } });
    // The switch is there with the turns on too.
    expect(m.where(factsWith(turnsOn()))).toEqual({ route: { view: 'settings' } });
    expect(m.where(factsWith(turnsOff, { phone: true }))).toBe(null);
  });
});

describe('the resources meter', () => {
  it('is told once the turns are on and the meter tells what the agents use from the rest', () => {
    expect(due('meter', factsWith(turnsOn()))).toBe(true);
    // With no reading, or none that tells whose it is, there is no blue to explain.
    expect(due('meter', factsWith(turnsOn(null)))).toBe(false);
    expect(due('meter', factsWith(turnsOn(reading(false))))).toBe(false);
    expect(due('meter', factsWith(turnsOff))).toBe(false);
    expect(due('meter', factsWith(undefined))).toBe(false);
    // The phone's row stands in a sheet, over which nothing is told.
    expect(
      canBeDue(momentOf('meter'), {
        route: { view: 'toca' },
        phone: true,
        desktopApp: false,
        updated: false,
      }),
    ).toBe(false);
  });

  it('is shown wherever the menu has it, a reading or not', () => {
    expect(momentOf('meter').where(factsWith(turnsOn(null)))).toEqual({ here: true });
    expect(momentOf('meter').where(factsWith(turnsOff))).toBe(null);
  });
});

describe('the agents', () => {
  const assistant = { name: 'quill', state: 'listening', since: null, pending: 0 } as never;

  // The start, the conversation and the agents came in one minute: the agents come with «Seguir» on
  // the conversation's box, or else at the first board published, when connecting one is useful.
  it('are due on their own only once there is a board of their own, and follow the conversation with «Seguir»', () => {
    expect(due('agents', facts({ assistant, ownBoards: false }))).toBe(false);
    expect(due('agents', facts({ assistant, ownBoards: true }))).toBe(true);
    expect(due('agents', facts({ assistant: null, ownBoards: true }))).toBe(false);
    // «Seguir» is the one way before it: the conversation names them as the one that follows.
    expect(momentOf('talk').next).toBe('agents');
  });
});

describe('Otea’s offer to do the routine of each change', () => {
  const pending = (ref: string) =>
    ({
      count: 1,
      entries: [{ kind: 'proposal', ref, title: 't', since: null }],
      blocks: [],
      queues: [],
      assistant: null,
    }) as never;
  const toca = { route: { view: 'toca' as const }, pending: pending('paperwork') };

  it('is due in Te toca while the offer stands, and leads there', () => {
    const offered = facts(toca);
    expect(due('paperwork', offered)).toBe(true);
    expect(momentOf('paperwork').where(offered)).toEqual({ route: { view: 'toca' } });
    const gone = facts({ route: { view: 'toca' } });
    expect(due('paperwork', gone)).toBe(false);
    expect(momentOf('paperwork').where(gone)).toBeNull();
    expect(due('paperwork', facts({ ...toca, route: { view: 'hablar' } }))).toBe(false);
  });

  it('is not for a proposal of checks', () => {
    const checks = facts({ ...toca, pending: pending('checks:1') });
    expect(due('paperwork', checks)).toBe(false);
    expect(momentOf('paperwork').where(checks)).toBeNull();
  });

  it('is not for a phone, nor a session that cannot answer', () => {
    expect(due('paperwork', facts({ ...toca, phone: true }))).toBe(false);
    expect(due('paperwork', facts({ ...toca, session: { canWrite: false } as never }))).toBe(false);
  });
});

describe('the returned item that comes back', () => {
  // What they sent back: their own move out of a review, to be done again, with their words.
  const sentBack = (id: string, over: { by?: 'you' | 'agent'; reason?: string } = {}) =>
    moved(id, 'build', over.by === 'agent' ? agent('kiln') : you, {
      from: 'build__review',
      reason: over.reason ?? 'the margins are wrong',
    });

  // A send-back with comments on a file only records no reason: it is the move back that says it.
  it('is due after a send-back that carries comments only, and not after an approval', () => {
    const states = ['build', 'build__review', 'ship', 'ship__review'].map((name) => ({
      name,
      turn: name.endsWith('__review') ? ('human' as const) : ('agent' as const),
    }));
    const collections = [{ name: 'Errores', types: [{ name: 'item', states }] }] as never;
    const second = item({ id: 'CAM-1', turn: 'human', round: 2 });
    const sentTo = (to: string) =>
      facts({
        ...open('CAM-1'),
        all: [second],
        collections,
        feed: [moved('CAM-1', to, you, { from: 'build__review' })],
      });
    expect(due('round2', sentTo('build'))).toBe(true);
    expect(due('round2', sentTo('ship'))).toBe(false);
  });

  it('is due on an item of theirs in its second round, and not on a first one or one nobody waits on', () => {
    const second = item({ id: 'CAM-1', turn: 'human', round: 2 });
    const first = item({ id: 'CAM-1', turn: 'human', round: 1 });
    const agents = item({ id: 'CAM-1', turn: 'agent', round: 2 });
    const feed = [sentBack('CAM-1')];
    expect(due('round2', facts({ ...open('CAM-1'), all: [second], feed }))).toBe(true);
    expect(due('round2', facts({ ...open('CAM-1'), all: [first], feed }))).toBe(false);
    expect(due('round2', facts({ ...open('CAM-1'), all: [agents], feed }))).toBe(false);
    // Not on the item's page: the list is no place to compare rounds.
    expect(due('round2', facts({ route: { view: 'toca' }, all: [second], feed }))).toBe(false);
    expect(facts({ all: [second], feed }).firstReturned).toEqual({
      id: 'CAM-1',
      board: 'Errores',
    });
  });

  // «What you sent back is here»: said only of what the person sent back. A second round also comes
  // from the doer taking its own item back, or a closed item opened again; the person sent nothing.
  it('is not due on a second round the person did not send back', () => {
    const second = item({ id: 'CAM-1', turn: 'human', round: 2 });
    for (const [what, feed] of [
      ['no move of theirs', []],
      ['an agent’s own move back', [sentBack('CAM-1', { by: 'agent' })]],
      ['their move with no words', [sentBack('CAM-1', { reason: '  ' })]],
      ['their send-back of another item', [sentBack('CAM-9')]],
      [
        'their approval, which goes forward',
        [moved('CAM-1', 'ship', you, { from: 'build__review' })],
      ],
    ] as const) {
      const f = facts({ ...open('CAM-1'), all: [second], feed: [...feed] });
      expect(due('round2', f), what).toBe(false);
      expect(f.firstReturned, what).toBeUndefined();
    }
  });
});

describe('the item with no news', () => {
  it('is due while nobody is on it, and not for one whose agent is still there', () => {
    expect(due('quiet', facts({ ...open('CAM-2'), all: [stuck] }))).toBe(true);
    const there = item({
      id: 'CAM-2',
      turn: 'agent',
      expiredLease: { holder: 'kiln', expiresAt: ago(90), connected: true } as never,
    });
    expect(due('quiet', facts({ ...open('CAM-2'), all: [there] }))).toBe(false);
    expect(due('quiet', facts({ ...open('CAM-2'), all: [item({ id: 'CAM-2' })] }))).toBe(false);
  });

  // The row says who left and when for a session known to have ended; the box says the same, never
  // «does not say whether it still works» of an agent Otea knows has gone.
  it('knows an agent that left, as the row says it, and not one whose session is unknown', () => {
    const lease = (extra: Record<string, unknown>) =>
      item({
        id: 'CAM-2',
        turn: 'agent',
        expiredLease: { holder: 'kiln', expiresAt: ago(90), ...extra } as never,
      });
    const gone = facts({ ...open('CAM-2'), all: [lease({ gone: true, session: 'closed' })] });
    const closed = facts({ ...open('CAM-2'), all: [lease({ session: 'closed' })] });
    const unknown = facts({ ...open('CAM-2'), all: [lease({ session: 'unknown' })] });
    const open_ = facts({ ...open('CAM-2'), all: [lease({ session: 'open' })] });
    expect(gone.quietGone).toBe(true);
    expect(closed.quietGone).toBe(true);
    expect(unknown.quietGone).toBe(false);
    expect(open_.quietGone).toBe(false);
    expect(due('quiet', gone)).toBe(true);
  });
});

describe('something of theirs that waits for days', () => {
  const days = (n: number) => ago(n * 24 * 60);
  // An item that came to their turn `n` days ago. An entry of Otea's own about it (an agent's report
  // made long ago) says nothing of how long it has waited for them.
  const waited = (n: number, over: Partial<Parameters<typeof item>[0]> = {}) => ({
    ...open('CAM-3'),
    all: [item({ id: 'CAM-3', turn: 'human', enteredAt: days(n), ...over })],
    pending: {
      count: 1,
      entries: [{ kind: 'review', ref: 'CAM-3', title: 'x', since: days(n) }],
      blocks: [],
      queues: [],
      assistant: null,
    } as never,
  });

  it(`is due from ${WAIT_DAYS} days, from when it came to them, and not before`, () => {
    expect(due('waiting', facts(waited(WAIT_DAYS)))).toBe(true);
    expect(due('waiting', facts(waited(WAIT_DAYS - 0.1)))).toBe(false);
  });

  it('counts from when it came to their turn, never from an older report about it', () => {
    const old = {
      kind: 'escalation',
      ref: 'CAM-3',
      title: 'x',
      since: days(WAIT_DAYS + 4),
    };
    const fresh = waited(0.04);
    const f = facts({
      ...fresh,
      pending: {
        count: 2,
        entries: [old, { kind: 'review', ref: 'CAM-3', title: 'x', since: days(0.04) }],
        blocks: [],
        queues: [],
        assistant: null,
      } as never,
    });
    expect(due('waiting', f)).toBe(false);
    expect(f.firstWaited).toBeUndefined();
    // And the other way: with no entry at all, the days it has waited still count.
    expect(due('waiting', facts({ ...waited(WAIT_DAYS + 1), pending: undefined }))).toBe(true);
  });

  it('is not due for what they already marked as waiting on someone, or an agent’s question', () => {
    const marked = { waitingOn: { who: 'Mara', at: ago(60) } };
    expect(due('waiting', facts(waited(WAIT_DAYS + 2, marked)))).toBe(false);
    const asked = {
      asks: { question: 1, by: 'kiln', text: 'which one?', at: days(WAIT_DAYS + 2) },
    };
    expect(due('waiting', facts(waited(WAIT_DAYS + 2, asked)))).toBe(false);
  });
});

describe('a request that fits no board', () => {
  const drafted = (by: string) => [
    board(),
    board({
      id: 'b-nuevo',
      name: 'Ideas',
      collection: null,
      liveVersion: null,
      status: 'draft',
      requestItem: 'PED-1',
    }),
    by,
  ];
  const run = (by: string, mine = true, hasOwn = true) => {
    const [own, draft] = drafted(by) as BoardSummary[];
    return facts(
      {
        ownBoards: hasOwn,
        assistant: mine ? ({ name: 'quill', state: 'listening' } as never) : null,
        all: [item({ id: 'PED-1', collection: 'Pedidos', createdBy: { kind: 'agent', name: by } })],
      },
      hasOwn ? [own as BoardSummary, draft as BoardSummary] : [draft as BoardSummary],
    );
  };

  it('is due when their assistant drafted another board next to the one they have', () => {
    expect(due('nofit', run('quill'))).toBe(true);
  });

  it('is not due for a draft another agent or the person made, or before they have a board', () => {
    expect(due('nofit', run('someone-else'))).toBe(false);
    expect(due('nofit', run('quill', false))).toBe(false);
    expect(due('nofit', run('quill', true, false))).toBe(false);
  });

  it('needs the sidebar’s «Nuevo tablero»: nobody who cannot create boards is told to', () => {
    const f = run('quill');
    expect(due('nofit', { ...f, canCreateBoards: false })).toBe(false);
  });

  // The thing that waits is the assistant's draft, not the button that makes a board by hand.
  it('lights the draft that waits for them, which Studio’s list and Te toca draw', () => {
    expect(momentOf('nofit').lights.desk).toEqual(['draft']);
    expect(momentOf('nofit').lights.desk).not.toContain('new-board');
    expect(momentOf('nofit').where(run('quill'))).toEqual({
      route: { view: 'studio', page: { kind: 'boards' } },
    });
  });

  it('names the drafts the assistant made, and no other', () => {
    const [own, draft] = drafted('quill') as BoardSummary[];
    const all = [
      item({ id: 'PED-1', collection: 'Pedidos', createdBy: { kind: 'agent', name: 'quill' } }),
    ];
    const assistant = { name: 'quill' } as never;
    const boards = [own as BoardSummary, draft as BoardSummary];
    expect(assistantDrafts(boards, all, assistant).map((b) => b.requestItem)).toEqual(['PED-1']);
    expect(assistantDrafts(boards, all, { name: 'other' } as never)).toEqual([]);
    expect(assistantDrafts(boards, all, null)).toEqual([]);
    // A draft nobody published is a draft; a published board with an open request is not.
    expect(assistantDrafts([own as BoardSummary], all, assistant)).toEqual([]);
  });
});

describe('a gigabyte of Otea’s data', () => {
  const big = {
    on: true,
    seen: [],
    lastToldAt: null,
    updated: false,
    now: '2026-01-01T00:00:00Z',
    big: true,
  };

  it('is told on the desk that may change the setting, never on a phone', () => {
    expect(due('space', facts())).toBe(false);
    expect(due('space', facts({ guide: big }))).toBe(true);
    expect(due('space', facts({ guide: big, phone: true }))).toBe(false);
    const session = { canWrite: true, canConfigure: false, canManageDevices: false };
    expect(due('space', facts({ guide: big, session }))).toBe(false);
  });
});

describe('the window closed to the tray', () => {
  it('is due only in the desktop app, once the window was closed and is in sight', () => {
    expect(due('tray', facts())).toBe(false);
    expect(due('tray', facts({}, [], { trayClosed: true, desktopApp: true }))).toBe(true);
    // The «Mostrarme dónde» of a browser: nowhere to go, it says when it appears.
    expect(momentOf('tray').where(facts())).toBeNull();
    expect(momentOf('tray').where(facts({}, [], { trayClosed: false, desktopApp: true }))).toEqual({
      here: true,
    });
  });

  // Main says the window was closed; the guide draws the tray itself with its box. No element has to
  // be on the page for the moment to be due or chosen.
  it('is a drawing of the guide’s own: due from what main says, with no element of the page', () => {
    expect(momentOf('tray').drawn).toBe(true);
    expect(document.querySelector('[data-guide="tray"]')).toBeNull();
    expect(due('tray', facts({}, [], { trayClosed: true, desktopApp: true }))).toBe(true);
    // The others are things of the page.
    expect(MOMENTS.filter((m) => m.drawn).map((m) => m.id)).toEqual(['tray']);
  });
});

describe('the first edit of a board', () => {
  const editor = {
    route: { view: 'studio' as const, page: { kind: 'board' as const, board: 'b-cambios' } },
  };

  it('is due on a published board with changes in the editor, and not before there are any', () => {
    expect(due('editor', facts(editor))).toBe(false);
    const probar = document.createElement('button');
    probar.setAttribute('data-guide', 'try');
    document.body.append(probar);
    expect(due('editor', facts(editor))).toBe(false);
    probar.setAttribute('data-edited', '');
    expect(due('editor', facts(editor))).toBe(true);
    // Not in the editor: nothing to try.
    expect(due('editor', facts({ route: { view: 'toca' } }))).toBe(false);
  });
});

// The first time the editor opens, the guide goes through it in a short chain with «Seguir»: the
// route, what a step asks, what the agent reads, Probar and Publicar. The server holds the same chain.
describe('the editor’s first visit', () => {
  const editor = {
    route: { view: 'studio' as const, page: { kind: 'board' as const, board: 'b-cambios' } },
  };
  const TOUR = ['editor-route', 'editor-card', 'editor-reads'] as const;

  it('is due in the editor and nowhere else, whether or not anything changed', () => {
    for (const id of TOUR) {
      expect(due(id, facts(editor)), id).toBe(true);
      expect(due(id, facts({ route: { view: 'toca' } })), id).toBe(false);
    }
  });

  it('goes on with «Seguir» from the route to Probar and Publicar, as the server’s chain does', () => {
    const chain = ['editor-route', 'editor-card', 'editor-reads', 'editor'] as const;
    chain.slice(0, -1).forEach((id, i) => {
      expect(momentOf(id).next, id).toBe(chain[i + 1]);
      expect(GUIDE_CHAIN[id], id).toBe(chain[i + 1]);
    });
    expect(momentOf('editor').next).toBeUndefined();
    // In the order a person meets them, and all of the computer.
    const order = GUIDE_IDS.filter((id) => (chain as readonly string[]).includes(id));
    expect(order).toEqual([...chain]);
    for (const id of chain) expect(momentOf(id).desk, id).toBe(true);
  });

  it('only comes where the editor is, and never on a phone', () => {
    const place = {
      route: editor.route as Route,
      phone: false,
      desktopApp: false,
      updated: false,
    };
    for (const id of TOUR) {
      expect(canBeDue(momentOf(id), place), id).toBe(true);
      expect(canBeDue(momentOf(id), { ...place, route: { view: 'toca' } }), id).toBe(false);
      expect(canBeDue(momentOf(id), { ...place, phone: true }), id).toBe(false);
    }
  });

  it('takes the person to the editor of their first board to see it', () => {
    const boards = [board()];
    for (const id of [...TOUR, 'editor' as const])
      expect(momentOf(id).where(facts({}, boards)), id).toEqual({
        route: { view: 'studio', page: { kind: 'board', board: 'b-cambios' } },
      });
    // Without a board of their own there is no editor to go to.
    expect(momentOf('editor-route').where(facts({}, []))).toBeNull();
  });
});

describe('what is new: the lanes', () => {
  // Who used Otea before the lanes: this computer had projects in use when the guide first looked.
  const veteran = guideOf({ updated: true });

  it('is for a device that kept the lanes together and never pressed the button', () => {
    expect(facts({ guide: veteran }).lanesNews).toBe(false);
    keepLook('together');
    expect(facts({ guide: veteran }).lanesNews).toBe(true);
    markPressed();
    expect(window.localStorage.getItem(LANES_PRESSED_KEY)).toBe('1');
    expect(facts({ guide: veteran }).lanesNews).toBe(false);
  });

  it('is not for a new person, whose lanes start apart', () => {
    keepLook('apart');
    expect(facts({ guide: veteran }).lanesNews).toBe(false);
    window.localStorage.removeItem(LANES_KEY);
  });

  // «Your view stays as it was» is true only of who had one before: a second device of a new person
  // settles to the lanes together when it finds messages, and it was never theirs as it was.
  it('is not for a new person’s second device, which settled to the lanes together', () => {
    keepLook('together');
    expect(facts({ guide: guideOf({ updated: false }) }).lanesNews).toBe(false);
    expect(facts().lanesNews).toBe(false);
  });

  // The press is this device's: the phone that never pressed is still told, and nothing says the
  // desk's press to the server.
  it('is each device’s own: a press here is known here and nowhere else', () => {
    keepLook('together');
    markPressed();
    expect(facts({ guide: veteran }).lanesNews).toBe(false);
    window.localStorage.clear();
    keepLook('together');
    expect(facts({ guide: veteran }).lanesNews).toBe(true);
  });

  it('is told in the conversation, where the button is', () => {
    keepLook('together');
    expect(due('lanes', facts({ route: { view: 'hablar' }, guide: veteran }))).toBe(true);
    expect(due('lanes', facts({ route: { view: 'toca' }, guide: veteran }))).toBe(false);
  });
});

// Nothing is worked out for a moment that cannot be due on this page or this device (the page's cost).
describe('where a moment can be due at all', () => {
  const place = (o: Partial<Parameters<typeof canBeDue>[1]> = {}) => ({
    route: { view: 'toca' } as Route,
    phone: false,
    desktopApp: false,
    updated: false,
    ...o,
  });
  const can = (id: GuideId, o: Partial<Parameters<typeof canBeDue>[1]> = {}) =>
    canBeDue(momentOf(id), place(o));

  it('keeps the moments of a page and a device for that page and that device', () => {
    expect(can('start')).toBe(false);
    expect(can('start', { route: { view: 'hablar' } })).toBe(true);
    expect(can('review')).toBe(false);
    expect(can('review', { route: { view: 'board', board: 'B', item: 'X-1' } })).toBe(true);
    expect(can('board')).toBe(false);
    expect(can('board', { route: { view: 'board', board: 'B' } })).toBe(true);
    expect(can('editor')).toBe(false);
    expect(
      can('editor', { route: { view: 'studio', page: { kind: 'board', board: 'b-1' } } }),
    ).toBe(true);
    // The tray is the desktop app's; a computer-only moment is not a phone's.
    expect(can('tray')).toBe(false);
    expect(can('tray', { desktopApp: true })).toBe(true);
    expect(can('tray', { desktopApp: true, phone: true })).toBe(false);
    expect(can('nofit', { phone: true })).toBe(false);
  });

  it('keeps the lanes for who had them before and has not pressed the button', () => {
    const talk = { route: { view: 'hablar' } as Route };
    keepLook('together');
    expect(can('lanes', talk)).toBe(false);
    expect(can('lanes', { ...talk, updated: true })).toBe(true);
    markPressed();
    expect(can('lanes', { ...talk, updated: true })).toBe(false);
  });

  it('has an answer for every moment of the list', () => {
    for (const m of MOMENTS) expect(typeof canBeDue(m, place()), m.id).toBe('boolean');
  });
});

// What a moment lights is found on the page by a `data-guide` name: a name no element of the app
// carries is a moment that is never told. The names are read from the app's own sources, so one that
// is renamed or removed there fails here (the real page, drawn, is the guide's check on the page).
describe('the moments of the list', () => {
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === 'guide' ? [] : sources(path);
      return /\.tsx$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
    });
  const text = sources(join(import.meta.dirname, '..'))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
  // data-guide="name", or an expression that holds the name in quotes: data-guide={x ? 'name' : …}
  const carried = (name: string) =>
    new RegExp(`data-guide=(?:"${name}"|\\{[^}]*'${name}')`).test(text);

  it('each lights something by a name an element of the app carries', () => {
    for (const m of MOMENTS) {
      expect(m.lights.desk.length, m.id).toBeGreaterThan(0);
      if (!m.desk) expect(m.lights.phone.length, m.id).toBeGreaterThan(0);
      const names = [...m.lights.desk, ...m.lights.phone, ...(m.shows?.desk ?? [])];
      // The tray is drawn by the guide itself, with its box.
      for (const name of names) if (!m.drawn) expect(carried(name), `${m.id}: ${name}`).toBe(true);
    }
  });

  it('knows a name nobody carries when it sees one', () => {
    expect(carried('a-name-nobody-gave')).toBe(false);
  });
});

describe('sending a comment', () => {
  const report = momentOf('report');
  const started = { assistant: { name: 'quill', state: 'listening' } as never };
  const of = (invited: boolean, over: Parameters<typeof testApp>[0] = started) =>
    factsOf(testApp({ now: NOW, ...over }), [], undefined, false, undefined, invited);

  it('is due, shown and worked out only with an invitation', () => {
    expect(report.due(of(true))).toBe(true);
    expect(report.where(of(true))).toEqual({ here: true });
    expect(report.due(of(false))).toBe(false);
    expect(report.where(of(false))).toBeNull();
    const place = { route: { view: 'toca' as const }, desktopApp: false, updated: false };
    for (const phone of [false, true]) {
      expect(canBeDue(report, { ...place, phone, invited: true })).toBe(true);
      expect(canBeDue(report, { ...place, phone, invited: false })).toBe(false);
    }
  });

  it('comes after the start, never over it', () => {
    expect(report.due(of(true, { assistant: null }))).toBe(false);
  });
});

describe('Te toca of every project', () => {
  const moment = momentOf('everywhere');
  const project = (id: string, waits: number) =>
    ({ id, waiting: Array.from({ length: waits }, () => ({})), asking: [] }) as never;
  const of = (projects: never[], route: { view: 'toca' | 'projects' } = { view: 'toca' }) =>
    factsOf(testApp({ now: NOW, projects, route }));

  it('is told on Te toca once two projects have something that waits, not on the list', () => {
    expect(moment.due(of([project('a', 3), project('b', 0)]))).toBe(false);
    const two = [project('a', 1), project('b', 1)];
    expect(moment.due(of(two))).toBe(true);
    expect(moment.due(of(two, { view: 'projects' }))).toBe(false);
  });
});

describe('the progress note', () => {
  const note = momentOf('progress');
  const event = (id: number, type: string) => ({
    id,
    itemId: 'CAM-1',
    type,
    actor: { kind: 'agent' as const, name: 'quill' },
    at: new Date(NOW).toISOString(),
    data: { text: 'what is left' },
  });
  const item = { id: 'CAM-1', collection: 'Changes', lease: null, turn: 'agent' } as never;
  const on = (feed: unknown[]) =>
    facts({ all: [item], feed: feed as never, route: { view: 'toca', item: 'CAM-1' } });

  it('is due on an open item whose note stands, and not once the item is handed on', () => {
    expect(note.due(on([event(1, 'progress')]))).toBe(true);
    expect(note.where(on([event(1, 'progress')]))).not.toBeNull();
    expect(note.due(on([event(1, 'progress'), event(2, 'transitioned')]))).toBe(false);
    expect(note.due(on([]))).toBe(false);
  });
});

// The editor's Try button says it has changes by `data-edited`; the moment reads it from the page.
describe('the editor’s Try button', () => {
  it('carries the name and the mark the moment reads, from the editor’s own code', () => {
    const bar = readFileSync(
      join(import.meta.dirname, '..', 'board-studio', 'editor', 'Bar.tsx'),
      'utf8',
    );
    // Probar is always lit (a board nobody published is tried too); the mark says it has changes.
    expect(bar).toMatch(/data-guide="try"/);
    expect(bar).toMatch(/data-edited=\{dirty \?/);
    // Publicar is lit beside it.
    expect(bar).toMatch(/data-guide="publish"/);
  });
});

describe('the news of the line of the rounds', () => {
  const veteran = guideOf({ updated: true, seen: [{ id: 'round2', how: 'known' }] as never });

  // The Rounds fold carries the name `compare` where the delivery has no line.
  it('lights the line itself, never the fold that stands for it, on the desk and the phone', () => {
    expect(MOMENTS.find(({ id }) => id === 'rounds')?.lights).toEqual({
      desk: ['round-bar'],
      phone: ['round-bar'],
    });
  });

  it('is for who knew rounds before the line, on an item with more than one', () => {
    const roundsNews = (guide: ReturnType<typeof guideOf>, round: number) =>
      facts({ guide, ...open('T-1'), all: [item({ id: 'T-1', round })] }).roundsNews;
    expect(roundsNews(veteran, 2)).toBe(true);
    expect(roundsNews(veteran, 1)).toBe(false);
    expect(roundsNews(guideOf({ updated: true }), 2)).toBe(false);
    expect(roundsNews(guideOf({ updated: false }), 2)).toBe(false);
  });

  // In this version telling them «Volvió lo que devolviste» writes the line's news as known, so a
  // round2 told with no such record is one an earlier version told, before there was a line.
  it('is for who was told of a returned item before the line, however they came to the guide', () => {
    const told = guideOf({ updated: false, seen: [{ id: 'round2', how: 'told' }] as never });
    const roundsNews = (round: number) =>
      facts({ guide: told, ...open('T-1'), all: [item({ id: 'T-1', round })] }).roundsNews;
    expect(roundsNews(2)).toBe(true);
    expect(roundsNews(1)).toBe(false);
  });
});

describe('the news of a new session after an idle hour', () => {
  const link = (renewed?: true, renew = true) => ({
    mode: 'direct' as const,
    renew,
    chosen: true,
    state: 'ready' as const,
    ...(renewed && { renewed }),
  });

  it('is due only in the conversation, once Otea has begun a session by itself', () => {
    const on = (renewed: true | undefined, route: Route) =>
      due('renewed', facts({ assistantLink: link(renewed), route }));
    expect(on(true, { view: 'hablar' })).toBe(true);
    expect(on(true, { view: 'toca' })).toBe(false);
    expect(on(undefined, { view: 'hablar' })).toBe(false);
    // Switched off since, it no longer happens.
    const off = facts({ assistantLink: link(true, false), route: { view: 'hablar' } });
    expect(due('renewed', off)).toBe(false);
    expect(momentOf('renewed').where(facts({ assistantLink: link() }))).toBeNull();
  });
});

describe('the news of several accounts', () => {
  it('is due only in Settings, on the desk that may change them, once one was added', () => {
    const on = (accounts: boolean, route: Route, more: Parameters<typeof facts>[0] = {}) =>
      due('accounts', facts({ guide: guideOf(accounts ? { accounts } : {}), route, ...more }));
    expect(on(true, { view: 'settings' })).toBe(true);
    expect(on(false, { view: 'settings' })).toBe(false);
    expect(on(true, { view: 'toca' })).toBe(false);
    expect(on(true, { view: 'settings' }, { phone: true })).toBe(false);
    expect(momentOf('accounts').desk).toBe(true);
  });
});

describe('the news of the rules', () => {
  // A rule saved or proposed is where the guide can light it: the conversation or the page.
  it('is due only once a rule is there, in the conversation or on the page of rules', () => {
    const on = (ruled: boolean, route: Route) =>
      due('rules', facts({ guide: guideOf({ ruled }), route }));
    expect(on(true, { view: 'hablar' })).toBe(true);
    expect(on(true, { view: 'rules' })).toBe(true);
    expect(on(true, { view: 'toca' })).toBe(false);
    expect(on(false, { view: 'hablar' })).toBe(false);
  });

  // A proposal is told in the conversation, but the page it would be shown on holds nothing yet.
  it('offers to show where only while a rule is listed, seen or not', () => {
    const where = (ruleListed: boolean) =>
      momentOf('rules').where(facts({ guide: guideOf({ ruled: true, ruleListed }) }));
    expect(where(false)).toBeNull();
    expect(where(true)).toEqual({ route: { view: 'hablar' } });
    // What it lights there is the tab.
    expect(momentOf('rules').shows).toEqual({ desk: ['rules-tab'], phone: ['rules-tab'] });
  });
});
