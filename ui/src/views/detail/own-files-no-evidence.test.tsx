// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';

// «No evidence yet» right under the file the person had just attached read as their file being lost:
// the page says instead who has not delivered.

const tasks = {
  name: 'Tasks',
  prefix: 'TSK',
  types: [
    {
      name: 'item',
      label: 'Task',
      initial: 'todo',
      states: [],
      fields: [{ name: 'title', module: 'text', required: 'create' }],
      layout: { header: [], evidence: [], body: [], side: [], row: [], phone: [], intake: [] },
    },
  ],
} as unknown as CollectionView;

const mine = {
  id: 1,
  field: null,
  filename: 'mural.png',
  path: 'mural.png',
  bytes: 10,
  sha256: 'a',
  actor: { kind: 'human', name: 'fede' },
  createdAt: new Date(Date.UTC(2026, 10, 1)).toISOString(),
};

const itemWith = (holder: string | null) =>
  ({
    id: 'TSK-1',
    collection: 'Tasks',
    type: 'item',
    title: 'Mural',
    fields: { title: 'Mural' },
    presetVersion: 1,
    state: 'todo',
    turn: 'agent',
    createdAt: mine.createdAt,
    updatedAt: mine.createdAt,
    createdBy: { kind: 'human', name: 'fede' },
    lease: holder ? { holder, expiresAt: new Date(Date.now() + 600_000).toISOString() } : null,
    events: [],
    transitions: [],
    relayable: [],
    missing: [],
    evidence: [mine],
    relations: [],
  }) as unknown as ItemView;

let page: Mounted | undefined;

beforeEach(() => {
  setLanguage('en');
  stubServer();
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
});

const open = async (item: ItemView) => {
  const app: App = testApp({ collections: [tasks], route: { view: 'toca', item: item.id } });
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
  return page.root.querySelector('.iv2-delivery')?.textContent ?? '';
};

describe("an item with only the person's own files", () => {
  it('says the agent that has it has delivered no file', async () => {
    const text = await open(itemWith('mateo'));
    expect(text).toContain('mural.png');
    expect(text).not.toContain('No evidence yet');
    expect(text).toContain('mateo has not delivered a file yet');
  });

  it('says no agent has, with nobody on it', async () => {
    const text = await open(itemWith(null));
    expect(text).not.toContain('No evidence yet');
    expect(text).toContain('No agent has delivered a file yet');
  });
});
