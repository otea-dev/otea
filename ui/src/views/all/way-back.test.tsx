// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, item, NOW } from '../../derive/fixtures.ts';
import { testApp } from '../../shell/test-app.ts';
import type { ProjectOverview, WaitingItem } from '../../types.ts';
import { AllTocaView } from './AllTocaView.tsx';
import { leaveFor, wayBack } from './prefs.ts';
import { useWayBack, WayBackBar } from './WayBackBar.tsx';

// Back from another project (B69): the list has the order it had, though the projects are read only
// after the page is up and what you did there changed which one is the most urgent.

const project = (id: string, waitsAs: 'review' | 'stuck'): ProjectOverview => ({
  id,
  name: id,
  storage: 'common',
  current: false,
  paths: [],
  waiting: [
    {
      ...item({ id: 'PED-1', state: 'do__review' }),
      ...(waitsAs === 'stuck'
        ? { turn: 'agent', state: 'do', expiredLease: { holder: 'quill', expiresAt: ago(30) } }
        : {}),
      waitsAs,
      since: ago(30),
      onBoard: true,
      moves: [],
    },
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

// The list of every project, reached in project `here`.
function OnList({ here }: { here: string }) {
  useWayBack(here, { view: 'projects' });
  return null;
}

describe('the way back', () => {
  // By any road: the back link, the rail or the switcher lead to the list of this project or of
  // another, and a way back left standing would show again on the next visit there.
  it.each(['shop', 'studio'])('is forgotten once the list of %s is reached', (here) => {
    leaveFor('game', { order: [], scroll: 0, row: '' });
    const react = createRoot(document.createElement('div'));
    act(() => react.render(<OnList here={here} />));

    expect(wayBack('game')).toBeUndefined();
    act(() => react.unmount());
  });
});

function Back({ projects }: { projects: ProjectOverview[] }) {
  const { back, close } = useWayBack('game', { view: 'toca' }, projects);
  return back ? <WayBackBar back={back} close={close} /> : null;
}

describe('a way back to a project that is gone', () => {
  it('leads to this project’s list instead', () => {
    sessionStorage.setItem(
      'otea.all.back',
      JSON.stringify({ from: '/p/shop/#/projects', to: 'game', at: Date.now() }),
    );
    const host = document.createElement('div');
    const react = createRoot(host);
    const to = (projects: ProjectOverview[]) => {
      act(() => react.render(<Back projects={projects} />));
      return host.querySelector('a')?.getAttribute('href');
    };
    expect(to([project('shop', 'review'), project('game', 'review')])).toBe('/p/shop/#/projects');
    expect(to([project('game', 'review')])).toBe('#/projects');
    act(() => react.unmount());
  });
});

describe('the order on entry', () => {
  // What the desk holds may be half a minute old: an order taken from it would stay while you look.
  it('is taken from a read made since the view opened', async () => {
    const fresh = [project('game', 'review'), project('studio', 'stuck')];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(fresh)));
    const host = document.createElement('div');
    document.body.append(host);
    const react = createRoot(host);
    const draw = (projects: ProjectOverview[]) =>
      act(async () => {
        react.render(
          <AppTestProvider value={testApp({ now: NOW, route: { view: 'projects' }, projects })}>
            <AllTocaView />
          </AppTestProvider>,
        );
      });
    // Read before the studio's agent got stuck.
    await draw([project('game', 'review'), { ...project('studio', 'stuck'), waiting: [] }]);
    await draw(fresh);

    const heads = [...host.querySelectorAll('button[data-project]')];
    expect(heads.map((each) => each.getAttribute('data-project'))).toEqual(['studio', 'game']);
    act(() => react.unmount());
    host.remove();
  });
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
