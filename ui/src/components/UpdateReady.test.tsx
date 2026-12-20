// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { provideUpdater, type Updater, type UpdateView } from '../offline/updater.ts';
import { type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { UpdateReady } from './UpdateReady.tsx';
import { VersionLine } from './VersionLine.tsx';

// The app stays in front while a new version downloads and takes over: its worker is the new one and
// this page is the old one. It says so quietly where the version is and over Te toca and Asistente (no
// toast, no badge, no count), and changes nothing until the person taps «Actualizar ahora» (or the
// app goes hidden, register.ts).

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  provideUpdater(undefined);
  vi.unstubAllGlobals();
  setLanguage('en');
});

function updater(state: UpdateView['state']) {
  const listeners = new Set<() => void>();
  let view: UpdateView = { state };
  const now = vi.fn(async () => {
    view = { state: 'working' };
    for (const listener of listeners) listener();
  });
  const fake: Updater = {
    view: () => view,
    subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    now,
    chase: () => undefined,
    ready: () => undefined,
  };
  provideUpdater(fake);
  return { now };
}

async function show(node: React.ReactNode, server = '0.4.0') {
  stubServer((path) =>
    path.endsWith('/api/version') ? { version: server, platform: 'linux' } : undefined,
  );
  page = mount(
    <AppTestProvider value={{ connection: 'live', phone: true } as unknown as App}>
      {node}
    </AppTestProvider>,
  );
  await settle();
  return page.root;
}

describe('the line over Te toca and Asistente', () => {
  it('says there is a new version, with the one tap, only while one is ready', async () => {
    const { now } = updater('ready');
    const root = await show(<UpdateReady />);

    expect(root.querySelector('.upd-ready')?.textContent).toContain('There is a new version');
    const tap = root.querySelector('.upd-ready button');
    expect(tap?.textContent).toBe('Update now');
    await press(tap);
    expect(now).toHaveBeenCalledTimes(1);
  });

  it('says nothing when no version is ready, and is no toast, badge or count', async () => {
    for (const state of ['idle', 'failed'] as const) {
      updater(state);
      const root = await show(<UpdateReady />);
      expect(root.querySelector('.upd-ready')).toBeNull();
      page?.unmount();
    }
    updater('ready');
    const root = await show(<UpdateReady />);
    expect(root.querySelector('.tmsg, .badge, [data-count]')).toBeNull();
  });

  it('is announced as a quiet status and reached by the keyboard', async () => {
    updater('ready');
    const root = await show(<UpdateReady />);
    expect(root.querySelector('.upd-ready')?.getAttribute('role')).toBe('status');
    expect((root.querySelector('.upd-ready button') as HTMLButtonElement).tabIndex).toBe(0);
  });

  it('says it in Spanish', async () => {
    setLanguage('es');
    updater('ready');
    const root = await show(<UpdateReady />);
    // The dot between them is drawn (upd-ready span::after).
    expect(root.querySelector('.upd-ready')?.textContent).toBe(
      'Hay una versión nuevaActualizar ahora',
    );
  });
});

describe('the line where the version is', () => {
  it('says it too, even before the server has said which version it runs', async () => {
    const { now } = updater('ready');
    // The page is the same version as the server's (the server not updated yet): still told.
    const root = await show(<VersionLine page="0.4.0" />, '0.4.0');

    expect(root.querySelector('.ver-stale')?.textContent).toContain('There is a new version');
    await press(root.querySelector('.ver-stale button'));
    expect(now).toHaveBeenCalledTimes(1);
  });
});
