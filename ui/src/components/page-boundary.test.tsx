// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LANGUAGE_KEY } from '../i18n/i18n.ts';
import { buttonNamed, press, settle, stubServer } from '../test-dom.tsx';

// A part of the page that throws with no net of its own: the page says so instead of going blank.
vi.mock('../App.tsx', () => ({
  App: () => {
    throw new Error('the page broke');
  },
}));
vi.mock('./PairScreen.tsx', () => ({
  PairScreen: () => {
    throw new Error('the pairing broke');
  },
}));

const KEPT = {
  'otea.review.drafts': JSON.stringify([['demo:itm-1', [['n1', { text: 'the note' }]]]]),
  'otea.sendBack.itm-1.draft': 'why it goes back',
};

beforeEach(() => {
  for (const [key, value] of Object.entries(KEPT)) localStorage.setItem(key, value);
  // What React says of an error a boundary contained.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
  vi.resetModules();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// The page as main.tsx draws it.
async function open(language: 'en' | 'es', path: string): Promise<HTMLElement> {
  localStorage.setItem(LANGUAGE_KEY, language);
  window.history.replaceState(null, '', path);
  document.body.innerHTML = '<div id="root"></div>';
  await act(() => import('../main.tsx'));
  await settle();
  return document.body;
}

describe('a page that fails says so', () => {
  it.each([
    ['en', '/p/demo/', 'Something failed', 'Reload'],
    ['es', '/p/demo/', 'Algo falló', 'Recargar'],
    ['es', '/pair', 'Algo falló', 'Recargar'],
  ] as const)('in %s at %s, offers a reload and keeps what was typed', async (...row) => {
    const [language, path, title, reload] = row;
    const reloaded = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    const body = await open(language, path);

    const said = body.querySelector('[role="alert"][data-page-failed]');
    expect(said?.textContent).toContain(title);
    await press(buttonNamed(body, reload));
    expect(reloaded).toHaveBeenCalledTimes(1);
    for (const [key, value] of Object.entries(KEPT)) expect(localStorage.getItem(key)).toBe(value);
  });

  it('lets an invited person send a comment from there, as an error with its data', async () => {
    stubServer((path) => {
      if (path === '/p/demo/api/reports') return { available: true, invited: true, name: 'Ana' };
      if (path === '/p/demo/api/reports/draft') return { draft: null };
      if (path === '/p/demo/api/reports/mine') return { outcome: 'off' };
      if (path === '/p/demo/api/report-data')
        return { system: 'Windows 11', window: 'browser 1024x768', page: 'toca', errors: [] };
      return undefined;
    });
    const body = await open('es', '/p/demo/');
    await settle();

    await press(buttonNamed(body, 'Enviar comentario'));
    await settle();
    await settle();
    await press(buttonNamed(body, 'Seguir sin imagen'));
    await settle();
    await settle();
    const dialog = body.querySelector('[role="dialog"]');
    expect(dialog?.querySelector('select')?.value).toBe('bug');
    expect(dialog?.querySelector<HTMLInputElement>('input.ck')?.checked).toBe(true);
    expect(dialog?.querySelector('.rep-data')?.textContent).toContain('«Te toca»');
  });

  it('with no invitation offers only the reload, also when asking for it fails', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('nobody there');
    });
    const body = await open('es', '/p/demo/');
    await settle();
    expect([...body.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Recargar']);
  });
});
