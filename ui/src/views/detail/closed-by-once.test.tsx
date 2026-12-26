// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';

// A closed item said who closed it twice: «Done; mateo did it.» and, under the route, «mateo closed it.»

const tasks = {
  name: 'Tasks',
  prefix: 'TSK',
  types: [
    {
      name: 'item',
      label: 'Task',
      initial: 'todo',
      states: [
        { name: 'todo', label: 'To do', turn: 'agent' },
        { name: 'done', label: 'Done', turn: 'none' },
      ],
      fields: [{ name: 'title', module: 'text', required: 'create' }],
      layout: { header: [], evidence: [], body: [], side: [], row: [], phone: [], intake: [] },
    },
  ],
} as unknown as CollectionView;

const at = new Date(Date.UTC(2026, 10, 1)).toISOString();
const agent = (name: string) => ({ kind: 'agent', name });

const closed = (doer: string, closer: string) =>
  ({
    id: 'TSK-1',
    collection: 'Tasks',
    type: 'item',
    title: 'Calendar',
    fields: { title: 'Calendar' },
    presetVersion: 1,
    state: 'done',
    turn: 'none',
    createdAt: at,
    updatedAt: at,
    createdBy: { kind: 'human', name: 'fede' },
    lease: null,
    events: [
      { seq: 1, type: 'claimed', actor: agent(doer), at, data: { holder: doer } },
      {
        seq: 2,
        type: 'transitioned',
        actor: agent(closer),
        at,
        data: { from: 'todo', to: 'done' },
      },
    ],
    transitions: [],
    relayable: [],
    missing: [],
    evidence: [],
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
  return page.root;
};

describe('a closed item', () => {
  it('names the agent that did it and closed it once', async () => {
    const root = await open(closed('mateo', 'mateo'));
    expect(root.querySelector('.standfirst')?.textContent).toContain('mateo');
    expect(root.querySelector('.receipt')).toBeNull();
  });

  it('still says who closed it when that is someone else', async () => {
    const item = closed('mateo', 'mateo');
    const moved = item.events[1];
    if (moved) moved.actor = { kind: 'human', name: 'fede' };
    const root = await open(item);
    expect(root.querySelector('.standfirst')?.textContent).toContain('mateo');
    expect(root.querySelector('.receipt')?.textContent).toContain('You closed it');
  });
});
