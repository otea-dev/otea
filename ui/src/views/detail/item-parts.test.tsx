// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creatures } from '../../../../src/core/board/testing.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';

// An item split with `otea create --parent` showed no parts on a board whose step does not split,
// and its page said nothing held it back and it held nothing back, against its own children.

const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

const def = creatures();
delete def.split;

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
        body: [],
        side: [],
        row: [],
        phone: [],
        intake: [],
      },
    },
  ],
} as unknown as CollectionView;

const part = (id: string, title: string, step: string, closed: boolean) => ({
  id,
  board: 'Criaturas',
  step,
  closed,
  title,
});

const item = {
  id: 'CRI-1',
  collection: 'Criaturas',
  type: 'item',
  title: 'Volante de la feria',
  fields: { title: 'Volante de la feria' },
  presetVersion: 1,
  state: 'sconcept',
  turn: 'agent',
  createdAt: new Date(Date.UTC(2026, 10, 1)).toISOString(),
  updatedAt: new Date(Date.UTC(2026, 10, 1)).toISOString(),
  createdBy: { kind: 'human', name: 'fede' },
  lease: null,
  events: [],
  transitions: [],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
  board: {
    parts: [
      part('CRI-2', 'Frente', 'Animar', false),
      part('CRI-3', 'Dorso', 'Concepto', false),
      part('CRI-4', 'Texto', 'Hecho', true),
    ],
    partsBoard: null,
    blockers: [],
    blocking: [],
    notes: [],
    gates: null,
    thread: [],
    questions: [],
  },
} as unknown as ItemView;

let page: Mounted | undefined;
let opened: string[];

beforeEach(() => {
  setLanguage('es');
  opened = [];
  stubServer();
  seen.board = { id: 'b-cri', version: 1, changed: false, live: def };
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

describe('an item with parts, on a board whose step does not split', () => {
  for (const phone of [false, true])
    it(`lists them with step, link and how many are left (${phone ? 'phone' : 'desk'})`, async () => {
      const app: App = testApp({
        collections: [criaturas],
        phone,
        route: { view: 'toca', item: 'CRI-1' },
        openItem: (id: string) => opened.push(id),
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
      await settle();
      const row = () => page?.root.querySelector<HTMLElement>('[data-link="CRI-2"]');
      // The phone keeps the links in a fold: opened as the person opens it.
      if (!row())
        for (const summary of page.root.querySelectorAll('button[aria-expanded="false"]'))
          await press(summary as HTMLElement);
      expect(row()?.textContent).toContain('Frente');
      expect(row()?.textContent).toContain('Animar');
      expect(page.root.textContent).toContain('1 de 3 terminadas');
      expect(page.root.textContent).not.toContain('Nada lo frena y no frena a nada');
      await press(row()?.querySelector<HTMLElement>('button'));
      expect(opened).toEqual(['CRI-2']);
    });
});
