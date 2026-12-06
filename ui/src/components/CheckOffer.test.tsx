// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { CheckOffer } from './CheckOffer.tsx';

// Under the warning «no check command» the desk offers the command the project's files suggest, and
// one tap confirms it: never set without that tap, and only offered where the person can set it.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const settings = (mergeCheck: Record<string, unknown>) => ({ mergeCheck });
const draw = async (canConfigure: boolean) => {
  page = mount(
    <AppTestProvider
      value={testApp({ session: { canWrite: true, canConfigure, canManageDevices: true } })}
    >
      <CheckOffer />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
};

describe('the check command the desk offers', () => {
  it('sets nothing until the person taps it, then sets exactly that command', async () => {
    const sent = stubServer((path) =>
      path.endsWith('/project/settings')
        ? settings({ command: null, timeoutSeconds: 600, suggested: 'npm ci && npm run check' })
        : undefined,
    );
    const root = await draw(true);
    expect(sent).toEqual([]);

    await press(buttonNamed(root, 'Use npm ci && npm run check'));

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: 'POST',
      url: expect.stringContaining('/project/check'),
      body: { command: 'npm ci && npm run check' },
    });
    expect(buttonNamed(root, 'Use npm ci && npm run check')).toBeUndefined();
  });

  it('offers nothing when the project has a check, or its files suggest none, or it is a phone', async () => {
    for (const [canConfigure, mergeCheck] of [
      [true, { command: 'npm test', timeoutSeconds: 600, suggested: null }],
      [true, { command: null, timeoutSeconds: 600, suggested: null }],
      [false, { command: null, timeoutSeconds: 600, suggested: 'npm ci && npm run check' }],
    ] as const) {
      stubServer((path) => (path.endsWith('/project/settings') ? settings(mergeCheck) : undefined));
      const root = await draw(canConfigure);
      expect(root.querySelector('[data-check-offer]')).toBeNull();
      page?.unmount();
    }
  });
});
