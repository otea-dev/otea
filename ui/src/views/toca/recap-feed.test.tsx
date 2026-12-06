// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { item, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import { TocaView } from './TocaView.tsx';

// Shown-facts row 18: a reload showed «Today they handed over 0, you approved 0 and sent back 0»
// with ten items done, and 16/15/5 a few seconds later. The recap counts the feed, and the feed has
// not been read yet: the line is not said before it is.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function toca(over: Partial<App>) {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } }),
  );
  page = mount(
    <AppTestProvider
      value={testApp({ now: NOW, all: [item({ id: 'ERR-2', turn: 'human' })], ...over })}
    >
      <TocaView />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
}

describe('Te toca, the day’s recap', () => {
  it('says nothing about the day before the feed has been read', async () => {
    const root = await toca({ feedLoaded: false });
    expect(root.querySelector('.recap')).toBeNull();
  });

  it('says it once the feed has been read', async () => {
    const root = await toca({ feedLoaded: true });
    expect(root.querySelector('.recap')?.textContent).toContain('handed over');
  });
});
