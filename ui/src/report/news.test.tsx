// @vitest-environment happy-dom
// What a new version brings of the person's own reports, and the update's own moment: one thing is
// said, never two.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage, t } from '../i18n/i18n.ts';
import { ToastHost } from '../kit/pop/toast.tsx';
import type { Route } from '../selection.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { closeWindow, resetUpdate, stopFollowing } from '../update/store.ts';
import { UpdateHost } from '../update/UpdateHost.tsx';
import { resetNews, useReportNote } from './news.tsx';

const WORDS = { title: 'Algo', news: [{ title: 'Uno', text: 'Dos.' }], fixes: [] };
const updated = {
  phase: 'none',
  current: '0.37.0',
  releaseUrl: 'https://example.invalid',
  told: false,
  notes: { state: 'loading' },
  now: { state: 'ok', notes: { version: '0.37.0', date: '2026-12-28', en: WORDS, es: WORDS } },
  terminal: { enabled: true, npm: false, state: 'idle' },
  updated: { from: '0.36.0' },
};
const NEWS = {
  version: '0.37.0',
  reports: [{ number: 4, title: 'El contador no cambia' }],
};

let page: Mounted | undefined;

function Card() {
  return <>{useReportNote()}</>;
}

async function desk(news: unknown, route: Route) {
  (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate = {
    state: async () => updated,
    onChange: () => () => {},
    told: async () => updated,
    confirmed: async () => ({ ...updated, updated: undefined }),
    openRelease: async () => {},
    terminalVersion: async () => undefined,
    terminalSync: async () => undefined,
  };
  const sent = stubServer((path) => (path.endsWith('/api/reports/news') ? { news } : undefined));
  const go = vi.fn();
  page = mount(
    <AppTestProvider value={testApp({ route, go })}>
      <ToastHost />
      <UpdateHost />
      {route.view === 'toca' ? <Card /> : null}
    </AppTestProvider>,
  );
  await settle();
  await settle();
  return { sent, go };
}

const toasted = () => document.querySelector('.tmsg:not(.out)')?.textContent ?? '';
const card = () => document.querySelector<HTMLElement>('.repnews');

beforeEach(() => {
  setLanguage('es');
  resetNews();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  document.body.innerHTML = '';
  delete (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate;
  closeWindow();
  resetUpdate();
  stopFollowing();
  vi.unstubAllGlobals();
  setLanguage('en');
});

describe('a version that brings something reported', () => {
  it('is the card and not also «updated», and «Entendido» tells the server', async () => {
    const { sent } = await desk(NEWS, { view: 'toca' });
    expect(card()?.textContent).toContain(t('report.news.title'));
    expect(card()?.textContent).toContain('El contador no cambia');
    expect(toasted()).toBe('');
    await press(buttonNamed(document.body, t('report.news.ok')));
    await settle();
    expect(card()).toBeNull();
    expect(sent.map(({ url, body }) => [url, body])).toContainEqual([
      expect.stringContaining('/api/reports/news/told'),
      { numbers: [4] },
    ]);
  });

  it('opens what is new from the card', async () => {
    await desk(NEWS, { view: 'toca' });
    await press(buttonNamed(document.body, t('report.news.see')));
    await settle();
    expect(document.querySelector('.whatsnew')?.textContent).toContain('Algo');
  });

  it('where the card is not in sight says one notice that leads to it', async () => {
    const { go } = await desk(NEWS, { view: 'board', board: 'bugs' });
    expect(toasted()).toContain('Otea 0.37 incluye algo que reportaste');
    expect(toasted()).not.toContain('Otea se actualizó');
    await press(document.querySelector('[data-act]'));
    expect(go).toHaveBeenCalledWith({ view: 'toca' });
  });

  it('with nothing of theirs says only that it was updated', async () => {
    await desk(null, { view: 'toca' });
    expect(card()).toBeNull();
    expect(toasted()).toContain('Otea se actualizó');
  });
});
