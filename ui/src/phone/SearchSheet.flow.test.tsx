// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { ago, item } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { pushEscape } from '../kit/escape.ts';
import { mount, press, settle, typeInto } from '../test-dom.tsx';
import { SearchSheet } from './SearchSheet.tsx';
import { closeSearch, openSearch, searchNow } from './search-open.ts';

// P7-F2: the phone searches its items: type, see them as rows, open one.

const opened: string[] = [];
const app = {
  now: Date.parse(ago(0)),
  all: [
    item({ id: 'CAM-1', collection: 'Cambios', title: 'Corregir el login' }),
    item({ id: 'CAM-2', collection: 'Cambios', title: 'Añadir modo oscuro' }),
  ],
  collectionOf: () => undefined,
  route: { view: 'toca' },
  phone: true,
  openItem: (id: string) => opened.push(id),
} as unknown as App;

beforeEach(() => {
  setLanguage('en');
  opened.length = 0;
});
afterEach(() => closeSearch());

const field = () => document.querySelector<HTMLInputElement>('input.srch-input');
const rows = () => [...document.querySelectorAll('.srow')].map((row) => row.textContent);

describe('the phone search sheet', () => {
  it('offers the rules tab by its name and finds a rule by its words, with its list', async () => {
    const rule = (ref: string, text: string) => ({ ref, text });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://127.0.0.1').pathname;
      const body = path.endsWith('/rules')
        ? {
            general: [rule('g1', 'Show me captures')],
            project: [rule('p1', 'Login copy is short')],
          }
        : { messages: [] };
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      });
    });
    const went: unknown[] = [];
    const view = mount(
      <AppTestProvider value={{ ...app, go: (to: unknown) => void went.push(to) } as App}>
        <SearchSheet />
      </AppTestProvider>,
    );
    await settle();
    openSearch();
    await settle();
    await typeInto(field(), 'reglas');
    await settle();
    expect(rows()).toEqual([expect.stringContaining('Rules')]);
    await press(document.querySelector('.srow'));
    expect(went).toEqual([{ view: 'hablar', rules: {} }]);

    openSearch();
    await settle();
    await typeInto(field(), 'captures');
    await settle();
    expect(rows()).toEqual(['Show me capturesGeneral rule']);
    await press(document.querySelector('.srow'));
    expect(went.at(-1)).toEqual({ view: 'hablar', rules: { list: 'general', rule: 'g1' } });

    // Items stay first.
    openSearch();
    await settle();
    await typeInto(field(), 'login');
    await settle();
    expect(rows()[0]).toContain('CAM-1');
    expect(rows()[1]).toContain('Rule of this project');
    view.unmount();
    vi.unstubAllGlobals();
  });

  it('offers no rules of an earlier opening when the new read fails', async () => {
    let down = false;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://127.0.0.1').pathname;
      if (down && path.endsWith('/rules')) return new Response('', { status: 500 });
      const body = path.endsWith('/rules')
        ? { general: [], project: [{ ref: 'p1', text: 'Login copy is short' }] }
        : { messages: [] };
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      });
    });
    const view = mount(
      <AppTestProvider value={app}>
        <SearchSheet />
      </AppTestProvider>,
    );
    await settle();
    openSearch();
    await settle();
    await typeInto(field(), 'short');
    await settle();
    expect(rows()).toHaveLength(1);
    await act(async () => closeSearch());
    down = true;
    await act(async () => openSearch());
    await settle();
    await typeInto(field(), 'short');
    await settle();
    expect(rows()).toEqual([]);
    view.unmount();
    vi.unstubAllGlobals();
  });

  it('finds items by their words and opens the one pressed, blank on each opening', async () => {
    const view = mount(
      <AppTestProvider value={app}>
        <SearchSheet />
      </AppTestProvider>,
    );
    await settle();
    openSearch();
    await settle();
    expect(rows()).toEqual([]);

    await typeInto(field(), 'anadir');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('Añadir modo oscuro');
    expect(rows()[0]).toContain('CAM-2');

    await typeInto(field(), 'zzzz');
    expect(document.querySelector('.srch-note')?.textContent).toContain('zzzz');

    await typeInto(field(), 'login');
    await press(document.querySelector('.srow'));
    expect(opened).toEqual(['CAM-1']);

    // Opened again: blank, nothing left from the last search.
    openSearch();
    await settle();
    expect(field()?.value).toBe('');
    view.unmount();
  });

  // The search is opened from the keyboard, so it answers it: arrows and Enter, the first chosen.
  it('chooses the first result from the start and opens the one the arrows reach', async () => {
    const view = mount(
      <AppTestProvider value={{ ...app, phone: false } as App}>
        <SearchSheet />
      </AppTestProvider>,
    );
    await settle();
    openSearch();
    await settle();
    await typeInto(field(), 'CAM');
    const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    // What a screen reader is told: the field names the chosen row of its list.
    const chosen = () => {
      const id = field()?.getAttribute('aria-activedescendant') ?? '';
      const row = document.getElementById(id);
      expect(row?.getAttribute('aria-selected')).toBe('true');
      expect(options().filter((o) => o.getAttribute('aria-selected') === 'true')).toHaveLength(1);
      expect(document.getElementById(field()?.getAttribute('aria-controls') ?? '')).not.toBeNull();
      return options().indexOf(row as HTMLElement);
    };
    const key = (name: string) =>
      act(async () => {
        field()?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
      });
    expect(options()).toHaveLength(2);
    expect(chosen()).toBe(0);
    await key('ArrowDown');
    expect(chosen()).toBe(1);
    await key('ArrowDown');
    expect(chosen()).toBe(1);
    await key('ArrowUp');
    expect(chosen()).toBe(0);
    await key('ArrowDown');
    const second = options()[1]?.textContent ?? '';
    await key('Enter');
    expect(second).toContain(opened[0]);
    view.unmount();
  });

  // The desk had no way to find an item: not a button, not a key.
  it('opens on the desk with Ctrl+K, finds, opens, and closes on the same keys', async () => {
    const view = mount(
      <AppTestProvider value={{ ...app, phone: false } as App}>
        <SearchSheet />
      </AppTestProvider>,
    );
    await settle();
    const chord = () =>
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }),
      );
    chord();
    await settle();
    await typeInto(field(), 'login');
    await press(document.querySelector('.srow'));
    expect(opened).toEqual(['CAM-1']);
    chord();
    await settle();
    expect(searchNow()).toBe(true);
    chord();
    await settle();
    expect(searchNow()).toBe(false);
    view.unmount();
  });

  // What the person is in the middle of keeps the keys: a result picked from a search opened over it
  // would take them to another page under it. The conversation's own box is the exception.
  it('does not open over a layer or from an editor, and does from the conversation’s box', async () => {
    const view = mount(
      <AppTestProvider value={{ ...app, phone: false } as App}>
        <SearchSheet />
        <input className="other" />
        <div className="hb-composer">
          <textarea />
        </div>
      </AppTestProvider>,
    );
    await settle();
    const chord = async (on: Element | Document, o: KeyboardEventInit = { ctrlKey: true }) => {
      const event = new KeyboardEvent('keydown', {
        key: 'k',
        bubbles: true,
        cancelable: true,
        ...o,
      });
      (on as EventTarget).dispatchEvent(event);
      await settle();
      return event;
    };
    const focused = (selector: string) => {
      const el = view.root.querySelector<HTMLElement>(selector) as HTMLElement;
      el.focus();
      return el;
    };

    for (const layer of ['dialog', 'pop', 'drawer', 'intake'] as const) {
      const close = pushEscape(layer, () => undefined);
      const event = await chord(document);
      expect([layer, searchNow(), event.defaultPrevented]).toEqual([layer, false, false]);
      close();
    }
    await chord(focused('.other'));
    expect(searchNow()).toBe(false);

    // An open item and a notice are no layer over what is being done.
    const open = pushEscape('detail', () => undefined);
    await chord(document);
    expect(searchNow()).toBe(true);
    closeSearch();
    await settle();
    open();

    await chord(focused('.hb-composer textarea'));
    expect(searchNow()).toBe(true);
    closeSearch();
    view.unmount();
  });

  // On a Mac Ctrl+K deletes to the end of the line in a text field.
  it('takes only ⌘K on a Mac', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const view = mount(
      <AppTestProvider value={{ ...app, phone: false } as App}>
        <SearchSheet />
      </AppTestProvider>,
    );
    await settle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    await settle();
    expect(searchNow()).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
    await settle();
    expect(searchNow()).toBe(true);
    closeSearch();
    view.unmount();
    vi.restoreAllMocks();
  });

  // Field study 3: «backoff» found no item after a consultation about backoff; consultations live
  // in Hablar, and the search looked only at items.
  it('finds a consultation in Hablar and opens it at its moment', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input), 'http://x');
      const search = url.searchParams.get('search');
      const messages =
        search === 'backoff'
          ? [
              {
                id: 7,
                root: 7,
                author: 'person',
                by: 'tú',
                kind: 'consultation',
                text: '¿Conviene un backoff exponencial para los reintentos?',
                at: ago(30),
                attachments: [],
                links: [],
              },
            ]
          : [];
      return new Response(JSON.stringify({ messages, more: false, assistant: null }), {
        headers: { 'content-type': 'application/json' },
      });
    });
    const went: unknown[] = [];
    const here = { ...app, go: (route: unknown) => void went.push(route) } as unknown as App;
    const view = mount(
      <AppTestProvider value={here}>
        <SearchSheet />
      </AppTestProvider>,
    );
    await settle();
    openSearch();
    await settle();
    await typeInto(field(), 'backoff');
    await vi.waitFor(() => expect(document.querySelector('.srow.talk')).not.toBeNull());
    const hit = document.querySelector('.srow.talk');
    expect(hit?.textContent).toContain('backoff exponencial');
    expect(hit?.textContent).toContain('consultation');
    await press(hit);
    expect(went).toEqual([{ view: 'hablar', turn: 7 }]);
    vi.unstubAllGlobals();
    view.unmount();
  });

  // G3: the line a screen reader hears when the results change counted the items alone.
  it('counts what it found in Hablar in the line it reads out, with the items', async () => {
    vi.stubGlobal('fetch', async () => {
      const said = {
        id: 7,
        root: 7,
        author: 'person',
        by: 'tú',
        kind: 'consultation',
        text: '¿Y si el login falla?',
        at: ago(30),
        attachments: [],
        links: [],
      };
      return new Response(JSON.stringify({ messages: [said], more: false, assistant: null }), {
        headers: { 'content-type': 'application/json' },
      });
    });
    const view = mount(
      <AppTestProvider value={app}>
        <SearchSheet />
      </AppTestProvider>,
    );
    await settle();
    openSearch();
    await settle();
    await typeInto(field(), 'login');
    await vi.waitFor(() => expect(document.querySelector('.srow.talk')).not.toBeNull());

    expect(document.querySelector('.srch-count')?.textContent).toBe('1 item · 1 in Assistant');

    // Only a hit in Hablar: the line is there too, naming it.
    await typeInto(field(), 'falla');
    await vi.waitFor(() => expect(document.querySelector('.srow.talk')).not.toBeNull());
    expect(document.querySelector('.srch-count')?.textContent).toBe('1 in Assistant');
    vi.unstubAllGlobals();
    view.unmount();
  });
});
