// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, settle } from '../test-dom.tsx';
import type { BrowserSession } from '../types.ts';
import { BrowsersSetting } from './BrowsersSetting.tsx';

// Settings > Browsers signed in: what is signed in, and what of it the person closes from here.

const AT = '2026-12-22T10:00:00.000Z';
const row = (id: string, browser: BrowserSession['browser'], current = false): BrowserSession => ({
  id,
  browser,
  os: 'windows',
  createdAt: AT,
  lastSeenAt: AT,
  current,
});

let page: Mounted | undefined;
// The list the server answers, how often it was read, and whether it refuses a close.
let listed: BrowserSession[];
let reads: number;
let refuse: boolean;
// What the server answers to a close.
let done: object;

beforeEach(() => {
  setLanguage('en');
  reads = 0;
  refuse = false;
  done = { closed: 1, earlier: false };
  vi.stubGlobal('fetch', async (_input: unknown, init: RequestInit = {}) => {
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if ((init.method ?? 'GET') === 'GET') {
      reads++;
      return json(listed);
    }
    return refuse ? json({ error: { code: 'not_found' } }, 404) : json(done);
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

async function open(rows: BrowserSession[]): Promise<HTMLElement> {
  listed = rows;
  page = mount(<BrowsersSetting version={0} connection="live" />);
  await settle();
  return page.root;
}
const rows = (root: HTMLElement) => [...root.querySelectorAll('.devs > div')];

describe('the browsers signed in, in Settings', () => {
  it('offers no close for the desktop app, and says how long it stays', async () => {
    for (const current of [false, true]) {
      const root = await open([row('b1', 'app', current)]);

      expect(rows(root)[0]?.textContent).toContain('Desktop app');
      expect(rows(root)[0]?.textContent).toContain('while the app is in use here');
      expect(rows(root)[0]?.textContent).toContain('30 days unused');
      expect(rows(root)[0]?.querySelector('button')).toBeNull();
      page?.unmount();
    }
  });

  it('lists a command by that name, to close', async () => {
    const root = await open([row('b1', 'chrome', true), row('b2', 'command')]);

    expect(rows(root)[1]?.textContent).toContain('An otea command');
    expect(buttonNamed(rows(root)[1] as HTMLElement, 'Close')).toBeDefined();
  });

  // What still holds the home's key is in no list: closing the others is how it ends.
  it('offers to close the others also when none other is listed', async () => {
    const root = await open([row('b1', 'chrome', true)]);

    expect(buttonNamed(root, 'Close the others')).toBeDefined();
  });

  it.each([
    [{ closed: 2, earlier: false }, '2 others closed.', false],
    [{ closed: 1, earlier: true }, '1 other closed.', true],
    // The desktop app stays, and what held the earlier sign-in is in no list: nothing is said of
    // who is signed in, only of what there was to close.
    [{ closed: 0, earlier: false }, 'No other in the list to close.', false],
    [{ closed: 0, earlier: true }, 'No other in the list to close.', true],
  ])('says what closing the others did: %o', async (answer, said, earlier) => {
    const root = await open([row('b1', 'chrome', true)]);
    done = answer;

    await press(buttonNamed(root, 'Close the others'));
    await settle();

    const status = root.querySelector('[role=status]')?.textContent ?? '';
    expect(status).toContain(said);
    expect(status.includes('earlier sign-in')).toBe(earlier);
  });

  it('reads the list again when a close fails', async () => {
    const root = await open([row('b1', 'chrome', true), row('b2', 'firefox')]);
    const before = reads;
    refuse = true;

    await press(buttonNamed(rows(root)[1] as HTMLElement, 'Close'));

    expect(reads).toBe(before + 1);
    expect(root.querySelector('[role=alert]')).not.toBeNull();
  });
});
