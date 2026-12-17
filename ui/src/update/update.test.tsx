// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { VersionLine } from '../components/VersionLine.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { ToastHost } from '../kit/pop/toast.tsx';
import { buttonNamed, type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { closeWindow, resetUpdate, setView } from './store.ts';
import { UpdateHost } from './UpdateHost.tsx';
import { UpdateRow } from './UpdateRow.tsx';
import { readUpdateView, type UpdateBridge } from './view.ts';

// Two agents at work, whatever the project holds: the window counts them as the agents' pill does.
let holding = 0;
vi.mock('../shell/topbar-model.ts', async (original) => ({
  ...(await original<typeof import('../shell/topbar-model.ts')>()),
  agentRows: () => [],
  agentCounts: () => ({ holding }),
}));

const NOTES = {
  state: 'ok',
  notes: {
    version: '0.12.0',
    date: '2026-12-20',
    en: {
      title: 'A calmer app',
      news: [{ title: 'Thing one', text: 'It does a thing.' }],
      fixes: ['A fix.'],
    },
    es: {
      title: 'Una app más calmada',
      news: [{ title: 'Cosa uno', text: 'Hace una cosa.' }],
      fixes: ['Un arreglo.'],
    },
  },
};
const view = (over: Record<string, unknown> = {}) => ({
  phase: 'ready',
  current: '0.11.0',
  next: '0.12.0',
  releaseUrl: 'https://example.test/releases',
  told: false,
  notes: NOTES,
  now: { ...NOTES, notes: { ...NOTES.notes, version: '0.11.0' } },
  ...over,
});

let page: Mounted | undefined;
let calls: string[];
let terminal: string | undefined;
let push: (raw: unknown) => void;

function bridge(first: unknown): UpdateBridge {
  return {
    state: async () => first,
    onChange: (listener) => {
      push = listener;
      return () => {};
    },
    // As main does: it keeps it, and says the view as it now is.
    told: async (v) => {
      calls.push(`told ${v}`);
      return { ...(first as object), told: true };
    },
    confirmed: async () => {
      calls.push('confirmed');
      return { ...(first as object), updated: undefined };
    },
    restart: async () => {
      calls.push('restart');
    },
    openRelease: async (which) => {
      calls.push(`release ${which ?? ''}`.trim());
    },
    terminalVersion: async () => terminal,
  };
}

async function desk(first: unknown | undefined) {
  if (first !== undefined)
    (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate = bridge(first);
  stubServer((path) =>
    path.endsWith('/api/version') ? { version: '0.11.0', platform: 'linux' } : undefined,
  );
  page = mount(
    <AppTestProvider
      value={
        {
          connection: 'live',
          phone: false,
          agents: [],
          all: [],
          now: 0,
          feed: undefined,
        } as unknown as App
      }
    >
      <ToastHost />
      <UpdateHost />
      <UpdateRow />
      <VersionLine page="0.11.0" />
    </AppTestProvider>,
  );
  await settle();
  await settle();
  return page.root;
}

const capsule = () => document.querySelector('.tmsg:not(.out)')?.textContent ?? '';
const row = () => document.querySelector('.rail-update');
// Configuración's version line, whole: the version, its state and the offer.
const line = () => document.querySelector('.ver')?.textContent ?? '';

beforeEach(() => {
  calls = [];
  terminal = undefined;
  holding = 0;
  setLanguage('en');
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  document.body.innerHTML = '';
  delete (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate;
  closeWindow();
  resetUpdate();
});

describe('each state of the update, in each place', () => {
  it('ready: the capsule says it once, then the row stands and Configuración offers it', async () => {
    await desk(view());
    expect(capsule()).toBe('Otea 0.12 is ready');
    expect(calls).toEqual(['told 0.12.0']);
    // While the capsule stands the row waits; closed, it takes its place.
    expect(row()?.hasAttribute('data-show')).toBe(false);
    expect(line()).toContain('There is a new version: 0.12.0');
    expect(line()).toContain('it is downloaded and ready');
    await press(document.querySelector('[data-close]'));
    await new Promise((done) => setTimeout(done, 1800));
    expect(row()?.hasAttribute('data-show')).toBe(true);
    expect(row()?.textContent).toContain('0.12 · ready');
  });

  it('link: says it is out, never «ready», and offers the download', async () => {
    await desk(view({ phase: 'link' }));
    expect(capsule()).toBe('Otea 0.12 is out');
    expect(line()).toContain('Download');
    expect(line()).not.toContain('Restart and update');
  });

  it.each([['checking'], ['available'], ['downloading'], ['failed'], ['none']])(
    '%s: no capsule and no row, and Configuración never says it is ready',
    async (phase) => {
      await desk(
        view({ phase, ...(phase === 'none' || phase === 'checking' ? { next: undefined } : {}) }),
      );
      expect(capsule()).toBe('');
      expect(row()?.hasAttribute('data-show') ?? false).toBe(false);
      expect(line()).not.toMatch(/ready|downloaded|There is a new version/);
      expect(calls).toEqual([]);
    },
  );

  it('available and downloading say it is on its way; failed says so briefly', async () => {
    await desk(view({ phase: 'downloading' }));
    expect(line()).toContain('on its way');
    page?.unmount();
    resetUpdate();
    await desk(view({ phase: 'failed' }));
    expect(line()).toContain('could not look for a new version just now');
  });

  // Configuración says the version that runs once, in the one line with its copy button, in every
  // state (it said «Otea 0.11.0» and, under it, «Otea 0.11 · es la última versión»).
  it.each([
    ['none', 'the latest version'],
    ['failed', 'could not look for a new version'],
    ['downloading', 'a new version is on its way'],
    ['ready', 'There is a new version: 0.12.0'],
    ['link', 'There is a new version: 0.12.0'],
  ])('%s: the version stands once, with its state beside it', async (phase, said) => {
    await desk(
      view({
        phase,
        told: true,
        ...(phase === 'none' || phase === 'failed' ? { next: undefined } : {}),
      }),
    );
    expect(line()).toContain(said);
    expect(line().match(/0\.11/g)).toHaveLength(1);
    const first = document.querySelector('.ver-line');
    expect(first?.textContent).toContain('Otea0.11.0');
    expect(first?.querySelector('.ver-copy')).not.toBeNull();
    // One «Otea 0.11…» line: no second line that names the version again.
    expect(document.querySelectorAll('.ver-line')).toHaveLength(1);
    expect(line()).not.toMatch(/Otea 0\.11 /);
  });

  it('in a browser or on the phone there is no bridge: nothing is offered', async () => {
    await desk(undefined);
    expect(capsule()).toBe('');
    expect(row()).toBeNull();
    // Only the version that runs (and its copy button): no state, no offer, no «what it brought».
    expect(line()).toBe('Otea0.11.0');
    expect(document.querySelectorAll('.ver button')).toHaveLength(1);
  });
});

describe('a version is told once', () => {
  it('ignored once, it is the row after the app starts again, with no capsule', async () => {
    await desk(view({ told: true }));
    expect(capsule()).toBe('');
    expect(calls).toEqual([]);
    expect(row()?.hasAttribute('data-show')).toBe(true);
  });

  it('never two notices of one version, however often main says it again', async () => {
    await desk(view());
    expect(capsule()).toBe('Otea 0.12 is ready');
    push(view({ notes: { state: 'loading' } }));
    push(view({ told: true }));
    push(view());
    await settle();
    expect(calls).toEqual(['told 0.12.0']);
    expect(document.querySelectorAll('.tmsg')).toHaveLength(1);
  });

  it('a newer version after the first is a new thing to tell', async () => {
    await desk(view({ told: true }));
    push(view({ next: '0.13.0', told: false }));
    await settle();
    expect(capsule()).toBe('Otea 0.13 is ready');
  });

  it('adds to no count: the row has no badge, number or live region of its own', async () => {
    await desk(view({ told: true }));
    const r = row() as Element;
    expect(r.querySelector('.badge, .n, .pair, [aria-live], [role="status"]')).toBeNull();
    expect(r.textContent?.replace(/0\.12 · ready|New version/g, '')).toBe('');
  });
});

describe('the window «What is new»', () => {
  const open = async (over: Record<string, unknown> = {}) => {
    await desk(view({ told: true, ...over }));
    await press(document.querySelector('.ru-btn'));
    await settle();
    return document.querySelector('.whatsnew') as HTMLElement;
  };

  it('says what is new, folds the fixes, and restarts only on the button', async () => {
    const w = await open();
    expect(w.textContent).toContain('version 0.12.0 · December 20');
    expect(w.textContent).toContain('Thing one');
    expect(w.textContent).toContain('It does a thing.');
    expect(w.querySelector('details')?.hasAttribute('open')).toBe(false);
    expect(w.querySelector('summary')?.textContent).toBe('1 fix');
    expect(calls).toEqual([]);
    await press(buttonNamed(w, 'Restart and update'));
    expect(calls).toEqual(['restart']);
  });

  it('speaks Spanish when the interface does', async () => {
    setLanguage('es');
    const w = await open();
    expect(w.textContent).toContain('Cosa uno');
    expect(buttonNamed(w, 'Reiniciar y actualizar')).toBeDefined();
    expect(buttonNamed(w, 'Más tarde')).toBeDefined();
  });

  it('with agents at work says how many and that it is better to wait, never that nothing is lost', async () => {
    holding = 2;
    const w = await open();
    expect(w.textContent).toContain(
      '2 agents are working. It is better to wait for them to finish: their terminals still use the earlier version.',
    );
    expect(w.textContent).not.toMatch(/nothing (is|will be) lost|safe/i);
    holding = 1;
    closeWindow();
    page?.unmount();
    resetUpdate();
    const one = await open();
    expect(one.textContent).toContain('1 agent is working.');
  });

  it('says briefly that its text is missing and links to the release', async () => {
    const w = await open({ notes: { state: 'missing' } });
    expect(w.textContent).toContain('The text of what is new could not be read.');
    await press(buttonNamed(w, 'See the release on GitHub'));
    expect(calls).toEqual(['release']);
  });

  it('draws a hostile text as text, and refuses a view that is not the shape', async () => {
    const hostile = structuredClone(NOTES);
    hostile.notes.en.news[0] = {
      title: '<img src=x onerror=alert(1)>',
      text: '<script>alert(1)</script>',
    };
    const w = await open({ notes: hostile });
    expect(w.querySelector('img, script')).toBeNull();
    expect(w.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(
      readUpdateView({ phase: 'ready; rm -rf', current: '0.11.0', releaseUrl: '' }),
    ).toBeUndefined();
    expect(readUpdateView({ phase: 'ready', current: '<b>', releaseUrl: 'x' })).toBeUndefined();
    expect(readUpdateView('not an object')).toBeUndefined();
    const broken = readUpdateView({ ...view(), notes: { state: 'ok', notes: { version: 3 } } });
    expect(broken?.notes).toEqual({ state: 'missing' });
  });
});

describe('after the update', () => {
  const updated = () => view({ phase: 'none', next: undefined, updated: { from: '0.10.0' } });

  it('confirms once with a capsule, and the window can be read again', async () => {
    await desk(updated());
    expect(capsule()).toBe('Otea updated to 0.11');
    expect(calls).toEqual(['confirmed']);
    push(updated());
    await settle();
    expect(calls).toEqual(['confirmed']);
    await press(document.querySelector('[data-act]'));
    await settle();
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(w.querySelector('h4')?.textContent).toBe('Otea was updated');
  });

  it('confirms an update from a version that is not known, without naming one', async () => {
    await desk(view({ phase: 'none', next: undefined, updated: {} }));
    expect(capsule()).toBe('Otea updated to 0.11');
    expect(calls).toEqual(['confirmed']);
  });

  it('gives the command with Copy when the terminal is older, and nothing when it is not known', async () => {
    terminal = '0.10.0';
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void written.push(text) },
    });
    await desk(view({ phase: 'none', next: undefined, told: true }));
    push(updated());
    await settle();
    await press(buttonNamed(document.body, 'What it brought'));
    await settle();
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(w.textContent).toContain('Your terminal still runs Otea 0.10.');
    expect(w.textContent).toContain('open new sessions of your agents');
    await press(buttonNamed(w, 'Copy'));
    expect(written).toEqual(['npm i -g @otea/cli']);
  });

  it('says nothing of the terminal when its version is not known or is the same', async () => {
    for (const known of [undefined, '0.11.0']) {
      terminal = known;
      closeWindow();
      resetUpdate();
      page?.unmount();
      await desk(updated());
      await press(buttonNamed(document.body, 'What it brought'));
      await settle();
      const w = document.querySelector('.whatsnew') as HTMLElement;
      expect(w.textContent).not.toMatch(/terminal/i);
    }
  });

  it('says the other way round when the terminal is newer than the app', async () => {
    terminal = '0.12.0';
    await desk(updated());
    await press(buttonNamed(document.body, 'What it brought'));
    await settle();
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(w.textContent).toContain('Your terminal runs Otea 0.12, newer than this app (0.11)');
    expect(w.querySelector('.wn-cmd')).toBeNull();
  });
});

// Kept for the store's own reading of a pushed view.
describe('setView', () => {
  it('ignores what is not a view', () => {
    setView({ phase: 'nope' });
    expect(readUpdateView(view({ phase: 'ready' }))?.phase).toBe('ready');
  });
});
