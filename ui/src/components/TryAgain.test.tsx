// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { mayTryAgain, TryAgain } from './TryAgain.tsx';

// «Try again» beside an approved item Otea could not add to the project: one tap does what `otea land`
// does, and the page says what happened after it, never a command to run elsewhere.
let page: Mounted | undefined;
beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const item = (by: 'otea' | 'person' | 'agent', state: string) => ({
  id: 'CAM-3',
  landingBy: { by, state } as never,
});

describe('which approved items may be tried again', () => {
  it('are those Otea gave up on or the remote makes wait, never what Otea is at', () => {
    expect(mayTryAgain(item('person', 'waiting-person'))).toBe(true);
    expect(mayTryAgain(item('agent', 'failed'))).toBe(true);
    expect(mayTryAgain(item('otea', 'waiting-remote'))).toBe(true);
    expect(mayTryAgain(item('otea', 'running'))).toBe(false);
    expect(mayTryAgain(item('otea', 'pending'))).toBe(false);
    expect(mayTryAgain({ landingBy: undefined })).toBe(false);
  });
});

describe('the Try again button', () => {
  const open = async (app: Parameters<typeof testApp>[0] = {}) => {
    page = mount(
      <AppTestProvider value={testApp({ now: NOW, ...app })}>
        <TryAgain item={item('person', 'waiting-person')} />
      </AppTestProvider>,
    );
    await settle();
  };
  const button = () => page?.root.querySelector<HTMLButtonElement>('[data-try-again] button');

  it('asks for the landing and says what happened: landed', async () => {
    await open({ land: async () => ({ kind: 'landed', commit: 'abcdef1234567', base: 'main' }) });
    expect(button()?.textContent).toBe('Try again');
    await press(button());
    expect(page?.root.textContent).toContain('Done: main now holds abcdef1.');
  });

  it('says why when it still did not land, in the words of the screen, never a terminal command', async () => {
    await open({
      land: async () => ({
        kind: 'stopped',
        reason: { key: 'fetch_failed', facts: { remote: 'origin', id: 'CAM-3', said: 'offline' } },
      }),
    });
    await press(button());
    const said = page?.root.textContent ?? '';
    expect(said).toContain('Not added yet: Otea could not reach origin (offline)');
    expect(said).not.toContain('otea land');
    expect(said).not.toMatch(/open an agent|connect an agent/i);
  });

  it('says the same in Spanish', async () => {
    setLanguage('es');
    await open({ land: async () => ({ kind: 'landed', commit: 'abcdef1234567', base: 'main' }) });
    expect(button()?.textContent).toBe('Volver a intentar');
    await press(button());
    expect(page?.root.textContent).toContain('Listo: main ya tiene abcdef1.');
  });

  it('is not offered where the page cannot write', async () => {
    stubServer();
    await open({ session: { canWrite: false, canConfigure: false, canManageDevices: false } });
    expect(button()).toBeNull();
  });
});
