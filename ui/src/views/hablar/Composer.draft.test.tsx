// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer, typeInto } from '../../test-dom.tsx';
import { Composer } from './Composer.tsx';

// D-d2a21b (real-n2): the message not sent yet in Talk was lost when the page reloaded. It is kept per
// project, on this browser, until it goes.

const store = new Map<string, string>();
let page: Mounted | undefined;

beforeEach(() => {
  setLanguage('en');
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

async function open(project = 'p1') {
  page?.unmount();
  page = mount(
    <AppTestProvider value={testApp({ project: { id: project, name: project, icon: null } })}>
      <Composer onSent={() => undefined} />
    </AppTestProvider>,
  );
  await settle();
  return page.root.querySelector('.hb-composer textarea') as HTMLTextAreaElement;
}

describe('the message in Talk that was not sent', () => {
  it('is still in the box when the page loads again, and only in its own project', async () => {
    const box = await open('p1');
    await typeInto(box, 'check with Mara what counts');

    expect((await open('p1')).value).toBe('check with Mara what counts');
    expect((await open('p2')).value).toBe('');
  });

  it('is gone once it is sent', async () => {
    const sent = stubServer();
    const box = await open('p1');
    await typeInto(box, 'stand-up picture please');
    await press(page?.root.querySelector('.hb-composer .hb-send'));
    expect(sent.some(({ url }) => url.includes('/api/conversation'))).toBe(true);

    expect((await open('p1')).value).toBe('');
  });

  it('is gone when the box is emptied', async () => {
    const box = await open('p1');
    await typeInto(box, 'draft');
    await typeInto(box, '');

    expect((await open('p1')).value).toBe('');
  });
});
