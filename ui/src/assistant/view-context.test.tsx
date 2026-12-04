// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { item, NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer, typeInto } from '../test-dom.tsx';
import { Composer } from '../views/hablar/Composer.tsx';
import { ContextChip, SentContext } from './ContextChip.tsx';
import {
  contextKey,
  contextOf,
  contextWords,
  FILTER_CHARS,
  filterText,
  type MessageContext,
} from './view-context.ts';

// What the person is looking at goes with what they write to the assistant as exact ids, and the
// chip above the box says that same fact in words: the chip is made from the payload, never beside
// it, so it cannot say what is not sent.

const review = item({ id: 'CAM-4', title: 'Botón rojo', turn: 'human', state: 'review' });
const data = { items: [review], typeOf: () => undefined, waiting: 3 };

describe('what is in view, as the payload says it', () => {
  it('names the open item over anything else, on every view that lists items', () => {
    const want = { view: 'item', items: ['CAM-4'] };
    expect(contextOf({ view: 'toca', item: 'CAM-4' })).toEqual(want);
    expect(contextOf({ view: 'board', board: 'Cambios', item: 'CAM-4' })).toEqual(want);
    expect(contextOf({ view: 'triage', item: 'CAM-4' })).toEqual(want);
  });

  it('names the board with its filters, and Te toca, and the pass of reviews', () => {
    expect(contextOf({ view: 'board', board: 'Cambios' })).toEqual({
      view: 'board',
      board: 'Cambios',
    });
    expect(
      contextOf({ view: 'board', board: 'Cambios' }, { state: ['review', 'fixing'], who: ['sol'] }),
    ).toEqual({ view: 'board', board: 'Cambios', filter: 'state: review, fixing · who: sol' });
    expect(contextOf({ view: 'toca' })).toEqual({ view: 'toca' });
    expect(contextOf({ view: 'atasco' })).toEqual({ view: 'toca' });
    expect(contextOf({ view: 'triage' })).toEqual({ view: 'triage' });
  });

  // D-28e977 (real-n2): the chip said «Review one by one» and not which card was on screen.
  it('names the card on top while reviewing one by one, in the payload as the chip', () => {
    expect(contextOf({ view: 'triage' }, undefined, 'CAM-4')).toEqual({
      view: 'triage',
      items: ['CAM-4'],
    });
    // An item opened from the pass is the item in view, as it is anywhere.
    expect(contextOf({ view: 'triage', item: 'CAM-9' }, undefined, 'CAM-4')).toEqual({
      view: 'item',
      items: ['CAM-9'],
    });
    const words = contextWords({ view: 'triage', items: ['CAM-4'] }, data);
    expect(words.text).toContain('Review one by one');
    expect(words.text).toContain('CAM-4 · Botón rojo');
    expect(words.to).toEqual({ item: 'CAM-4' });
    // With no card (all decided) it is the pass itself.
    expect(contextWords({ view: 'triage' }, data).to).toEqual({ view: 'triage' });
  });

  it('is nothing where nothing meaningful is in view', () => {
    for (const route of [
      { view: 'hablar' },
      { view: 'settings' },
      { view: 'preferences' },
      { view: 'projects' },
      { view: 'performance' },
    ] as const)
      expect(contextOf(route), route.view).toBeNull();
  });

  it('keeps the filter within the bound the server holds it to', () => {
    const long = { key: Array.from({ length: 100 }, (_, i) => `value-${i}`) };
    expect(filterText(long).length).toBeLessThanOrEqual(FILTER_CHARS);
    expect(filterText({ empty: [] })).toBe('');
    expect(filterText(undefined)).toBe('');
  });

  it('tells a moved context from the same page by its key', () => {
    expect(contextKey({ view: 'toca' })).toBe(contextKey({ view: 'toca' }));
    expect(contextKey({ view: 'toca' })).not.toBe(contextKey({ view: 'triage' }));
    expect(contextKey(null)).toBe('');
  });
});

describe('the words that say it', () => {
  beforeEach(() => setLanguage('es'));
  afterEach(() => setLanguage('en'));

  it('says an item by its id, title and where it stands, and a board by its name and filter', () => {
    const words = contextWords({ view: 'item', items: ['CAM-4'] }, data);
    expect(words.text).toMatch(/^CAM-4 · Botón rojo \(.+ · tu turno\)$/);
    expect(words.to).toEqual({ item: 'CAM-4' });
    expect(contextWords({ view: 'board', board: 'Cambios', filter: 'who: sol' }, data).text).toBe(
      'Tablero Cambios · filtro who: sol',
    );
    expect(contextWords({ view: 'toca' }, data).text).toBe('Te toca · 3 pendientes');
  });

  it('names an item by its id when it is not there any more, never by anything else', () => {
    expect(contextWords({ view: 'item', items: ['CAM-9'] }, data).text).toBe('CAM-9');
  });

  it('leaves where the item stands out of what the thread shows beside a sent message', () => {
    expect(contextWords({ view: 'item', items: ['CAM-4'] }, data, { state: false }).text).toBe(
      'CAM-4 · Botón rojo',
    );
  });
});

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

const app = () => testApp({ now: NOW, all: [review] });

describe('the chip and the payload are one fact', () => {
  it('renders the words made from the very payload it will send, and a tap removes it', async () => {
    setLanguage('es');
    const context: MessageContext = { view: 'item', items: ['CAM-4'] };
    let removed = 0;
    page = mount(
      <AppTestProvider value={app()}>
        <ContextChip context={context} onRemove={() => removed++} />
      </AppTestProvider>,
    );
    await settle();
    const shown = page.root.querySelector('.ctx-v')?.textContent ?? '';
    expect(shown).toContain('CAM-4');
    expect(shown).toContain('Botón rojo');
    // A reader hears the same as the eye reads, and the way to remove it has a name.
    const x = page.root.querySelector('.ctx-x') as HTMLButtonElement;
    expect(x.getAttribute('aria-label')).toBe('No enviar lo que estás viendo');
    x.click();
    expect(removed).toBe(1);
  });

  it('shows a sent message’s chip with the same ids, as a tap that goes there', async () => {
    page = mount(
      <AppTestProvider value={app()}>
        <SentContext context={{ view: 'item', items: ['CAM-4'] }} />
      </AppTestProvider>,
    );
    await settle();
    expect(page.root.textContent).toBe('Viewing CAM-4 · Botón rojo');
  });
});

describe('what the box sends', () => {
  const send = async (context: MessageContext | null) => {
    const sent = stubServer();
    page = mount(
      <AppTestProvider value={app()}>
        <Composer context={context} onSent={() => undefined} />
      </AppTestProvider>,
    );
    await settle();
    const box = page.root.querySelector('.hb-composer textarea') as HTMLTextAreaElement;
    await typeInto(box, 'ponlo en azul');
    (page.root.querySelector('.hb-send') as HTMLButtonElement).click();
    await settle();
    return sent.find((request) => request.url.endsWith('/api/conversation/messages'));
  };

  it('carries the context as exact ids with the words', async () => {
    const request = await send({ view: 'item', items: ['CAM-4'] });
    expect(request?.body).toEqual({
      text: 'ponlo en azul',
      context: { view: 'item', items: ['CAM-4'] },
    });
  });

  it('carries none once the chip is removed: nothing is sent that is not shown', async () => {
    const request = await send(null);
    expect(request?.body).toEqual({ text: 'ponlo en azul' });
  });
});
