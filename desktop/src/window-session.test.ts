// What the window may send the server it shows, and the app signing in again when its session ends.
import { describe, expect, it, vi } from 'vitest';
import { windowSession } from './window-session.ts';

const SHOWN = {
  url: 'http://127.0.0.1:4400/p/shop-aaaaaa',
  cookie: 'otea_session_4400=old',
  project: { home: '/home/.otea' },
};
const PAGE = 'http://127.0.0.1:4400/p/shop-aaaaaa/api/items';

function start() {
  let shown: typeof SHOWN | undefined = SHOWN;
  const deps = {
    shown: () => shown,
    prove: vi.fn(async (_origin: string, _home: string) => true),
    signIn: vi.fn(async (_connection: typeof SHOWN) => 'otea_session_4400=new'),
    adopt: vi.fn(async (connection: typeof SHOWN) => {
      shown = connection;
    }),
  };
  return {
    deps,
    window: windowSession(deps),
    show: (next: typeof SHOWN | undefined) => {
      shown = next;
    },
  };
}

describe('what the window sends', () => {
  it('goes through, unasked, while the watch has the server', async () => {
    const { window, deps } = start();

    expect(await window.held(PAGE)).toBe(false);
    window.reached(false);
    window.reached(true);
    expect(await window.held(PAGE)).toBe(false);
    expect(deps.prove).not.toHaveBeenCalled();
  });

  it('is held while the server it lost cannot show it is this computer’s', async () => {
    const { window, deps } = start();
    deps.prove.mockResolvedValue(false);
    window.reached(false);

    expect(await window.held(PAGE)).toBe(true);
    expect(deps.prove).toHaveBeenCalledWith('http://127.0.0.1:4400', '/home/.otea');
    deps.prove.mockRejectedValue(new Error('nobody there'));
    expect(await window.held(PAGE)).toBe(true);
  });

  // A project deleted under the window answers its stream 410 for ever: the page, with its links
  // to another project and to restore this one, must still be read.
  it('goes through once a lost stream’s server shows it is still there', async () => {
    const { window, deps } = start();
    window.reached(false);

    const asked = await Promise.all([window.held(PAGE), window.held(`${PAGE}/T-1`)]);

    expect(asked).toEqual([false, false]);
    expect(deps.prove).toHaveBeenCalledTimes(1);
  });

  it('is nothing to hold for another address, or with no project shown', async () => {
    const { window, deps, show } = start();
    window.reached(false);
    deps.prove.mockResolvedValue(false);

    expect(await window.held('file:///picker.html')).toBe(false);
    expect(await window.held('http://127.0.0.1:44000/')).toBe(false);
    show(undefined);
    expect(await window.held(PAGE)).toBe(false);
  });
});

describe('a session that ended by itself', () => {
  it('is taken again once, and handed to the window as it stands', async () => {
    const { window, deps } = start();

    await Promise.all([window.signInAgain(), window.signInAgain()]);

    expect(deps.signIn).toHaveBeenCalledTimes(1);
    expect(deps.adopt.mock.calls).toEqual([[{ ...SHOWN, cookie: 'otea_session_4400=new' }]]);
  });

  it('changes nothing when the one held still signs in, or another project is shown', async () => {
    const { window, deps, show } = start();
    deps.signIn.mockResolvedValueOnce(SHOWN.cookie);
    await window.signInAgain();
    deps.signIn.mockImplementationOnce(async () => {
      show({ ...SHOWN, url: 'http://127.0.0.1:4400/p/other-bbbbbb' });
      return 'otea_session_4400=new';
    });

    await window.signInAgain();

    expect(deps.adopt).not.toHaveBeenCalled();
  });

  it('is asked for again after a server that was away', async () => {
    const { window, deps } = start();
    deps.signIn.mockRejectedValueOnce(new Error('away'));

    await window.signInAgain();
    await window.signInAgain();

    expect(deps.adopt).toHaveBeenCalledTimes(1);
  });
});
