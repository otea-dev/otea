// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../test-dom.tsx';
import { Topbar } from './Topbar.tsx';
import { testApp } from './test-app.ts';

// The project's menu is the phone's way to «Reglas»: its settings are the computer's. The desk's
// menu reaches them through the settings.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

describe('the project menu', () => {
  it.each([
    [true, true],
    [false, false],
  ])('on a phone (%s) holds a way to the rules: %s', async (phone, offered) => {
    setLanguage('es');
    const go = vi.fn();
    const app = testApp({ phone, go, project: { id: 'reparto', name: 'Reparto', icon: null } });
    page = mount(
      <AppTestProvider value={app}>
        <Topbar />
      </AppTestProvider>,
    );
    await press(page.root.querySelector('.tb-start .pill') as HTMLElement);
    await settle();

    const rules = [...document.querySelectorAll<HTMLElement>('.pfoot button')].find(
      (each) => each.textContent === 'Reglas',
    );
    expect(rules !== undefined).toBe(offered);
    if (!rules) return;
    await press(rules);
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith({ view: 'hablar', rules: {} }));
  });
});
