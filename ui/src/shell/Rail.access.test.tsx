// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { item } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../test-dom.tsx';
import type { CollectionView, ProjectOverview } from '../types.ts';
import { Rail } from './Rail.tsx';
import { testApp } from './test-app.ts';

// Pilot 1 (a1): the rail read as «se Hablar», «Te toca 1 1», and a board's row was a button with
// another button inside it. A row is one control, named by its words and what waits in it, and its
// «+» is a control beside it.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  // A row chosen with the keys waits for animation frames to focus the page: none runs on its own
  // here, so a frame left by one test never moves the focus in another.
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }),
  );
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const board = (name: string) => ({ name, icon: null, types: [] }) as unknown as CollectionView;

// What a screen reader says of a node: its words, less what is hidden from it.
const heard = (el: Element): string =>
  [...el.childNodes]
    .map((node) =>
      node instanceof Element
        ? node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('hidden')
          ? ''
          : heard(node)
        : (node.textContent ?? ''),
    )
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

const open = async (go = vi.fn()) => {
  page = mount(
    <AppTestProvider
      value={testApp({
        go,
        all: [item({ id: 'E1', collection: 'Errores', turn: 'human' })],
        collections: [board('Errores')],
        route: { view: 'toca' },
      })}
    >
      <Rail />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
};

describe('the assistant’s row when the desk has lost Otea', () => {
  it('says nothing of where the assistant stands', async () => {
    const assistant = {
      name: 'quill',
      state: 'connected' as const,
      since: null,
      pending: 0,
      waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
    };
    const row = async (pcLost: boolean) => {
      page?.unmount();
      page = mount(
        <AppTestProvider value={testApp({ assistant, pcLost, route: { view: 'toca' } })}>
          <Rail />
        </AppTestProvider>,
      );
      await settle();
      return page.root.querySelector('.nrow[data-k="hablar"]')?.outerHTML;
    };
    expect(await row(false)).toContain('quill está conectado');
    expect(await row(true)).not.toContain('quill');
  });
});

describe('the rail for a screen reader', () => {
  it('reads each row as its words and what waits in it, nothing doubled', async () => {
    const root = await open();
    const row = (k: string) => root.querySelector(`.nrow[data-k="${k}"]`) as HTMLElement;
    expect(heard(row('hablar'))).toBe('Asistente');
    expect(heard(row('toca'))).toBe('Te toca, 1 pendiente');
    expect(row('atasco')).toBeNull();
    expect(heard(row('board:Errores'))).toContain('Errores');
    expect(heard(row('board:Errores'))).not.toMatch(/\d \/ \d/);
  });

  // The number of every project's Te toca leaves out a project that cannot be read: it says so.
  it('says which project the number of every one leaves out, and marks it', async () => {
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
    page = mount(
      <AppTestProvider
        value={testApp({
          route: { view: 'toca' },
          projects: [
            project('shop', { current: true }),
            project('Gone', { unavailable: 'The data is missing' }),
          ],
        })}
      >
        <Rail />
      </AppTestProvider>,
    );
    await settle();
    const all = page.root.querySelector('.nrow[data-k="all"]') as HTMLElement;
    expect(heard(all)).toContain('No se pudo leer Gone.');
    expect(all.getAttribute('data-tip')).toContain('No se pudo leer Gone.');
    expect(all.querySelector('.unread-mark')).not.toBeNull();
  });

  it('has no control inside another: a row is one button, and its «+» stands beside it', async () => {
    const root = await open();
    for (const row of root.querySelectorAll('.nrow')) {
      expect(row.hasAttribute('role'), row.getAttribute('data-k') ?? '').toBe(false);
      expect(row.querySelectorAll('button, a[href]').length).toBeGreaterThanOrEqual(1);
    }
    expect(root.querySelectorAll('[role="button"] button, [role="button"] a')).toHaveLength(0);
    const errores = root.querySelector('.nrow[data-k="board:Errores"]') as HTMLElement;
    const names = [...errores.querySelectorAll('button')].map(
      (b) => heard(b) || b.getAttribute('aria-label'),
    );
    expect(names).toHaveLength(2);
    expect(names[1]).toBe('Nuevo ítem en Errores');
  });

  it('goes to the view with the row’s button, and marks the one in view', async () => {
    const go = vi.fn();
    const root = await open(go);
    const toca = root.querySelector('.nrow[data-k="toca"] button') as HTMLElement;
    expect(toca.getAttribute('aria-current')).toBe('page');
    await press(root.querySelector('.nrow[data-k="hablar"] button'));
    expect(go).toHaveBeenCalledWith({ view: 'hablar' });
  });

  // D-ab7560: Enter on a row left the focus there, nine Tabs from the first review.
  it('takes the focus to the page chosen with the keys, and leaves a pointer where it is', async () => {
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
      run();
      return 0;
    });
    const main = document.createElement('main');
    main.className = 'main';
    main.innerHTML = '<div class="view"><h1>Te toca</h1></div>';
    document.body.append(main);
    try {
      const root = await open();
      const hablar = root.querySelector('.nrow[data-k="hablar"] button') as HTMLElement;
      await act(async () => {
        hablar.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      });
      expect(document.activeElement).toBe(document.body);

      await act(async () => {
        hablar.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      });
      expect(document.activeElement).toBe(main.querySelector('h1'));
    } finally {
      main.remove();
    }
  });
});
