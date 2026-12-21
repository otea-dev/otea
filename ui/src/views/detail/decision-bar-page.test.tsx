// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creatures } from '../../../../src/core/board/testing.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, stubServer } from '../../test-dom.tsx';
import type { CollectionView, Evidence, ItemEvent, ItemView, RelatedItem } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';
import { distinctFiles, unopenedOf } from './phone-review.ts';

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
let made: string[];

beforeEach(() => {
  setLanguage('es');
  made = [];
  stubServer();
  seen.board = { id: 'b-cri', version: 1, changed: false, live: def };
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const app = (): App =>
  testApp({
    collections: [criaturas],
    phone: false,
    route: { view: 'toca', item: 'CRI-1' },
    move: async (_id, to) => {
      made.push(to);
    },
  });

function open(item: ItemView) {
  page = mount(
    <AppTestProvider value={app()}>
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

// The band at the pane's foot (Acts draws it into the sheet's dock).
const bar = (root: ParentNode) => root.querySelector<HTMLElement>('.d-decide .iv2-bar');
const approveIn = (root: ParentNode) =>
  bar(root)?.querySelector<HTMLButtonElement>('.iv2-approve') ?? null;
const statusIn = (root: ParentNode) => bar(root)?.querySelector('.iv2-b-text')?.textContent;
const sayingIn = (root: ParentNode) => bar(root)?.querySelector('[aria-live]')?.textContent ?? '';

describe('the decision bar on the item page', () => {
  it('stands at the pane’s foot with Devolver and Aprobar, and says how many files are unseen', () => {
    const root = open(review(two));
    expect(bar(root)).not.toBeNull();
    expect(bar(root)?.querySelector('.iv2-bar-btns button.quiet')?.textContent).toMatch(/Devolver/);
    expect(approveIn(root)?.disabled).toBe(false);
    expect(statusIn(root)).toBe('2 de 2 sin ver');
  });

  it('counts the files the delivery counts: the same total as the round, never another', () => {
    const item = review(two);
    const root = open(item);
    const total = distinctFiles(item.evidence);
    expect(statusIn(root)).toBe(
      `${unopenedOf(item.evidence, new Set()).unopened} de ${total} sin ver`,
    );
    // The delivery's own line says the same number of files.
    expect(root.querySelector('.iv2-delivery .iv2-summary')?.textContent).toContain(String(total));
  });

  it('a file attached twice (the same bytes) counts once in «N de M»', () => {
    const dup = [file(1, 'eart', 'a.png'), { ...file(2, 'eswamp', 'b.png'), sha256: 'sha-1' }];
    const root = open(review(dup));
    expect(statusIn(root)).toBe('1 de 1 sin ver');
  });

  it('is never off for what was not seen: the first press says why, beside the button, the second approves', async () => {
    const root = open(review(two));
    expect(approveIn(root)?.disabled).toBe(false);

    await press(approveIn(root));
    expect(made).toEqual([]);
    // Beside the button, in the band: its label asks, and the whole sentence is said.
    expect(approveIn(root)?.hasAttribute('data-asking')).toBe(true);
    expect(approveIn(root)?.textContent).toMatch(/sin ver 2/);
    expect(sayingIn(root)).toMatch(/No revisaste 2 de 2 archivos/);
    expect(approveIn(root)?.disabled).toBe(false);

    await press(approveIn(root));
    expect(made).toEqual(['sanimate']);
  });

  it('a link that holds the item is a real block: Aprobar is off and the band says why', async () => {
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
      const root = open(review(two, [blocker]));
      expect(approveIn(root)?.disabled).toBe(true);
      expect(bar(root)?.querySelector('.iv2-b-line')?.getAttribute('data-kind')).toBe('block');
      expect(sayingIn(root)).toMatch(/CRI-9/);
      // What holds it back is also on top of the page, before anything asked or delivered.
      const blocked = root.querySelector('.iv2-blocked');
      expect(blocked?.textContent).toContain('CRI-9');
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
