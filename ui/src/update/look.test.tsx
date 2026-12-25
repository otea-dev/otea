// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { VersionLine } from '../components/VersionLine.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { checkedLabel } from './look.ts';
import { resetUpdate } from './store.ts';
import { UpdateHost } from './UpdateHost.tsx';
import type { UpdateBridge } from './view.ts';

// «Buscar actualizaciones» where the version is shown: a real button that asks the one place that
// knows (the app's main process, the npm desk's server), says «Buscando…» while it looks, and then
// only what is true: the latest, with when the look answered; the new version, with its offer; or
// that it could not look, never «the latest» after a look that did not answer.

const NOON = new Date(2026, 11, 20, 14, 5).getTime();
const view = (over: Record<string, unknown> = {}) => ({
  phase: 'none',
  current: '0.11.0',
  releaseUrl: 'https://example.test/releases',
  told: false,
  notes: { state: 'loading' },
  now: { state: 'missing' },
  terminal: { enabled: true, npm: false, state: 'idle' },
  look: true,
  ...over,
});

let page: Mounted | undefined;
let calls: string[];
// What the look answers; the test settles it when it wants the look to end.
let answer: () => Promise<unknown>;

function bridge(first: unknown): UpdateBridge {
  // As main does: what it says last is what it says again.
  let last = first;
  return {
    state: async () => last,
    onChange: () => () => {},
    told: async () => last,
    confirmed: async () => last,
    restart: async () => {},
    openRelease: async () => {},
    look: async () => {
      calls.push('look');
      last = await answer();
      return last;
    },
    terminalVersion: async () => undefined,
    terminalSync: async () => first,
    setTerminalAuto: async () => first,
  };
}

async function open(first: unknown) {
  (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate = bridge(first);
  stubServer((path) =>
    path.endsWith('/api/version') ? { version: '0.11.0', platform: 'linux' } : undefined,
  );
  page = mount(
    <AppTestProvider
      value={{ connection: 'live', phone: false, agents: [], all: [], now: 0 } as unknown as App}
    >
      <UpdateHost />
      <VersionLine page="0.11.0" />
    </AppTestProvider>,
  );
  await settle();
  await settle();
  return page.root;
}

const button = () =>
  [...document.querySelectorAll('.ver button')].find((b) =>
    /Look for updates|Buscar actualizaciones/.test(b.textContent ?? ''),
  ) as HTMLButtonElement | undefined;
const said = () => document.querySelector('.ver-state')?.textContent ?? '';

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(NOON);
  calls = [];
  answer = async () => view({ checkedAt: NOON });
  setLanguage('en');
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  document.body.innerHTML = '';
  delete (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate;
  resetUpdate();
  vi.useRealTimers();
  setLanguage('en');
});

describe('where the button is', () => {
  it('stands beside the version where something can look, and nowhere else', async () => {
    await open(view());
    expect(button()).toBeDefined();
    page?.unmount();
    resetUpdate();

    // A source that cannot look (a checkout, a development run, the check turned off): no button that
    // does nothing.
    await open(view({ look: undefined }));
    expect(button()).toBeUndefined();
    page?.unmount();
    resetUpdate();

    // No bridge at all (a browser, the phone): the version alone.
    delete (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate;
    stubServer((path) =>
      path.endsWith('/api/version') ? { version: '0.11.0', platform: 'linux' } : undefined,
    );
    page = mount(
      <AppTestProvider value={{ connection: 'live', phone: true } as unknown as App}>
        <VersionLine page="0.11.0" />
      </AppTestProvider>,
    );
    await settle();
    expect(button()).toBeUndefined();
  });

  it('is a real button, reached by the keyboard, that a reader names', async () => {
    await open(view());
    const look = button();
    expect(look?.tagName).toBe('BUTTON');
    expect(look?.tabIndex).toBe(0);
    expect(look?.disabled).toBe(false);
    // What it says is announced where it changes.
    expect(document.querySelector('.ver-state')?.getAttribute('role')).toBe('status');
  });
});

describe('what the line says', () => {
  it('says «Looking…» while it looks, and the button waits; several presses make one look', async () => {
    let finish: (v: unknown) => void = () => {};
    answer = () => new Promise((done) => (finish = done));
    await open(view());

    await press(button());
    await press(button());
    await press(button());

    expect(calls).toEqual(['look']);
    expect(said()).toContain('Looking…');
    expect(button()?.disabled).toBe(true);
    expect(button()?.getAttribute('aria-busy')).toBe('true');

    finish(view({ checkedAt: NOON }));
    await settle();
    await settle();
    expect(said()).not.toContain('Looking');
    expect(button()?.disabled).toBe(false);
  });

  it('says it is the latest version, and when the look answered', async () => {
    await open(view());
    // Nothing is claimed of a version no look has answered.
    expect(said()).toBe('');

    await press(button());
    await settle();
    expect(said()).toContain('This is the latest version');
    expect(said()).toContain('checked just now');
  });

  it('says the time of the last look that answered, also an automatic one', async () => {
    await open(view({ checkedAt: new Date(2026, 11, 20, 9, 3).getTime() }));
    expect(said()).toContain('This is the latest version');
    expect(said()).toContain('checked today at 9:03');
  });

  it('never says it is the latest after a look that did not answer, and it may be tried again', async () => {
    await open(view({ checkedAt: NOON - 3_600_000 }));
    answer = async () => view({ checkedAt: NOON - 3_600_000, lookFailed: true });

    await press(button());
    await settle();

    expect(said()).not.toMatch(/latest/i);
    expect(said()).toContain('Could not look for a new version');
    expect(said()).toContain('try again');
    expect(button()?.disabled).toBe(false);
  });

  it('says the new version with its offer, not the latest', async () => {
    answer = async () => view({ phase: 'ready', next: '0.12.0', checkedAt: NOON });
    await open(view({ checkedAt: NOON - 60_000 * 90 }));

    await press(button());
    await settle();

    expect(said()).not.toMatch(/latest/i);
    expect(document.querySelector('.ver-new')?.textContent).toContain('0.12.0');
  });

  // With one ready it still looks: a newer one may be out before the restart.
  it('while a version downloads it says so and does not look again; ready, it can look', async () => {
    await open(view({ phase: 'downloading', next: '0.12.0' }));
    expect(said()).toContain('Downloading version');
    expect(button()?.disabled).toBe(true);
    await press(button());
    expect(calls).toEqual([]);
    page?.unmount();
    resetUpdate();

    await open(view({ phase: 'ready', next: '0.12.0', told: true }));
    expect(button()?.disabled).toBe(false);
    await press(button());
    expect(calls).toEqual(['look']);
  });

  it('says it looks while the program itself looks (the automatic look)', async () => {
    await open(view({ looking: true }));
    expect(said()).toContain('Looking…');
    expect(button()?.disabled).toBe(true);
  });

  it('keeps its place: the button is the same words in every state, so the line does not jump', async () => {
    await open(view());
    const before = button()?.textContent;
    await press(button());
    expect(button()?.textContent).toBe(before);
  });
});

// The look ends when the check answers. A version found is then on its way: said so, never «looking».
describe('a look that finds a version and downloads it', () => {
  it('says the version is on its way as soon as the look answers, not «Looking…» for the download', async () => {
    answer = async () => view({ phase: 'downloading', next: '0.12.0', checkedAt: NOON });
    await open(view());

    await press(button());
    await settle();

    expect(said()).toContain('Downloading version');
    expect(said()).not.toContain('Looking');
    expect(button()?.disabled).toBe(true);
    expect(button()?.getAttribute('aria-busy')).toBe('false');
  });
});

// What failed is what is said: a download that did not finish is not a look that did not answer.
describe('a download that failed', () => {
  it('says the download failed, names the version, and says how to try again', async () => {
    await open(view({ phase: 'failed', next: '0.12.0', checkedAt: NOON }));

    expect(said()).toContain('Could not download version 0.12.0');
    expect(said()).toContain('Look for updates');
    expect(said()).not.toContain('Could not look');
    expect(said()).not.toMatch(/latest/i);
    expect(button()?.disabled).toBe(false);
  });

  it('says it in Spanish, and without a button says it will try again by itself', async () => {
    setLanguage('es');
    await open(view({ phase: 'failed', next: '0.12.0' }));
    expect(said()).toBe(
      'No se pudo descargar la versión 0.12.0. Busca actualizaciones para intentarlo de nuevo.',
    );
    page?.unmount();
    resetUpdate();

    await open(view({ phase: 'failed', next: '0.12.0', look: undefined }));
    expect(said()).toBe('No se pudo descargar la versión 0.12.0. Se intentará de nuevo más tarde.');
  });
});

// A look whose answer never came back (the session lapsed, the server failed) is a look that failed.
describe('a look whose answer did not come back', () => {
  it.each([
    ['the call fails', async () => Promise.reject(new Error('403'))],
    ['the answer is not a view', async () => undefined],
    ['the answer is another shape', async () => ({ error: { code: 'forbidden' } })],
  ])('says it could not look when %s, never «the latest»', async (_name, fail) => {
    await open(view({ checkedAt: NOON - 3_600_000 }));
    answer = fail as () => Promise<unknown>;

    await press(button());
    await settle();

    expect(said()).toContain('Could not look for a new version');
    expect(said()).not.toMatch(/latest/i);
    expect(button()?.disabled).toBe(false);

    // The next look that answers takes it away.
    answer = async () => view({ checkedAt: NOON });
    await press(button());
    await settle();
    expect(said()).toContain('This is the latest version');
  });
});

describe('a time that cannot be right', () => {
  it('is never drawn: not in the future, not before the format, not a number that breaks the clock', async () => {
    for (const checkedAt of [NOON + 3_600_000, 5, 1e300, Number.MAX_SAFE_INTEGER]) {
      await open(view({ checkedAt }));
      expect(said()).not.toMatch(/latest/i);
      page?.unmount();
      resetUpdate();
    }
    expect(checkedLabel(Number.NaN, NOON)).toBe('');
    expect(checkedLabel(8.7e15, NOON)).toBe('');
  });
});

describe('in Spanish', () => {
  it('says it in neutral words', async () => {
    setLanguage('es');
    let finish: (v: unknown) => void = () => {};
    answer = () => new Promise((done) => (finish = done));
    await open(view());
    expect(button()?.textContent).toBe('Buscar actualizaciones');

    await press(button());
    expect(said()).toContain('Buscando…');
    finish(view({ checkedAt: NOON }));
    await settle();
    await settle();
    expect(said()).toContain('Es la última versión');
    expect(said()).toContain('comprobado ahora');
  });

  it('says the failure in Spanish', async () => {
    setLanguage('es');
    await open(view({ lookFailed: true }));
    expect(said()).toBe('No se pudo buscar. Puedes intentarlo de nuevo.');
    expect(said()).not.toMatch(/última/i);
  });
});

describe('the time of the last look', () => {
  const at = (h: number, m: number, day = 20) => new Date(2026, 11, day, h, m).getTime();

  it.each([
    [at(14, 5) - 20_000, 'en', 'checked just now'],
    [at(9, 3), 'en', 'checked today at 9:03 AM'],
    [at(18, 40, 19), 'en', 'checked yesterday at 6:40 PM'],
    [at(14, 5, 12), 'en', 'checked Dec 12'],
    [at(14, 5) - 20_000, 'es', 'comprobado ahora'],
    [at(9, 3), 'es', 'comprobado hoy a las 9:03'],
    [at(1, 7), 'es', 'comprobado hoy a la 1:07'],
    [at(18, 40, 19), 'es', 'comprobado ayer a las 18:40'],
    [at(14, 5, 12), 'es', 'comprobado el 12 dic'],
  ] as const)('%s in %s says «%s»', (when, lang, expected) => {
    setLanguage(lang);
    expect(checkedLabel(when, NOON)).toBe(expected);
  });
});
