import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { textOf } from '../html-text.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { captureTarget, TabBarView, type TabBarViewProps, tabBarFor, tabOn } from './TabBar.tsx';

afterEach(() => setLanguage('en'));

const ws = { intake: null, activity: false };

const props = (o: Partial<TabBarViewProps> = {}): TabBarViewProps => ({
  on: 'toca',
  toca: 2,
  panelOpen: false,
  asked: 0,
  status: 'sol is listening',
  onToca: () => {},
  onHablar: () => {},
  onPanel: () => {},
  ...o,
});
const render = (p: TabBarViewProps) => renderToStaticMarkup(createElement(TabBarView, p));
const text = textOf;

describe('tabBarFor (mock 1, 4)', () => {
  it('stands on every page of the project', () => {
    for (const view of ['toca', 'atasco', 'triage', 'settings', 'projects'] as const)
      expect(tabBarFor({ view }, ws), view).toBe(true);
    expect(tabBarFor({ view: 'board', board: 'Tareas' }, ws)).toBe(true);
    expect(tabBarFor({ view: 'studio', page: { kind: 'boards' } }, ws)).toBe(true);
  });

  it('goes while an item, the new item page or the activity drawer takes the screen', () => {
    expect(tabBarFor({ view: 'toca', item: 'TAR-1' }, ws)).toBe(false);
    expect(tabBarFor({ view: 'toca' }, { ...ws, intake: { board: 'Tareas' } })).toBe(false);
    expect(tabBarFor({ view: 'toca' }, { ...ws, activity: true })).toBe(false);
  });
});

describe('tabOn', () => {
  it('lights Te toca on your lists and Panel on a board', () => {
    expect(tabOn({ view: 'toca' })).toBe('toca');
    expect(tabOn({ view: 'lan' })).toBe('toca');
    expect(tabOn({ view: 'atasco' })).toBe('toca');
    expect(tabOn({ view: 'triage' })).toBe('toca');
    expect(tabOn({ view: 'board', board: 'Tareas' })).toBe('panel');
    expect(tabOn({ view: 'settings' })).toBeNull();
  });

  // Field study 3: Hablar was Panel > Hablar, two taps, on the phone.
  it('lights Hablar on the conversation, whatever turn or note it is open at', () => {
    expect(tabOn({ view: 'hablar' })).toBe('hablar');
    expect(tabOn({ view: 'hablar', turn: 4 })).toBe('hablar');
    expect(tabOn({ view: 'hablar', bandeja: 'B-2' })).toBe('hablar');
  });
});

describe('TabBarView', () => {
  it('is three in a row: Te toca with its count, the assistant’s mark raised in the middle, Panel', () => {
    const html = render(props());
    expect(html).toMatch(/^<nav class="tabbar" aria-label="Navigation">/);
    const order = [
      'data-tab="toca"',
      'Your turn',
      'data-tab="hablar"',
      '<canvas',
      'data-tab="panel"',
    ];
    let at = -1;
    for (const w of order) {
      const i = html.indexOf(w, at + 1);
      expect(i, w).toBeGreaterThan(at);
      at = i;
    }
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toMatch(/class="tbadge"[^>]*>2</);
    // Nuevo ítem is no tab any more: it is in the Panel and on each board.
    expect(html).not.toContain('data-tab="new"');
    // What a reader hears besides the labels is the assistant's status, as the button's description.
    expect(text(html)).toBe('2Your turnAssistantsol is listeningPanel');
    // Like the other two, the assistant's tab is a round with its word under it, in line with the
    // bar (owner, 2026-11-29): the mark sits in its own disc, not raised over the bar's edge.
    expect(html).toMatch(/class="orb-disc"[^>]*>.*<canvas/);
    expect(html).toMatch(/<span class="lb">Assistant<\/span>/);
  });

  // The button has a name and says the assistant's state in words, both read by a reader.
  it('names the assistant’s button and describes it with the assistant’s status', () => {
    const html = render(props({ status: 'sol is listening' }));
    expect(html).toMatch(
      /class="tab orb-btn"[^>]*data-tab="hablar"[^>]*aria-label="Open your assistant"[^>]*aria-describedby="tab-assistant-status"/,
    );
    expect(html).toContain('<span id="tab-assistant-status" hidden="">sol is listening</span>');
  });

  it('badges the assistant’s button with what it asks you, and nothing when it asks nothing', () => {
    expect(render(props({ asked: 0 }))).not.toContain('aria-hidden="true">0');
    const html = render(props({ asked: 2 }));
    expect(html).toMatch(/data-tab="hablar"[\s\S]*?class="tbadge"[^>]*aria-hidden="true">2</);
  });

  // No assistant, or it is away: the button says what to do, in the fault colour's own mark, and keeps
  // its place (the same three buttons); an assistant that is there keeps its name.
  it('says «Connect assistant» while there is none or it is away, and its name otherwise', () => {
    const away = render(props({ connect: true }));
    expect(away).toMatch(
      /data-tab="hablar"[^>]*data-connect=""[^>]*aria-label="Connect assistant"/,
    );
    expect(away).toMatch(/<span class="lb">Connect assistant<\/span>/);
    expect(away.match(/<button/g)).toHaveLength(3);
    const there = render(props({ connect: false }));
    expect(there).not.toContain('data-connect');
    expect(there).toMatch(/<span class="lb">Assistant<\/span>/);
  });

  it('lights the assistant’s button when the conversation is open', () => {
    const html = render(props({ on: 'hablar' }));
    expect(html).toMatch(/class="tab on orb-btn"[^>]*data-tab="hablar"[^>]*aria-current="page"/);
  });

  it('marks where you are and that the panel opens a sheet', () => {
    const html = render(props({ on: 'panel', panelOpen: true }));
    expect(html).toMatch(/<button[^>]*class="tab on"[^>]*data-tab="panel"[^>]*aria-current="page"/);
    expect(html).toMatch(/data-tab="panel"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="true"/);
    expect(html.match(/class="tab on"/g)).toHaveLength(1);
  });

  it('says nothing for nothing waiting', () => {
    expect(render(props({ toca: 0 }))).not.toContain('class="tbadge"');
  });

  it('speaks Spanish', () => {
    setLanguage('es');
    const html = render(props());
    expect(html).toContain('aria-label="Navegación"');
    expect(html).toContain('aria-label="Abrir tu asistente"');
    expect(text(html)).toBe('2Te tocaAsistentesol is listeningPanel');
  });
});

describe('captureTarget', () => {
  it('captures on the board in view; anywhere else the capture picks the board', () => {
    expect(captureTarget({ view: 'board', board: 'Tareas' })).toEqual({ board: 'Tareas' });
    expect(captureTarget({ view: 'toca' })).toEqual({});
    expect(captureTarget({ view: 'settings' })).toEqual({});
  });
});
