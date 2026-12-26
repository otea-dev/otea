// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creatures } from '../../../../src/core/board/testing.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';

// «Marcar hecho» with a required field empty: the answer was drawn under the fold, behind the bar,
// and the person pressed again and again. It stands in the bar, and the field is opened and focused.

const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

const def = creatures();
const polish = def.steps.find((s) => s.id === 'spolish');
if (!polish) throw new Error('no step');
polish.hand = [{ ref: 'fdesc', req: 'always', fresh: false }];

const criaturas = {
  name: 'Criaturas',
  prefix: 'CRI',
  types: [
    {
      name: 'item',
      label: 'Criatura',
      initial: 'spolish',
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

const you = { kind: 'human', name: 'fede' } as const;
const item = {
  id: 'CRI-1',
  collection: 'Criaturas',
  type: 'item',
  title: 'Tortuga',
  fields: { title: 'Tortuga' },
  presetVersion: 1,
  state: 'spolish',
  turn: 'human',
  createdAt: new Date(Date.UTC(2026, 10, 1)).toISOString(),
  updatedAt: new Date(Date.UTC(2026, 10, 1)).toISOString(),
  createdBy: you,
  lease: null,
  events: [],
  transitions: [{ to: 'done', by: 'human', reasonRequired: false, turn: 'none' }],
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
    thread: [],
    questions: [],
    missing: [{ ref: 'fdesc', name: 'Descripción', reason: 'empty' }],
  },
} as unknown as ItemView;

let page: Mounted | undefined;
let scrolled: Element[];
let moved: string[];

beforeEach(() => {
  setLanguage('es');
  scrolled = [];
  moved = [];
  stubServer();
  seen.board = { id: 'b-cri', version: 1, changed: false, live: def };
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

describe('a move of your own step with a required field empty', () => {
  it('says so in the bar and opens the field with the focus, brought into view', async () => {
    const app: App = testApp({
      collections: [criaturas],
      route: { view: 'toca', item: 'CRI-1' },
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
    await settle();
    const done = () => document.querySelector<HTMLButtonElement>('.d-decide [data-move="done"]');
    await press(done());
    await settle();
    expect(moved).toEqual([]);
    const line = () => document.querySelector('.d-decide .iv2-b-line')?.textContent ?? '';
    expect(line()).toContain('Descripción');
    const field = page.root.querySelector<HTMLTextAreaElement>(
      '.bi-fill [aria-label="Descripción"]',
    );
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
    expect(scrolled.some((el) => el.contains(field))).toBe(true);

    // Pressed again with the focus gone elsewhere: the field is brought back to it.
    (document.activeElement as HTMLElement).blur();
    scrolled = [];
    await press(done());
    await settle();
    expect(document.activeElement).toBe(field);
    expect(scrolled.some((el) => el.contains(field))).toBe(true);
  });
});

// The phone answered only a screen reader: nothing was seen and the field stayed shut.
describe('the same on a phone', () => {
  const sheet = (shown: ItemView, app: App) => (
    <AppTestProvider value={app}>
      <ItemSheet
        item={shown}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>
  );

  it('says why by the button, once, and opens the field with the focus, brought into view', async () => {
    const app: App = testApp({
      phone: true,
      collections: [criaturas],
      route: { view: 'toca', item: 'CRI-1' },
      move: async (_id, to) => {
        moved.push(to);
      },
    });
    page = mount(sheet(item, app));
    await settle();
    const done = () => document.querySelector<HTMLButtonElement>('.p-dock [data-move="done"]');
    await press(done());
    await settle();
    expect(moved).toEqual([]);
    const line = () => document.querySelector('.p-dock .iv2-b-line')?.textContent ?? '';
    expect(line()).toContain('Descripción');
    // One voice for a screen reader: the bar's, with no second alert beside it.
    const told = [...document.querySelectorAll('[role="alert"], [aria-live]')].filter((el) =>
      el.textContent?.includes('Descripción'),
    );
    expect(told).toHaveLength(1);
    const field = document.querySelector<HTMLTextAreaElement>(
      '.bi-fill [aria-label="Descripción"]',
    );
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
    expect(scrolled.some((el) => el.contains(field))).toBe(true);

    // Once the item changes, what was lacked is said no more.
    await act(async () =>
      page?.render(sheet({ ...item, updatedAt: '2026-11-02T00:00:00.000Z' }, app)),
    );
    expect(line()).not.toContain('Descripción');
  });
});
