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
