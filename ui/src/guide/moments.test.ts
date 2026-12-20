// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GuideId } from '../../../src/core/guide.ts';
import type { BoardSummary } from '../board-studio/api.ts';
import { ago, item, NOW } from '../derive/fixtures.ts';
import { testApp } from '../shell/test-app.ts';
import { keepLook, LANES_KEY, LANES_PRESSED_KEY, markPressed } from '../views/hablar/sides-look.ts';
import { factsOf, type GuideFacts, MOMENTS, momentOf, WAIT_DAYS } from './moments.ts';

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

describe('the returned item that comes back', () => {
  it('is due on an item of theirs in its second round, and not on a first one or one nobody waits on', () => {
    const second = item({ id: 'CAM-1', turn: 'human', round: 2 });
    const first = item({ id: 'CAM-1', turn: 'human', round: 1 });
    const agents = item({ id: 'CAM-1', turn: 'agent', round: 2 });
    expect(due('round2', facts({ ...open('CAM-1'), all: [second] }))).toBe(true);
    expect(due('round2', facts({ ...open('CAM-1'), all: [first] }))).toBe(false);
    expect(due('round2', facts({ ...open('CAM-1'), all: [agents] }))).toBe(false);
    // Not on the item's page: the list is no place to compare rounds.
    expect(due('round2', facts({ route: { view: 'toca' }, all: [second] }))).toBe(false);
    expect(facts({ all: [second] }).firstReturned).toEqual({ id: 'CAM-1', board: 'Errores' });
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
});

describe('something of theirs that waits for days', () => {
  const waited = (days: number, over: Partial<Parameters<typeof item>[0]> = {}) => ({
    ...open('CAM-3'),
    all: [item({ id: 'CAM-3', turn: 'human', ...over })],
    pending: {
      count: 1,
      entries: [{ kind: 'review', ref: 'CAM-3', title: 'x', since: ago(days * 24 * 60) }],
      blocks: [],
      queues: [],
      assistant: null,
    } as never,
  });

  it(`is due from ${WAIT_DAYS} days, from when it came to them, and not before`, () => {
    expect(due('waiting', facts(waited(WAIT_DAYS)))).toBe(true);
    expect(due('waiting', facts(waited(WAIT_DAYS - 0.1)))).toBe(false);
  });

  it('is not due for what they already marked as waiting on someone, or an agent’s question', () => {
    const marked = { waitingOn: { who: 'Mara', at: ago(60) } };
    expect(due('waiting', facts(waited(WAIT_DAYS + 2, marked)))).toBe(false);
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

describe('what is new: the lanes', () => {
  it('is for a device that kept the lanes together and never pressed the button', () => {
    expect(facts().lanesNews).toBe(false);
    keepLook('together');
    expect(facts().lanesNews).toBe(true);
    markPressed();
    expect(window.localStorage.getItem(LANES_PRESSED_KEY)).toBe('1');
    expect(facts().lanesNews).toBe(false);
  });

  it('is not for a new person, whose lanes start apart', () => {
    keepLook('apart');
    expect(facts().lanesNews).toBe(false);
    window.localStorage.removeItem(LANES_KEY);
  });

  it('is told in the conversation, where the button is', () => {
    keepLook('together');
    expect(due('lanes', facts({ route: { view: 'hablar' } }))).toBe(true);
    expect(due('lanes', facts({ route: { view: 'toca' } }))).toBe(false);
  });
});

describe('the moments of the list', () => {
  it('each lights something by a name an element carries on the page', () => {
    for (const m of MOMENTS) {
      expect(m.lights.desk.length, m.id).toBeGreaterThan(0);
      if (!m.desk) expect(m.lights.phone.length, m.id).toBeGreaterThan(0);
    }
  });
});
