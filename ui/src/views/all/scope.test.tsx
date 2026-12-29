// @vitest-environment happy-dom
// «Te toca» is one entry: its view switches between this project and all of them, and the project
// selector is the other way in.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { momentOf } from '../../guide/moments.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { navOn } from '../../phone/NavSheet.tsx';
import { tabOn } from '../../phone/TabBar.tsx';
import { Rail } from '../../shell/Rail.tsx';
import { railKey } from '../../shell/rail-model.ts';
import { ProjectMenuBody } from '../../shell/Topbar.tsx';
import { renderIn, testApp } from '../../shell/test-app.ts';
import { projectRows } from '../../shell/topbar-model.ts';
import type { ProjectOverview, WaitingItem } from '../../types.ts';
import { TocaView } from '../toca/TocaView.tsx';
import { AllTocaView } from './AllTocaView.tsx';

beforeEach(() => {
  setLanguage('es');
  vi.stubGlobal('fetch', async () => new Response('[]', { status: 200 }));
});
afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
});

const project = (id: string, over: Partial<ProjectOverview> = {}): ProjectOverview => ({
  id,
  name: id,
  storage: 'common',
  current: false,
  paths: [],
  waiting: [],
  asking: [],
  withAgents: 0,
  open: 0,
  ...over,
});
const waits = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `PED-${i}` }) as WaitingItem);
const two = [project('shop', { current: true }), project('game', { asking: [] })];
const withNote = [
  two[0] as ProjectOverview,
  project('game', {
    asking: [{ kind: 'note', ref: 'B-1', title: 'x', since: '2026-01-01T00:00:00Z', by: 'r' }],
  }),
];

const switchOf = (html: string) => {
  const page = document.createElement('div');
  page.innerHTML = html;
  const box = page.querySelector('[data-guide="everywhere"]');
  return [...(box?.querySelectorAll('[role="radio"]') ?? [])].map((b) => ({
    said: b.textContent,
    on: b.getAttribute('aria-checked') === 'true',
  }));
};

describe('the switch at the top of Te toca', () => {
  it('stands on this project’s page and on every one’s, each saying its number', () => {
    const here = renderIn(testApp({ projects: withNote }), <TocaView />);
    expect(switchOf(here)).toEqual([
      { said: 'Este proyecto 0', on: true },
      { said: 'Todos 1', on: false },
    ]);
    const all = renderIn(
      testApp({ projects: withNote, route: { view: 'projects' } }),
      <AllTocaView />,
    );
    expect(switchOf(all)).toEqual([
      { said: 'Este proyecto 0', on: false },
      { said: 'Todos 1', on: true },
    ]);
    // One title, the same on both.
    expect(all).toMatch(/<h1[^>]*>Te toca<\/h1>/);
  });

  // Under the title and its line, so the title stands in one place whatever the scope.
  it('stands under the title and its line, the grouping in the same row on every one’s', () => {
    for (const html of [
      renderIn(testApp({ projects: two }), <TocaView />),
      renderIn(testApp({ projects: two, route: { view: 'projects' } }), <AllTocaView />),
    ]) {
      const page = document.createElement('div');
      page.innerHTML = html;
      const head = [...(page.querySelector('.head')?.children ?? [])].map((el) => el.className);
      expect(head.slice(0, 4)).toEqual(['kicker', 'display', 'dek', 'toca-bar']);
    }
    const all = document.createElement('div');
    all.innerHTML = renderIn(
      testApp({ projects: two, route: { view: 'projects' } }),
      <AllTocaView />,
    );
    expect(all.querySelectorAll('.toca-bar [role="radiogroup"]')).toHaveLength(2);
    expect(all.querySelector('.head a')).toBeNull();
  });

  it('is not there with one project', () => {
    const html = renderIn(testApp({ projects: [two[0] as ProjectOverview] }), <TocaView />);
    expect(switchOf(html)).toEqual([]);
  });

  // The other scope is another view: its switch is a new one, and focus must not fall to the body.
  it('keeps the focus on the chosen scope, and takes none when the address changed alone', () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    const show = (view: 'toca' | 'projects') => {
      const app = testApp({
        projects: two,
        route: { view },
        go: (to) => show(to.view === 'projects' ? 'projects' : 'toca'),
      });
      act(() =>
        root.render(
          <AppTestProvider value={app}>
            {view === 'toca' ? <TocaView /> : <AllTocaView />}
          </AppTestProvider>,
        ),
      );
    };
    const radios = () => [
      ...document.querySelectorAll<HTMLButtonElement>('[data-guide="everywhere"] [role="radio"]'),
    ];

    show('toca');
    show('projects');
    expect(document.activeElement).toBe(document.body);
    show('toca');
    act(() => radios()[1]?.click());
    expect(document.activeElement).toBe(radios()[1]);
    act(() => radios()[0]?.click());
    expect(document.activeElement).toBe(radios()[0]);

    act(() => root.unmount());
    document.body.innerHTML = '';
  });
});

describe('the menu', () => {
  it('has one Te toca, lit on every project’s list too', () => {
    const page = document.createElement('div');
    page.innerHTML = renderIn(testApp({ projects: two }), createElement(Rail));
    const named = [...page.querySelectorAll('.nrow .lb')].filter((row) =>
      row.textContent?.includes('Te toca'),
    );
    expect(named).toHaveLength(1);
    expect(railKey({ view: 'projects' })).toBe('toca');
    expect(tabOn({ view: 'projects' })).toBe('toca');
    expect(navOn({ view: 'projects' })).toBe('toca');
  });

  it('opens every project from the selector, with its number and what it leaves out', () => {
    const projects = [
      two[0] as ProjectOverview,
      project('game', { waiting: waits(2) }),
      project('gone', { unavailable: 'missing' }),
    ];
    const app = testApp({ projects });
    const { rows, total } = projectRows(app.project as never, projects, 3);
    const html = renderIn(
      app,
      <ProjectMenuBody project="shop" rows={rows} total={total} onClose={() => {}} />,
    );
    const page = document.createElement('div');
    page.innerHTML = html;
    const row = page.querySelector('.prow');
    expect(row?.querySelector('.pn')?.textContent).toBe('Todo lo que te toca');
    // The number once in sight, with its words for a screen reader.
    expect(row?.querySelector('.pw > [aria-hidden]:not(.dot)')?.textContent).toBe('5');
    expect(row?.querySelector('.pw .visually-hidden')?.textContent).toBe('5 te tocan');
    expect(row?.querySelector('.unread-mark')).not.toBeNull();
    expect(row?.textContent).toContain('No se pudo leer gone.');
  });

  it('has exactly one row in the selector that leads to every project’s Te toca', () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const went: unknown[] = [];
    const app = testApp({ projects: two, go: (to) => void went.push(to) });
    const { rows, total } = projectRows(app.project as never, two, 0);
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    act(() =>
      root.render(
        <AppTestProvider value={app}>
          <ProjectMenuBody project="shop" rows={rows} total={total} onClose={() => {}} />
        </AppTestProvider>,
      ),
    );
    for (const row of document.querySelectorAll<HTMLButtonElement>('button.prow'))
      act(() => row.click());

    expect(went.filter((to) => JSON.stringify(to) === '{"view":"projects"}')).toHaveLength(1);
    act(() => root.unmount());
    document.body.innerHTML = '';
  });
});

describe('the guide', () => {
  it('lights the switch, on the desk and on the phone', () => {
    expect(momentOf('everywhere').lights).toEqual({ desk: ['everywhere'], phone: ['everywhere'] });
  });
});
