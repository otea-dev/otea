// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';
import { BarStatus } from './v2/DecisionBar.tsx';

// A move the server refused was said to a screen reader alone when the desk's decision bar did not
// say it: with no bar at all (only «close as»), or behind what already held Approve back.

const tasks = {
  name: 'Tasks',
  prefix: 'TSK',
  types: [
    {
      name: 'item',
      label: 'Task',
      initial: 'todo',
      states: [
        { name: 'todo', label: 'To do', turn: 'human' },
        { name: 'later', label: 'Later', turn: 'agent' },
        { name: 'done', label: 'Done', turn: 'none' },
        { name: 'no', label: 'Dropped', turn: 'none' },
      ],
      fields: [{ name: 'title', module: 'text', required: 'create' }],
      layout: { header: [], evidence: [], body: [], side: [], row: [], phone: [], intake: [] },
    },
  ],
} as unknown as CollectionView;

const at = new Date(Date.UTC(2026, 10, 1)).toISOString();
const itemWith = (transitions: object[]) =>
  ({
    id: 'TSK-1',
    collection: 'Tasks',
    type: 'item',
    title: 'Mural',
    fields: { title: 'Mural' },
    presetVersion: 1,
    state: 'todo',
    turn: 'human',
    createdAt: at,
    updatedAt: at,
    createdBy: { kind: 'human', name: 'fede' },
    lease: null,
    events: [],
    transitions,
    relayable: [],
    missing: [],
    evidence: [],
    relations: [],
  }) as unknown as ItemView;

// The page's own words for a move the server did not make.
const REFUSED = 'Otea did not move it';

let page: Mounted | undefined;

beforeEach(() => {
  setLanguage('en');
  stubServer();
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
});

// Where a sentence can be seen, and every place a screen reader is told it from.
const said = (words: string) => {
  const holds = (el: Element) => el.textContent?.includes(words);
  const seen = [...document.querySelectorAll('.said.warn, .iv2-b-line')].filter(
    (el) => holds(el) && !el.closest('.visually-hidden'),
  );
  const told = [...document.querySelectorAll('[role="alert"], [aria-live]')].filter(holds);
  return { seen: seen.length, told: told.length };
};

const refusedBy = async (item: ItemView, to: string) => {
  const app: App = testApp({
    collections: [tasks],
    route: { view: 'toca', item: item.id },
    move: async () => {
      throw new Error('refused');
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
  await press(document.querySelector<HTMLButtonElement>(`[data-move="${to}"]`));
  await settle();
  return said(REFUSED);
};

describe('a refused move', () => {
  it('is in sight with no decision bar, where only «close as» is offered', async () => {
    const drop = {
      to: 'no',
      by: 'human',
      reasonRequired: false,
      turn: 'none',
      closes: 'discarded',
    };
    expect(await refusedBy(itemWith([drop]), 'no')).toEqual({ seen: 1, told: 1 });
  });

  it('is said once where the bar says it', async () => {
    const later = { to: 'later', by: 'human', turn: 'agent' };
    expect(await refusedBy(itemWith([later]), 'later')).toEqual({ seen: 1, told: 1 });
  });

  it('stands in the bar ahead of what holds Approve back', () => {
    page = mount(
      <BarStatus item="TSK-1" notices={[]} reason="Waits for TSK-9" refused={`${REFUSED}.`} />,
    );
    expect(said(REFUSED)).toEqual({ seen: 1, told: 1 });
  });
});
