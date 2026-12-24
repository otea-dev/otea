// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { testApp } from '../../shell/test-app.ts';
import { mount, settle } from '../../test-dom.tsx';
import type { BoardSummary } from '../api.ts';
import { loadBoards, resetBoards } from './boards-store.ts';
import { StudioDialogs } from './StudioDialogs.tsx';

// «The draft arrived» is said from the server's record of what was delivered, once, however the
// desk got to know it: a change for each step, both in one read, or a page loaded afterwards.

let served: BoardSummary[] = [];
const said: { run: () => void }[] = [];

vi.mock('../api.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api.ts')>()),
  fetchBoards: async () => served,
}));
vi.mock('../../kit/pop/toast.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../kit/pop/toast.tsx')>()),
  toast: (message: { action: { run: () => void } }) => said.push(message.action),
}));

const board = (over: Partial<BoardSummary>): BoardSummary =>
  ({
    id: 'b1',
    name: 'Bugs',
    item: 'Bug',
    icon: 'layers',
    builtin: false,
    status: 'draft',
    liveVersion: null,
    collection: null,
    open: 0,
    requestItem: 'req-1',
    definition: {} as BoardSummary['definition'],
    ...over,
  }) as BoardSummary;

let page: ReturnType<typeof mount> | null = null;

// A desk loaded (or loaded again) on a project.
async function load(project: string) {
  page?.unmount();
  resetBoards();
  page = mount(
    <AppTestProvider value={testApp({ project: { id: project, name: 'P', icon: null } })}>
      <StudioDialogs />
    </AppTestProvider>,
  );
  await settle();
}

// The change feed: the boards are read again.
async function change(boards: BoardSummary[]) {
  served = boards;
  await act(async () => loadBoards(1, true));
  await settle();
}

const opened = () =>
  said.map((action) => {
    action.run();
    return window.location.hash;
  });

const visibility = (state: 'hidden' | 'visible') =>
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });

afterEach(() => {
  page?.unmount();
  page = null;
  said.length = 0;
  served = [];
  localStorage.clear();
  visibility('visible');
});

describe('a draft an agent delivered', () => {
  it('is said when it was asked and handed in between two reads', async () => {
    await load('one-read');
    await change([board({})]);
    expect(opened()).toEqual([expect.stringContaining('b1')]);
    await change([board({})]);
    expect(said).toHaveLength(1);
  });

  it('is said when the page is loaded after it arrived, and not again on the next load', async () => {
    served = [board({ status: 'waiting' })];
    await load('reloaded');
    served = [board({})];
    await load('reloaded');
    expect(said).toHaveLength(1);
    await load('reloaded');
    expect(said).toHaveLength(1);
  });

  it('is not said again when the device reads but no longer writes', async () => {
    await load('full');
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    await change([board({})]);
    await change([board({})]);
    expect(full).toHaveBeenCalled();
    expect(said).toHaveLength(1);
    full.mockRestore();
  });

  it('is not news on the first look, for a draft of the person’s own, or while still waiting', async () => {
    served = [board({})];
    await load('first-look');
    await change([
      board({}),
      board({ id: 'own', requestItem: null }),
      board({ id: 'asked', requestItem: 'req-2', status: 'waiting' }),
    ]);
    expect(said).toHaveLength(0);
  });

  it('is said again for a draft asked for again', async () => {
    await load('again');
    await change([board({})]);
    await change([board({ status: 'waiting', requestItem: 'req-2', liveVersion: 1 })]);
    await change([board({ status: 'changed', requestItem: 'req-2', liveVersion: 1 })]);
    expect(said).toHaveLength(2);
  });

  it('waits for a hidden page to be looked at, so it is not spent unseen', async () => {
    await load('hidden');
    visibility('hidden');
    await change([board({})]);
    expect(said).toHaveLength(0);
    visibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(said).toHaveLength(1);
  });
});
