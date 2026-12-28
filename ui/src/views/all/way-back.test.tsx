// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, item, NOW } from '../../derive/fixtures.ts';
import { testApp } from '../../shell/test-app.ts';
import type { ProjectOverview, WaitingItem } from '../../types.ts';
import { AllTocaView } from './AllTocaView.tsx';
import { leaveFor } from './prefs.ts';

// Back from another project (B69): the list has the order it had, though the projects are read only
// after the page is up and what you did there changed which one is the most urgent.

const project = (id: string, waitsAs: 'review' | 'stuck'): ProjectOverview => ({
  id,
  name: id,
  storage: 'common',
  current: false,
  paths: [],
  waiting: [
    { ...item({ id: 'PED-1' }), waitsAs, since: ago(30), onBoard: true, moves: [] },
  ] as WaitingItem[],
  asking: [],
  withAgents: 0,
  open: 1,
});

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('back from another project', () => {
  it('keeps the order you left, and its first project open', () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));
    leaveFor('game', { order: ['game', 'studio'], scroll: 0, row: 'game:PED-1' });

    const host = document.createElement('div');
    document.body.append(host);
    const react = createRoot(host);
    const draw = (projects: ProjectOverview[] | undefined) => {
      const app: App = testApp({
        now: NOW,
        route: { view: 'projects' },
        ...(projects ? { projects } : {}),
      });
      act(() => {
        react.render(
          <AppTestProvider value={app}>
            <AllTocaView />
          </AppTestProvider>,
        );
      });
    };
    // Not read yet.
    draw(undefined);
    // The studio holds an agent up: entering afresh, it would be first.
    draw([project('game', 'review'), project('studio', 'stuck')]);

    const heads = [...host.querySelectorAll('button[data-project]')];
    expect(heads.map((each) => each.getAttribute('data-project'))).toEqual(['game', 'studio']);
    expect(heads[0]?.getAttribute('aria-expanded')).toBe('true');

    act(() => react.unmount());
    host.remove();
  });
});
