// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { mount } from '../test-dom.tsx';
import { PairScreen } from './PairScreen.tsx';

// The pairing screen opened in an ordinary browser tab with no code (a reload after pairing, a
// bookmark): a phone that is already paired goes to the app, and shows no form to pair again.

const replace = vi.fn();

beforeEach(() => {
  setLanguage('en');
  replace.mockClear();
  vi.stubGlobal('location', {
    pathname: '/pair',
    hash: '',
    host: 'desk.tail1234.ts.net',
    hostname: 'desk.tail1234.ts.net',
    replace,
    assign: vi.fn(),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const session = (status: number) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({}, { status })),
  );

describe('the pairing screen opened with no code', () => {
  it('goes to the app, with no form, when this phone is already paired', async () => {
    session(200);
    const screen = mount(<PairScreen />);
    await act(async () => undefined);

    expect(replace).toHaveBeenCalledTimes(1);
    expect(screen.root.querySelector('form')).toBeNull();
    screen.unmount();
  });

  it('asks for the code when this phone is not paired', async () => {
    session(401);
    const screen = mount(<PairScreen />);
    await act(async () => undefined);

    expect(replace).not.toHaveBeenCalled();
    expect(screen.root.querySelector('form')).not.toBeNull();
    screen.unmount();
  });

  it('does not look for a session when a code came with it', async () => {
    vi.stubGlobal('location', { ...location, hash: '#code=ABCD-EFGH' });
    const fetched = vi.fn(async () => Response.json({}, { status: 200 }));
    vi.stubGlobal('fetch', fetched);
    const screen = mount(<PairScreen />);
    await act(async () => undefined);

    expect(replace).not.toHaveBeenCalled();
    expect(fetched).not.toHaveBeenCalledWith('/api/session', expect.anything());
    screen.unmount();
  });
});
