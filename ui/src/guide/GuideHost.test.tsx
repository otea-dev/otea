// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUIDE_READ_MS, type GuideId, type GuideView } from '../../../src/core/guide.ts';
import { AppTestProvider } from '../app/context.tsx';
import { item } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount } from '../test-dom.tsx';
import { draftStore, readDraft, talkDraftKeyOf } from '../views/detail/note-draft.ts';
import { guideBus, guideReturn } from './bus.ts';
import { hands } from './calm.ts';
import { GuideHost } from './GuideHost.tsx';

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
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const body =
      typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const reply = (value: unknown) =>
      new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/api/guide/claim')) {
      claims.push({ url, body });
      const id = String(body.id);
      if (seen.includes(id)) return reply({ claimed: false, why: 'seen' });
      if (held !== null && body.asked !== true) return reply({ claimed: false, why: 'busy' });
      held = id;
      return reply({ claimed: true });
    }
    if (url.endsWith('/api/guide/seen')) {
      writes.push({ url, body });
      const id = String(body.id);
      if (!seen.includes(id)) seen.push(id);
      if (held === id) held = null;
      return reply({});
    }
    if (url.endsWith('/api/guide/release')) {
      released.push(String(body.id));
      if (held === body.id) held = null;
      return reply({});
    }
    writes.push({ url, body });
    return reply({});
  });
  return { seen, claims, writes, released };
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

  // A press outside only closes it: the page under it does not act on that press.
  it('closes with a tap outside and the tap does nothing else', async () => {
    const { seen } = server();
    const acts = put('review-acts', 'button');
    const other = document.createElement('button');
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
});
