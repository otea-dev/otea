// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../test-dom.tsx';
import type { MenuEntry } from './desktop-prefs.ts';
import { MenuEntryChoice } from './MenuEntryChoice.tsx';

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  delete (window as { oteaDesktopPrefs?: unknown }).oteaDesktopPrefs;
  setLanguage('en');
});

// An app that answers as main does: the state it read from the disk after each change.
function app(start: MenuEntry['state'], ok = true) {
  let state = start;
  const calls: boolean[] = [];
  (window as { oteaDesktopPrefs?: unknown }).oteaDesktopPrefs = {
    menuEntry: async () => ({ state, ok: true }),
    setMenuEntry: async (on: boolean) => {
      calls.push(on);
      if (ok) state = on ? 'present' : 'absent';
      return { state, ok };
    },
  };
  return calls;
}

describe('the applications-menu entry in Preferencias', () => {
  it('adds it with the switch, and takes it out with the same switch', async () => {
    const calls = app('absent');
    page = mount(<MenuEntryChoice />);
    await settle();
    const root = page.root;
    const sw = () => root.querySelector('[role="switch"]');
    expect(sw()?.getAttribute('aria-checked')).toBe('false');
    expect(root.textContent).toContain('Add Otea to the applications menu');
    await press(sw());
    await settle();
    expect(sw()?.getAttribute('aria-checked')).toBe('true');
    await press(sw());
    await settle();
    expect(sw()?.getAttribute('aria-checked')).toBe('false');
    expect(calls).toEqual([true, false]);
  });

  it('shows what the disk says, not what was pressed, and says when it failed', async () => {
    app('absent', false);
    page = mount(<MenuEntryChoice />);
    await settle();
    await press(page.root.querySelector('[role="switch"]'));
    await settle();
    expect(page.root.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    expect(page.root.textContent).toContain('Otea could not change the launcher.');
  });

  it('says a launcher that is not Otea’s was left alone, with no switch to touch it', async () => {
    app('foreign');
    page = mount(<MenuEntryChoice />);
    await settle();
    expect(page.root.querySelector('[role="switch"]')).toBeNull();
    expect(page.root.textContent).toContain('that is not Otea’s');
  });

  it('says it in Spanish', async () => {
    setLanguage('es');
    app('present');
    page = mount(<MenuEntryChoice />);
    await settle();
    expect(page.root.textContent).toContain('Agregar Otea al menú de aplicaciones');
  });

  it('draws nothing outside an AppImage, in a browser, or in an app without the call', async () => {
    page = mount(<MenuEntryChoice />);
    await settle();
    expect(page.root.innerHTML).toBe('');
    page.unmount();
    app('unavailable');
    page = mount(<MenuEntryChoice />);
    await settle();
    expect(page.root.innerHTML).toBe('');
    page.unmount();
    (window as { oteaDesktopPrefs?: unknown }).oteaDesktopPrefs = { appVersion: async () => '1' };
    page = mount(<MenuEntryChoice />);
    await settle();
    expect(page.root.innerHTML).toBe('');
  });
});
