// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, settle } from '../test-dom.tsx';
import { TabBar } from './TabBar.tsx';

// The phone's bar decides by itself when its middle button says «Conectar asistente»: from the state
// the desk reads (`app.assistant`), through the one rule the mark uses (orbStateOf).

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

const assistant = (state: string) =>
  ({
    name: 'sol',
    state,
    since: null,
    pending: 0,
    waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
  }) as App['assistant'];

async function barFor(over: Partial<App>) {
  setLanguage('en');
  page = mount(
    <AppTestProvider value={testApp({ now: NOW, phone: true, route: { view: 'toca' }, ...over })}>
      <TabBar />
    </AppTestProvider>,
  );
  await settle();
  const button = page.root.querySelector('.orb-btn');
  return {
    connect: button?.hasAttribute('data-connect'),
    word: button?.querySelector('.lb')?.textContent,
  };
}

describe('the phone’s bar, and when its assistant button says «Connect assistant»', () => {
  it('keeps its plain look before the assistant is read', async () => {
    expect(await barFor({ assistant: undefined })).toEqual({ connect: false, word: 'Assistant' });
  });

  it('says it when the project has no assistant, and when it is away', async () => {
    expect(await barFor({ assistant: null })).toEqual({ connect: true, word: 'Connect assistant' });
    page?.unmount();
    expect(await barFor({ assistant: assistant('offline') })).toEqual({
      connect: true,
      word: 'Connect assistant',
    });
  });

  it('keeps the assistant’s name while it listens', async () => {
    expect(await barFor({ assistant: assistant('listening') })).toEqual({
      connect: false,
      word: 'Assistant',
    });
  });

  it('says nothing of it when the phone cannot reach the PC: what it kept is no news', async () => {
    expect(
      await barFor({
        assistant: assistant('offline'),
        sync: { offline: true, syncedAt: NOW } as App['sync'],
      }),
    ).toEqual({ connect: false, word: 'Assistant' });
  });
});
