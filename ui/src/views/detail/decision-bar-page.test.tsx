// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creatures } from '../../../../src/core/board/testing.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { moveAfterMs } from '../../components/review/motion.ts';
import { changeDrafts, forgetDraftsForTests } from '../../components/review/unsent.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer, typeInto } from '../../test-dom.tsx';
import type { CollectionView, Evidence, ItemEvent, ItemView, RelatedItem } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ARM_GUARD_MS } from './caution.ts';
import { ItemSheet } from './ItemSheet.tsx';

// The decision bar (SPEC M3, variant B): a band at the foot of the item's pane, always in sight, with
// Aprobar and Devolver, «N de M sin ver» and a count that opens the notices. Aprobar is never off for
// what was not seen: the first press says why beside the button, the second approves. A real block
// (a link that holds the item) turns it off and says why. Pressed through the real ItemSheet.

const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

const def = creatures();
const concept = def.steps[0];
if (!concept) throw new Error('no step');
concept.hand = [
  { ref: 'eart', req: 'no', fresh: false },
  { ref: 'eswamp', req: 'no', fresh: false },
];
concept.groups = [];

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
        body: [
          { module: 'images', id: 'eart', label: 'Arte conceptual' },
          { module: 'images', id: 'eswamp', label: 'Barro' },
        ],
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
const file = (id: number, module: string, filename: string): Evidence => ({
  id,
  itemId: 'CRI-1',
  role: 'single',
  module,
  kind: 'image',
  filename,
  contentType: 'image/png',
  size: 12,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: at(10),
  actor: quill,
  channel: 'cli',
});

const two = [file(1, 'eart', 'a.png'), file(2, 'eswamp', 'b.png')];
// The server's reading of the round: the desk's review approves only what it can tell it shows.
const serveHandIn = (files: Evidence[], progress?: Record<string, number>) =>
  stubServer((path) =>
    path.endsWith('/hand-in')
      ? {
          ...(progress ? { progress } : {}),
          item: 'CRI-1',
          round: 1,
          handoff: 'sconcept:3',
          rounds: [1],
          items: files.map((f) => ({
            evidence: f.id,
            filename: f.filename,
            kind: f.kind,
            module: f.module,
            role: 'single',
            sha256: f.sha256,
            size: f.size,
            change: 'new',
            changed: true,
            how: 'none',
            delta: { bytes: 0 },
            mark: { seen: false, seenAt: null, verdict: null },
            facts: {},
          })),
        }
      : undefined,
  );

const review = (evidence: Evidence[], relations: RelatedItem[] = []): ItemView =>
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
    ],
    transitions: [
      { to: 'sanimate', by: 'human', reasonRequired: false, turn: 'agent' },
      { to: 'sconcept', by: 'human', reasonRequired: true, turn: 'agent' },
    ],
    relayable: [],
    missing: [],
    evidence,
    relations,
  }) as unknown as ItemView;

let page: Mounted | undefined;
// Every move asked of the server, and whether it refuses the next one.
let made: string[];
let noted: string[];
let refuse: boolean;
let now: number;
let swap: (item: ItemView) => void = () => undefined;

beforeEach(() => {
  setLanguage('es');
  made = [];
  noted = [];
  refuse = false;
  // Only the clock is faked: a second press is judged by how long after the question it came.
  vi.useFakeTimers({ toFake: ['Date'] });
  now = Date.UTC(2026, 11, 21, 12);
  vi.setSystemTime(now);
  stubServer();
  seen.board = { id: 'b-cri', version: 1, changed: false, live: def };
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setLanguage('en');
});

const later = (ms: number) => {
  now += ms;
  vi.setSystemTime(now);
};

const app = (phone: boolean): App =>
  testApp({
    collections: [criaturas],
    phone,
    route: { view: 'toca', item: 'CRI-1' },
    note: async (_id, text) => {
      noted.push(text);
    },
    move: async (_id, to) => {
      made.push(to);
      if (refuse) throw new Error('refused');
    },
  });

function Page({ first, phone }: { first: ItemView; phone: boolean }) {
  const [item, set] = useState(first);
  swap = set;
  return (
    <AppTestProvider value={app(phone)}>
      <ItemSheet
        item={item}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>
  );
}

function open(item: ItemView, phone = false) {
  page = mount(<Page first={item} phone={phone} />);
  return page.root;
}

// A click as a mouse or a finger makes it: the second of a double-click says `detail: 2`.
async function click(el: Element | null | undefined, detail = 1) {
  if (!(el instanceof HTMLElement)) throw new Error('nothing to press');
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
  });
  await settle();
}
// Enter held down: the key repeats, and each repeat clicks the button.
async function hold(el: Element | null | undefined) {
  if (!(el instanceof HTMLElement)) throw new Error('nothing to press');
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  });
  await settle();
}

async function frames() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    await settle();
  }
}

// A review closes with a movement before the page's button is pressed, and on a loaded runner the
// frames above end before it: the move and the note it keeps are what is waited for. The deadline
// only says they never came; it is read from a clock these tests do not fake, and ends before the
// test's own limit.
async function until(ready: () => boolean) {
  const deadline = performance.now() + 4_000;
  while (!ready() && performance.now() < deadline) await frames();
}
// The waits here are real ones, and a loaded runner makes each of them long.
vi.setConfig({ testTimeout: 30_000 });
// Past the movement a closing review makes before the page's button is pressed: its timer is set
// later than the movement's and runs longer, so the movement's has run when it does.
async function pastClosing() {
  await act(async () => {
    await new Promise((done) => setTimeout(done, moveAfterMs('approve') * 3));
  });
  await frames();
}

// The band at the pane's foot (Acts draws it into the sheet's dock).
const bar = (root: ParentNode) => root.querySelector<HTMLElement>('.d-decide .iv2-bar');
const approveIn = (root: ParentNode) =>
  bar(root)?.querySelector<HTMLButtonElement>('.iv2-approve') ?? null;
const statusIn = (root: ParentNode) => bar(root)?.querySelector('.iv2-b-text')?.textContent;
const sayingIn = (root: ParentNode) => bar(root)?.querySelector('[aria-live]')?.textContent ?? '';

describe('the decision bar on the item page', () => {
  it('stands at the pane’s foot with Devolver at the left of Aprobar, and says how many files are unseen', () => {
    const root = open(review(two));
    expect(bar(root)).not.toBeNull();
    const buttons = [...(bar(root)?.querySelectorAll('.iv2-bar-btns button') ?? [])];
    expect(buttons.map((b) => b.textContent)).toEqual(['Devolver…', 'Aprobar']);
    expect(approveIn(root)?.disabled).toBe(false);
    expect(statusIn(root)).toBe('2 de 2 sin ver');
  });

  it('says what was not seen once, on the desk and the phone', async () => {
    for (const phone of [false, true]) {
      open(review(two), phone);
      await frames();
      // What a person reads of the page: nothing hidden from sight.
      const copy = document.body.cloneNode(true) as HTMLElement;
      for (const el of copy.querySelectorAll('.visually-hidden, [hidden], [aria-hidden="true"]'))
        el.remove();
      expect(copy.textContent?.match(/sin ver|sin leer|no revisaste/gi)).toHaveLength(1);
      page?.unmount();
    }
  });

  it('does not say all was seen over a file too large to show, and asks nothing', async () => {
    for (const phone of [false, true]) {
      made = [];
      serveHandIn(two, { total: 2, seen: 2, unseen: 0, same: 0, ok: 0, fix: 0, unshown: 1 });
      open(review(two), phone);
      await frames();
      const said = document.querySelector('.iv2-b-text')?.textContent;
      expect(said).toBe('1 archivo demasiado grande, sin mostrar');
      expect(document.body.textContent).not.toContain('Todo visto');
      await click(document.querySelector('[data-move="sanimate"]'));
      await frames();
      expect(made).toEqual(['sanimate']);
      page?.unmount();
    }
  });

  it('asks before approving a delivery with a file marked to change, on the desk and the phone', async () => {
    for (const phone of [false, true]) {
      made = [];
      serveHandIn(two, { total: 2, seen: 2, unseen: 0, same: 0, ok: 0, fix: 1 });
      open(review(two), phone);
      await settle();
      const approve = () => document.querySelector<HTMLButtonElement>('[data-move="sanimate"]');
      await click(approve());
      await frames();
      expect(made).toEqual([]);
      expect(document.body.textContent).toContain('1 marcado para cambiar');
      later(ARM_GUARD_MS + 50);
      await click(approve());
      await frames();
      expect(made).toEqual(['sanimate']);
      page?.unmount();
    }
  });

  it('asks before approving over words a closed review holds and no send took', async () => {
    for (const phone of [false, true]) {
      made = [];
      forgetDraftsForTests();
      serveHandIn(two, { total: 2, seen: 2, unseen: 0, same: 0, ok: 0, fix: 0 });
      changeDrafts(app(phone).project?.id, 'CRI-1', (drafts) =>
        drafts.set('1:x', { text: 'Sube el título' }),
      );
      open(review(two), phone);
      await settle();
      const approve = () => document.querySelector<HTMLButtonElement>('[data-move="sanimate"]');
      await click(approve());
      await frames();
      expect(made).toEqual([]);
      expect(document.body.textContent).toContain('1 nota sin guardar');
      later(ARM_GUARD_MS + 50);
      await click(approve());
      await frames();
      expect(made).toEqual(['sanimate']);
      page?.unmount();
    }
    forgetDraftsForTests();
  });

  it('names a question typed and not sent before approving, as a question', async () => {
    forgetDraftsForTests();
    serveHandIn(two, { total: 2, seen: 2, unseen: 0, same: 0, ok: 0, fix: 0 });
    changeDrafts(app(false).project?.id, 'CRI-1', (drafts) =>
      drafts.set('ask:x', { text: '¿Por qué?', ask: true }),
    );
    open(review(two), false);
    await settle();
    await click(document.querySelector<HTMLButtonElement>('[data-move="sanimate"]'));
    await frames();
    expect(made).toEqual([]);
    expect(document.body.textContent).toContain('1 pregunta sin enviar');
    expect(document.body.textContent).not.toContain('nota sin guardar');
    forgetDraftsForTests();
  });

  it('is the page’s one decision row: Aprobar and Devolver stand nowhere else on the desk', () => {
    const root = open(review(two));
    for (const to of ['sanimate', 'sconcept']) {
      const found = [...root.querySelectorAll(`[data-move="${to}"]`)];
      expect(found).toHaveLength(1);
      expect(found[0]?.closest('.d-decide')).not.toBeNull();
    }
  });

  it('says a thumbnail that did not load, never the browser’s broken picture', async () => {
    const root = open(review(two));
    await act(async () => {
      root.querySelector('.iv2-th img')?.dispatchEvent(new Event('error'));
    });
    expect(root.querySelector('.iv2-th .ev-freed-thumb')?.textContent).toContain('a.png');
  });

  it('counts the files of the round once each: two files are «2 de 2» and «2 archivos»', () => {
    const root = open(review(two));
    expect(statusIn(root)).toBe('2 de 2 sin ver');
    expect(root.querySelector('.iv2-delivery .iv2-summary')?.textContent).toBe('2 archivos');
  });

  it('counts a file attached twice (the same bytes) once, in the bar and in the part’s card', () => {
    const dup = [file(1, 'eart', 'a.png'), { ...file(2, 'eart', 'b.png'), sha256: 'sha-1' }];
    const root = open(review(dup));
    expect(statusIn(root)).toBe('1 archivo sin ver');
    expect(root.querySelector('.iv2-part .iv2-count')?.textContent).toBe('1');
  });

  it('says it cannot be approved only where Aprobar is offered: not on a question or a stuck item', () => {
    concept.waits = ['blockers'];
    try {
      const blocker = {
        kind: 'blocked_by',
        id: 'CRI-9',
        collection: 'Criaturas',
        type: 'item',
        title: 'Renombrar el glosario',
        state: 'sconcept',
        turn: 'agent',
        lease: null,
      } as RelatedItem;
      const asking = {
        ...review(two, [blocker]),
        state: 'sconcept',
        asks: { question: 1, by: 'quill', text: '¿Cuál?', at: at(11), options: [] },
      } as unknown as ItemView;
      for (const phone of [false, true]) {
        const root = open(asking, phone);
        const band = root.querySelector('.iv2-blocked');
        expect(band?.textContent).toContain('CRI-9');
        expect(band?.textContent).not.toMatch(/aprobar/i);
        page?.unmount();
      }
    } finally {
      concept.waits = [];
    }
  });

  it('is never off for what was not seen: the first press asks beside the button, the second approves', async () => {
    const root = open(review(two));
    expect(approveIn(root)?.disabled).toBe(false);

    await click(approveIn(root));
    expect(made).toEqual([]);
    // Beside the button, in the band: its label asks «¿Aprobar igual?», the line says what was not
    // done, and the whole sentence is for hover and a screen reader.
    expect(approveIn(root)?.hasAttribute('data-asking')).toBe(true);
    expect(approveIn(root)?.textContent).toBe('¿Aprobar igual?');
    expect(statusIn(root)).toBe('No revisaste 2 de 2 archivos');
    expect(sayingIn(root)).toMatch(/No revisaste 2 de 2 archivos/);
    expect(approveIn(root)?.disabled).toBe(false);

    later(ARM_GUARD_MS + 100);
    await click(approveIn(root));
    expect(made).toEqual(['sanimate']);
  });

  it('says a required part that is missing in the same line, and asks too', async () => {
    const hand = concept.hand;
    concept.hand = [
      { ref: 'eart', req: 'no', fresh: false },
      { ref: 'eswamp', req: 'always', fresh: false },
    ];
    try {
      const root = open(review([file(1, 'eart', 'a.png')]));
      expect(statusIn(root)).toBe('1 archivo sin ver · falta 1 obligatorio');
      await click(approveIn(root));
      expect(made).toEqual([]);
      expect(statusIn(root)).toBe('No revisaste 1 de 1 archivo · falta 1 obligatorio');
      later(ARM_GUARD_MS + 100);
      await click(approveIn(root));
      expect(made).toEqual(['sanimate']);
    } finally {
      concept.hand = hand;
    }
  });

  it('does not take a double-click, a double-tap or a held Enter for the second press', async () => {
    const root = open(review(two));
    await click(approveIn(root));
    // The second click of the same double-click, a moment later or not.
    await click(approveIn(root), 2);
    later(ARM_GUARD_MS + 100);
    await click(approveIn(root), 2);
    await hold(approveIn(root));
    expect(made).toEqual([]);
    expect(approveIn(root)?.hasAttribute('data-asking')).toBe(true);
    // One deliberate press approves.
    await click(approveIn(root));
    expect(made).toEqual(['sanimate']);
  });

  it('does not take a press right after the question, too soon to have read it, for the answer', async () => {
    const root = open(review(two));
    await click(approveIn(root));
    later(ARM_GUARD_MS - 100);
    await click(approveIn(root));
    expect(made).toEqual([]);
    expect(approveIn(root)?.hasAttribute('data-asking')).toBe(true);
    later(200);
    await click(approveIn(root));
    expect(made).toEqual(['sanimate']);
  });

  it('asks again after the server refused the move, never approving on the old question', async () => {
    refuse = true;
    const root = open(review(two));
    await click(approveIn(root));
    later(ARM_GUARD_MS + 100);
    await click(approveIn(root));
    expect(made).toEqual(['sanimate']);
    // The refusal leaves nothing armed: the next press asks afresh, it does not send again.
    expect(approveIn(root)?.hasAttribute('data-asking')).toBe(false);
    later(ARM_GUARD_MS + 100);
    await click(approveIn(root));
    expect(made).toEqual(['sanimate']);
    expect(approveIn(root)?.hasAttribute('data-asking')).toBe(true);
  });

  it('forgets the question when the item changes between the presses', async () => {
    const root = open(review(two));
    await click(approveIn(root));
    expect(approveIn(root)?.hasAttribute('data-asking')).toBe(true);
    // A file is attached meanwhile: what was asked no longer holds.
    await act(async () => swap(review([...two, file(3, 'eart', 'c.png')])));
    expect(approveIn(root)?.hasAttribute('data-asking')).toBe(false);
    later(ARM_GUARD_MS + 100);
    await click(approveIn(root));
    expect(made).toEqual([]);
    expect(statusIn(root)).toBe('No revisaste 3 de 3 archivos');
  });

  it('does the same on the phone: a double-tap asks and does not approve', async () => {
    const root = open(review(two), true);
    const dock = () => root.querySelector<HTMLElement>('.p-dock');
    const approvePhone = () => dock()?.querySelector<HTMLButtonElement>('.iv2-approve');
    expect(dock()?.querySelector('.iv2-b-text')?.textContent).toBe('2 de 2 sin ver');
    await click(approvePhone());
    // Long after the guard, so only how the press came keeps it from being the answer.
    later(ARM_GUARD_MS + 100);
    await click(approvePhone(), 2);
    await hold(approvePhone());
    expect(made).toEqual([]);
    expect(approvePhone()?.textContent).toBe('¿Aprobar igual?');
    await click(approvePhone());
    expect(made).toEqual(['sanimate']);
  });

  for (const phone of [false, true]) {
    it(`takes no slow double-click and no held Enter for the second press in the ${phone ? 'phone' : 'desk'} reader`, async () => {
      serveHandIn(two);
      const root = open(review(two), phone);
      await press(root.querySelector(phone ? '.p-shot' : '.iv2-review'));
      const approve = () =>
        document.querySelector<HTMLButtonElement>(phone ? '.rvp .btn.primary' : '.rv-approve');

      await click(approve());
      later(ARM_GUARD_MS + 100);
      await click(approve(), 2);
      await hold(approve());
      // Had one been taken, the reader would have closed and pressed the page's button by now.
      await pastClosing();
      expect(made).toEqual([]);
      expect(approve()).not.toBeNull();

      await click(approve());
      await frames();
      await until(() => made.length > 0);
      expect(made).toEqual(['sanimate']);
    });
  }

  it('counts a note typed in the phone reader before it approves', async () => {
    // One file, opened by the review: nothing else is left to ask about.
    const files = [file(1, 'eart', 'a.png')];
    serveHandIn(files);
    const root = open(review(files), true);
    await press(root.querySelector('.p-shot'));
    const inReview = (text: RegExp) =>
      [...document.querySelectorAll<HTMLButtonElement>('.rvp button')].find((b) =>
        text.test(b.getAttribute('aria-label') ?? b.textContent ?? ''),
      );
    const approve = () => document.querySelector<HTMLButtonElement>('.rvp .btn.primary');
    await press(inReview(/^Notas$/));
    await press(inReview(/Anotar el archivo/));
    await typeInto(document.querySelector('.rvp-note textarea'), 'Falta el borde.');
    await press(inReview(/Guardar nota/));

    await click(approve());
    await frames();
    expect(made).toEqual([]);
    expect(document.querySelector('.rvp-says [data-warn]')?.textContent).toMatch(/nota/);

    later(ARM_GUARD_MS + 100);
    await click(approve());
    await frames();
    await until(() => made.length > 0);
    expect(made).toEqual(['sanimate']);
  });

  it('counts a note typed in the desk review before it approves, and keeps it as a note', async () => {
    const files = [file(1, 'eart', 'a.png')];
    serveHandIn(files);
    const root = open(review(files));
    await press(root.querySelector('.iv2-review'));
    const dialog = () => document.querySelector<HTMLElement>('.rv');
    const approve = () => dialog()?.querySelector<HTMLButtonElement>('.rv-approve');
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    });
    await settle();
    await typeInto(dialog()?.querySelector('.rv-composer textarea'), 'Falta el borde.');

    await click(approve());
    await frames();
    expect(made).toEqual([]);
    expect(dialog()?.querySelector('.rv-say')?.textContent).toMatch(/nota/);

    later(ARM_GUARD_MS + 100);
    await click(approve());
    await frames();
    await until(() => made.length > 0 && noted.length > 0);
    expect(made).toEqual(['sanimate']);
    // Typed and never saved: it stays on the item as a note of the round, never lost.
    expect(noted).toEqual(['Falta el borde.']);
  });

  it('counts the branch’s own lines in other words than the bar’s notices', () => {
    def.parts.ebranch = {
      id: 'ebranch',
      name: 'Rama',
      kind: 'branch',
      hint: '',
      options: [],
      guard: { base: 'main' },
    } as never;
    concept.hand = [...concept.hand, { ref: 'ebranch', req: 'no', fresh: false }];
    try {
      const root = open({
        ...review(two),
        fields: { title: 'Tortuga', ebranch: 'cambio/tortuga' },
        landsAfter: { first: 'CRI-9', text: 'lands after CRI-9' },
      } as ItemView);
      const summary = root.querySelector('details[data-key="integration"] .iv2-fold-s');
      expect(summary?.textContent).toBe('cambio/tortuga · 1 sobre la rama');
    } finally {
      delete def.parts.ebranch;
      concept.hand = concept.hand.slice(0, -1);
    }
  });

  it('a link that holds the item is a real block: Aprobar is off and the band says why', async () => {
    concept.waits = ['blockers'];
    try {
      const blocker = (id: string) =>
        ({
          kind: 'blocked_by',
          id,
          collection: 'Criaturas',
          type: 'item',
          title: 'Renombrar el glosario',
          state: 'sconcept',
          turn: 'agent',
          lease: null,
        }) as RelatedItem;
      const root = open(review(two, [blocker('CRI-9'), blocker('CRI-10'), blocker('CRI-11')]));
      expect(approveIn(root)?.disabled).toBe(true);
      expect(bar(root)?.querySelector('.iv2-b-line')?.getAttribute('data-kind')).toBe('block');
      // Every item that holds it, not the first alone.
      expect(statusIn(root)).toBe('Espera a CRI-9, CRI-10 y CRI-11');
      expect(sayingIn(root)).toMatch(/CRI-9, CRI-10 y CRI-11/);
      // What holds it back is also on top of the page, before anything asked or delivered.
      const blocked = root.querySelector('.iv2-blocked');
      expect(blocked?.textContent).toContain('CRI-9');
      expect(blocked?.textContent).toMatch(/No se puede aprobar/);
      const delivery = root.querySelector('.iv2-delivery');
      expect(
        blocked &&
          delivery &&
          blocked.compareDocumentPosition(delivery) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      await press(approveIn(root));
      expect(made).toEqual([]);
    } finally {
      concept.waits = [];
    }
  });
});
