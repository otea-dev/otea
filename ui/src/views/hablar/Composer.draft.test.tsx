// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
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

  // D-aceba0: on a phone that reloads at Hablar the box draws before the project is known; it used to
  // clear the kept words under the key of «no project», then under the project's own once it came.
  it('comes back when the page loads again and the project is read after the box is drawn', async () => {
    store.set('otea.talk.p1', 'the words kept before the reload');
    const { createRoot } = await import('react-dom/client');
    const { act } = await import('react');
    const into = document.createElement('div');
    document.body.append(into);
    const react = createRoot(into);
    const draw = (project: { id: string; name: string; icon: null } | undefined) =>
      act(() =>
        react.render(
          // The page reloading draws the box before the project is read: none yet.
          <AppTestProvider value={testApp({ project } as Partial<App>)}>
            <Composer onSent={() => undefined} />
          </AppTestProvider>,
        ),
      );
    await draw(undefined);
    await draw({ id: 'p1', name: 'p1', icon: null });
    await settle();

    expect((into.querySelector('.hb-composer textarea') as HTMLTextAreaElement).value).toBe(
      'the words kept before the reload',
    );
    expect(store.get('otea.talk.p1')).toBe('the words kept before the reload');
    act(() => react.unmount());
    into.remove();
  });

  // Words typed in a topic's box before the project is known are the topic's: when the project comes they
  // stay, after the ones kept for it, and are not overwritten by them.
  it('keeps the words typed in a topic before the project is known, after the ones kept for it', async () => {
    store.set('otea.talk.p1.t2', 'kept for the topic');
    const { createRoot } = await import('react-dom/client');
    const { act } = await import('react');
    const { typeInto } = await import('../../test-dom.tsx');
    const into = document.createElement('div');
    document.body.append(into);
    const react = createRoot(into);
    const draw = (project: { id: string; name: string; icon: null } | undefined) =>
      act(() =>
        react.render(
          <AppTestProvider value={testApp({ project } as Partial<App>)}>
            <Composer onSent={() => undefined} place="t2" />
          </AppTestProvider>,
        ),
      );
    await draw(undefined);
    await typeInto(into.querySelector('.hb-composer textarea'), 'typed meanwhile');
    await draw({ id: 'p1', name: 'p1', icon: null });
    await settle();
    expect((into.querySelector('.hb-composer textarea') as HTMLTextAreaElement).value).toBe(
      'kept for the topic\ntyped meanwhile',
    );
    act(() => react.unmount());
    into.remove();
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
