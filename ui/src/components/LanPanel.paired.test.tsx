// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount } from '../test-dom.tsx';
import type { Device, LanView } from '../types.ts';
import { LanPanel } from './LanPanel.tsx';

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const phone = (id: string, name: string) =>
  ({ id, name, pairedAt: new Date().toISOString(), lastSeenAt: null, hint: 'ab' }) as Device;
const lan = (devices: Device[]) =>
  ({
    enabled: true,
    transport: 'lan',
    urls: ['http://192.168.1.4:4400'],
    devices,
  }) as unknown as LanView;

// After a phone paired, the computer's dialog only said «No active code»: nothing said it worked.
describe('Pair a phone, once a phone has paired', () => {
  it('says it worked, naming the phone, and not for one paired before', async () => {
    setLanguage('es');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let devices = [phone('old', 'Tablet de casa')];
    // The dialog reads it first with a POST (a fresh code), then with GETs.
    vi.stubGlobal('fetch', async () => Response.json(lan(devices)));
    const app = { route: { view: 'lan' }, go: vi.fn(), project: null } as unknown as App;
    page = mount(
      <AppTestProvider value={app}>
        <LanPanel canManage />
      </AppTestProvider>,
    );
    const said = () => page?.root.querySelector('.lan-paired')?.textContent ?? '';
    await act(async () => {});
    await act(async () => {});
    expect(said()).toBe('');

    devices = [...devices, phone('new', 'Pixel de Ana')];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await act(async () => {});

    expect(said()).toContain('Pixel de Ana');
    expect(said()).not.toContain('Tablet de casa');
  });
});
