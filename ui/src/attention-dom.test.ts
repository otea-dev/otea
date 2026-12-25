// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAttention } from './attention-dom.ts';

// Batch rc10 (u2, u5; phone): the consistency probe read the tab's title for the count and found 0
// beside `otea pending`'s 2. On the phone the title is the project's name alone by design (Chrome's
// «Add to Home screen» names the shortcut after it), so the count has to reach the phone some other
// way: the installed app's icon badge says the same number the tab bar and `otea pending` do.
describe('the attention on the phone', () => {
  const setAppBadge = vi.fn(() => Promise.resolve());
  const clearAppBadge = vi.fn(() => Promise.resolve());

  beforeEach(() => {
    setAppBadge.mockClear();
    clearAppBadge.mockClear();
    Object.assign(navigator, { setAppBadge, clearAppBadge });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'setAppBadge');
    Reflect.deleteProperty(navigator, 'clearAppBadge');
  });

  it('keeps the project’s name as the title and puts the count on the app icon', () => {
    applyAttention({ yours: 2, working: true }, { project: 'repo', phone: true });

    expect(document.title).toBe('repo');
    expect(setAppBadge).toHaveBeenCalledWith(2);
  });

  // Batch rc11 (u2, G3): the probe read «tab title says 0, otea pending says 2» on a phone with the
  // answer sheet open. Nothing the page showed was false: the title has no count on a phone, and the
  // bar the probe read the badge from was covered. The page now holds the count where any reader
  // finds it, whatever is on screen, and it is the same number on the desk and the phone.
  it('holds the count on the page itself, on the phone and on the desk', () => {
    applyAttention({ yours: 2, working: true }, { project: 'repo', phone: true });
    expect(document.documentElement.dataset.yours).toBe('2');
    expect(document.title).toBe('repo');

    applyAttention({ yours: 0, working: false }, { project: 'repo', phone: false });
    expect(document.documentElement.dataset.yours).toBe('0');
  });

  it('leaves the number of the desktop app on Windows to the app, which draws it', () => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get');
    agent.mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 Electron/45.8.2');
    applyAttention({ yours: 13, working: false }, { project: 'repo', phone: false });
    expect(setAppBadge).not.toHaveBeenCalled();

    // The desk installed from the browser has no other hand on its icon.
    agent.mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140');
    applyAttention({ yours: 13, working: false }, { project: 'repo', phone: false });
    expect(setAppBadge).toHaveBeenCalledWith(13);
    agent.mockRestore();
  });

  it('clears the badge when nothing waits', () => {
    applyAttention({ yours: 0, working: false }, { project: 'repo', phone: true });

    expect(clearAppBadge).toHaveBeenCalled();
    expect(setAppBadge).not.toHaveBeenCalled();
  });

  it('does nothing where the badge is not supported', () => {
    Reflect.deleteProperty(navigator, 'setAppBadge');
    Reflect.deleteProperty(navigator, 'clearAppBadge');

    expect(() =>
      applyAttention({ yours: 2, working: false }, { project: 'repo', phone: true }),
    ).not.toThrow();
  });
});
