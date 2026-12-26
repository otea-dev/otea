// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemNote } from '../../../../../src/core/board/notes.ts';
import { type HandInItem, progressOf } from '../../../../../src/core/hand-in.ts';
import { setLanguage, t } from '../../../i18n/i18n.ts';
import type { QueuedCapture } from '../../../offline/capture-queue.ts';
import { discard, flushQueue } from '../../../offline/queue-store.ts';
import { type Mounted, mount, settle, typeInto } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { installDictation } from '../../../voice/controller.ts';
import { fakeDictation, securePage } from '../../../voice/testing.ts';
import { useReview } from '../context.tsx';
import { changeDrafts, forgetDraftsForTests, unsentIn } from '../unsent.ts';
import { rv } from '../words.ts';
import { PhoneReview, type PhoneReviewProps } from './PhoneReview.tsx';

// The phone's queue is the app's own; only where it is kept is faked.
const kept = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../../offline/idb-queue.ts', () => ({
  hasIndexedDb: () => true,
  idbQueue: {
    all: async () => [...kept.values()],
    put: async (capture: { id: string }) => void kept.set(capture.id, capture),
    remove: async (id: string) => void kept.delete(id),
  },
}));
vi.mock('../../../offline/register.ts', async (original) => ({
  ...(await original<typeof import('../../../offline/register.ts')>()),
  offlineCapable: () => true,
  askBackgroundSync: async () => undefined,
}));
// Android's Back: what is held, the last one on top.
const backs = vi.hoisted(() => [] as (() => void)[]);
vi.mock('../../../phone/back.ts', () => ({
  holdBackOnPhone: (onBack: () => void) => {
    backs.push(onBack);
    return () => void backs.splice(backs.indexOf(onBack), 1);
  },
}));
const goBack = async () => {
  await act(async () => backs.at(-1)?.());
  await settle();
};

const file = (id: number, name: string, sha: string): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind: 'log',
  filename: name,
  contentType: 'text/plain',
  size: 10,
  sha256: sha,
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});

// Round 1 had two logs; round 2 changed both and added a third.
const files = [
  file(1, 'build.log', 'a'),
  file(2, 'e2e.log', 'b'),
  file(3, 'build.log', 'c'),
  file(4, 'e2e.log', 'd'),
  file(5, 'smoke.log', 'e'),
];
// Round 3 is in: the same shape, other files.
const later = [
  ...files,
  file(6, 'build.log', 'f'),
  file(7, 'e2e.log', 'g'),
  file(8, 'smoke.log', 'h'),
];
const ROUNDS: Record<number, number[]> = { 1: [1, 2], 2: [3, 4, 5], 3: [6, 7, 8] };
// The file of the round before each answers.
const BEFORE: Record<number, number> = { 3: 1, 4: 2, 6: 3, 7: 4, 8: 5 };

// happy-dom lays nothing out. A column of cards in a view 800 tall: a card of 700 (one on the screen
// at a time), 60 when folded, scrolled by what the review asks for. The last 60 of an open card are its
// actions, which stick to the foot of the view while the card goes on below it.
const VIEW = 800;
const FOOT = 60;
let tall = 700;
let scrolled = 0;
const cards = () => [...document.querySelectorAll<HTMLElement>('.rvp-card')];
const current = () => document.querySelector<HTMLElement>('.rvp-card[data-current]') as HTMLElement;
const heightOf = (card: HTMLElement) => (card.dataset.folded ? 60 : tall);
const topOf = (card: HTMLElement) =>
  cards()
    .slice(0, cards().indexOf(card))
    .reduce((sum, c) => sum + heightOf(c), 0);
const rect = (top: number, height: number) =>
  ({ top, bottom: top + height, height, left: 0, right: 390, width: 390 }) as DOMRect;
const scrollInto = Element.prototype.scrollIntoView;
function layOut() {
  tall = 700;
  scrolled = 0;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const card = this.closest<HTMLElement>('.rvp-card');
    if (!card) return rect(0, VIEW);
    const top = topOf(card) - scrolled;
    const height = heightOf(card);
    if (card.dataset.folded || this === card) return rect(top, height);
    if (this.closest('footer')) {
      const own = top + height - FOOT;
      const stuck = card.hasAttribute('data-reading');
      return rect(stuck ? Math.max(top, Math.min(own, VIEW - FOOT)) : own, FOOT);
    }
    return rect(top, height - FOOT);
  });
  Element.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled = topOf(this);
  };
}
// The person scrolls the column.
const scrollTo = async (to: number) => {
  document.querySelector('.rvp-feed')?.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  scrolled = to;
  await wait(700);
};
const goTo = (at: number) => scrollTo(topOf(cards()[at] as HTMLElement));

type Posted = { url: string; body: Record<string, unknown>; key: string | null };
let page: Mounted | undefined;
let posted: Posted[] = [];
// What the server holds: the newest round, the marks already judged, how it answers a note, how late
// the hand-in is.
let newest = 2;
type ServerMark = { seen: boolean; verdict: 'ok' | 'fix' | null; verdictAt?: string | null };
let marks: Record<number, ServerMark> = {};
let written = 0;
let notesAnswer: 'ok' | 'down' | 'refused' | 'moved' = 'ok';
// How the next writes of a mark are answered; 200 once these are used up.
let markAnswers: number[] = [];
let handInDelay = 0;
// The files of the round that came back as they were.
let unchanged: number[] = [];
// Files whose bytes are another's: their hash, by their number.
let twins: Record<number, string> = {};
// The diffs with a file too large to show that was never had.
let neverShown: number[] = [];
let clock = 1_000_000;
const approve = vi.fn();
const back = vi.fn(async () => null);

const seenMark = { seen: true, verdict: null };

function handIn() {
  const items = (ROUNDS[newest] ?? []).map((id): HandInItem => {
    const own = later[id - 1] as Evidence;
    const was = BEFORE[id];
    return {
      evidence: id,
      filename: own.filename,
      kind: own.kind,
      module: null,
      role: 'single',
      sha256: twins[id] ?? own.sha256,
      size: own.size,
      change: unchanged.includes(id) ? 'same' : was ? 'changed' : 'new',
      changed: !unchanged.includes(id),
      how: was ? 'name' : 'none',
      ...(was
        ? {
            counterpart: {
              evidence: was,
              filename: own.filename,
              round: newest - 1,
              sha256: (later[was - 1] as Evidence).sha256,
            },
          }
        : {}),
      delta: { bytes: 0 },
      mark: { seenAt: null, ...(marks[id] ?? { seen: false, verdict: null }) },
      facts: { state: 'ready' },
      ...(neverShown.includes(id) ? { unshown: 1 } : {}),
    } as unknown as HandInItem;
  });
  return {
    item: 'CAM-3',
    handoff: `todo:${newest}`,
    notes: 'review' as const,
    round: newest,
    earlier: newest - 1,
    rounds: [1, newest],
    items,
    gone: [],
    progress: progressOf(items),
  };
}

beforeEach(async () => {
  setLanguage('es');
  posted = [];
  newest = 2;
  marks = {};
  written = 0;
  notesAnswer = 'ok';
  markAnswers = [];
  unchanged = [];
  twins = {};
  neverShown = [];
  localStorage.clear();
  handInDelay = 0;
  clock = 1_000_000;
  approve.mockClear();
  back.mockClear();
  backs.length = 0;
  forgetDraftsForTests();
  layOut();
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      if (url.endsWith('/notes') && notesAnswer === 'down') throw new TypeError('down');
      const headers = (init.headers ?? {}) as Record<string, string>;
      posted.push({
        url,
        body: JSON.parse(String(init.body)),
        key: headers['idempotency-key'] ?? null,
      });
      if (url.endsWith('/notes') && notesAnswer === 'refused') {
        return new Response(JSON.stringify({ error: { message: 'no' } }), { status: 400 });
      }
      if (url.endsWith('/notes') && notesAnswer === 'moved') {
        const on = (JSON.parse(String(init.body)) as { on?: { round: number } }).on;
        if (on?.round !== newest)
          return new Response(JSON.stringify({ error: { code: 'hand_in_moved' } }), {
            status: 409,
          });
      }
      if (url.endsWith('/review-marks')) {
        const status = markAnswers.shift() ?? 200;
        const said = JSON.parse(String(init.body)) as { evidence: number } & Partial<ServerMark>;
        if (status === 200 && said.verdict !== undefined) {
          written += 1;
          marks[said.evidence] = {
            // As the computer reads it: an OK says it was looked at, a change asked does not.
            seen: !!said.seen || said.verdict === 'ok' || !!marks[said.evidence]?.seen,
            verdict: said.verdict,
            verdictAt: said.verdict === null ? null : `at-${written}`,
          };
        }
        return new Response(JSON.stringify(handIn()), { status });
      }
      return new Response(JSON.stringify({ item: { state: 'todo.doing' } }));
    }
    if (handInDelay) await new Promise((ok) => setTimeout(ok, handInDelay));
    return new Response(JSON.stringify(handIn()));
  });
  // The queue's view is the module's: emptied between tests.
  kept.clear();
  await discard('');
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  Element.prototype.scrollIntoView = scrollInto;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setLanguage('en');
});

const renderFile = (f: Evidence) => <p data-file={f.id}>{f.filename}</p>;
// The page's approval. Made by a function, so it fits the page's type with or without `onClick`,
// which the phone does not call.
const aprobar = (confirm: () => void) => ({ label: 'Aprobar', confirm, onClick: () => undefined });
const base: PhoneReviewProps = {
  open: true,
  onClose: () => undefined,
  files,
  at: 2,
  canNote: true,
  project: 'p1',
  renderFile,
  decide: {
    notices: ['El asistente: revisa el pie.'],
    approve: aprobar(approve),
    back: { label: 'Devolver', direct: true, onClick: back },
  },
};

let change: (over: Partial<PhoneReviewProps>) => Promise<void>;
function Host({ first }: { first: PhoneReviewProps }) {
  const [props, set] = useState(first);
  change = async (over) => {
    await act(async () => set((was) => ({ ...was, ...over })));
    await settle();
  };
  return <PhoneReview {...props} />;
}
async function open(over: Partial<PhoneReviewProps> = {}) {
  page = mount(<Host first={{ ...base, ...over }} />);
  await settle();
  await settle();
}
const root = () => document.querySelector<HTMLElement>('.rvp') as HTMLElement;
const buttons = () => [
  ...(document.querySelector('.rvp-card[data-current]')?.querySelectorAll('button') ?? []),
  ...root().querySelectorAll('button'),
];
const button = (text: string | RegExp) =>
  buttons().find((b) => {
    const said = b.getAttribute('aria-label') ?? b.textContent ?? '';
    // Aprobar asked once says so on the button.
    if (text === 'Aprobar' && said === '¿Aprobar igual?') return true;
    return typeof text === 'string' ? said === text : text.test(said);
  });
const press = async (text: string | RegExp, detail = 1) => {
  await act(async () => {
    button(text)?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
  });
  await settle();
  await settle();
};
const shownFiles = () =>
  [...root().querySelectorAll('[data-file]')].map((p) => p.getAttribute('data-file'));
const says = () => root().querySelector('.rvp-says')?.textContent ?? '';
const pill = () => root().querySelector('.rvp-pill')?.textContent ?? '';
const wait = (ms: number) => act(async () => new Promise((ok) => setTimeout(ok, ms)));
const seenPosts = () => posted.filter((p) => p.url.endsWith('/review-marks'));
const notePosts = () => posted.filter((p) => p.url.endsWith('/notes'));
const sendBacks = () => posted.filter((p) => p.url.endsWith('/send-back'));

const NOTES = /^(Notas|\d+ notas?)$/;
const inSheet = (text: string) =>
  [...root().querySelectorAll<HTMLButtonElement>('.rvp-sheet button')].find(
    (b) => b.textContent === text,
  );
const box = () => root().querySelector<HTMLTextAreaElement>('.rvp-note textarea');
async function openBox() {
  await press(NOTES);
  await act(async () => inSheet('Anotar el archivo')?.click());
  await settle();
}
async function leaveNote(words: string) {
  await openBox();
  await typeInto(box(), words);
  await press('Guardar nota');
}

describe('the review on a phone', () => {
  it('shows one card for each file, each with its content and its own word', async () => {
    await open();
    expect(
      cards().map((c) =>
        [...c.querySelectorAll('[data-file]')].map((p) => p.getAttribute('data-file')),
      ),
    ).toEqual([['3'], ['4'], ['5']]);
    for (const card of cards()) {
      expect([...card.querySelectorAll('footer button')].map((b) => b.textContent)).toEqual([
        'Está bien',
        'Hay que cambiarlo',
      ]);
    }
  });

  it('dots the same bytes once, as the count says them, and seeing either sees both', async () => {
    // The third file of the round is byte for byte the first.
    twins = { 5: 'c' };
    await open();
    const dotted = () =>
      cards().filter((c) => c.querySelector('header [aria-label="sin ver"]')).length;
    expect(pill()).toContain('quedan 2 de 2');
    expect(dotted()).toBe(2);
    expect(cards()[2]?.querySelector('header')?.textContent).toContain('igual que build.log');
    await press(/quedan 2 de 2/);
    expect(root().querySelector('.rvp-sheet')?.textContent).toContain('igual que build.log');
    await press(rv('close'));
    // The one that says it is equal is looked at first: the dot it stands for goes too.
    await goTo(2);
    expect(pill()).toContain('queda 1 de 2');
    expect(dotted()).toBe(1);
  });

  it('folds a card judged good and goes to the next, and keeps a flagged one open with its note', async () => {
    await open();
    await press('Está bien');
    await wait(500);
    expect(cards()[0]?.dataset.folded).toBe('true');
    expect(current()).toBe(cards()[1]);
    await press('Hay que cambiarlo');
    await typeInto(box(), 'El pie queda tapado');
    await press('Guardar nota');
    await wait(500);
    expect(cards()[1]?.dataset.folded).toBeUndefined();
    expect(current()).toBe(cards()[1]);
    expect(cards()[1]?.querySelector('.rvp-mine')?.textContent).toContain('El pie queda tapado');
  });

  it('draws nothing in a card far from the screen until it comes near', async () => {
    tall = 2000;
    await open();
    expect(cards()[1]?.querySelector('[data-file]')).toBeNull();
    await goTo(1);
    expect(cards()[1]?.querySelector('[data-file]')?.getAttribute('data-file')).toBe('4');
  });

  it('lists first what was said to change and came back the same', async () => {
    unchanged = [5];
    marks = { 5: { seen: true, verdict: 'fix' } };
    await open();
    await act(async () => root().querySelector<HTMLButtonElement>('.rvp-pill')?.click());
    const sheet = root().querySelector('.rvp-sheet');
    expect(sheet?.querySelector('h4')?.textContent).toBe(rv('rail.flagged'));
    expect(sheet?.querySelector('.rvp-entry')?.textContent).toContain('smoke.log');
    // The round's own three, then the two earlier versions, among the item's other files.
    const entries = [...(sheet?.querySelectorAll('.rvp-entry') ?? [])];
    expect(entries.filter((e) => !e.textContent?.includes('se compara'))).toHaveLength(3);
    expect(entries).toHaveLength(5);
  });

  it('keeps the item’s other files apart, folded and with no word to say', async () => {
    await open({ files: [...files, file(9, 'apuntes.log', 'z')] });
    const other = cards()[3] as HTMLElement;
    expect(cards()).toHaveLength(4);
    expect(other.dataset.folded).toBe('true');
    expect(other.querySelector('footer')).toBeNull();
    // Counted as the computer's review counts them: the earlier versions drawn beside this round's
    // files are of the item's other files too.
    expect(other.previousElementSibling?.textContent).toContain('Otros archivos del ítem (3)');
    await act(async () => root().querySelector<HTMLButtonElement>('.rvp-pill')?.click());
    const sheet = () => root().querySelector('.rvp-sheet')?.textContent ?? '';
    const heads = [...root().querySelectorAll('.rvp-sheet h4')].map((h) => h.textContent);
    expect(heads).toEqual([expect.stringMatching(/3/)]);
    expect(sheet()).toContain('apuntes.log');
    expect(sheet().match(/se compara en «(build|e2e)\.log»/g)).toHaveLength(2);
  });

  it('opens on the file tapped, also one that is no part of this round', async () => {
    await open({ files: [...files, file(9, 'apuntes.log', 'z')], at: 5 });
    const card = cards()[3] as HTMLElement;
    expect(card.getAttribute('aria-label')).toBe('apuntes.log');
    expect(card.dataset.folded).toBeUndefined();
    expect(topOf(card) - scrolled).toBe(0);
    expect(card.dataset.current).toBe('true');
  });

  it('still opens on the file tapped when the hand-in takes long to arrive', async () => {
    handInDelay = 2000;
    await open({ files: [...files, file(9, 'apuntes.log', 'z')], at: 5 });
    await wait(1200);
    await wait(1600);
    const card = cards().find((c) => c.getAttribute('aria-label') === 'apuntes.log') as HTMLElement;
    expect(card.dataset.folded).toBeUndefined();
    expect(topOf(card) - scrolled).toBe(0);
    expect(card.dataset.current).toBe('true');
  });

  it('steps to the next and the previous file from the head, without scrolling through one', async () => {
    await open();
    await press(t('evidence.nextFile'));
    expect(current()).toBe(cards()[1]);
    expect(topOf(cards()[1] as HTMLElement) - scrolled).toBe(0);
    await press(t('evidence.prevFile'));
    expect(current()).toBe(cards()[0]);
    expect(button(t('evidence.prevFile'))?.hasAttribute('disabled')).toBe(true);
  });

  it('folds any file and opens it again, and one never seen stays not seen', async () => {
    await open();
    const card = () => cards()[1] as HTMLElement;
    const pill = () => root().querySelector('.rvp-pill')?.textContent;
    const before = pill();
    expect(card().dataset.folded).toBeUndefined();
    await act(async () => card().querySelector<HTMLButtonElement>('.rvp-fold')?.click());
    await settle();
    expect(card().dataset.folded).toBe('true');
    expect(card().querySelector('.rvp-body')).toBeNull();
    expect(pill()).toBe(before);
    await act(async () => card().querySelector<HTMLButtonElement>('.rvp-unfold')?.click());
    await settle();
    expect(card().dataset.folded).toBeUndefined();
    expect(card().querySelector('.rvp-body')).not.toBeNull();
  });

  it('shows the person’s notes under a picture they marked, also in the whole view and once freed', async () => {
    const marked: Evidence = {
      ...file(9, 'foto.png', 'z'),
      kind: 'image',
      contentType: 'image/png',
      marks: { w: 100, h: 100, marks: [{ n: 1, x: 1, y: 1, w: 9, h: 9, text: 'El pie' }] },
    };
    await open({ files: [...files, marked] });
    const other = () => cards()[3] as HTMLElement;
    const notes = (box: Element | null) => box?.querySelector('.zm-t')?.textContent;
    await act(async () => other().querySelector<HTMLButtonElement>('.rvp-unfold')?.click());
    await settle();
    expect(notes(other())).toBe('El pie');
    await goTo(3);
    await act(async () => other().querySelector<HTMLButtonElement>('.rv-card-open')?.click());
    await settle();
    expect(notes(root().querySelector('.rvp-full'))).toBe('El pie');
    await goBack();
    // The file is gone to free space; what the person wrote on it is not.
    await change({ files: [...files, { ...marked, freedAt: '2026-01-02T00:00:00Z' }] });
    expect(notes(other())).toBe('El pie');
  });

  it('points a marked picture’s notes and its numbers at each other, the list over the picture', async () => {
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        naturalWidth = 100;
        naturalHeight = 400;
        decode = async () => undefined;
      },
    );
    // Its own id: sizes are kept by file, and another test's 9 is another picture.
    const marked: Evidence = {
      ...file(11, 'largo.png', 'l'),
      kind: 'image',
      contentType: 'image/png',
      marks: { w: 100, h: 400, marks: [{ n: 1, x: 10, y: 300, w: 50, h: 20, text: 'Abajo' }] },
    };
    await open({ files: [...files, marked] });
    const other = () => cards()[3] as HTMLElement;
    const revealed: string[] = [];
    // A browser may answer it with a promise: it is never an effect's cleanup.
    Element.prototype.scrollIntoView = function (this: Element) {
      revealed.push(this.getAttribute('class') ?? this.tagName);
      return Promise.resolve() as unknown as undefined;
    };
    const tap = async (selector: string, box: () => Element | null = other) => {
      await act(async () =>
        box()
          ?.querySelector(selector)
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })),
      );
      await settle();
    };
    await tap('.rvp-unfold');
    await goTo(3);
    await settle();

    // The list comes first: it is reached without going through the picture.
    const list = other().querySelector('.zm-notes') as Element;
    const picture = other().querySelector('.rvp-content') as Element;
    expect(list.compareDocumentPosition(picture) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A note goes to its place on the picture.
    await tap('.zm-go');
    expect(other().querySelector('.zm-lit')).not.toBeNull();
    expect(revealed).toContain('zm-lit');
    // A number goes to its note, and does not open the whole view.
    revealed.length = 0;
    await tap('[data-mark="1"]');
    expect(other().querySelector('li[data-lit]')?.textContent).toContain('Abajo');
    expect(revealed).toEqual(['LI']);
    expect(root().querySelector('.rvp-full')).toBeNull();

    // The same in the whole view.
    await tap('.rv-card-img');
    const whole = () => root().querySelector('.rvp-full');
    expect(whole()?.querySelector('[data-bare="lit"]')).toBeNull();
    await tap('.vw-pin[data-bare="hit"]', whole);
    expect(whole()?.querySelector('li[data-lit]')).not.toBeNull();
    await tap('.zm-go', whole);
    expect(whole()?.querySelector('[data-bare="lit"]')).not.toBeNull();
  });

  it('counts the files left, and keeps what was judged on the server', async () => {
    await open();
    await press('Está bien');
    expect(pill()).toContain('quedan 2 de 3');
    expect(seenPosts().map((p) => p.body)).toContainEqual({
      evidence: 3,
      seen: true,
      verdict: 'ok',
      round: 2,
      handoff: 'todo:2',
      knownAt: null,
    });
  });

  it('keeps note box above the keyboard', async () => {
    const listeners = new Set<() => void>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      addEventListener: (_: string, fn: () => void) => void listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => void listeners.delete(fn),
    };
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('innerHeight', 800);
    await open();
    await act(async () => {
      viewport.height = 460;
      for (const fn of listeners) fn();
    });
    expect(root().style.getPropertyValue('--kb')).toBe('340px');
    expect(root().dataset.keyboard).toBe('true');
  });
});

function Partly() {
  const { cannot } = useReview();
  useEffect(() => cannot?.(3), [cannot]);
  return <div className="ev-code-state">demasiado grande para dibujarlo</div>;
}

// A diff drawn with a huge unchanged file folded away: shown, and said to be in part.
function Folded() {
  const { showing } = useReview();
  useEffect(() => showing(3, true), [showing]);
  return <p>lo que cambió</p>;
}

describe('what is seen', () => {
  it('does not record as opened a diff drawn with a part too large to draw', async () => {
    const had: number[] = [];
    await open({
      onSeen: (id) => had.push(id),
      renderFile: (f) => (f.id === 3 ? <Folded /> : <p>contenido de {f.filename}</p>),
    });
    await wait(1200);
    expect(seenPosts().map((p) => (p.body as { evidence: number }).evidence)).toContain(3);
    expect(had).not.toContain(3);
  });

  it('leaves the desk’s «Hay que cambiarlo» standing when the file is opened here', async () => {
    marks = { 3: { seen: true, verdict: 'fix' } };
    await open();
    await wait(900);
    expect(button('Hay que cambiarlo')?.getAttribute('aria-pressed')).toBe('true');
    expect(seenPosts()).toEqual([]);
  });

  it('writes nothing until the hand-in is read, and never an empty verdict', async () => {
    handInDelay = 1200;
    await open();
    await wait(900);
    expect(seenPosts()).toEqual([]);
    await wait(600);
    await wait(900);
    expect(seenPosts().map((p) => p.body)).toEqual([
      { evidence: 3, seen: true, round: 2, handoff: 'todo:2' },
    ]);
  });

  it('counts a file seen once its content is on the screen, and not one that did not open', async () => {
    await open({
      renderFile: (f) =>
        f.id === 3 ? <p role="alert">No se pudo abrir</p> : <p>contenido de {f.filename}</p>,
    });
    await wait(1200);
    expect(seenPosts()).toEqual([]);
    expect(cards()[0]?.querySelector('.rvp-unshown')?.textContent).toContain('Reintentar');
    // What is not in sight cannot be called good; it can still be said to need a change.
    const word = (name: string) =>
      [...(cards()[0]?.querySelectorAll('button') ?? [])].find((b) => b.textContent === name);
    expect(word('Está bien')?.disabled).toBe(true);
    expect(word('Hay que cambiarlo')?.disabled).toBe(false);
    // Said apart in the pill, with a mark, and on its row of the list.
    const apart = root().querySelector('.rvp-pill [role="img"]')?.getAttribute('aria-label');
    expect(apart).toBe('1 no se puede ver');
    await press(/quedan/);
    const rows = [...root().querySelectorAll('.rvp-sheet .rvp-entry small')];
    expect(rows.filter((r) => r.textContent?.includes('no se puede ver'))).toHaveLength(1);
    await goBack();
    await goTo(1);
    await wait(700);
    expect(seenPosts().map((p) => p.body)).toEqual([
      { evidence: 4, seen: true, round: 2, handoff: 'todo:2' },
    ]);
    expect(pill()).toContain('quedan 2 de 3');
  });

  it('never counts seen what its card hides, though the view says it drew it', async () => {
    await open({
      renderFile: (f) =>
        f.id === 3 ? <p data-failed="">No se pudo abrir</p> : <p>contenido de {f.filename}</p>,
    });
    await wait(1200);
    expect(cards()[0]?.querySelector('.rvp-content')?.hasAttribute('hidden')).toBe(true);
    expect(seenPosts()).toEqual([]);
    // Nor by writing a note about it.
    await leaveNote('No abre');
    await wait(700);
    expect(seenPosts()).toEqual([]);
  });

  // A view that failed on a card that hides it, though it said it drew it.
  it('does not count seen, by a change asked of it, a file its card hides', async () => {
    await open({
      renderFile: (f) =>
        f.id === 3 ? <p data-failed="">No se pudo abrir</p> : <p>contenido de {f.filename}</p>,
    });
    await wait(1200);
    await press('Hay que cambiarlo');
    await wait(700);
    expect(seenPosts().map((p) => p.body)).toEqual([
      { evidence: 3, verdict: 'fix', knownAt: null, round: 2, handoff: 'todo:2' },
    ]);
  });

  it('does not say all was seen over a file too large to show', async () => {
    marks = { 3: seenMark, 4: seenMark, 5: seenMark };
    neverShown = [3];
    await open();
    expect(pill()).toBe('1 archivo demasiado grande, sin mostrar');
  });

  // A diff with one file past the limit says so to the review and is never drawn whole.
  it('does not count seen, by a note on it, a file its view could not show whole', async () => {
    await open({
      renderFile: (f) => (f.id === 3 ? <Partly /> : <p>contenido de {f.filename}</p>),
    });
    await wait(1200);
    expect(seenPosts()).toEqual([]);
    await leaveNote('El archivo pequeño está mal');
    await wait(700);
    expect(seenPosts()).toEqual([]);
  });

  it('does not count seen a file not drawn for asking a change of it, nor once taken back', async () => {
    await open({
      renderFile: (f) => (f.id === 3 ? <Partly /> : <p>contenido de {f.filename}</p>),
    });
    await wait(1200);
    await press('Hay que cambiarlo');
    await press('Hay que cambiarlo');
    await wait(700);
    expect(seenPosts().map((p) => p.body)).toEqual([
      { evidence: 3, verdict: 'fix', knownAt: null, round: 2, handoff: 'todo:2' },
      { evidence: 3, verdict: null, knownAt: 'at-1', round: 2, handoff: 'todo:2' },
    ]);
    expect(pill()).toContain('quedan 3 de 3');
  });

  it('sticks a card’s verdict to the foot only while its content is what is read', async () => {
    await open();
    const reading = () => cards().map((c) => c.hasAttribute('data-reading'));
    // The second card shows its head alone: its verdict stays at its own end.
    await wait(400);
    expect(reading()).toEqual([true, false, false]);
    await scrollTo(400);
    expect(reading()).toEqual([false, true, false]);
  });

  it('names the round of a file that was removed to free space', async () => {
    await open({
      files: files.map((f) => (f.id === 3 ? { ...f, freedAt: '2026-01-02T00:00:00Z' } : f)),
    });
    expect(cards()[0]?.querySelector('.rvp-unshown')?.textContent).toContain('ronda 2');
  });

  it('never names a freed file of no round by the round under review', async () => {
    const own = {
      ...files[2],
      id: 99,
      filename: 'mine.log',
      sha256: 'mine',
      freedAt: '2026-01-02T00:00:00Z',
    };
    // Opened on it: the card of a file not of the round is then in the column.
    await open({ files: [...files, own as (typeof files)[number]], at: files.length });
    const card = () => cards().find((c) => c.textContent?.includes('mine.log'));
    await act(async () => card()?.querySelector<HTMLElement>('.rvp-unfold')?.click());
    await settle();
    const unshown = card()?.querySelector('.rvp-unshown')?.textContent ?? '';
    expect(unshown).not.toBe('');
    expect(unshown).not.toMatch(/ronda/i);
  });

  it('does not count what the card’s own actions lie over', async () => {
    // All but the last 50 of its content is above the actions stuck to the foot.
    tall = 850;
    await open();
    await wait(900);
    expect(seenPosts()).toEqual([]);
    await scrollTo(50);
    expect(seenPosts().map((p) => p.body)).toEqual([
      { evidence: 3, seen: true, round: 2, handoff: 'todo:2' },
    ]);
  });

  it('counts a tall card seen only once all of it has passed the screen', async () => {
    tall = 2000;
    await open();
    await wait(900);
    expect(seenPosts()).toEqual([]);
    await scrollTo(600);
    expect(seenPosts()).toEqual([]);
    await scrollTo(1200);
    expect(seenPosts().map((p) => p.body)).toEqual([
      { evidence: 3, seen: true, round: 2, handoff: 'todo:2' },
    ]);
  });
});

describe('Aprobar', () => {
  it('says the advice beside it, and what was not looked at before a second press', async () => {
    await open();
    expect(says()).toContain('El asistente');
    await press('Aprobar');
    expect(approve).not.toHaveBeenCalled();
    expect(says()).toContain('No revisaste');
    expect(button('¿Aprobar igual?')?.disabled).toBe(false);
    clock += 1000;
    await press('Aprobar');
    expect(approve).toHaveBeenCalledTimes(1);
  });

  it('is not passed by a double tap or a key held down', async () => {
    await open();
    await press('Aprobar');
    clock += 100;
    await press('Aprobar');
    clock += 1000;
    await press('Aprobar', 2);
    await act(async () => {
      button('Aprobar')?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', repeat: true }),
      );
    });
    await press('Aprobar', 0);
    expect(approve).not.toHaveBeenCalled();
    await act(async () => {
      button('Aprobar')?.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
    });
    await press('Aprobar', 0);
    expect(approve).toHaveBeenCalledTimes(1);
  });

  it('goes through the page’s move with the hand-off it was read on', async () => {
    const confirm = vi.fn();
    await open({
      decide: { approve: aprobar(confirm) },
    });
    await press('Aprobar');
    clock += 1000;
    await press('Aprobar');
    expect(confirm).toHaveBeenCalledWith('todo:2');
  });

  it('says a new round that arrived, and approves nothing until it is looked at', async () => {
    await open();
    newest = 3;
    await change({ files: later });
    expect(root().querySelector('.rvp-new')?.textContent).toContain('La ronda 3 está lista');
    await press('Aprobar');
    expect(approve).not.toHaveBeenCalled();
    expect(says()).toContain('mírala antes de aprobar');
    await press('Ver la ronda 3');
    expect(shownFiles()).toEqual(['6', '7', '8']);
  });

  it('says the notes that are still queued', async () => {
    await open({ offline: true });
    await leaveNote('El pie queda tapado');
    await change({ offline: false });
    await press('Aprobar');
    expect(says()).toContain('1 nota en cola');
  });
});

describe('a verdict that could not be sent', () => {
  const verdicts = () => seenPosts().filter((p) => p.body.verdict !== undefined);

  it('can be given with no connection, stays through a closed review and goes when it opens', async () => {
    await open({ offline: true, decide: undefined, judges: true });
    await press('Está bien');
    expect(seenPosts()).toEqual([]);
    page?.unmount();
    posted = [];
    await open();
    expect(verdicts().map((p) => p.body)).toEqual([
      { evidence: 3, seen: true, verdict: 'ok', round: 2, handoff: 'todo:2', knownAt: null },
    ]);
  });

  it('is tried again when the write failed with the computer there, and says so meanwhile', async () => {
    markAnswers = [500];
    await open();
    await press('Hay que cambiarlo');
    await goBack();
    expect(says()).toContain('lo intenta otra vez');
    await wait(3500);
    expect(verdicts()).toHaveLength(2);
    expect(says()).not.toContain('lo intenta otra vez');
  }, 15_000);

  it('is taken back and said when the computer refuses it', async () => {
    markAnswers = [400, 400];
    await open();
    await press('Hay que cambiarlo');
    await goBack();
    expect(button('Hay que cambiarlo')?.getAttribute('aria-pressed')).toBe('false');
    expect(says()).toContain('Otea no guardó lo que marcaste');
  });
});

describe('a later word of the desk', () => {
  const flaggedOnDesk = { seen: true, verdict: 'fix' as const, verdictAt: 'desk' };
  const flagPressed = () => button('Hay que cambiarlo')?.getAttribute('aria-pressed');
  const comeBack = async () => {
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await settle();
    await settle();
  };

  it('shows the desk’s «Hay que cambiarlo» given after this phone said OK', async () => {
    await open();
    await press('Está bien');
    // The next file takes the screen.
    await wait(500);
    marks[3] = flaggedOnDesk;
    await comeBack();
    await goTo(0);
    expect(flagPressed()).toBe('true');
  });

  it('approves nothing over a flag the phone had not seen when it was pressed', async () => {
    marks = { 3: seenMark, 4: seenMark, 5: seenMark };
    await open();
    await press('Está bien');
    marks[3] = flaggedOnDesk;
    clock += 1000;
    await press('Aprobar');
    expect(approve).not.toHaveBeenCalled();
    expect(says()).toContain('Míralo antes de aprobar');
  });

  it('sends what it knew with a verdict, and shows the desk’s when the computer keeps it', async () => {
    await open({ offline: true, decide: undefined, judges: true });
    await press('Está bien');
    await wait(500);
    marks[3] = flaggedOnDesk;
    markAnswers = [409];
    await change({ offline: false });
    const sent = seenPosts().find((p) => p.body.verdict === 'ok');
    expect(sent?.body.knownAt).toBeNull();
    await goTo(0);
    expect(flagPressed()).toBe('true');
    expect(says()).toContain('en el escritorio');
  });

  it('names its own last verdict when it changes its mind before the hand-in is read again', async () => {
    await open();
    await press('Hay que cambiarlo');
    await goBack();
    await press('Está bien');
    const verdicts = seenPosts().filter((p) => p.body.verdict !== undefined);
    expect(verdicts.map((p) => [p.body.verdict, p.body.knownAt])).toEqual([
      ['fix', null],
      ['ok', 'at-1'],
    ]);
  });
});

describe('notes on a phone', () => {
  it('keeps a note written with no connection in the phone’s queue, and says so', async () => {
    await open({ offline: true });
    expect(button('Aprobar')?.disabled).toBe(true);
    expect(button(/^Devolver/)?.disabled).toBe(true);
    await leaveNote('El pie queda tapado');
    expect([...kept.values()]).toMatchObject([
      {
        project: 'p1',
        review: { item: 'CAM-3', text: 'El pie queda tapado', anchor: { evidence: 3 } },
      },
    ]);
    expect(notePosts()).toEqual([]);
    expect(says()).toContain('1 nota en cola');
  });

  it('queues a note with the round and the hand-off it was written on', async () => {
    await open({ offline: true });
    await leaveNote('El pie queda tapado');
    expect([...kept.values()]).toMatchObject([
      { review: { on: { round: 2, handoff: 'todo:2', phase: 'review' } } },
    ]);
  });

  it('keeps a note that came too late, says why, and puts it in this round when asked', async () => {
    await open({ offline: true });
    await leaveNote('Falta la cola');
    newest = 3;
    notesAnswer = 'moved';
    await act(async () => void (await flushQueue()));
    await change({ offline: false });
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await settle();
    await press('Ver la ronda 3');
    await press(NOTES);
    expect(root().querySelector('.rvp-sheet')?.textContent).toContain(
      'no se envió: no se escribió sobre la entrega que hay ahora',
    );
    await press('Ponerla en esta ronda');
    expect(notePosts().at(-1)?.body).toMatchObject({
      text: 'Falta la cola',
      on: { round: 3, handoff: 'todo:3', phase: 'review' },
    });
    expect(kept.size).toBe(0);
  });

  it('sends nothing, not even a queued note, once the round on the screen moved', async () => {
    await open({ offline: true });
    await leaveNote('Falta la cola');
    await change({ offline: false });
    newest = 3;
    await press(/^Devolver/);
    expect(notePosts()).toEqual([]);
    expect(sendBacks()).toEqual([]);
    expect(kept.size).toBe(1);
  });

  it('keeps the two ways in their places with no computer, and neither can be pressed', async () => {
    await open({ offline: true, decide: undefined, judges: true });
    expect(button('Aprobar')?.disabled).toBe(true);
    expect(button('Devolver…')?.disabled).toBe(true);
  });

  it('sends the queued note before the send-back, which names the hand-off it read', async () => {
    await open({ offline: true });
    await leaveNote('Falta la cola');
    await change({ offline: false });
    expect(notePosts()).toEqual([]);
    await press(/^Devolver/);
    expect(notePosts()).toHaveLength(1);
    expect(kept.size).toBe(0);
    expect(sendBacks().map((p) => p.body)).toEqual([
      { round: 2, notes: [], verdicts: [], handoff: 'todo:2' },
    ]);
  });

  it('does not send back while the queued note cannot go', async () => {
    await open({ offline: true });
    await leaveNote('Falta la cola');
    notesAnswer = 'down';
    await change({ offline: false });
    await press(/^Devolver/);
    expect(sendBacks()).toEqual([]);
    expect(says()).toContain('sale cuando tu equipo responda');
  });

  it('does not approve while a queued note cannot go', async () => {
    await open({ offline: true });
    await leaveNote('Falta la cola');
    notesAnswer = 'down';
    await change({ offline: false });
    await press('Aprobar');
    clock += 1000;
    await press('Aprobar');
    expect(approve).not.toHaveBeenCalled();
    expect(says()).toContain('Aprueba cuando haya salido');
  });

  it('does not approve when what was typed has to wait in the queue', async () => {
    await open();
    await openBox();
    await typeInto(box(), 'A medio escribir');
    await goBack();
    notesAnswer = 'down';
    await press('Aprobar');
    clock += 1000;
    await press('Aprobar');
    expect(approve).not.toHaveBeenCalled();
    expect(says()).toContain('Aprueba cuando haya salido');
  });

  it('keeps what was typed where the page reads it with the review closed', async () => {
    await open();
    await openBox();
    await typeInto(box(), 'A medio escribir');
    page?.unmount();
    expect(unsentIn('p1', 'CAM-3')).toMatchObject({ drafts: 1, refused: 0 });
  });

  it('sends what a reload left typed: a note not saved, and one changed and not saved', async () => {
    // As the device keeps them: the item and the file by name, the rest read again.
    changeDrafts('p1', 'CAM-3', (all) => {
      const at = { evidence: { id: 3, filename: 'build.log' }, anchor: { t: 'item' } };
      const item = { key: 'build', title: 'build.log', round: 2 };
      all.set('new', { ...at, item, target: 'new', id: 'a', text: 'Falta la cola' } as never);
      const edit = { note: 7, text: 'vieja' };
      all.set('edit:7', { ...at, item, target: 'edit:7', id: 'b', text: 'nueva', edit } as never);
    });
    const onEdit = vi.fn(async () => true);
    const left = [
      { note: 7, text: 'vieja', anchor: { evidence: 3, filename: 'build.log' }, review: true },
    ] as unknown as ItemNote[];
    await open({ note: { left, pending: () => true, onEdit } });
    await press(/^Devolver/);

    expect(onEdit).toHaveBeenCalledExactlyOnceWith(7, 'nueva');
    // With the id it is kept under, so that the computer takes it once however often it arrives.
    expect(sendBacks()[0]?.body.notes).toMatchObject([
      { id: 'a', text: 'Falta la cola', anchor: { evidence: 3 } },
    ]);
    expect(unsentIn('p1', 'CAM-3')).toEqual({ drafts: 0, refused: 0, waiting: 0, verdicts: 0 });
  });

  it('lists a change to a note that has gone as words not sent, to send or discard', async () => {
    changeDrafts('p1', 'CAM-3', (all) => {
      const at = { evidence: { id: 3, filename: 'build.log' }, anchor: { t: 'item' } };
      const item = { key: 'build', title: 'build.log', round: 2 };
      const edit = { note: 7, text: 'vieja' };
      all.set('edit:7', { ...at, item, target: 'edit:7', id: 'b', text: 'nueva', edit } as never);
    });
    const left = [
      { note: 7, text: 'vieja', anchor: { evidence: 3, filename: 'build.log' }, review: true },
    ] as unknown as ItemNote[];
    await open({ note: { left, pending: () => false } });
    await press(NOTES);

    const row = [...root().querySelectorAll('.rvp-sheet li')].find((li) =>
      li.textContent?.includes('nueva'),
    );
    expect(row?.textContent).toContain('Descartar');
  });

  it('sends no second note for words the desk typed over one already left', async () => {
    // The desk's review keeps the change of a note with its drafts; the window then got narrow.
    changeDrafts('p1', 'CAM-3', (all) => {
      const item = { key: 'build', title: 'build.log', after: files[2], files: [], round: 2 };
      all.set('edit:7', {
        item,
        evidence: files[2],
        anchor: { t: 'item' },
        target: 'edit:7',
        id: 'x',
        text: 'corregida',
        edit: { note: 7, text: 'vieja' },
      } as never);
    });
    await open();
    await leaveNote('Falta la cola');
    await press(/^Devolver/);
    expect(sendBacks()[0]?.body.notes).toEqual([]);
  });

  it('says a draft was written on an earlier hand-in', async () => {
    await open();
    await openBox();
    await typeInto(box(), 'Sobre la primera');
    await goBack();
    await press(NOTES);
    expect(root().querySelector('.rvp-sheet')?.textContent).not.toContain('entrega anterior');
    page?.unmount();
    newest = 3;
    await open({ files: later });
    expect(says()).toContain('de una entrega anterior');
    await press(NOTES);
    const sheet = () => root().querySelector('.rvp-sheet');
    expect(sheet()?.textContent).toContain('sin enviar, de una entrega anterior');
    await act(async () => sheet()?.querySelector<HTMLButtonElement>('.rvp-entry')?.click());
    await settle();
    expect(root().querySelector('.rvp-note')?.textContent).toContain('entrega anterior');
  });

  it('keeps one id for a note through a send that failed, and a new one for other words', async () => {
    notesAnswer = 'refused';
    await open();
    await leaveNote('Falta la cola');
    await press('Guardar nota');
    notesAnswer = 'ok';
    await press('Guardar nota');
    const keys = notePosts().map((p) => p.key);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    notesAnswer = 'refused';
    await leaveNote('Otra cosa');
    await typeInto(box(), 'Otra cosa, corregida');
    notesAnswer = 'ok';
    await press('Guardar nota');
    const after = notePosts().map((p) => p.key);
    expect(after[3]).not.toBe(after[0]);
    expect(after[4]).not.toBe(after[3]);
  });

  it('holds only this project’s queue of this item', async () => {
    const queued = (id: string, project: string, item: string): QueuedCapture => ({
      id,
      at: 1,
      project,
      board: '',
      type: '',
      fields: {},
      review: { item, text: 'vieja' },
    });
    kept.set('a', queued('a', 'other', 'CAM-3'));
    kept.set('b', queued('b', 'p1', 'CAM-4'));
    await discard('');
    await open();
    expect(says()).not.toContain('en cola');
    await press(/^Devolver/);
    expect(sendBacks()).toEqual([]);
    expect(says()).toContain('Deja una nota');
  });

  it('asks before approving over a note the computer refused, which did not go', async () => {
    marks = { 3: seenMark, 4: seenMark, 5: seenMark };
    kept.set('old', {
      id: 'old',
      at: 1,
      project: 'p1',
      board: '',
      type: '',
      fields: {},
      review: { item: 'CAM-3', text: 'vieja' },
      refused: 'the item is closed',
    });
    await discard('');
    await open();
    await press('Aprobar');
    expect(approve).not.toHaveBeenCalled();
    clock += 1000;
    await press('Aprobar');
    expect(approve).toHaveBeenCalledTimes(1);
  });

  it('says on the card when a queued note was refused, without opening the notes', async () => {
    kept.set('old', {
      id: 'old',
      at: 1,
      project: 'p1',
      board: '',
      type: '',
      fields: {},
      review: { item: 'CAM-3', text: 'vieja' },
      refused: 'the item is closed',
    });
    await discard('');
    await open();
    expect(says()).toContain('1 nota no se envió');
  });

  it('says it when no note can be left from here, instead of doing nothing', async () => {
    await open({ canNote: false });
    await press(NOTES);
    expect(inSheet('Anotar el archivo')).toBeUndefined();
    await press('Cerrar');
    await press('Hay que cambiarlo');
    expect(box()).toBeNull();
    expect(says()).toContain('Desde aquí no se pueden dejar notas');
  });

  it('sends a note at once with the computer there, and sends back with it', async () => {
    await open();
    await leaveNote('Falta la cola');
    expect(notePosts()).toHaveLength(1);
    await press(/^Devolver/);
    expect(sendBacks()).toHaveLength(1);
  });

  it('sends a note for what was marked and left without words, and what was typed', async () => {
    await open();
    await press('Hay que cambiarlo');
    await goBack();
    await press(/^Devolver/);
    expect(sendBacks()[0]?.body.notes).toMatchObject([
      { text: 'Hay que cambiarlo.', anchor: { evidence: 3 } },
    ]);
  });

  it('asks which way back where there are several, and sends the one picked', async () => {
    const targets = [
      { to: 'design.doing', label: 'A Diseño' },
      { to: 'todo.doing', label: 'A Hacer' },
    ];
    await open({
      decide: { back: { label: 'Devolver…', targets, onClick: back } },
    });
    await leaveNote('Falta la cola');
    await press(/^Devolver/);
    expect(sendBacks()).toEqual([]);
    await press('A Hacer');
    expect(sendBacks()[0]?.body.to).toBe('todo.doing');
  });

  it('counts the notes already on the item where there are several ways back', async () => {
    const left = [
      {
        note: 7,
        text: 'Falta la cola',
        anchor: { evidence: 3, filename: 'build.log' },
        review: true,
      },
    ] as unknown as ItemNote[];
    marks = { 3: seenMark, 4: seenMark, 5: seenMark };
    const targets = [
      { to: 'design.doing', label: 'A Diseño' },
      { to: 'todo.doing', label: 'A Hacer' },
    ];
    await open({
      note: { left, pending: () => true },
      decide: {
        approve: aprobar(approve),
        back: { label: 'Devolver…', targets, onClick: back },
      },
    });
    await press('Aprobar');
    expect(approve).not.toHaveBeenCalled();
    expect(says()).toContain('Dejaste 1 nota');
    // Sending it back asks which way, with the note counted.
    await press(/^Devolver \(1\)$/);
    expect(back).not.toHaveBeenCalled();
    await press('A Hacer');
    expect(sendBacks()[0]?.body.to).toBe('todo.doing');
  });

  it('leaves no copy of a note written here once it is changed or taken back', async () => {
    const read = (text?: string) => ({
      left: (text
        ? [{ note: 7, text, anchor: { evidence: 3, filename: 'build.log' }, review: true }]
        : []) as unknown as ItemNote[],
      pending: () => true,
    });
    await open({ note: read() });
    await press('Hay que cambiarlo');
    await typeInto(box(), 'Falta la cola');
    await press('Guardar nota');
    // The page reads it, then its change, then nothing: it was taken back.
    await change({ note: read('Falta la cola') });
    await change({ note: read('Falta el pie') });
    await press(NOTES);
    const sheet = () => root().querySelector('.rvp-sheet')?.textContent;
    expect(sheet()).toContain('Falta el pie');
    expect(sheet()).not.toContain('Falta la cola');
    await goBack();
    await change({ note: read() });
    await press(/^Devolver/);
    expect(sendBacks()[0]?.body.notes).toMatchObject([{ text: 'Hay que cambiarlo.' }]);
  });

  it('shows the notes the person already left, the desk’s too', async () => {
    const left = [
      {
        note: 7,
        text: 'Lo dejé en el escritorio',
        anchor: { evidence: 3, filename: 'build.log' },
        review: true,
      },
    ] as unknown as ItemNote[];
    await open({ note: { left, pending: () => true } });
    await press(NOTES);
    expect(root().querySelector('.rvp-sheet')?.textContent).toContain('Lo dejé en el escritorio');
  });
});

describe('a question typed and not sent', () => {
  it('is no note: not sent back, named beside the buttons, and kept', async () => {
    changeDrafts('p1', 'CAM-3', (all) => {
      const question = { evidence: files[2], anchor: { t: 'item' }, ask: true, text: '¿Por qué?' };
      all.set('ask:build.log', {
        ...question,
        item: {},
        target: 'ask:build.log',
        id: 'q',
      } as never);
    });
    await open();
    expect(button(/^Devolver/)?.textContent).toBe('Devolver…');
    expect(says()).toContain('1 pregunta sin enviar.');

    await openBox();
    await typeInto(box(), 'Falta el final');
    await goBack();
    await press('Devolver (1)');
    expect(sendBacks()[0]?.body).toMatchObject({ notes: [{ text: 'Falta el final' }] });
    expect(JSON.stringify(sendBacks()[0]?.body)).not.toContain('¿Por qué?');
    // Kept, and told apart from a note not saved.
    const kept = { drafts: 0, refused: 0, waiting: 0, verdicts: 0, questions: 1 };
    expect(unsentIn('p1', 'CAM-3')).toEqual(kept);
  });
});

describe('the phone’s Back', () => {
  it('closes the note box first and keeps what was typed', async () => {
    const onClose = vi.fn();
    await open({ onClose });
    await openBox();
    await typeInto(box(), 'A medio escribir');
    await goBack();
    expect(box()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(says()).toContain('1 nota sin enviar.');
    await openBox();
    expect(box()?.value).toBe('A medio escribir');
    await goBack();
    await goBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes a sheet first, and the focus goes back to where it was', async () => {
    const onClose = vi.fn();
    await open({ onClose });
    const opener = button(NOTES) as HTMLButtonElement;
    opener.focus();
    await press(NOTES);
    expect(document.activeElement?.closest('.rvp-sheet')).not.toBeNull();
    await goBack();
    expect(root().querySelector('.rvp-sheet')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('dictating a note of the phone review', () => {
  let fake: ReturnType<typeof fakeDictation>;
  beforeEach(() => {
    securePage(vi, true);
    fake = fakeDictation();
    installDictation(fake.deps);
  });
  afterEach(() => {
    page?.unmount();
    page = undefined;
    installDictation(null);
  });

  const mic = () => root().querySelector<HTMLButtonElement>('.rvp-note .vc-mic');

  it('writes the words in the box, and Save while it listens waits for them', async () => {
    await open();
    await openBox();
    await act(async () => mic()?.click());
    for (let i = 0; i < 400 && !root().querySelector('.vc-strip[data-kind="listening"]'); i++)
      await settle();
    await act(async () => fake.speak());
    await settle();
    expect(notePosts()).toEqual([]);

    await press('Guardar nota');
    for (let i = 0; i < 400 && !notePosts().length; i++) await settle();

    expect(notePosts().map((p) => p.body.text)).toEqual(['mundo entero.']);
    expect(fake.micOpen()).toBe(false);
  });
});

// Opened on a file far down (from a note), the card is kept at the top while what stands above it
// draws. That ends with anything the person does: it used to end only by touching the column, so
// after closing the view over it every late picture or video sent them back down.
describe('a review opened on a file far down the column', () => {
  let grown: (() => void)[] = [];
  const grow = async () => {
    await act(async () => {
      for (const resized of grown) resized();
    });
  };
  beforeEach(() => {
    grown = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        resized: () => void;
        constructor(resized: () => void) {
          this.resized = resized;
        }
        observe() {
          grown.push(this.resized);
        }
        disconnect() {
          grown = grown.filter((each) => each !== this.resized);
        }
      },
    );
  });
  const onTheFile = async () => {
    await open({ at: 4 });
    await wait(50);
    expect(scrolled).toBeGreaterThan(0);
    // Untouched, it stays on the file as the cards above grow.
    const there = scrolled;
    scrolled = 0;
    await grow();
    expect(scrolled).toBe(there);
  };

  // A note asks for its card twice at once (its place, then the card asked for): the first ask was
  // left watching for good, with nothing able to let go of it.
  it('leaves nothing watching when it is asked for twice at once', async () => {
    await onTheFile();
    await act(async () => {
      const all = [...document.querySelectorAll<HTMLButtonElement>('.rvp-top button')];
      const previous = all[all.indexOf(document.querySelector('.rvp-pill') as never) - 1];
      previous?.click();
      previous?.click();
    });
    await wait(50);
    document.querySelector('.rvp-top')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    scrolled = 0;
    await grow();
    expect(scrolled).toBe(0);
  });

  it('lets go of it at a tap outside the column', async () => {
    await onTheFile();
    document.querySelector('.rvp-top')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    scrolled = 0;
    await grow();
    expect(scrolled).toBe(0);
  });

  it('lets go of it when Back closes what lies over the column', async () => {
    await onTheFile();
    await act(async () => document.querySelector<HTMLElement>('.rvp-pill')?.click());
    await settle();
    await goBack();
    scrolled = 0;
    await grow();
    expect(scrolled).toBe(0);
  });
});
