import { describe, expect, it } from 'vitest';
import {
  type BrowserEnv,
  browserNoticesAvailable,
  noticeToShow,
  parseNotice,
  promptDue,
  readOn,
  turnOnBrowser,
} from './browser-notify.ts';

// D-7dd254 (real-n2): on the npm install nothing on the computer said an agent was waiting; two
// questions sat 45 minutes. The desk's own tab shows the notices the desktop app shows (the
// server's stream, the person's prefs), while it is open and not in view.

const store = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
};

const env = (over: Partial<BrowserEnv> = {}): BrowserEnv => ({
  supported: true,
  secure: true,
  electron: false,
  permission: 'default',
  requestPermission: async () => 'granted',
  storage: store(),
  ...over,
});

describe('where the desk can show notifications itself', () => {
  it('is a secure page that has them, never the desktop app (it shows its own)', () => {
    expect(browserNoticesAvailable(env())).toBe(true);
    expect(browserNoticesAvailable(env({ supported: false }))).toBe(false);
    expect(browserNoticesAvailable(env({ secure: false }))).toBe(false);
    expect(browserNoticesAvailable(env({ electron: true }))).toBe(false);
  });
});

describe('turning them on', () => {
  it('asks the browser, and keeps the choice only when it allows them', async () => {
    const granted = env();
    expect(await turnOnBrowser(granted)).toBe('on');
    expect(readOn(granted.storage)).toBe(true);

    const denied = env({ requestPermission: async () => 'denied' });
    expect(await turnOnBrowser(denied)).toBe('blocked');
    expect(readOn(denied.storage)).toBe(false);

    const dismissed = env({ requestPermission: async () => 'default' });
    expect(await turnOnBrowser(dismissed)).toBe('failed');
    expect(readOn(dismissed.storage)).toBe(false);
  });
});

describe('a notice from the server', () => {
  const data = JSON.stringify({
    title: 'CAM-5 asks you',
    body: 'Which shape?',
    tag: 'turn:CAM-5',
    url: '/p/repo-5n3o5s/#/i/CAM-5',
  });

  it('reads as the desktop app reads it, and keeps only a place of the desk', () => {
    expect(parseNotice(data)).toEqual({
      title: 'CAM-5 asks you',
      body: 'Which shape?',
      tag: 'turn:CAM-5',
      url: '/p/repo-5n3o5s/#/i/CAM-5',
    });
    expect(parseNotice('{"title":"x","body":"y","url":"https://evil.example/"}')?.url).toBe('/#/');
    expect(parseNotice('not json')).toBeUndefined();
  });

  it('is shown only while the tab is out of view: in view, the desk says it itself', () => {
    const notice = parseNotice(data);
    expect(noticeToShow(notice, { hidden: true, focused: false })).toEqual(notice);
    expect(noticeToShow(notice, { hidden: false, focused: false })).toEqual(notice);
    expect(noticeToShow(notice, { hidden: false, focused: true })).toBeUndefined();
    expect(noticeToShow(undefined, { hidden: true, focused: false })).toBeUndefined();
  });
});

describe('the one-time offer', () => {
  it('comes once: when something waited while the tab was hidden and they are not on', () => {
    const e = env();
    expect(promptDue(e, true)).toBe(true);
    // Nothing waited while hidden: nothing to offer.
    expect(promptDue(e, false)).toBe(false);
    // Asked once is asked.
    e.storage.setItem('otea.browserNotices.asked', '1');
    expect(promptDue(e, true)).toBe(false);
  });

  it('never comes where they are on, blocked, or cannot be shown', () => {
    const on = env();
    on.storage.setItem('otea.browserNotices', 'on');
    expect(promptDue(on, true)).toBe(false);
    expect(promptDue(env({ permission: 'denied' }), true)).toBe(false);
    expect(promptDue(env({ electron: true }), true)).toBe(false);
    expect(promptDue(env({ secure: false }), true)).toBe(false);
  });
});
