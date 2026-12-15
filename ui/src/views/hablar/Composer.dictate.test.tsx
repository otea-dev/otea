// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import { Composer } from './Composer.tsx';

// The computer's own dictation writes in this box and nothing said so: people took it that Otea
// could not be spoken to.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  globalThis.localStorage?.clear();
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
  vi.restoreAllMocks();
});

const open = async (phone: boolean) => {
  page = mount(
    <AppTestProvider value={testApp({ phone })}>
      <Composer onSent={() => undefined} />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
};

it('says the shortcut, and a tap leaves the cursor in the box with how to do it', async () => {
  const root = await open(false);
  const dictate = root.querySelector<HTMLButtonElement>('.hb-dictate');
  expect(dictate?.textContent).toContain('Win+H');

  await act(async () => dictate?.click());
  expect(document.activeElement).toBe(root.querySelector('textarea'));
  expect(root.querySelector('[role="status"]')?.textContent).toContain('Win+H');
});

it('is not on the phone, whose keyboard has its own microphone', async () => {
  const root = await open(true);
  expect(root.querySelector('textarea')).not.toBeNull();
  expect(root.querySelector('.hb-dictate')).toBeNull();
});
