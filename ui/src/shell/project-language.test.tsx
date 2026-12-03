// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, settle } from '../test-dom.tsx';
import { QuickPrefs } from './Preferences.tsx';
import { testApp } from './test-app.ts';

// Round rc13 (D-cd793f): the person switched the desk to English and the assistant went on answering
// in Spanish, with nothing on the desk to say why. The desk's switch is for the screen; the language
// the assistant and what Otea writes for the project speak is the project's, and Preferences says it
// where the person chooses the screen's, with a way to change it.

let page: Mounted | undefined;
let posted: unknown[] = [];

function server(project: 'en' | 'es') {
  let lang = project;
  posted = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(input instanceof Request ? input.url : input), 'http://x').pathname;
    const json = (value: unknown) =>
      new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    if (!path.endsWith('/project-language')) return new Response('{}', { status: 404 });
    if ((init.method ?? 'GET') === 'POST') {
      const body = JSON.parse(String(init.body)) as { lang: 'en' | 'es' };
      posted.push(body);
      lang = body.lang;
    }
    return json({ lang });
  });
}

const open = async (canConfigure = true) => {
  page = mount(
    <AppTestProvider
      value={testApp({ session: { canWrite: true, canConfigure, canManageDevices: true } })}
    >
      <QuickPrefs />
    </AppTestProvider>,
  );
  await settle();
};

beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("the project's language in Preferences", () => {
  it('says where the assistant speaks another language than the screen, and changes it on a tap', async () => {
    server('es');
    await open();
    expect(page?.root.textContent).toContain('Spanish');
    expect(page?.root.textContent).toMatch(/assistant/i);

    await press(buttonNamed(page?.root as HTMLElement, 'Change to English'));

    expect(posted).toEqual([{ lang: 'en' }]);
    expect(page?.root.textContent).not.toContain('Change to English');
    expect(page?.root.textContent).toContain('English');
  });

  it('only says it when the project speaks what the screen does, with nothing to change', async () => {
    server('en');
    await open();

    expect(page?.root.textContent).toMatch(/assistant/i);
    expect(buttonNamed(page?.root as HTMLElement, 'Change to English')).toBeUndefined();
    expect(buttonNamed(page?.root as HTMLElement, 'Change to Spanish')).toBeUndefined();
  });

  it('offers no change to a browser that cannot configure the project', async () => {
    server('es');
    await open(false);

    expect(page?.root.textContent).toContain('Spanish');
    expect(buttonNamed(page?.root as HTMLElement, 'Change to English')).toBeUndefined();
  });
});
