// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { VersionLine } from '../components/VersionLine.tsx';
import { language, setLanguage } from '../i18n/i18n.ts';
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
  terminal: { enabled: true, npm: false, state: 'idle' },
  ...over,
});

let page: Mounted | undefined;
let calls: string[];
let terminal: string | undefined;
let push: (raw: unknown) => void;
// What a look the person asks for answers: nothing set, the view as it was.
let lookAnswer: (() => Promise<unknown>) | undefined;
// The agents' processes an update cuts, when the app can tell (cut.ts): a restart's, and those not
// running again after one.
let cutting: unknown;
let stopped: unknown;

function bridge(first: unknown): UpdateBridge {
  return {
    ...(cutting === undefined ? {} : { cut: async () => cutting }),
    stopped: async () => stopped ?? [],
    answerRestart: async (go) => {
      calls.push(`answer ${go}`);
    },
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
    look: async () => {
      calls.push('look');
      return lookAnswer ? await lookAnswer() : first;
    },
    terminalVersion: async () => terminal,
    terminalSync: async () => {
      calls.push('sync');
      return first;
    },
    setTerminalAuto: async (on) => {
      calls.push(`auto ${on}`);
      return first;
    },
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
  lookAnswer = undefined;
  cutting = undefined;
  stopped = undefined;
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

  it('downloading says which version and how far it is; failed says so briefly', async () => {
    await desk(view({ phase: 'downloading' }));
    expect(line()).toContain('Downloading version 0.12.0…');
    expect(line()).not.toContain('%');
    page?.unmount();
    resetUpdate();
    await desk(view({ phase: 'downloading', percent: 42 }));
    expect(line()).toContain('42%');
    // A reader hears that it downloads once, not a hundred numbers.
    expect(document.querySelector('.ver-state')?.textContent).not.toContain('42');
    page?.unmount();
    resetUpdate();
    await desk(view({ phase: 'failed', next: undefined }));
    expect(line()).toContain('Could not look for a new version');
  });

  // Configuración says the version that runs once, in the one line with its copy button, in every
  // state (it said «Otea 0.11.0» and, under it, «Otea 0.11 · es la última versión»).
  it.each([
    ['none', 'This is the latest version'],
    ['failed', 'Could not look for a new version'],
    ['downloading', 'Downloading version 0.12.0…'],
    ['ready', 'There is a new version: 0.12.0'],
    ['link', 'There is a new version: 0.12.0'],
  ])('%s: the version stands once, with its state beside it', async (phase, said) => {
    await desk(
      view({
        phase,
        told: true,
        // «The latest version» is said only of a look that answered, and when.
        ...(phase === 'none' ? { checkedAt: Date.now() } : {}),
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

  it('at the tap, when the app must first finish the terminal update, the same button says so, once', async () => {
    const w = await open({ restarting: 'waiting' });
    const button = buttonNamed(w, 'Finishing your terminal’s update…') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(w.textContent).not.toContain('Restart and update');
    expect(document.querySelector('.tmsg:not(.out)')).toBeNull();
    // And in Configuración's line.
    expect(line()).toContain('Finishing your terminal’s update…');
    expect(calls).not.toContain('restart');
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

describe('the terminal brought to the app', () => {
  const updated = (terminalState: Record<string, unknown>) =>
    view({
      phase: 'none',
      next: undefined,
      updated: { from: '0.10.0' },
      terminal: { enabled: true, npm: true, state: 'idle', ...terminalState },
    });
  const windowOf = async (state: Record<string, unknown>, asked: string | undefined) => {
    terminal = asked;
    await desk(updated(state));
    await press(buttonNamed(document.body, language() === 'es' ? 'Qué trajo' : 'What it brought'));
    await settle();
    return document.querySelector('.whatsnew') as HTMLElement;
  };

  it('opening the window asks main to look, and says nothing of it when there is nothing to say', async () => {
    const w = await windowOf({}, '0.11.0');
    expect(calls).toContain('sync');
    // Only the switch speaks of it: no state, no command.
    expect(w.textContent).not.toMatch(
      /updated too|Updating the otea|not in npm|could not be updated|Paste this/,
    );
    expect(w.querySelector('.wn-cmd')).toBeNull();
  });

  it('says it was updated too only when main verified it and the terminal answers the same', async () => {
    const done = { state: 'done', version: '0.11.0', from: '0.10.0' };
    const w = await windowOf(done, '0.11.0');
    expect(w.textContent).toContain('The otea in your terminal was updated too: it runs 0.11 now.');
    expect(w.textContent).toContain('Open new sessions of your agents');
    expect(w.querySelector('.wn-cmd')).toBeNull();
    page?.unmount();
    closeWindow();
    resetUpdate();
    // The terminal answers another version than main says it verified: no claim.
    const doubted = await windowOf(done, '0.10.0');
    expect(doubted.textContent).not.toContain('updated too');
  });

  it('says it is in progress, with no command to copy yet', async () => {
    const w = await windowOf({ state: 'updating', version: '0.11.0', from: '0.10.0' }, '0.10.0');
    expect(w.textContent).toContain('Updating the otea in your terminal to 0.11');
    expect(w.querySelector('.wn-cmd')).toBeNull();
  });

  it('says a version that is not in npm yet is not an error, and when it looks again', async () => {
    const next = new Date(2026, 11, 20, 14, 5).getTime();
    const w = await windowOf(
      { state: 'unpublished', version: '0.11.0', from: '0.10.0', next },
      '0.10.0',
    );
    expect(w.textContent).toContain(
      'Otea 0.11 is not in npm yet, so your terminal still runs 0.10.',
    );
    expect(w.textContent).toMatch(/look again at 2:05\s?PM/);
    expect(w.textContent).not.toMatch(/could not|failed|error/i);
    page?.unmount();
    closeWindow();
    resetUpdate();
    const later = await windowOf(
      { state: 'unpublished', version: '0.11.0', from: '0.10.0' },
      '0.10.0',
    );
    expect(later.textContent).toContain('look again the next time it starts');
  });

  it.each([
    ['permission', 'its folder needs administrator rights'],
    ['no-npm', 'found no npm beside it'],
    ['network', 'npm could not be reached'],
    ['timeout', 'npm took too long'],
    ['npm', 'npm did not finish the install'],
    ['auth', 'npm was refused by its registry'],
    ['held', 'A setting of yours'],
    ['unverified', 'did not answer, so Otea cannot say it worked'],
  ])('could not (%s): says why and keeps the command to copy', async (reason, said) => {
    const w = await windowOf(
      { state: 'failed', version: '0.11.0', from: '0.10.0', reason },
      '0.10.0',
    );
    expect(w.textContent).toContain(said);
    expect(w.querySelector('.wn-cmd code')?.textContent).toBe('npm i -g @otea/cli');
    page?.unmount();
    closeWindow();
    resetUpdate();
  });

  it('says a file in use is that, and when it looks again: never a missing right', async () => {
    const w = await windowOf(
      {
        state: 'busy',
        version: '0.11.0',
        from: '0.10.0',
        next: new Date(2026, 11, 20, 14, 5).getTime(),
      },
      '0.10.0',
    );
    expect(w.textContent).toContain('Something is using the otea in your terminal');
    expect(w.textContent).not.toMatch(/administrator|rights/);
  });

  it('says a server of an earlier version runs, and what ends it', async () => {
    const w = await windowOf(
      { state: 'busy', reason: 'server', version: '0.11.0', from: '0.10.0' },
      '0.10.0',
    );
    expect(w.textContent).toContain('otea serve stop');
    expect(w.textContent).not.toContain('Something is using');
  });

  it('says another copy of the app is installing, and that nothing could say none was', async () => {
    const w = await windowOf(
      { state: 'busy', reason: 'elsewhere', version: '0.11.0', from: '0.10.0' },
      '0.10.0',
    );
    expect(w.textContent).toContain('Another copy of Otea is updating the otea in your terminal');
    page?.unmount();
    closeWindow();
    resetUpdate();
    const l = await windowOf(
      { state: 'failed', reason: 'lock', version: '0.11.0', from: '0.10.0' },
      '0.10.0',
    );
    expect(l.textContent).toContain('could not make sure that no other copy');
    expect(l.querySelector('.wn-cmd code')).not.toBeNull();
  });

  it('says what became of a broken install: the earlier version was put back, or was not', async () => {
    const broken = { state: 'failed', version: '0.11.0', from: '0.10.0', reason: 'broken' };
    const back = await windowOf({ ...broken, rolledBack: true }, '0.10.0');
    expect(back.textContent).toContain('put the earlier version back');
    page?.unmount();
    closeWindow();
    resetUpdate();
    const gone = await windowOf({ ...broken, rolledBack: false }, undefined);
    expect(gone.textContent).toContain('could not put the earlier version back');
    expect(gone.querySelector('.wn-cmd code')).not.toBeNull();
  });

  it('speaks Spanish when the interface does', async () => {
    setLanguage('es');
    const done = { state: 'done', version: '0.11.0', from: '0.10.0' };
    const w = await windowOf(done, '0.11.0');
    expect(w.textContent).toContain('El otea de tu terminal también se actualizó');
    expect(w.textContent).toContain('Abre sesiones nuevas de tus agentes');
  });

  it('has one switch to turn it off, only where the terminal is the npm package, and sends only a boolean', async () => {
    const w = await windowOf({}, '0.11.0');
    const toggle = w.querySelector('[role="switch"]') as HTMLElement;
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.textContent).toBe('Update the terminal’s otea together with the app');
    await press(toggle);
    expect(calls).toContain('auto false');
    page?.unmount();
    closeWindow();
    resetUpdate();
    // Not the npm package (and not turned off): nothing to switch.
    terminal = '0.11.0';
    await desk(view({ phase: 'none', next: undefined, updated: { from: '0.10.0' } }));
    await press(buttonNamed(document.body, 'What it brought'));
    await settle();
    expect(document.querySelector('.whatsnew [role="switch"]')).toBeNull();
  });

  it('keeps the switch where it can be turned on again when it is off', async () => {
    const w = await windowOf({ enabled: false, npm: true }, '0.10.0');
    expect(w.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
  });

  it("is not said in Configuración's version line: no clutter, no count", async () => {
    await desk(
      updated({ state: 'failed', version: '0.11.0', from: '0.10.0', reason: 'permission' }),
    );
    expect(line()).not.toMatch(/terminal|npm/i);
  });

  it('refuses a terminal state that is not the shape', () => {
    const bad = readUpdateView({
      ...view(),
      terminal: { enabled: true, npm: true, state: 'rm -rf' },
    });
    expect(bad?.terminal).toEqual({ enabled: true, npm: false, state: 'idle' });
    const worse = readUpdateView({
      ...view(),
      terminal: { enabled: true, npm: true, state: 'failed', reason: '<b>x</b>', version: '<i>' },
    });
    expect(worse?.terminal).toEqual({ enabled: true, npm: false, state: 'idle' });
  });
});

describe('the agents’ processes an update cuts', () => {
  const lines = [
    { kind: 'wait', who: 'worker-b', count: 1 },
    { kind: 'mcp', who: 'Claude Code', count: 2 },
  ];
  const restartButton = () => buttonNamed(document.body, 'Restart and update');
  const openWindowNow = async () => {
    await press(document.querySelector('.ru-btn'));
    await settle();
    return document.querySelector('.whatsnew') as HTMLElement;
  };

  it('lists them before the restart, and the offer’s own button shows the list instead of restarting', async () => {
    cutting = { ends: true, lines };
    await desk(view({ told: true }));
    await press(restartButton());
    await settle();
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(calls).toEqual([]);
    expect(w.textContent).toContain('Updating closes these:');
    expect(w.textContent).toContain('worker-b: waiting in otea wait');
    expect(w.textContent).toContain('Claude Code: Otea’s MCP server (2 sessions)');
    expect(w.textContent).not.toMatch(/nothing (is|will be) lost|safe|maybe|might/i);
    await press(buttonNamed(w, 'Restart and update'));
    await settle();
    expect(calls).toEqual(['restart']);
  });

  it('says they stay on the earlier version where the installer ends nothing', async () => {
    setLanguage('es');
    cutting = { ends: false, lines: [{ kind: 'mcp', count: 1 }] };
    await desk(view({ told: true }));
    const w = await openWindowNow();
    expect(w.textContent).toContain('siguen abiertos con la versión anterior');
    expect(w.textContent).toContain('Un agente: el servidor MCP de Otea');
  });

  it('restarts from the offer at once with none to cut', async () => {
    cutting = { ends: true, lines: [] };
    await desk(view({ told: true }));
    await press(restartButton());
    await settle();
    expect(calls).toEqual(['restart']);
  });

  it('says it could not tell when the list does not come, and shows the step before restarting', async () => {
    cutting = new Promise(() => {});
    await desk(view({ told: true }));
    vi.useFakeTimers();
    try {
      // Not press: it settles on real timers.
      await act(async () => (restartButton() as HTMLElement).click());
      await act(() => vi.advanceTimersByTimeAsync(4_000));
      await act(() => vi.advanceTimersByTimeAsync(4_000));
    } finally {
      vi.useRealTimers();
    }
    await settle();
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(calls).toEqual([]);
    expect(w.textContent).toContain('Otea could not tell which agents are open.');
    // Read again at the press: this time main says it at once that it cannot tell.
    cutting = { ends: true, lines: [], unknown: true };
    await press(buttonNamed(w, 'Restart and update'));
    await settle();
    expect(calls).toEqual(['restart']);
  });

  it('reads the list again at the press: a new one is shown first, an ended one leaves', async () => {
    // Names of its own: what was shown is remembered across the file's tests.
    const b = { kind: 'wait', who: 'worker-f', count: 1 };
    const c = { kind: 'wait', who: 'worker-g', count: 1 };
    cutting = { ends: true, lines: [b] };
    await desk(view({ told: true }));
    const w = await openWindowNow();
    cutting = { ends: true, lines: [b, c] };
    await press(buttonNamed(w, 'Restart and update'));
    await settle();
    expect(calls).toEqual([]);
    expect(w.textContent).toContain('worker-g: waiting in otea wait');
    // A second session of one already shown is one the person has not seen.
    cutting = { ends: true, lines: [b, { ...c, count: 2 }] };
    await press(buttonNamed(w, 'Restart and update'));
    await settle();
    expect(calls).toEqual([]);
    cutting = { ends: true, lines: [{ ...c, count: 2 }] };
    await press(buttonNamed(w, 'Restart and update'));
    await settle();
    expect(calls).toEqual(['restart']);
    expect(w.textContent).not.toContain('worker-f');
  });

  // From here on the list does not come until it is let: main takes up to 4 s to answer.
  const holdList = () => {
    let come = () => {};
    cutting = new Promise((done) => {
      come = () => done({ ends: true, lines: [] });
    });
    return async () => {
      await act(async () => come());
      await settle();
    };
  };
  const hidden = async (meanwhile: () => Promise<void>) => {
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      await meanwhile();
    } finally {
      spy.mockRestore();
    }
  };
  // The press in the window about the new version.
  const pressAndWait = async () => {
    cutting = { ends: true, lines: [] };
    await desk(view({ told: true }));
    const w = await openWindowNow();
    const arrive = holdList();
    const button = buttonNamed(w, 'Restart and update') as HTMLButtonElement;
    await press(button);
    return { w, button, arrive };
  };
  // The press on the offer of Configuración, which lists nothing itself.
  const pressOfferAndWait = async () => {
    const arrive = holdList();
    await desk(view({ told: true }));
    const button = restartButton() as HTMLButtonElement;
    await press(button);
    return { button, arrive };
  };
  // «Restart now?», asked by the app after a download.
  const askedAndWaiting = async () => {
    const arrive = holdList();
    await desk(view({ told: true }));
    push(view({ told: true, restarting: 'confirm' }));
    await settle();
    expect(calls).toEqual([]);
    return arrive;
  };

  it('says it is looking while the list comes, and takes no second press', async () => {
    const { button, arrive } = await pressAndWait();
    expect(button.textContent).toContain('Looking at the open agents…');
    expect(button.disabled).toBe(true);
    await arrive();
    expect(calls).toEqual(['restart']);
  });

  it('does not restart over a window closed while the list came', async () => {
    const { w, arrive } = await pressAndWait();
    await press(buttonNamed(w, 'Later'));
    await arrive();
    expect(calls).toEqual([]);
  });

  it('does not restart out of sight, when the app was minimized while the list came', async () => {
    const { button, arrive } = await pressAndWait();
    await hidden(arrive);
    expect(calls).toEqual([]);
    // Back in sight, the button works again.
    expect(button.disabled).toBe(false);
  });

  it('the offer’s button says it is looking too, and takes no second press', async () => {
    const { button, arrive } = await pressOfferAndWait();
    expect(button.textContent).toContain('Looking at the open agents…');
    expect(button.disabled).toBe(true);
    await arrive();
    expect(calls).toEqual(['restart']);
  });

  it('the offer’s button restarts nothing once its page was left while the list came', async () => {
    const { arrive } = await pressOfferAndWait();
    page?.unmount();
    page = undefined;
    await arrive();
    expect(calls).toEqual([]);
  });

  it('the offer’s button restarts nothing out of sight', async () => {
    const { button, arrive } = await pressOfferAndWait();
    await hidden(arrive);
    expect(calls).toEqual([]);
    expect(button.disabled).toBe(false);
  });

  it('answers no to «restart now?» when something was typed while the list came', async () => {
    const arrive = await askedAndWaiting();
    const draft = document.body.appendChild(document.createElement('textarea'));
    draft.value = 'half a message';
    draft.dispatchEvent(new Event('input', { bubbles: true }));
    await arrive();
    expect(calls).toEqual(['answer false']);
  });

  it('answers no to «restart now?» when the page went out of sight while the list came', async () => {
    const arrive = await askedAndWaiting();
    await hidden(arrive);
    expect(calls).toEqual(['answer false']);
  });

  // The tray's item, or a download that ended: nobody has the list on the screen.
  it('answers no to a restart over processes the person has not been shown, and lists them', async () => {
    cutting = { ends: true, lines: [{ kind: 'wait', who: 'worker-c', count: 1 }] };
    await desk(view({ told: true }));
    push(view({ told: true, restarting: 'confirm' }));
    await settle();
    await settle();
    expect(calls).toEqual(['answer false']);
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(w.textContent).toContain('worker-c: waiting in otea wait');
    // Shown and pressed: the next question is a yes.
    push(view({ told: true }));
    await settle();
    await press(buttonNamed(w, 'Restart and update'));
    await settle();
    push(view({ told: true, restarting: 'confirm' }));
    await settle();
    await settle();
    expect(calls).toEqual(['answer false', 'restart', 'answer true']);
  });

  it('says after the update which were not running again, in the window that says it updated', async () => {
    stopped = [{ kind: 'wait', who: 'worker-b', count: 1 }];
    await desk(view({ phase: 'none', next: undefined, updated: { from: '0.10.0' } }));
    await press(buttonNamed(document.body, 'What it brought'));
    await settle();
    await settle();
    const w = document.querySelector('.whatsnew') as HTMLElement;
    expect(w.textContent).toContain('Closed by the update and not open again:');
    expect(w.textContent).toContain('worker-b: waiting in otea wait');
  });
});

// Kept for the store's own reading of a pushed view.
describe('setView', () => {
  it('ignores what is not a view', () => {
    setView({ phase: 'nope' });
    expect(readUpdateView(view({ phase: 'ready' }))?.phase).toBe('ready');
  });
});
