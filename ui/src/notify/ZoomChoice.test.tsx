// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../test-dom.tsx';
import { ZoomChoice } from './ZoomChoice.tsx';

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  delete (window as { oteaDesktopPrefs?: unknown }).oteaDesktopPrefs;
  setLanguage('en');
});

// A desktop app that keeps the zoom the way main does: steps of its own, a listener for the keys.
function app(start: number) {
  let percent = start;
  const listeners = new Set<(value: number) => void>();
  const moves: string[] = [];
  (window as { oteaDesktopPrefs?: unknown }).oteaDesktopPrefs = {
    zoom: async () => percent,
    moveZoom: async (move: string) => {
      moves.push(move);
      percent = move === 'reset' ? 100 : percent + (move === 'in' ? 10 : -10);
      return percent;
    },
    onZoom: (listener: (value: number) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    moves,
    key: (value: number) => {
      for (const listener of listeners) listener(value);
    },
  };
}

const buttons = (root: HTMLElement) => [...root.querySelectorAll('button')];
const named = (root: HTMLElement, label: string) =>
  buttons(root).find((b) => b.getAttribute('aria-label') === label || b.textContent === label);

describe('the zoom in Preferencias', () => {
  it('shows the value, steps each way and goes back to 100 %', async () => {
    const { moves } = app(150);
    page = mount(<ZoomChoice />);
    await settle();
    const root = page.root;
    expect(root.querySelector('output')?.textContent).toBe('150 %');
    await press(named(root, 'Zoom in'));
    await settle();
    expect(root.querySelector('output')?.textContent).toBe('160 %');
    await press(named(root, 'Back to 100 %'));
    await settle();
    expect(root.querySelector('output')?.textContent).toBe('100 %');
    expect(moves).toEqual(['in', 'reset']);
    expect(named(root, 'Back to 100 %')?.hasAttribute('disabled')).toBe(true);
  });

  it('follows the keys and the wheel while it is open', async () => {
    const { key } = app(100);
    page = mount(<ZoomChoice />);
    await settle();
    key(200);
    await settle();
    expect(page.root.querySelector('output')?.textContent).toBe('200 %');
  });

  it('says it in Spanish', async () => {
    setLanguage('es');
    app(125);
    page = mount(<ZoomChoice />);
    await settle();
    expect(page.root.textContent).toContain('Volver al 100 %');
    expect(named(page.root, 'Acercar')).toBeDefined();
  });

  it('draws nothing in a browser, or in an app that has no zoom', async () => {
    page = mount(<ZoomChoice />);
    await settle();
    expect(page.root.innerHTML).toBe('');
    (window as { oteaDesktopPrefs?: unknown }).oteaDesktopPrefs = { appVersion: async () => '0.1' };
    page.unmount();
    page = mount(<ZoomChoice />);
    await settle();
    expect(page.root.innerHTML).toBe('');
  });
});
