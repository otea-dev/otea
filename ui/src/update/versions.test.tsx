// @vitest-environment happy-dom
// Several versions behind: the window tells each one, «Restart and update» says when it found a newer
// one, and in the browser no number is promised before the registry was asked again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { VersionLine } from '../components/VersionLine.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { ToastHost } from '../kit/pop/toast.tsx';
import { buttonNamed, type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { closeWindow, resetUpdate, stopFollowing } from './store.ts';
import { UpdateHost } from './UpdateHost.tsx';
import { UpdateRow } from './UpdateRow.tsx';
import type { UpdateBridge } from './view.ts';

vi.mock('../shell/topbar-model.ts', async (original) => ({
  ...(await original<typeof import('../shell/topbar-model.ts')>()),
  agentRows: () => [],
  agentCounts: () => ({ holding: 0 }),
}));

const words = (version: string) => ({
  version,
  date: '2026-12-20',
  en: { title: `Title ${version}`, news: [{ title: `New ${version}`, text: 'T.' }], fixes: [] },
  es: { title: `Título ${version}`, news: [{ title: `Nuevo ${version}`, text: 'T.' }], fixes: [] },
});
const view = (over: Record<string, unknown> = {}) => ({
  phase: 'ready',
  current: '0.20.0',
  next: '0.23.0',
  releaseUrl: 'https://example.test/releases',
  told: true,
  notes: { state: 'ok', notes: words('0.23.0') },
  now: { state: 'ok', notes: words('0.20.0') },
  notesEarlier: {
    list: [{ version: '0.22.0', notes: words('0.22.0') }, { version: '0.21.0' }],
    more: true,
  },
  terminal: { enabled: true, npm: false, state: 'idle' },
  ...over,
});

let page: Mounted | undefined;
let calls: string[];
let push: (raw: unknown) => void;
let answerWords: (() => Promise<unknown>) | undefined;

function bridge(first: unknown): UpdateBridge {
  return {
    state: async () => first,
    onChange: (listener) => {
      push = listener;
      return () => {};
    },
    told: async () => first,
    confirmed: async () => first,
    restart: async () => void calls.push('restart'),
    cancelRestart: async () => void calls.push('cancel'),
    openRelease: async (which) => void calls.push(`release ${which ?? ''}`.trim()),
    look: async () => {
      calls.push('look');
      return first;
    },
    ...(answerWords
      ? {
          wantWords: () => {
            calls.push('words');
            return (answerWords as () => Promise<unknown>)();
          },
        }
      : {}),
    terminalVersion: async () => undefined,
    terminalSync: async () => first,
    setTerminalAuto: async () => first,
  };
}

async function desk(first: unknown) {
  (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate = bridge(first);
  stubServer((path) =>
    path.endsWith('/api/version') ? { version: '0.20.0', platform: 'linux' } : undefined,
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
      <VersionLine page="0.20.0" />
    </AppTestProvider>,
  );
  await settle();
  await settle();
}

const dialog = () => document.querySelector('.whatsnew') as HTMLElement | null;
const open = async () => {
  await press(buttonNamed(document.body, 'See what changed'));
  await settle();
  return dialog() as HTMLElement;
};
const say = async (over: Record<string, unknown>) => {
  push(view(over));
  await settle();
};

beforeEach(() => {
  calls = [];
  answerWords = undefined;
  setLanguage('en');
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  document.body.innerHTML = '';
  delete (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate;
  stopFollowing();
  closeWindow();
  resetUpdate();
  vi.unstubAllGlobals();
});

describe('what is new, several versions', () => {
  it('shows the latest open, the others folded with number and date, and the list of the rest', async () => {
    await desk(view());
    const w = await open();
    expect(w.querySelector('.wn-meta')?.textContent).toContain('0.23.0');
    const folded = [...w.querySelectorAll('details.wn-older')] as HTMLDetailsElement[];
    expect(folded.map((d) => d.open)).toEqual([false]);
    expect(folded[0]?.querySelector('summary')?.textContent).toMatch(/0\.22\.0.*20/);
    expect(folded[0]?.textContent).toContain('New 0.22.0');
    expect(w.textContent).toContain('Version 0.21.0: its text could not be read.');
    const text = w.textContent ?? '';
    expect(text.indexOf('New 0.23.0')).toBeLessThan(text.indexOf('0.22.0'));
    expect(text.indexOf('0.22.0')).toBeLessThan(text.indexOf('0.21.0'));
    await press(buttonNamed(w, 'See all versions on GitHub'));
    expect(calls).toContain('release all');
  });

  it('tells the versions skipped after the update too', async () => {
    await desk(
      view({
        phase: 'none',
        next: undefined,
        current: '0.23.0',
        now: { state: 'ok', notes: words('0.23.0') },
        notesEarlier: undefined,
        nowEarlier: { list: [{ version: '0.22.0', notes: words('0.22.0') }] },
        updated: { from: '0.21.0' },
      }),
    );
    await press(buttonNamed(document.body, 'What it brought'));
    await settle();
    expect(dialog()?.querySelector('details.wn-older')?.textContent).toContain('New 0.22.0');
  });
});

describe('«Look for updates» with one ready', () => {
  it('still looks: a newer one may be out', async () => {
    await desk(view({ look: true }));
    await press(buttonNamed(document.body, 'Look for updates'));
    expect(calls).toContain('look');
  });
});

describe('«Restart and update»', () => {
  it('says it is looking, then that there is a newer one, with its progress and a way to stop', async () => {
    await desk(view());
    const w = await open();
    await press(buttonNamed(w, 'Restart and update'));
    await say({ restarting: 'checking' });
    expect(buttonNamed(w, 'Looking for a newer one…')?.hasAttribute('disabled')).toBe(true);
    await say({ phase: 'downloading', next: '0.24.0', restarting: 'newer', percent: 40 });
    expect(dialog()?.textContent).toContain(
      'There is a newer one, 0.24.0: downloading it, then restarting.',
    );
    expect(dialog()?.querySelector('progress')?.value).toBe(40);
    expect(dialog()?.textContent).not.toContain('Restart and update');
    await press(buttonNamed(dialog() as HTMLElement, 'Cancel'));
    expect(calls).toContain('cancel');
  });

  it('opens the window by itself when the tap came from the tray', async () => {
    await desk(view());
    expect(dialog()).toBeNull();
    await say({ phase: 'downloading', next: '0.24.0', restarting: 'newer' });
    expect(dialog()?.textContent).toContain('There is a newer one, 0.24.0');
  });

  it('a newer one downloading on its own offers no restart; a failed one is said, to try again', async () => {
    await desk(view({ look: true }));
    await open();
    await say({ look: true, phase: 'downloading', next: '0.24.0' });
    expect(dialog()?.textContent).toContain('Downloading version 0.24.0…');
    expect(dialog()?.textContent).not.toContain('Restart and update');
    await say({ look: true, phase: 'failed', next: '0.24.0' });
    expect(dialog()?.textContent).toContain('Could not download version 0.24.0.');
    await press(buttonNamed(dialog() as HTMLElement, 'Download again'));
    expect(calls).toContain('look');
  });

  it('says it in Spanish', async () => {
    setLanguage('es');
    await desk(view({ phase: 'downloading', next: '0.24.0', restarting: 'newer' }));
    expect(dialog()?.textContent).toContain(
      'Hay una más nueva, la 0.24.0: la descargo y reinicio.',
    );
  });
});

describe('in the browser', () => {
  const npm = { npm: true, phase: 'link', notesEarlier: undefined };
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => {} },
    });
  });

  it('names no number until the registry was asked again, then the one it answered', async () => {
    let answer: (v: unknown) => void = () => {};
    answerWords = () => new Promise((done) => (answer = done));
    await desk(view(npm));
    const w = await open();
    expect(w.querySelector('.wn-meta')).toBeNull();
    expect(w.textContent).toContain('Looking for the latest version…');
    expect(w.textContent).not.toContain('0.23');
    answer(view({ ...npm, next: '0.24.0', notes: { state: 'ok', notes: words('0.24.0') } }));
    await settle();
    expect(dialog()?.querySelector('.wn-meta')?.textContent).toContain('0.24.0');
  });

  it('when it could not look, names none, and copying the command asks again', async () => {
    let down = true;
    answerWords = async () => view({ ...npm, ...(down ? { lookFailed: true } : {}) });
    await desk(view(npm));
    const w = await open();
    expect(w.textContent).toContain('Could not check which is the latest.');
    expect(w.textContent).not.toContain('0.23');
    down = false;
    await press(buttonNamed(w, 'Copy'));
    await settle();
    expect(calls.filter((c) => c === 'words').length).toBeGreaterThan(1);
    expect(dialog()?.querySelector('.wn-meta')?.textContent).toContain('0.23.0');
  });
});
