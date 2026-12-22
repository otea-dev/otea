// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creatures } from '../../../../src/core/board/testing.ts';
import { moveItem } from '../../api.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer, typeInto } from '../../test-dom.tsx';
import type { CollectionView, Evidence, ItemEvent, ItemView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import type { MergeOnly } from './merge-only.ts';

// A report from the field (Flor, 0.19): she left a comment on an image in the reader, pressed
// Devolver and the item stayed where it was; the reader's Devolver took her back to the item's page to
// press Devolver again, and its box did not say whether to add notes or only press the button. An act
// of the person's is done, or said not done where they are: Devolver does what it says from wherever
// it is pressed. Pressed through the real ItemSheet; what is asserted is what was made and what stands
// on the screen, never the whole sentences.

const seen = vi.hoisted(() => ({
  board: null as StudioBoard | null,
  merge: null as MergeOnly | null,
}));
vi.mock('./merge-only.ts', async (actual) => ({
  ...(await actual<typeof import('./merge-only.ts')>()),
  useMergeOnly: () => seen.merge,
}));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

const def = creatures();
const criaturas = {
  name: 'Criaturas',
  prefix: 'CRI',
  types: [
    {
      name: 'item',
      label: 'Criatura',
      initial: 'sconcept',
      states: [],
      fields: [{ name: 'title', module: 'text', required: 'create' }],
      layout: {
        header: [],
        evidence: [],
        body: [{ module: 'images', id: 'eart', label: 'Arte conceptual' }],
        side: [],
        row: [],
        phone: [],
        intake: [],
      },
    },
  ],
} as unknown as CollectionView;

const you = { kind: 'human', name: 'fede' } as const;
const quill = { kind: 'agent', name: 'quill' } as const;
const at = (minutes: number) => new Date(Date.UTC(2026, 10, 17, 9, minutes)).toISOString();
const ev = (id: number, type: string, actor: ItemEvent['actor'], data: object, m: number) =>
  ({ id, type, actor, at: at(m), data }) as ItemEvent;

const picture: Evidence = {
  id: 1,
  itemId: 'CRI-1',
  role: 'single',
  module: 'eart',
  kind: 'image',
  filename: 'a.png',
  contentType: 'image/png',
  size: 12,
  sha256: 'sha-1',
  caption: null,
  createdAt: at(10),
  actor: quill,
  channel: 'cli',
};

// A comment of the person's review of round 1, still open: it goes with a send-back.
const comment = (n: number) =>
  ev(
    10 + n,
    'note_left',
    you,
    {
      note: n,
      text: `cambia esto ${n}`,
      step: 'sconcept',
      stepName: 'Concepto',
      round: 1,
      review: { for: { step: 'sconcept', round: 1 } },
      anchor: { evidence: 1, filename: 'a.png', x: 10, y: 10 },
    },
    13 + n,
  );

const review = (comments: number): ItemView =>
  ({
    id: 'CRI-1',
    collection: 'Criaturas',
    type: 'item',
    title: 'Tortuga',
    fields: { title: 'Tortuga' },
    presetVersion: 1,
    state: 'sconcept__review',
    turn: 'human',
    createdAt: at(0),
    updatedAt: at(12),
    createdBy: you,
    lease: null,
    events: [
      ev(1, 'created', you, { state: 'sconcept' }, 0),
      ev(2, 'claimed', quill, { holder: 'quill' }, 5),
      ev(3, 'transitioned', quill, { from: 'sconcept', to: 'sconcept__review', note: 'Listo' }, 12),
      ...Array.from({ length: comments }, (_, i) => comment(i + 1)),
    ],
    transitions: [
      { to: 'sanimate', by: 'human', reasonRequired: false, turn: 'agent' },
      { to: 'sconcept', by: 'human', reasonRequired: true, turn: 'agent' },
    ],
    relayable: [],
    missing: [],
    evidence: [picture],
    relations: [],
  }) as unknown as ItemView;

let page: Mounted | undefined;
let sentBack: unknown[];
let made: { to: string; reason: string }[];
let left: string[];
let refuseWith: Error | null;

beforeEach(() => {
  setLanguage('es');
  made = [];
  sentBack = [];
  left = [];
  refuseWith = null;
  stubServer();
  seen.board = { id: 'b-cri', version: 1, changed: false, live: def };
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
});
afterEach(() => {
  vi.useRealTimers();
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const app = (phone: boolean): App =>
  testApp({
    collections: [criaturas],
    phone,
    route: { view: 'toca', item: 'CRI-1' },
    move: async (_id, to, reason = '') => {
      if (refuseWith) throw refuseWith;
      made.push({ to, reason });
    },
    note: async (_id, text) => {
      left.push(text);
    },
    sendBack: async (_id, body) => {
      if (refuseWith) throw refuseWith;
      sentBack.push(body);
    },
  });

function open(item: ItemView, phone = false, move?: App['move']) {
  page = mount(
    <AppTestProvider value={{ ...app(phone), ...(move ? { move } : {}) }}>
      <ItemSheet
        item={item}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>,
  );
  return page.root;
}

const named = (root: ParentNode, text: RegExp, within = 'button') =>
  [...root.querySelectorAll<HTMLElement>(within)].find((b) => text.test(b.textContent ?? ''));
const dialog = () => document.querySelector('.rd-dialog');
const frames = async (n = 40) => {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    await settle();
  }
};
async function openReader(root: HTMLElement) {
  await press(named(root, /leer uno a uno|revisar la entrega/i));
  expect(dialog()).not.toBeNull();
  return dialog() as HTMLElement;
}
// The desk's review: «Devolver (N)» lists what goes and «Enviar devolución» sends it as one
// request (the notes and the move, or nothing).
const readerBack = (reader: HTMLElement) =>
  reader.querySelector<HTMLButtonElement>('.rv-sendback') ?? undefined;
const sendIt = (reader: HTMLElement) =>
  reader.querySelector<HTMLButtonElement>('.rv-send') ?? undefined;
const hand = {
  item: 'CRI-1',
  round: 1,
  rounds: [1],
  items: [
    {
      evidence: 1,
      filename: 'a.png',
      kind: 'image',
      module: 'eart',
      role: 'single',
      sha256: 'sha-1',
      size: 12,
      change: 'new',
      changed: true,
      how: 'none',
      delta: { bytes: 0 },
      mark: { seen: false, seenAt: null, verdict: null },
      facts: {},
    },
  ],
};

describe('Devolver inside the reader', () => {
  beforeEach(() => {
    stubServer((path) => (path.endsWith('/hand-in') ? hand : undefined));
  });

  it('says beside Aprobar that the round only merges main in, as the page does', async () => {
    seen.merge = {
      branch: 'main',
      since: 'abcdef1234',
      tip: '1234567abc',
      joined: 'c7d8e9f',
      files: [],
      diff: '',
    };
    const root = open(review(0));
    const reader = await openReader(root);
    expect(reader.querySelector('.rv-say')?.textContent).toContain('abcdef1');
    seen.merge = null;
  });

  it('marks no file as opened before it is drawn, whatever the review opens on', async () => {
    // A picture of its own: one already decoded for another test is kept and would be drawn.
    const late = { ...picture, id: 77, filename: 'late.png', sha256: 'sha-77' };
    const sent = stubServer((path) =>
      path.endsWith('/hand-in')
        ? { ...hand, items: [{ ...hand.items[0], evidence: 77, sha256: 'sha-77' }] }
        : undefined,
    );
    // The picture never arrives, so nothing of it is seen.
    const never = vi
      .spyOn(HTMLImageElement.prototype, 'decode')
      .mockImplementation(() => new Promise<void>(() => undefined));
    const root = open({ ...review(0), evidence: [late] });
    await openReader(root);
    await frames(40);
    expect(sent.filter((s) => s.url.endsWith('/opened'))).toEqual([]);
    never.mockRestore();
  });

  it('sends the item back with the comments already left, without asking again', async () => {
    const root = open(review(1));
    const reader = await openReader(root);
    // It says what it does: the comment goes with it.
    expect(readerBack(reader)?.textContent).toBe('Devolver (1)');

    await press(readerBack(reader));
    expect(reader.querySelector('.rv-panel')?.textContent).toContain('cambia esto 1');
    await press(sendIt(reader));
    await frames();
    expect(sentBack).toMatchObject([{ round: 1, notes: [] }]);
    // The reader goes, and no box of notes was opened on the page behind it to press Devolver again.
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(root.querySelector('.notes textarea')).toBeNull();
  });

  it('with nothing to send says so in the reader, which stays open, and makes no move', async () => {
    const root = open(review(0));
    const reader = await openReader(root);
    await press(readerBack(reader));
    await frames(10);
    expect(sendIt(reader)?.disabled).toBe(true);
    expect(dialog()).not.toBeNull();
    expect(dialog()?.querySelector('[role="alert"]')).not.toBeNull();
    expect(sentBack).toEqual([]);
    expect(made).toEqual([]);
  });

  it('takes the words typed in its box along, as a comment, and sends', async () => {
    const root = open(review(0));
    const reader = await openReader(root);
    // «Hay que cambiarlo» opens the box of a note on the file.
    await press(named(reader, /^Hay que cambiarlo/));
    await typeInto(reader.querySelector('.rv-composer textarea'), 'falta el título');
    // The words count: the button says one comment goes with it.
    expect(readerBack(reader)?.textContent).toBe('Devolver (1)');
    await press(readerBack(reader));
    await press(sendIt(reader));
    await frames();
    expect(sentBack).toMatchObject([{ notes: [{ text: 'falta el título' }] }]);
  });

  it('on your own step takes the words written in it, to the step it goes back to', async () => {
    const root = open({
      ...review(0),
      state: 'spolish',
      transitions: [{ to: 'sanimate', by: 'human', reasonRequired: true, turn: 'agent' }],
    } as ItemView);
    const reader = await openReader(root);
    await press(named(reader, /^Hay que cambiarlo/));
    await typeInto(reader.querySelector('.rv-composer textarea'), 'el bucle salta');
    await press(named(reader.querySelector('.rv-composer') as HTMLElement, /^Guardar/));
    // Kept, though no round of review is open to keep a comment in.
    expect(readerBack(reader)?.textContent).toBe('Devolver (1)');
    await press(readerBack(reader));
    await press(sendIt(reader));
    await frames();
    expect(sentBack).toMatchObject([{ to: 'sanimate', notes: [{ text: 'el bucle salta' }] }]);
    expect(left).toEqual([]);
  });

  it('says it where the person is when Otea refuses, and the reader stays', async () => {
    refuseWith = new Error('El ítem cambió: vuelve a abrirlo.');
    const root = open(review(1));
    const reader = await openReader(root);
    await press(readerBack(reader));
    await press(sendIt(reader));
    await frames(10);
    expect(sentBack).toEqual([]);
    expect(dialog()).not.toBeNull();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent?.trim()).toBeTruthy();
  });
});

describe('Devolver on the item page', () => {
  const back = (root: ParentNode) => named(root, /^Devolver…$/);
  const send = (root: ParentNode) => named(root.querySelector('.notes') ?? root, /^Devolver/);

  it('says how many comments go with it, that more words are optional, and the button says Devolver', async () => {
    const root = open(review(2));
    await press(back(root));
    const box = root.querySelector('.notes') as HTMLElement;
    expect(box.textContent).toMatch(/2 comentarios/);
    expect(box.textContent).toMatch(/opcional/i);
    expect(send(root)?.textContent).toMatch(/Devolver con 2 comentarios/);
    expect(named(box, /^Enviar$/)).toBeUndefined();

    await press(send(root));
    await frames(5);
    expect(made).toEqual([{ to: 'sconcept', reason: '' }]);
  });

  it('with no comments asks for the words, and Devolver waits for them', async () => {
    const root = open(review(0));
    await press(back(root));
    const box = root.querySelector('.notes') as HTMLElement;
    expect((send(root) as HTMLButtonElement).disabled).toBe(true);
    expect(box.textContent).toMatch(/qué hay que cambiar/i);
    await typeInto(box.querySelector('textarea'), 'cambia el título');
    await press(send(root));
    await frames(5);
    expect(made).toEqual([{ to: 'sconcept', reason: 'cambia el título' }]);
  });

  it('a second press of Devolver… does not take the open box away', async () => {
    const root = open(review(1));
    await press(back(root));
    await frames(5);
    await press(back(root));
    await frames(15);
    expect(root.querySelector('.notes textarea')).not.toBeNull();
    expect(send(root)).toBeDefined();
  });
});

// The server refuses a move made of an older hand-in only if the move says which one it saw.
describe('the page’s own Aprobar and Devolver', () => {
  const real = async (id: string, to: string, reason = '') => moveItem(id, to, reason);
  const seen = { ...review(0), evidence: [], handIn: 'sconcept:3' } as ItemView;
  const movesOf = (sent: { url: string; body: unknown }[]) =>
    sent.filter((s) => s.url.endsWith('/move')).map((s) => s.body);

  for (const phone of [false, true]) {
    it(`say which hand-in the page shows, on the ${phone ? 'phone' : 'desk'}`, async () => {
      const sent = stubServer();
      const root = open(seen, phone, real);
      const approve = () =>
        [...root.querySelectorAll<HTMLButtonElement>('button.primary')].find((b) =>
          /aprobar/i.test(b.textContent ?? ''),
        );
      // It asks first (a required part is missing): the second press, a moment later, approves.
      await press(approve());
      await act(() => new Promise<void>((done) => setTimeout(done, 500)));
      await press(approve());
      await frames(5);
      expect(movesOf(sent)).toEqual([{ handoff: 'sconcept:3', to: 'sanimate' }]);
    });
  }

  it('say nothing of a page that was left', async () => {
    const sent = stubServer();
    open(seen, false, real);
    page?.unmount();
    page = undefined;
    await real('CRI-1', 'sanimate');
    expect(movesOf(sent)).toEqual([{ to: 'sanimate' }]);
  });
});

describe('Devolver on the phone', () => {
  const dock = (root: ParentNode) => named(root.querySelector('.p-dock') ?? root, /^Devolver…?$/);

  // What the server reads of the hand-in the phone's review opens on.
  const serveHandIn = () =>
    stubServer((path) =>
      path.endsWith('/hand-in')
        ? {
            item: 'CRI-1',
            round: 1,
            handoff: 'sconcept:3',
            rounds: [1],
            items: [
              {
                evidence: 1,
                filename: picture.filename,
                kind: picture.kind,
                module: picture.module,
                role: 'single',
                sha256: picture.sha256,
                size: picture.size,
                change: 'new',
                changed: true,
                how: 'none',
                delta: { bytes: 0 },
                mark: { seen: false, seenAt: null, verdict: null },
                facts: {},
              },
            ],
          }
        : undefined,
    );
  const inReview = () =>
    named(document.querySelector('.rvp') as HTMLElement, /^Devolver/) as HTMLElement;

  it('from the reader sends the item back with the comments left, in one step', async () => {
    serveHandIn();
    const root = open(review(1), true);
    await press(root.querySelector('.p-shot'));
    expect(inReview().textContent).toMatch(/1/);
    await press(inReview());
    await frames(10);
    expect(sentBack).toEqual([{ round: 1, notes: [], verdicts: [], handoff: 'sconcept:3' }]);
    // No sheet of notes opened after it, to press Devolver again.
    expect(root.querySelector('.p-sb-area')).toBeNull();
  });

  it('from the reader with nothing to send says so there, and the reader stays', async () => {
    serveHandIn();
    const root = open(review(0), true);
    await press(root.querySelector('.p-shot'));
    await press(inReview());
    await frames(10);
    expect(made).toEqual([]);
    expect(sentBack).toEqual([]);
    expect(document.querySelector('.rvp-says [data-warn]')?.textContent?.trim()).toBeTruthy();
  });

  it('its sheet says how many comments go with it and the button says Devolver con ellos', async () => {
    const root = open(review(2), true);
    await press(dock(root));
    await frames(5);
    const sheet = document.querySelector('.p-sb') as HTMLElement;
    expect(sheet.textContent).toMatch(/2 comentarios/);
    expect(named(sheet, /^Enviar$/)).toBeUndefined();
    await press(named(sheet, /^Devolver con 2 comentarios$/));
    await frames(5);
    expect(made).toEqual([{ to: 'sconcept', reason: '' }]);
  });
});
