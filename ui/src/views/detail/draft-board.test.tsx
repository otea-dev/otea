// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, stubServer } from '../../test-dom.tsx';
import type { CollectionView, ItemEvent, ItemView } from '../../types.ts';
import type { ItemBoardBlock } from './board-item.ts';
import { ItemSheet } from './ItemSheet.tsx';

// A Pedido that asks the person to approve a board (owner, 23 December): what to do must be clear.
// The bar at the page's foot has its main button, which only opens the draft where it is published;
// the line of the draft stands under the title, in the page's own look. When there is no draft to
// open, the bar says what is true.

vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => null,
}));

const pedidos = {
  name: 'Pedidos',
  prefix: 'PED',
  types: [
    {
      name: 'item',
      label: 'Pedido',
      initial: 'srun',
      states: [],
      fields: [{ name: 'title', module: 'text', required: 'create' }],
      layout: { header: [], evidence: [], body: [], side: [], row: [], phone: [], intake: [] },
    },
  ],
} as unknown as CollectionView;

const you = { kind: 'human', name: 'fede' } as const;
const quill = { kind: 'agent', name: 'quill' } as const;
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 23, 9, minutes)).toISOString();
const ev = (id: number, type: string, actor: ItemEvent['actor'], data: object, m: number) =>
  ({ id, type, actor, at: at(m), data }) as ItemEvent;

type Request = NonNullable<ItemBoardBlock['request']>;
const request: Request = {
  board: 'bsdx1fzo',
  name: 'Lanzamientos',
  arrived: true,
  instructions: 'How to hand it in: start from the draft it prints',
};

const pedido = (
  board: { request?: Request; draftGone?: true },
  over: Partial<ItemView> = {},
): ItemView =>
  ({
    id: 'PED-1',
    collection: 'Pedidos',
    type: 'item',
    title: 'Esbozar el tablero Lanzamientos',
    fields: { title: 'Esbozar el tablero Lanzamientos' },
    presetVersion: 1,
    state: 'srun__review',
    turn: 'human',
    createdAt: at(0),
    updatedAt: at(12),
    createdBy: you,
    lease: null,
    events: [
      ev(1, 'created', you, { state: 'srun' }, 0),
      ev(2, 'claimed', quill, { holder: 'quill' }, 5),
      ev(3, 'transitioned', quill, { from: 'srun', to: 'srun__review', note: 'Listo' }, 12),
    ],
    transitions: [
      { to: 'done', by: 'human', reasonRequired: false, turn: 'none', closes: 'done' },
      { to: 'srun', by: 'human', reasonRequired: true, turn: 'agent' },
    ],
    relayable: [],
    missing: [],
    evidence: [],
    relations: [],
    board: {
      parts: [],
      partsBoard: null,
      blockers: [],
      blocking: [],
      notes: [],
      gates: null,
      branch: null,
      ...board,
    },
    ...over,
  }) as unknown as ItemView;

let page: Mounted | undefined;
let moved: string[];

beforeEach(() => {
  setLanguage('es');
  stubServer();
  moved = [];
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

function open(item: ItemView, phone = false) {
  const app = testApp({
    collections: [pedidos],
    phone,
    route: { view: 'toca', item: 'PED-1' },
    move: async (_id, to) => {
      moved.push(to);
    },
  });
  page = mount(
    <AppTestProvider value={app}>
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

const bar = (root: ParentNode) => root.querySelector<HTMLElement>('.d-decide .iv2-bar');
const barActions = (root: ParentNode) =>
  [...(bar(root)?.querySelectorAll('.iv2-bar-btns > *') ?? [])].map((el) => el.textContent);
const line = (root: ParentNode) => root.querySelector<HTMLElement>('.bi-draftline');
const DRAFT = 'a[href="#/studio/board/bsdx1fzo"]';

describe('a Pedido that asks the person to approve a board', () => {
  it('has «Revisar el tablero» as the bar’s main button, beside Devolver, and it only opens', () => {
    const root = open(pedido({ request }));

    expect(barActions(root)).toEqual(['Devolver…', 'Revisar el tablero']);
    const review = bar(root)?.querySelector<HTMLAnchorElement>(DRAFT);
    expect(review?.textContent).toBe('Revisar el tablero');
    expect(review?.classList.contains('primary')).toBe(true);
    expect(root.textContent).not.toContain('Aprobar');
    review?.click();
    expect(moved).toEqual([]);
  });

  it('says it in English', () => {
    setLanguage('en');
    const root = open(pedido({ request }));

    expect(bar(root)?.querySelector(DRAFT)?.textContent).toBe('Review the board');
  });

  it('says the board under the title, in the page’s look, and offers the draft once', () => {
    const root = open(pedido({ request }));

    const said = line(root);
    expect(said?.previousElementSibling?.matches('h1')).toBe(true);
    expect(said?.textContent).toContain('Tablero Lanzamientos');
    expect(said?.textContent).toContain('el esbozo llegó');
    expect(root.querySelector('.bi-draft .bstrip')).toBeNull();
    expect(root.querySelectorAll(DRAFT)).toHaveLength(1);
    // How to hand it in, for the agent, stays with the decision, folded.
    expect(root.querySelector('.iv2-decision details.bi-instr')).not.toBeNull();
  });

  it('offers no review before the draft arrived, the person’s turn or not', () => {
    const root = open(pedido({ request: { ...request, arrived: false } }));

    expect(barActions(root)).toEqual(['Devolver…']);
    expect(line(root)?.textContent).toContain('espera el esbozo');
    expect(line(root)?.querySelector(DRAFT)).not.toBeNull();
  });

  it('once sent back, says an agent has it, not that there is a draft to publish', () => {
    for (const phone of [false, true]) {
      const root = open(
        pedido(
          { request },
          { state: 'srun', turn: 'agent', lease: { holder: 'quill', expiresAt: at(59) } },
        ),
        phone,
      );

      const said = line(root)?.textContent;
      expect(said).toContain('le toca a un agente');
      expect(said).not.toContain('llegó');
      expect(said).not.toContain('publica');
      expect(root.textContent).not.toContain('Revisar el tablero');
      page?.unmount();
    }
  });

  it('on a Pedido closed without publishing, says only that the draft is still in Studio', () => {
    const root = open(pedido({ request }, { state: 'dropped', turn: 'none', transitions: [] }));

    expect(line(root)?.textContent).toContain('el borrador sigue en Studio');
    expect(line(root)?.textContent).not.toContain('llegó');
  });

  it('once the board is published, says so under the title and offers nothing to review', () => {
    const published = { ...request, published: true as const, instructions: '' };
    // Also a Pedido back in the person's turn with no way to approve: the bar has no main button of
    // its own there, and a published board is still nothing to review.
    const back = {
      transitions: [{ to: 'srun', by: 'human', reasonRequired: true, turn: 'agent' }],
    };
    for (const over of [{ state: 'done', turn: 'none' as const, transitions: [] }, back]) {
      const root = open(pedido({ request: published }, over as Partial<ItemView>));

      expect(root.textContent).not.toContain('Revisar el tablero');
      expect(line(root)?.textContent).toContain('Publicó el tablero Lanzamientos');
      expect(line(root)?.querySelector(DRAFT)?.textContent).toBe('Abrir en Studio');
      expect(root.querySelector('.bi-instr')).toBeNull();
      page?.unmount();
    }
  });

  it('with the draft gone and the Pedido still waiting, the bar says so', () => {
    for (const phone of [false, true]) {
      const root = open(pedido({ draftGone: true }), phone);

      const dock = root.querySelector(phone ? '.p-dock' : '.d-decide .iv2-bar');
      expect(dock?.querySelector('.iv2-b-text')?.textContent).toBe(
        'Este Pedido ya no tiene un borrador para revisar',
      );
      expect(root.textContent).not.toContain('Revisar el tablero');
      page?.unmount();
    }
  });

  it('on a phone that cannot publish it, says it is published on the computer', () => {
    const root = open(pedido({ request }), true);

    expect(line(root)?.textContent).toContain('se lee y se publica en el equipo');
    expect(line(root)?.previousElementSibling?.matches('h1')).toBe(true);
    expect(root.querySelector(DRAFT)).toBeNull();
    expect(root.textContent).not.toContain('Revisar el tablero');
  });
});
