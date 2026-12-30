// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUIDE_IDS, GUIDE_READ_MS, type GuideId, type GuideView } from '../../../src/core/guide.ts';
import { AppTestProvider } from '../app/context.tsx';
import { resetComputer, takeComputer } from '../computer/store.ts';
import { item } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { openReport, resetReports, takeReports } from '../report/flow.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount } from '../test-dom.tsx';
import { draftStore, readDraft, talkDraftKeyOf } from '../views/detail/note-draft.ts';
import { guideBus, guideReturn } from './bus.ts';
import { hands } from './calm.ts';
import { GuideHost, litOf } from './GuideHost.tsx';
import { GuidePage } from './GuidePage.tsx';
import { factsOf, momentOf } from './moments.ts';

// What the page works out of the moments is counted (it calls through): a page where nothing can be
// due works nothing out.
vi.mock('./moments.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./moments.ts')>();
  return { ...real, factsOf: vi.fn(real.factsOf) };
});

// The guide's engine over the DOM: what it waits for, what it never covers, what it tells once. The
// server is a stub that keeps what was claimed, as the machine's file does for every tab and phone.
const NOW = Date.parse('2026-12-20T10:00:00Z');

const toasts = vi.hoisted(() => [] as { msg: unknown }[]);
vi.mock('../kit/pop/toast.tsx', () => ({ toast: (o: { msg: unknown }) => toasts.push(o) }));

type Sent = { url: string; body: Record<string, unknown> };

// The server's side of the guide, small: a claim holds a moment for one page (the others are told it
// is busy), and only «seen» records it; «release» gives it back. The real rules are tested in
// src/app/guide-state.test.ts: this keeps the page honest about when it says each.
function server(seen: string[] = []) {
  const claims: Sent[] = [];
  const writes: Sent[] = [];
  const released: string[] = [];
  let held: string | null = null;
  // What happens on the page while a claim is on its way.
  const meanwhile: { claim?: () => void } = {};
  const asked = {
    holder: null as string | null,
    answers: [] as Record<string, unknown>[],
    released: 0,
  };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const body =
      typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const reply = (value: unknown) =>
      new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/api/reports/mine'))
      return reply({
        outcome: 'ok',
        reports: [{ number: 1, title: 'x', state: 'received' }],
        at: 1,
      });
    if (url.endsWith('/api/guide/claim')) {
      claims.push({ url, body });
      const id = String(body.id);
      if (seen.includes(id)) return reply({ claimed: false, why: 'seen' });
      if (held !== null && body.asked !== true) return reply({ claimed: false, why: 'busy' });
      held = id;
      meanwhile.claim?.();
      return reply({ claimed: true });
    }
    if (url.endsWith('/api/guide/seen')) {
      writes.push({ url, body });
      const id = String(body.id);
      // The language is each device's: the computer keeps no «seen» of it.
      if (!seen.includes(id) && id !== 'language') seen.push(id);
      if (held === id) held = null;
      return reply({});
    }
    if (url.endsWith('/api/guide/release')) {
      released.push(String(body.id));
      if (held === body.id) held = null;
      return reply({});
    }
    // The question about the guides: one page holds it, and it is answered once.
    if (url.endsWith('/api/guide/ask/claim')) {
      if (asked.holder !== null && asked.holder !== body.page)
        return reply({ claimed: false, why: 'busy' });
      asked.holder = String(body.page);
      meanwhile.claim?.();
      return reply({ claimed: true });
    }
    if (url.endsWith('/api/guide/ask/release')) {
      if (asked.holder === body.page) asked.holder = null;
      asked.released += 1;
      return reply({});
    }
    if (url.endsWith('/api/guide/ask/answer')) {
      asked.answers.push(body);
      asked.holder = null;
      return reply({});
    }
    writes.push({ url, body });
    return reply({});
  });
  return { seen, claims, writes, released, asked, meanwhile };
}

const guideOf = (seen: string[], o: Partial<GuideView> = {}): GuideView => ({
  on: true,
  seen: seen.map((id) => ({ id: id as GuideId, at: '2026-12-01T00:00:00Z', how: 'told' as const })),
  lastToldAt: null,
  updated: false,
  now: new Date(NOW).toISOString(),
  ...o,
});

// What a person sees of the review: the item open, waiting for them, its buttons on the page.
const reviewApp = (guide: GuideView, over: Parameters<typeof testApp>[0] = {}) =>
  testApp({
    now: NOW,
    guide,
    route: { view: 'board', board: 'Cambios', item: 'CAM-1' },
    all: [item({ id: 'CAM-1', turn: 'human', state: 'verify' })],
    pending: {
      count: 1,
      entries: [{ kind: 'review', ref: 'CAM-1', title: 'Fix', since: null }],
      blocks: [],
      queues: [],
      assistant: null,
    } as never,
    ownBoards: true,
    assistant: { name: 'quill', state: 'listening', since: null, pending: 0 } as never,
    ...over,
  });

const put = (name: string, tag = 'div') => {
  const el = document.createElement(tag);
  el.setAttribute('data-guide', name);
  document.body.append(el);
  return el;
};

const tab = (app: ReturnType<typeof testApp>) =>
  mount(
    <AppTestProvider value={app}>
      <GuideHost />
    </AppTestProvider>,
  );

// The window's clock: a moment waits for a calm instant (about a second), so a case lets time pass.
const wait = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

// A tap, with the fake clock let run: the box's closing and what follows it wait on time.
const tap = async (el: Element | null | undefined) => {
  if (!(el instanceof HTMLElement)) throw new Error('nothing to tap');
  await act(async () => {
    el.click();
    await vi.advanceTimersByTimeAsync(1300);
  });
};

describe('what the news of the rules lights in a long thread', () => {
  afterEach(() => {
    for (const el of document.querySelectorAll('.hb-row')) el.remove();
    vi.restoreAllMocks();
  });
  const row = (id: string, ...marks: string[]) => {
    const el = document.createElement('div');
    el.className = 'hb-row';
    el.innerHTML = marks.map((mark) => `<p data-guide="rules" ${mark}>${id}</p>`).join('');
    document.body.append(el);
  };
  const lit = () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 200,
      height: 40,
    } as DOMRect);
    return litOf(momentOf('rules'), false)?.map((el) => el.textContent);
  };

  it('lights the latest saved line alone', () => {
    row('old', '');
    row('new', '');
    expect(lit()).toEqual(['new']);
  });

  it('lights the open card, with all of it, over a later saved line', () => {
    row('open', 'data-guide-open=""', 'data-guide-open=""');
    row('saved', '');
    expect(lit()).toEqual(['open', 'open']);
  });
});

describe('the on-screen guide', () => {
  const mounted: Mounted[] = [];
  const open = (app: ReturnType<typeof testApp>) => {
    const one = tab(app);
    mounted.push(one);
    return one;
  };
  const box = () => document.querySelector('.gd-box');

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
        'Date',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
      ],
    });
    vi.setSystemTime(NOW);
    // happy-dom lays nothing out: every element has the room of a button.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 40,
      y: 40,
      left: 40,
      top: 40,
      right: 240,
      bottom: 80,
      width: 200,
      height: 40,
      toJSON: () => ({}),
    });
    setLanguage('es');
    hands.typedAt = 0;
    hands.composing = false;
    hands.pressed = false;
    window.localStorage.clear();
  });
  afterEach(() => {
    for (const each of mounted.splice(0)) each.unmount();
    for (const el of document.querySelectorAll('[data-guide], [role="dialog"]')) el.remove();
    toasts.length = 0;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setLanguage('en');
  });

  it('tells a moment once when its thing is in sight, and names itself as a dialog that is not modal', async () => {
    const { claims } = server();
    put('review-acts');
    open(reviewApp(guideOf([])));
    expect(box()).toBeNull();

    await wait(2000);

    const dialog = box();
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('false');
    expect(
      document.getElementById(dialog?.getAttribute('aria-labelledby') ?? '')?.textContent,
    ).toBe('Tu primera revisión');
    expect(claims).toHaveLength(1);
    // The focus is in it, on its first button.
    expect(dialog?.contains(document.activeElement)).toBe(true);
  });

  it('tells it never before its thing exists', async () => {
    const { claims } = server();
    open(reviewApp(guideOf([])));

    await wait(4000);
    expect(box()).toBeNull();
    expect(claims).toHaveLength(0);

    put('review-acts');
    await wait(2000);
    expect(box()).not.toBeNull();
  });

  // Two tabs and a phone are one person: whichever claims first shows it, the others do not.
  it('is told once over two pages open at once, and not again after a restart', async () => {
    const kept = server();
    put('review-acts');
    open(reviewApp(guideOf([])));
    open(reviewApp(guideOf([])));

    await wait(2000);

    expect(document.querySelectorAll('.gd-box')).toHaveLength(1);
    expect(kept.claims.length).toBeGreaterThanOrEqual(1);
    // Held while the box is up, seen once it was up long enough to be read.
    expect(kept.seen).toEqual([]);
    await wait(GUIDE_READ_MS);
    expect(kept.seen).toEqual(['review']);

    // The page is opened again (a restart): the server says it was seen, and nothing is told.
    for (const each of mounted.splice(0)) each.unmount();
    await wait(100);
    open(reviewApp(guideOf(kept.seen)));
    await wait(4000);
    expect(box()).toBeNull();
    expect(kept.seen).toEqual(['review']);
  });

  it('never speaks over a dialog, an open menu, an error or an Undo, and speaks when they go', async () => {
    const { claims } = server();
    put('review-acts');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    open(reviewApp(guideOf([])));

    await wait(4000);
    expect(box()).toBeNull();
    expect(claims).toHaveLength(0);
    dialog.remove();

    for (const role of ['menu', 'alert']) {
      const over = document.createElement('div');
      over.setAttribute('role', role);
      document.body.append(over);
      await wait(2500);
      expect(box(), role).toBeNull();
      over.remove();
    }
    const undo = document.createElement('div');
    undo.className = 'pop toast';
    document.body.append(undo);
    await wait(2500);
    expect(box()).toBeNull();
    undo.remove();

    await wait(2000);
    expect(box()).not.toBeNull();
  });

  it('never speaks while the person writes, is in a composition or holds a press', async () => {
    server();
    put('review-acts');
    const field = document.createElement('textarea');
    document.body.append(field);
    field.focus();
    field.value = 'a note in the middle';
    open(reviewApp(guideOf([])));
    await wait(4000);
    expect(box()).toBeNull();

    // A field with the focus is where the person is about to write, empty or not: the box would take
    // the focus, and the first key would land on its button.
    field.value = '';
    await wait(2500);
    expect(box(), 'an empty field has the focus').toBeNull();
    field.blur();

    hands.composing = true;
    await wait(2500);
    expect(box(), 'a composition is open').toBeNull();
    hands.composing = false;

    hands.pressed = true;
    await wait(2500);
    expect(box(), 'a press is held').toBeNull();
    hands.pressed = false;

    await wait(2000);
    expect(box()).not.toBeNull();
    field.remove();
  });

  describe('sending a comment', () => {
    const all = GUIDE_IDS.filter((each) => each !== 'report');
    const desk = (seen: string[] = all) =>
      reviewApp(guideOf(seen), { route: { view: 'toca' } as never });
    afterEach(() => {
      for (const each of mounted.splice(0)) each.unmount();
      resetReports();
    });

    it('is told to an invited person, by the button, and to nobody else', async () => {
      const kept = server();
      put('report', 'button');
      takeReports({ available: true, invited: false });
      open(desk());
      await wait(3000);
      expect(box()).toBeNull();
      await act(async () =>
        takeReports({ available: true, invited: true, name: 'Ana', from: 'browser' }),
      );
      await wait(3000);
      expect(box()?.textContent).toContain('Enviar comentario');
      await tap(buttonNamed(document.body, 'Entendido'));
      expect(kept.seen).toContain('report');
    });

    it('takes it as known once a report was sent, and tells nothing', async () => {
      const kept = server();
      takeReports({ available: true, invited: true, name: 'Ana', from: 'browser' });
      open(desk());
      // The window reads «Mis reportes» as it opens: this person has one.
      await act(async () => void openReport({ view: 'toca', item: false, width: 1, height: 1 }));
      await wait(3000);
      expect(kept.writes.map((w) => w.body)).toContainEqual({ id: 'report', known: true });
      expect(box()).toBeNull();
    });
  });

  // The turns for heavy tasks: the view of the computer is what the menu's line last read.
  describe('the computer’s turns', () => {
    const allBut = (...ids: GuideId[]) => GUIDE_IDS.filter((each) => !ids.includes(each));
    const atWork = (id: string) =>
      ({
        id,
        waiting: [],
        asking: [],
        agents: [{ name: 'a', status: 'working', holding: 1 }],
      }) as never;
    const desk = (seen: string[], over: Parameters<typeof testApp>[0] = {}) =>
      reviewApp(guideOf(seen), {
        route: { view: 'toca' },
        projects: [atWork('a'), atWork('b')],
        ...over,
      });
    const meterOn = () => {
      const share = { total: 60, agents: 20, you: 40 };
      takeComputer({ state: 'on', now: { at: NOW, cpu: share, ram: share, gpu: null } } as never);
    };
    beforeEach(() => resetComputer());
    // The pages go first: the store's reset tells whoever still looks.
    afterEach(() => {
      for (const each of mounted.splice(0)) each.unmount();
      resetComputer();
    });

    it('tells the switch once, by the way to Configuración, while two projects are at work', async () => {
      const kept = server();
      put('project-menu', 'button');
      takeComputer({ state: 'off' });
      open(desk(allBut('turns', 'meter')));
      await wait(2000);
      expect(box()?.textContent).toContain('Turnos para tareas pesadas');
      await tap(buttonNamed(document.body, 'Entendido'));
      expect(kept.seen).toContain('turns');
      for (const each of mounted.splice(0)) each.unmount();
      open(desk(kept.seen));
      await wait(5 * 60_000);
      expect(box()).toBeNull();
      expect(kept.claims.map((c) => c.body.id)).toEqual(['turns']);
    });

    it('tells the meter when it comes into sight, never before the turns are on', async () => {
      const kept = server();
      takeComputer({ state: 'off' });
      put('meter', 'button');
      open(desk(allBut('meter'), { projects: [] }));
      await wait(4000);
      expect(box()).toBeNull();
      expect(kept.claims).toHaveLength(0);
      await act(async () => meterOn());
      await wait(2000);
      expect(box()?.textContent).toContain('En azul, lo que usan los agentes');
    });

    it('takes the meter as known once the person opened the resources page', async () => {
      const kept = server();
      meterOn();
      open(desk(allBut('meter'), { route: { view: 'computer' } }));
      await wait(100);
      expect(kept.writes.map((w) => w.body)).toContainEqual({ id: 'meter', known: true });
    });
  });

  // The desktop app's window was closed to the tray (what main says, over the bridge): the guide
  // draws the tray with its box, and the drawing goes with the box.
  describe('the tray', () => {
    type Bridged = { oteaDesktopWindow?: unknown };
    const allBut = (id: GuideId) => GUIDE_IDS.filter((each) => each !== id);
    const closed = (to = true) => {
      (window as Bridged).oteaDesktopWindow = { closedToTray: async () => to };
    };
    afterEach(() => {
      (window as Bridged).oteaDesktopWindow = undefined;
    });
    const picture = () => document.querySelector('.gd-tray');
    // The moment before this one was told a minute ago: its gap is not over.
    const justAfterOne = () =>
      guideOf(allBut('tray'), { lastToldAt: new Date(NOW - 60_000).toISOString() });

    it('draws nothing of the tray while its box is not up, and draws it with the box', async () => {
      server();
      closed();
      open(reviewApp(justAfterOne()));
      await wait(5000);
      // Closed to the tray, and in the gap after another moment: no box, so no drawing in the corner.
      expect(box()).toBeNull();
      expect(picture()).toBeNull();

      // The gap goes by: the moment is told, from what main said, with its drawing.
      await wait(3 * 60_000);
      expect(box()?.textContent).toContain('Cerrar no es salir');
      expect(picture()).not.toBeNull();
      expect(document.querySelectorAll('.gd-tray')).toHaveLength(1);

      // The box goes: the drawing goes with it.
      await tap(buttonNamed(document.body, 'Entendido'));
      expect(box()).toBeNull();
      expect(picture()).toBeNull();
    });

    it('never leaves the drawing for a person who is held back by a focused field', async () => {
      server();
      closed();
      const field = document.createElement('textarea');
      document.body.append(field);
      field.focus();
      open(reviewApp(guideOf(allBut('tray'))));
      await wait(5000);
      expect(box()).toBeNull();
      expect(picture()).toBeNull();
      field.blur();
      field.remove();
    });

    it('is told once, even though the window is closed again and the page asks again', async () => {
      const kept = server();
      closed();
      open(reviewApp(guideOf(allBut('tray'))));
      // Main's answer comes after the page opens; the box waits for the calm that follows it.
      await wait(100);
      await wait(2000);
      expect(box()?.textContent).toContain('Cerrar no es salir');
      await tap(buttonNamed(document.body, 'Entendido'));
      expect(kept.seen).toEqual(['tray']);

      // The window comes back into sight once more (the page asks main again): nothing is told.
      for (const each of mounted.splice(0)) each.unmount();
      open(reviewApp(guideOf(kept.seen)));
      document.dispatchEvent(new Event('visibilitychange'));
      await wait(5000);
      expect(box()).toBeNull();
      expect(picture()).toBeNull();
      expect(kept.claims.filter((c) => c.body.id === 'tray')).toHaveLength(1);
    });

    it('says nothing in a browser, which has no bridge', async () => {
      server();
      open(reviewApp(guideOf(allBut('tray'))));
      await wait(5000);
      expect(box()).toBeNull();
      expect(picture()).toBeNull();
    });
  });

  // Where a moment cannot come, nothing of the guide is worked out: not on each render, not at all.
  it('works nothing out on a page where no moment can be due, and does on one where one can', async () => {
    server();
    const everythingButWhatThisPageCannotHave = GUIDE_IDS.filter(
      (id) =>
        ![
          'board',
          'tray',
          'editor-route',
          'editor-card',
          'editor-reads',
          'editor',
          'lanes',
          'start',
          'talk',
        ].includes(id),
    );
    // Te toca of a person in a browser who never had the lanes before: only moments that need an item
    // open, or the editor, or the desktop app, or the lanes, remain; and they cannot be here.
    const quiet = reviewApp(guideOf(everythingButWhatThisPageCannotHave), {
      route: { view: 'toca' },
    });
    vi.mocked(factsOf).mockClear();
    open(quiet);
    await wait(5000);
    expect(factsOf).not.toHaveBeenCalled();

    // The same person on the conversation, where the conversation's moments can be due.
    for (const each of mounted.splice(0)) each.unmount();
    vi.mocked(factsOf).mockClear();
    open(reviewApp(guideOf(everythingButWhatThisPageCannotHave), { route: { view: 'hablar' } }));
    await wait(1000);
    expect(factsOf).toHaveBeenCalled();
  });

  // The lanes button pressed on this device is this device's: it is not told to the server, which
  // would tell it to every other device of the person as known.
  it('does not tell the server a device pressed the lanes’ button', async () => {
    const { writes, claims } = server();
    window.localStorage.setItem('otea.lanes', 'together');
    window.localStorage.setItem('otea.lanes.pressed', '1');
    put('lanes-switch');
    open(
      reviewApp(
        guideOf(
          GUIDE_IDS.filter((id) => id !== 'lanes'),
          { updated: true },
        ),
        {
          route: { view: 'hablar' },
        },
      ),
    );
    await wait(5000);
    expect(writes.filter((w) => w.url.endsWith('/api/guide/seen'))).toEqual([]);
    expect(claims).toEqual([]);
    expect(box()).toBeNull();
  });

  it('tells the lanes to a veteran’s device that never pressed the button, once', async () => {
    const { claims } = server();
    window.localStorage.setItem('otea.lanes', 'together');
    put('lanes-switch');
    open(
      reviewApp(
        guideOf(
          GUIDE_IDS.filter((id) => id !== 'lanes'),
          { updated: true },
        ),
        {
          route: { view: 'hablar' },
        },
      ),
    );
    await wait(2000);
    expect(box()?.textContent).toContain('Carriles');
    expect(claims.map((c) => c.body.id)).toEqual(['lanes']);
  });

  // The person is let breathe: «Entendido» on the conversation's box is all of it for now. The agents
  // wait for the first board published, when connecting one is useful.
  it('does not go on to the agents after «Entendido», and tells them at the first board', async () => {
    const { claims, seen } = server(GUIDE_IDS.filter((id) => id !== 'talk' && id !== 'agents'));
    put('talk-thread');
    put('talk-box');
    put('agents');
    const app = (ownBoards: boolean) =>
      reviewApp(guideOf([...seen]), {
        route: { view: 'hablar' },
        all: [],
        pending: undefined,
        ownBoards,
      });
    open(app(false));
    await wait(2000);
    expect(box()?.textContent).toContain('Cuéntale cómo trabajas');

    await tap(buttonNamed(document.body, 'Entendido'));
    await wait(5 * 60_000);
    expect(seen).toContain('talk');
    expect(claims.map((c) => c.body.id)).not.toContain('agents');
    expect(box()).toBeNull();

    // Their first board is published: now it is useful.
    for (const each of mounted.splice(0)) each.unmount();
    open(app(true));
    await wait(2000);
    expect(box()?.textContent).toContain('Quién trabaja aquí');
  });

  // The person starts writing while the claim is on its way: the box would take their keys.
  it('does not open over a field that took the focus while it was claimed, and comes later', async () => {
    const { released, meanwhile } = server();
    put('review-acts');
    let field: HTMLElement | undefined;
    meanwhile.claim = () => {
      field = put('note', 'textarea');
      field.focus();
      delete meanwhile.claim;
    };
    open(reviewApp(guideOf([], { updated: true })));
    await wait(2000);
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(released).toEqual(['review']);

    // Unseen, so it was no box of this visit: it comes once they are done.
    field?.remove();
    await wait(3000);
    expect(box()).not.toBeNull();
  });

  it('is off when it is off', async () => {
    const { claims } = server();
    put('review-acts');
    open(reviewApp(guideOf([], { on: false })));
    await wait(5000);
    expect(box()).toBeNull();
    expect(claims).toHaveLength(0);
  });

  // The review's first finding: a box that went away by itself (its thing left, an error opened over
  // it) was spent, and the guide's page then said «Seen». Now it is given back and comes again.
  it('goes away unseen when its thing leaves the screen, is not taken as seen, and comes again', async () => {
    const { seen, released } = server();
    const acts = put('review-acts');
    open(reviewApp(guideOf([])));
    await wait(2000);
    expect(box()).not.toBeNull();

    acts.remove();
    await wait(100);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(box()).toBeNull();
    await wait(GUIDE_READ_MS);
    expect(seen).toEqual([]);
    expect(released).toEqual(['review']);

    // The thing is back and the page calm: it is told, as if it had never been.
    put('review-acts');
    await wait(2000);
    expect(box()).not.toBeNull();
  });

  it('is seen once the box was really up, and the moment it is acted on', async () => {
    const { seen, writes } = server();
    put('review-acts');
    open(reviewApp(guideOf([])));
    await wait(2000);
    expect(seen).toEqual([]);
    await wait(GUIDE_READ_MS);
    expect(seen).toEqual(['review']);
    expect(writes.filter((w) => w.url.endsWith('/api/guide/seen'))).toHaveLength(1);

    // Escape before a second has gone by is an act: it is seen too, once.
    for (const each of mounted.splice(0)) each.unmount();
    for (const el of document.querySelectorAll('[data-guide]')) el.remove();
    const again = server();
    put('review-acts');
    open(reviewApp(guideOf([])));
    await wait(2000);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await vi.advanceTimersByTimeAsync(1200);
    });
    expect(again.seen).toEqual(['review']);
  });

  // A press outside on empty page only closes it: the page under it does not act on that press.
  it('closes with a tap on empty page and the tap does nothing else', async () => {
    const { seen } = server();
    const acts = put('review-acts', 'button');
    const other = document.createElement('div');
    const acted = vi.fn();
    other.addEventListener('click', acted);
    document.body.append(other);
    acts.addEventListener('click', acted);
    open(reviewApp(guideOf([])));
    await wait(2000);
    await wait(300);

    await act(async () => {
      other.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      other.click();
      await vi.advanceTimersByTimeAsync(1300);
    });
    expect(box()).toBeNull();
    expect(acted).not.toHaveBeenCalled();
    expect(seen).toEqual(['review']);
    other.remove();
  });

  // The guide is no reason for a press to be lost (Flor, 0.19: «I pressed Devolver and it stayed there,
  // on the third it took»): a press that lands on a button or a link of the page closes the box and the
  // button acts, so the person is never made to press twice for what the guide was about.
  it('a tap outside that lands on a button closes the box and the button acts', async () => {
    const { seen } = server();
    put('review-acts', 'button');
    const other = document.createElement('button');
    const acted = vi.fn();
    other.addEventListener('click', acted);
    document.body.append(other);
    open(reviewApp(guideOf([])));
    await wait(2000);
    await wait(300);

    await act(async () => {
      other.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      other.click();
      await vi.advanceTimersByTimeAsync(1300);
    });
    expect(box()).toBeNull();
    expect(acted).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['review']);
    other.remove();
  });

  it('a tap on the lit thing closes the box and the thing acts', async () => {
    server();
    const acts = put('review-acts', 'button');
    const acted = vi.fn();
    acts.addEventListener('click', acted);
    open(reviewApp(guideOf([])));
    await wait(2000);
    await wait(300);

    await act(async () => {
      acts.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      acts.click();
      await vi.advanceTimersByTimeAsync(1300);
    });
    expect(box()).toBeNull();
    expect(acted).toHaveBeenCalledTimes(1);
  });

  it('opens the guide with ? anywhere but over a dialog or a field', async () => {
    server();
    const go = vi.fn();
    open(reviewApp(guideOf(['review']), { go }));
    const press = () =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }));
    press();
    expect(go).toHaveBeenCalledWith({ view: 'guide' });

    go.mockClear();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    press();
    expect(go).not.toHaveBeenCalled();
    dialog.remove();
  });

  // Never a silent trip: «Mostrarme dónde» to a thing that is not there says so and comes back.
  it('says so, and goes back to the guide, when the thing it was sent to is not on screen', async () => {
    server();
    const go = vi.fn();
    open(reviewApp(guideOf([]), { go }));
    guideBus.show('review');
    await wait(5000);
    expect(go).toHaveBeenNthCalledWith(1, expect.objectContaining({ view: 'board' }));
    expect(go).toHaveBeenLastCalledWith({ view: 'guide' });
    expect(guideReturn.peek()).toBeUndefined();
    expect(toasts.map((o) => String(o.msg))).toEqual([
      expect.stringContaining('no está a la vista'),
    ]);
  });

  it('closes with Escape and gives the focus back where it was', async () => {
    server();
    put('review-acts');
    const before = document.createElement('button');
    document.body.append(before);
    before.focus();
    open(reviewApp(guideOf([])));
    await wait(2000);
    expect(document.activeElement).not.toBe(before);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await vi.advanceTimersByTimeAsync(1200);
    });

    expect(box()).toBeNull();
    expect(document.activeElement).toBe(before);
    before.remove();
  });

  it('says where the guides stay when they are turned off from the box, and turns them off for everyone', async () => {
    const { writes } = server();
    put('review-acts');
    const m = open(reviewApp(guideOf([])));
    await wait(2000);

    await tap(m.root.ownerDocument.querySelector<HTMLButtonElement>('.gd-off'));

    expect(writes.find((w) => w.url.endsWith('/api/guide/on'))?.body).toEqual({ on: false });
    expect(box()?.textContent).toContain('Guías apagadas');
    expect(box()?.textContent).toContain('Preferencias › Guía');
  });

  describe('«Pregúntale más»', () => {
    it('writes the question in the conversation’s box, for the person to send, and sends nothing', async () => {
      const { writes } = server();
      put('review-acts');
      open(reviewApp(guideOf([])));
      await wait(2000);

      await tap(buttonNamed(document.body, 'Pregúntale más'));

      const kept = readDraft(draftStore(), talkDraftKeyOf('hm', ''));
      expect(kept).toBe('¿Qué pasa cuando apruebo o devuelvo un ítem?');
      expect(writes.filter((w) => w.url.includes('conversation'))).toEqual([]);
    });

    it('is offered only with an assistant connected', async () => {
      server();
      put('review-acts');
      open(reviewApp(guideOf([]), { assistant: null }));
      await wait(2000);
      expect(box()).not.toBeNull();
      expect(buttonNamed(document.body, 'Pregúntale más')).toBeUndefined();
    });
  });

  // «Seguir» goes straight from the conversation to the agents: the one time two come together.
  it('goes from the conversation to the agents with «Seguir», the second after the first', async () => {
    const { claims } = server();
    put('talk-thread');
    put('talk-box');
    put('agents');
    open(
      reviewApp(guideOf([]), {
        route: { view: 'hablar' },
        all: [],
        pending: undefined,
      }),
    );
    await wait(2000);
    expect(box()?.textContent).toContain('Cuéntale cómo trabajas');

    await tap(buttonNamed(document.body, 'Seguir'));
    await wait(1500);

    expect(claims.map((c) => [c.body.id, c.body.after])).toEqual([
      ['talk', undefined],
      ['agents', 'talk'],
    ]);
    expect(box()?.textContent).toContain('Quién trabaja aquí');
  });

  // The editor's first visit: four boxes that follow one another with «Seguir» (the chain the server
  // holds), and a press on Probar or Publicar while one is up is that button's: it closes the box and
  // acts, and the chain does not go on over a person who went to do something.
  describe('the editor’s first visit', () => {
    const TOUR = ['editor-route', 'editor-card', 'editor-reads', 'editor'];
    const others = GUIDE_IDS.filter((id) => !TOUR.includes(id));
    const editor = () =>
      reviewApp(guideOf([...others]), {
        route: { view: 'studio', page: { kind: 'board', board: 'b-cambios' } },
        all: [],
        pending: undefined,
      });
    const editorPage = () => {
      for (const name of ['editor-route', 'editor-who', 'editor-hand', 'editor-reads', 'publish'])
        put(name);
      const probar = put('try', 'button');
      probar.setAttribute('data-edited', '');
      return probar;
    };

    it('goes from the route to the next box with «Seguir», each after the one before it', async () => {
      const { claims } = server([...others]);
      editorPage();
      open(editor());
      await wait(2000);
      expect(box()?.textContent).toContain('La ruta de cada ítem');

      await tap(buttonNamed(document.body, 'Seguir'));
      await wait(1500);
      expect(box()?.textContent).toContain('Qué pide cada paso');
      await tap(buttonNamed(document.body, 'Seguir'));
      await wait(1500);
      expect(box()?.textContent).toContain('Lo que lee el agente');
      await tap(buttonNamed(document.body, 'Seguir'));
      await wait(1500);
      expect(box()?.textContent).toContain('Pruébalo antes de publicar');
      // The last one has nothing after it.
      expect(buttonNamed(document.body, 'Seguir')).toBeUndefined();

      expect(claims.map((c) => [c.body.id, c.body.after])).toEqual([
        ['editor-route', undefined],
        ['editor-card', 'editor-route'],
        ['editor-reads', 'editor-card'],
        ['editor', 'editor-reads'],
      ]);
    });

    it('a press on Probar while a box is up closes it and Probar acts, and nothing follows', async () => {
      const { claims, seen } = server([...others]);
      const probar = editorPage();
      const acted = vi.fn();
      probar.addEventListener('click', acted);
      open(editor());
      await wait(2000);
      await wait(300);
      expect(box()?.textContent).toContain('La ruta de cada ítem');

      await act(async () => {
        probar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        probar.click();
        await vi.advanceTimersByTimeAsync(1300);
      });
      expect(acted).toHaveBeenCalledTimes(1);
      expect(box()).toBeNull();
      expect(seen).toEqual([...others, 'editor-route']);
      expect(claims.map((c) => c.body.id)).toEqual(['editor-route']);
    });
  });

  // The one question to who used Otea before it had guides (the server says who: `ask`).
  describe('the question about the guides', () => {
    const asking = (over: Partial<GuideView> = {}) =>
      reviewApp(guideOf([], { ask: true, updated: true, ...over }));
    const updateWindow = () => {
      const el = document.createElement('div');
      el.setAttribute('role', 'dialog');
      el.textContent = 'Qué hay de nuevo';
      document.body.append(el);
      return el;
    };
    const answer = (name: string) => tap(buttonNamed(document.body, name));

    it('waits for the update’s window to close, and comes before any moment', async () => {
      const { claims } = server();
      put('prefs');
      put('review-acts');
      const window_ = updateWindow();
      open(asking());
      await wait(5000);
      expect(box()).toBeNull();

      window_.remove();
      await wait(2000);
      expect(box()?.textContent).toContain('Otea ahora tiene guías');
      expect(box()?.textContent).toContain('Siempre están en Preferencias › Guía.');
      expect(claims).toEqual([]);
      // Neither answer is the one a key would press: the focus is on the box.
      expect(document.activeElement).toBe(box());
    });

    it.each([
      ['Dejarlas activas', { on: true }],
      ['Apagarlas', { on: false }],
    ])('says «%s» to the server, and is gone', async (name, body) => {
      const { asked } = server();
      put('prefs');
      open(asking());
      await wait(2000);
      await answer(name);
      expect(asked.answers).toEqual([body]);
      await wait(5000);
      expect(box()).toBeNull();
    });

    it.each(['Escape', 'the cross', 'a tap outside'])(
      'closed by %s, answers with nothing',
      async (how) => {
        const { asked } = server();
        put('prefs');
        open(asking());
        await wait(2000);
        // Past the moment a press that opened it is ignored.
        await wait(100);
        const cross = document.querySelector('.gd-box .gd-x');
        await act(async () => {
          if (how === 'Escape')
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          else if (how === 'the cross') (cross as HTMLElement).click();
          else document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          await vi.advanceTimersByTimeAsync(1300);
        });
        expect(asked.answers).toEqual([{}]);
        expect(box()).toBeNull();
      },
    );

    it('is up on one page of two, and given back unanswered when something opens over it', async () => {
      const { asked } = server();
      put('prefs');
      open(asking());
      open(asking());
      await wait(3000);
      expect(document.querySelectorAll('.gd-box')).toHaveLength(1);

      const window_ = updateWindow();
      await wait(200);
      expect(box()).toBeNull();
      expect(asked.released).toBe(1);
      expect(asked.answers).toEqual([]);
      window_.remove();
      await wait(12_000);
      expect(box()).not.toBeNull();
    });

    it('is not put over Preferences, where the switch is, nor on a page that cannot write', async () => {
      const { asked } = server();
      put('prefs');
      open(reviewApp(guideOf([], { ask: true }), { route: { view: 'preferences' } }));
      const session = { canWrite: false, canConfigure: false, canManageDevices: false };
      open(reviewApp(guideOf([], { ask: true }), { session: session as never }));
      await wait(4000);
      expect(box()).toBeNull();
      expect(asked.holder).toBeNull();
    });

    it('does not open over a field that took the focus while it was claimed', async () => {
      const { asked, meanwhile } = server();
      put('prefs');
      let field: HTMLElement | undefined;
      meanwhile.claim = () => {
        field = put('note', 'textarea');
        field.focus();
        delete meanwhile.claim;
      };
      open(asking());
      await wait(2000);
      expect(box()).toBeNull();
      expect(document.activeElement).toBe(field);
      expect(asked.released).toBe(1);
      expect(asked.answers).toEqual([]);
    });
  });

  describe('the language', () => {
    const browserAsks = (tag: string) => {
      vi.spyOn(navigator, 'languages', 'get').mockReturnValue([tag]);
      setLanguage('es');
      window.localStorage.clear();
    };
    const onHome = () =>
      reviewApp(guideOf(['start']), { route: { view: 'toca' }, pending: undefined });

    it('tells it with one tap to the other one', async () => {
      const { writes } = server();
      browserAsks('es-AR');
      put('prefs');
      open(reviewApp(guideOf(['start']), { route: { view: 'toca' }, pending: undefined }));
      await wait(2000);
      expect(box()?.textContent).toContain('El idioma de Otea');
      expect(box()?.textContent).toContain('es-AR');

      await tap(buttonNamed(document.body, 'Switch to English'));
      expect(document.documentElement.lang).toBe('en');
      expect(window.localStorage.getItem('otea.language')).toBe('en');
      expect(writes.map((w) => w.body.id)).toContain('language');
    });

    it('is not told again on the device that read it', async () => {
      const { claims } = server();
      browserAsks('es-AR');
      put('prefs');
      const first = tab(onHome());
      await wait(2000);
      await tap(buttonNamed(document.body, 'Entendido'));
      first.unmount();
      open(onHome());
      await wait(3000);
      expect(box()).toBeNull();
      expect(claims).toHaveLength(1);
    });

    // What this browser asks for says nothing of the person's phone, which may ask for another.
    it('tells the computer nothing of what a device already knows', async () => {
      const { writes } = server();
      browserAsks('es-AR');
      window.localStorage.setItem('otea.languageNote', 'seen');
      open(reviewApp(guideOf([])));
      await wait(1000);
      expect(writes.filter((w) => w.body.id === 'language')).toEqual([]);
    });

    it('marks it on the guide’s page for a device that knows, and «again» forgets it there', async () => {
      server();
      browserAsks('es-AR');
      window.localStorage.setItem('otea.languageNote', 'seen');
      mounted.push(
        mount(
          <AppTestProvider value={reviewApp(guideOf([]), { route: { view: 'guide' } })}>
            <GuidePage />
          </AppTestProvider>,
        ),
      );
      expect(document.querySelector('[data-m="language"] .gs-node')).not.toBeNull();
      await tap(buttonNamed(document.body, 'Mostrarlas de nuevo'));
      expect(window.localStorage.getItem('otea.languageNote')).toBeNull();
    });
  });
});
