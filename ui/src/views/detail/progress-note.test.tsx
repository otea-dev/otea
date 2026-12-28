// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creatures } from '../../../../src/core/board/testing.ts';
import { AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import type { ItemView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';

// What the holder left for whoever takes the item over stands on its page, on the desk and on the
// phone, under the agent's name: its words, never a fact of Otea's.

const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

const at = (minutes: number) => new Date(Date.UTC(2026, 10, 17, 9, minutes)).toISOString();
const you = { kind: 'human', name: 'fede' } as const;
const quill = { kind: 'agent', name: 'quill' } as const;
const WORDS = 'Tried the cache; the parser is what is left';

const item = {
  id: 'CRI-1',
  collection: 'Criaturas',
  type: 'item',
  title: 'Tortuga',
  fields: { title: 'Tortuga' },
  presetVersion: 1,
  state: 'sconcept',
  turn: 'agent',
  createdAt: at(0),
  updatedAt: at(20),
  createdBy: you,
  lease: null,
  progress: { by: 'quill', at: at(20), text: WORDS },
  events: [
    { id: 1, type: 'created', actor: you, at: at(0), data: { state: 'sconcept' } },
    { id: 2, type: 'progress', actor: quill, at: at(20), data: { text: WORDS } },
  ],
  transitions: [],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
} as unknown as ItemView;

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  stubServer();
  seen.board = { id: 'b-cri', version: 1, changed: false, live: creatures() };
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const noteOn = async (phone: boolean, shown: ItemView) => {
  page = mount(
    <AppTestProvider value={testApp({ phone, route: { view: 'toca', item: shown.id } })}>
      <ItemSheet
        item={shown}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>,
  );
  await settle();
  return page.root.querySelector('[data-key="progress"]')?.textContent ?? '';
};

describe("the holder's progress note on the item page", () => {
  it.each([
    ['desk', false],
    ['phone', true],
  ])('stands under its name on the %s, in its words', async (_where, phone) => {
    const note = await noteOn(phone, item);
    expect(note).toContain('Nota de avance de quill');
    expect(note).toContain(WORDS);
    expect(note).not.toContain('después lo tuvo');
  });

  it.each([
    ['desk', false],
    ['phone', true],
  ])('says on the %s who held the item after it', async (_where, phone) => {
    const later = { ...item, progress: { ...item.progress, after: ['wren'] } } as ItemView;
    expect(await noteOn(phone, later)).toContain('después lo tuvo wren');
  });
});
