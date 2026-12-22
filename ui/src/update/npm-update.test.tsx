// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { VersionLine } from '../components/VersionLine.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { ToastHost } from '../kit/pop/toast.tsx';
import { buttonNamed, type Mounted, mount, press, settle } from '../test-dom.tsx';
import { closeWindow, resetUpdate, stopFollowing } from './store.ts';
import { UpdateHost } from './UpdateHost.tsx';
import { UpdateRow } from './UpdateRow.tsx';

// The new version of Otea told in the browser of someone who runs it from npm: the same capsule,
// row, Settings line and window as the app's, fed by the server's own routes.

let holding = 0;
vi.mock('../shell/topbar-model.ts', async (original) => ({
  ...(await original<typeof import('../shell/topbar-model.ts')>()),
  agentRows: () => [],
  agentCounts: () => ({ holding }),
}));

const NOTES = (version: string) => ({
  state: 'ok',
  notes: {
    version,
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
});
const view = (over: Record<string, unknown> = {}) => ({
  phase: 'link',
  current: '0.11.0',
  next: '0.12.0',
  releaseUrl: 'https://example.test/releases',
  told: false,
  notes: { state: 'loading' },
  now: NOTES('0.11.0'),
  terminal: { enabled: true, npm: false, state: 'idle' },
  npm: true,
  // Heard just now: an older answer names no number (versions.test.tsx).
  checkedAt: Date.now(),
  ...over,
});

let page: Mounted | undefined;
let sent: string[];
// What the server answers: the view, and what `told` says about who was first.
let server: { view: unknown; claimed: boolean; reads: number };

function stub() {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://127.0.0.1');
    const method = (init.method ?? 'GET').toUpperCase();
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    sent.push(`${method} ${url.pathname}`);
    if (url.pathname.endsWith('/api/version'))
      return json({ version: '0.11.0', platform: 'linux' });
    if (url.pathname.endsWith('/api/update') && method === 'GET') {
      server.reads += 1;
      return json(server.view);
    }
    if (url.pathname.endsWith('/api/update/told'))
      return json({ ...(server.view as object), told: true, claimed: server.claimed });
    if (url.pathname.endsWith('/api/update/confirmed'))
      return json({ ...(server.view as object), updated: undefined });
    if (url.pathname.endsWith('/api/update/look'))
      return json({
        ...(server.view as object),
        phase: 'none',
        next: undefined,
        checkedAt: Date.now(),
      });
    if (url.pathname.endsWith('/api/update/words'))
      return json({ ...(server.view as object), notes: NOTES('0.12.0') });
    return json({ error: { code: 'not_found' } }, 404);
  });
}

async function desk(app: Partial<App> = {}) {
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
          ...app,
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
const line = () => document.querySelector('.ver')?.textContent ?? '';

beforeEach(() => {
  sent = [];
  holding = 0;
  server = { view: view(), claimed: true, reads: 0 };
  setLanguage('en');
  stub();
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

describe('the desk of someone who runs Otea from npm', () => {
  it('says a new version once with the capsule, then the row and Settings carry it, with no install of its own', async () => {
    await desk();
    expect(capsule()).toBe('Otea 0.12 is out');
    expect(sent).toContain('POST /api/update/told');
    expect(line()).toContain('There is a new version: 0.12.0');
    // Never «Restart and update» and never a download: npm does it, by hand.
    expect(line()).not.toMatch(/Restart and update|Download|downloaded|ready/);
    await press(document.querySelector('[data-close]'));
    await new Promise((done) => setTimeout(done, 1800));
    expect(row()?.hasAttribute('data-show')).toBe(true);
    expect(row()?.textContent).toContain('0.12 · out');
  });

  it('gives the npm command with a copy button, and in plain words what to do after, in the window', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void written.push(text) },
    });
    await desk();
    await press(buttonNamed(document.body, 'See what changed'));
    await settle();
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(w.querySelector('.wn-cmd code')?.textContent).toBe('npm i -g @otea/cli');
    expect(w.textContent).toContain('close Otea and open it again');
    expect(w.textContent).toContain('reopen the sessions of your agents');
    expect(w.textContent).not.toMatch(/Restart and update|Download/);
    expect(buttonNamed(w, 'Later')).toBeDefined();
    await press(buttonNamed(w, 'Copy'));
    expect(written).toEqual(['npm i -g @otea/cli']);
  });

  it('gives the command of the tool it was installed with, npm when it is not known, and puts the first focus on Copy', async () => {
    for (const [via, command] of [
      ['pnpm', 'pnpm add -g @otea/cli'],
      ['yarn', 'yarn global add @otea/cli'],
      ['volta', 'volta install @otea/cli'],
      [undefined, 'npm i -g @otea/cli'],
      ['rm -rf /', 'npm i -g @otea/cli'],
    ]) {
      server.view = view(via === undefined ? {} : { via });
      await desk();
      await press(buttonNamed(document.body, 'See what changed'));
      await settle();
      const w = document.querySelector('.whatsnew') as HTMLElement;
      expect(w.querySelector('.wn-cmd code')?.textContent).toBe(command);
      // The dialog's first focus goes to the element marked for it: «Copy», not the close button.
      expect(w.querySelector('[data-autofocus]')?.textContent).toBe('Copy');
      page?.unmount();
      closeWindow();
      resetUpdate();
      stopFollowing();
    }
  });

  // «Buscar actualizaciones» goes to the server's own route, once, and takes what the server answers.
  it('looks through the server when asked, and takes what it answers', async () => {
    server.view = view({ phase: 'none', next: undefined, look: true });
    await desk();
    const look = () => buttonNamed(document.body, 'Look for updates');

    await press(look());

    expect(sent.filter((call) => call === 'POST /api/update/look')).toHaveLength(1);
    expect(line()).toContain('This is the latest version');
  });

  it('offers no look where the server says it cannot (the check turned off)', async () => {
    server.view = view({ phase: 'none', next: undefined });
    await desk();
    expect(document.querySelector('.ver-look')).toBeNull();
  });

  it('reads the words of the new version only when the window is opened', async () => {
    await desk();
    expect(sent).not.toContain('POST /api/update/words');
    await press(buttonNamed(document.body, 'See what changed'));
    await settle();
    expect(sent).toContain('POST /api/update/words');
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(w.textContent).toContain('Thing one');
  });

  it('with agents at work, gives the same advice as the app: better to wait', async () => {
    holding = 2;
    await desk();
    await press(buttonNamed(document.body, 'See what changed'));
    await settle();
    expect(document.querySelector('.whatsnew')?.textContent).toContain(
      '2 agents are working. It is better to wait for them to finish',
    );
  });

  it('says it in Spanish when the interface is', async () => {
    setLanguage('es');
    await desk();
    expect(capsule()).toBe('Otea 0.12 ya salió');
    await press(buttonNamed(document.body, 'Ver qué cambió'));
    await settle();
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(w.textContent).toContain('cierra Otea y ábrelo de nuevo');
    expect(w.textContent).toContain('vuelve a abrir las sesiones de tus agentes');
  });
});

describe('who is told once, and where it is not told at all', () => {
  it('another tab told it first: this one says nothing, and the row stands', async () => {
    server.claimed = false;
    await desk();
    expect(capsule()).toBe('');
    expect(row()?.hasAttribute('data-show')).toBe(true);
  });

  it('already told (it survives a restart): no capsule at all, and no claim is made', async () => {
    server.view = view({ told: true });
    await desk();
    expect(capsule()).toBe('');
    expect(sent).not.toContain('POST /api/update/told');
    expect(row()?.hasAttribute('data-show')).toBe(true);
  });

  it('not on a phone or a paired device: the server is never asked', async () => {
    await desk({ phone: true });
    expect(sent.filter((s) => s.includes('/api/update'))).toEqual([]);
    expect(capsule()).toBe('');
    expect(line()).not.toMatch(/new version/);
  });

  it('not inside the desktop app: it has its own bridge, and the server is not asked (never two)', async () => {
    const calls: string[] = [];
    (window as { oteaDesktopUpdate?: unknown }).oteaDesktopUpdate = {
      state: async () => ({ ...view(), npm: undefined, phase: 'none', next: undefined }),
      onChange: () => () => {},
      told: async () => view(),
      confirmed: async () => view(),
      restart: async () => {},
      openRelease: async () => {},
      terminalVersion: async () => undefined,
      terminalSync: async () => view(),
      setTerminalAuto: async () => view(),
    };
    await desk();
    expect(sent.filter((s) => s.includes('/api/update'))).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('a server that does not tell (the answer is none) or fails shows nothing, not even an error', async () => {
    for (const answer of [{ none: true }, { error: 'x' }, 'junk', { phase: 'nope' }]) {
      server.view = answer;
      await desk();
      expect(capsule()).toBe('');
      expect(row()?.hasAttribute('data-show') ?? false).toBe(false);
      expect(line()).not.toMatch(/new version|terminal|npm/i);
      page?.unmount();
      resetUpdate();
      stopFollowing();
    }
  });

  it('looks again when the tab comes back, so a server open for days is not stale', async () => {
    await desk();
    const before = server.reads;
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(server.reads).toBeGreaterThan(before);
  });
});

describe('after they update', () => {
  it('says «Otea was updated» once, with what it brought, when the server says an older one served before', async () => {
    server.view = view({ phase: 'none', next: undefined, npm: true, updated: { from: '0.10.0' } });
    await desk();
    expect(capsule()).toBe('Otea updated to 0.11');
    expect(sent.filter((s) => s === 'POST /api/update/confirmed')).toHaveLength(1);
    await press(buttonNamed(document.body, 'What it brought'));
    await settle();
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(w.querySelector('h4')?.textContent).toBe('Otea was updated');
    expect(w.textContent).toContain('Thing one');
    // No terminal talk in the browser: the app's terminal note is the app's.
    expect(w.textContent).not.toMatch(/terminal/i);
  });
});
