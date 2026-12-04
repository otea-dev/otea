// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, typeInto } from '../../test-dom.tsx';
import { Composer } from './Composer.tsx';

// A laptop at 200% zoom is about 683 CSS px wide: the layout is the narrow one, but the keyboard is
// still a keyboard, and Enter sends. Enter is a new line only where a finger is the pointer.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  globalThis.localStorage?.clear();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
  vi.unstubAllGlobals();
});

const pointer = (kind: 'fine' | 'coarse') =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes(`pointer: ${kind}`),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));

// True when the key was left to the browser (a new line), false when the composer took it (a send).
const enterLeftAlone = async () => {
  const sent: string[] = [];
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    sent.push(String(init?.method ?? 'GET'));
    return new Response('{}', { status: 200 });
  });
  page = mount(
    <AppTestProvider value={testApp({ phone: true })}>
      <Composer onSent={() => undefined} />
    </AppTestProvider>,
  );
  await settle();
  const box = page.root.querySelector('.hb-composer textarea') as HTMLTextAreaElement;
  await typeInto(box, 'hola');
  let free = true;
  await act(async () => {
    free = box.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
  });
  await settle();
  return { free, posted: sent.includes('POST'), hint: box.getAttribute('enterkeyhint') };
};

describe('Enter in the message box on a narrow window', () => {
  it('sends with a mouse and keyboard, however narrow the window', async () => {
    pointer('fine');
    const { free, posted, hint } = await enterLeftAlone();
    expect(free).toBe(false);
    expect(posted).toBe(true);
    expect(hint).toBe('send');
  });

  it('is a new line where the finger is the pointer', async () => {
    pointer('coarse');
    const { free, posted, hint } = await enterLeftAlone();
    expect(free).toBe(true);
    expect(posted).toBe(false);
    expect(hint).toBe('enter');
  });
});
