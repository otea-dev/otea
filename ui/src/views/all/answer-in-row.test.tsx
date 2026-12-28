// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { ago, item, NOW } from '../../derive/fixtures.ts';
import { testApp } from '../../shell/test-app.ts';
import type { ProjectOverview, WaitingItem } from '../../types.ts';
import { AllTocaView } from './AllTocaView.tsx';

// A question answered in its row (B69) is answered in its project, and so is its Undo, though every
// project numbers its items alike.

const toasts: { undo?: () => void }[] = [];
vi.mock('../../kit/pop/toast.tsx', async (actual) => ({
  ...(await actual<object>()),
  toast: (options: { undo?: () => void }) => toasts.push(options),
}));

const asking = (id: string, option: string): ProjectOverview => ({
  id,
  name: id,
  storage: 'common',
  current: false,
  paths: [],
  waiting: [
    {
      ...item({ id: 'PED-1' }),
      waitsAs: 'question',
      since: ago(3),
      onBoard: true,
      moves: [],
      asks: { question: 1, by: 'quill', text: 'Which?', options: [option], at: ago(3) },
    },
  ] as WaitingItem[],
  asking: [],
  withAgents: 0,
  open: 1,
});

afterEach(() => {
  toasts.length = 0;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('a question of another project, answered in its row', () => {
  it('goes to that project, and so does its Undo', async () => {
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string }) => {
      if (init?.method && init.method !== 'GET') sent.push(url);
      // The view reads the projects as it opens.
      const body = url.endsWith('/api/projects') ? '[]' : '{}';
      return new Response(body, { headers: { 'content-type': 'application/json' } });
    });
    localStorage.setItem('otea.all', JSON.stringify({ mode: 'all', open: {} }));
    const host = document.createElement('div');
    document.body.append(host);
    const react = createRoot(host);
    const projects = [asking('game', 'Green'), asking('shop', 'Blue')];
    act(() => {
      react.render(
        <AppTestProvider value={testApp({ now: NOW, route: { view: 'projects' }, projects })}>
          <AllTocaView />
        </AppTestProvider>,
      );
    });

    const blue = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Blue'));
    await act(async () => blue?.click());
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^\/p\/shop\/api\/items\/PED-1\//);

    await act(async () => toasts.at(-1)?.undo?.());
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatch(/^\/p\/shop\/api\/items\/PED-1\//);

    act(() => react.unmount());
    host.remove();
  });
});
