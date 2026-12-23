// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { item, NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { FOCUSABLE } from '../kit/pop/focus.ts';
import { ToastHost, toast } from '../kit/pop/toast.tsx';
import { testApp } from '../shell/test-app.ts';
import { fakeAnimations } from '../test-animations.ts';
import { type Mounted, mount, settle, stubServer } from '../test-dom.tsx';
import { AssistantHost } from './AssistantHost.tsx';
import { assistantPanel, isAssistantShortcut } from './panel.ts';

// The assistant beside any view of the desk: a button, the panel it opens, the key that opens it.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('en');
  stubServer((path) =>
    path.endsWith('/api/conversation')
      ? { messages: [], more: false, assistant: null, waiting: { count: 0, since: null } }
      : undefined,
  );
});
afterEach(() => {
  assistantPanel.close();
  page?.unmount();
  page = undefined;
});

const draw = async (o: Parameters<typeof testApp>[0] = {}) => {
  page = mount(
    <AppTestProvider
      value={testApp({
        now: NOW,
        all: [item({ id: 'CAM-4', title: 'Botón rojo', turn: 'human' })],
        route: { view: 'toca' },
        ...o,
      })}
    >
      <AssistantHost />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
};
// A closed panel stays until its sweep is over, and that lasts longer the further it had opened:
// no fixed wait fits.
const gone = () =>
  vi.waitFor(
    async () => {
      await settle();
      expect(document.querySelector('.ap')).toBeNull();
    },
    { timeout: 5000 },
  );
const key = async (init: KeyboardEventInit) =>
  act(async () => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );
  });

describe('the panel opened again while it closes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it.each(['full', 'reduced'])(
    'leaves neither the panel nor the veil held unseen (motion %s)',
    async (motion) => {
      localStorage.setItem('otea.motion', motion);
      const animations = fakeAnimations();
      await draw();
      await key({ key: 'j', ctrlKey: true });
      await key({ key: 'j', ctrlKey: true });
      await key({ key: 'j', ctrlKey: true });
      for (const part of ['.ap', '.ap-scrim', '.ap-head', '.ap-body'])
        expect(animations.unseen(document.querySelector(part)), part).toBe(false);
      animations.restore();
    },
  );
});

describe('the key', () => {
  it('is Ctrl+J or ⌘J, and nothing with another modifier or letter', () => {
    const k = { key: 'j', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    expect(isAssistantShortcut({ ...k, ctrlKey: true })).toBe(true);
    expect(isAssistantShortcut({ ...k, metaKey: true })).toBe(true);
    expect(isAssistantShortcut({ ...k, key: 'J', ctrlKey: true })).toBe(true);
    expect(isAssistantShortcut(k)).toBe(false);
    expect(isAssistantShortcut({ ...k, ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isAssistantShortcut({ ...k, ctrlKey: true, key: 'k' })).toBe(false);
  });
});

describe('the button and the panel on the desk', () => {
  it('is named, described by the assistant’s status, and says its key', async () => {
    const root = await draw({
      assistant: {
        name: 'sol',
        state: 'listening',
        since: null,
        pending: 0,
        waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
      },
    });
    const button = root.querySelector('.ask-btn') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Ask your assistant');
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+J Meta+J');
    expect(root.querySelector('#ask-status')?.textContent).toBe('sol is listening');
  });

  // No assistant, or it went away: the button says what to do and leads straight to the steps.
  it('says «Connect assistant» when the assistant is away, and the tap opens the steps', async () => {
    const root = await draw({
      assistant: {
        name: 'sol',
        state: 'offline',
        since: null,
        pending: 0,
        waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
      },
    });
    const button = root.querySelector('.ask-btn') as HTMLButtonElement;
    expect(button.hasAttribute('data-connect')).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Connect assistant');
    expect(button.querySelector('.lb')?.textContent).toBe('Connect assistant');
    await act(async () => button.click());
    await settle();
    // The panel holds the connection's line, open: its three steps are in sight, no tap on the line.
    const steps = document.querySelector('.ap .cs-steps');
    expect(steps).not.toBeNull();
    expect(steps?.querySelectorAll(':scope > li')).toHaveLength(3);
  });

  it('says «Connect assistant» too while the project has no assistant', async () => {
    const root = await draw({ assistant: null });
    expect(root.querySelector('.ask-btn')?.getAttribute('aria-label')).toBe('Connect assistant');
  });

  // Before the first answer nothing is known: the button is plain, not a fault shown on every load.
  it('keeps its plain look before the assistant is read', async () => {
    const root = await draw({ assistant: undefined });
    const button = root.querySelector('.ask-btn') as HTMLButtonElement;
    expect(button.hasAttribute('data-connect')).toBe(false);
    expect(button.querySelector('.lb')?.textContent).toBe('Ask your assistant');
  });

  it('keeps its own words while the assistant listens', async () => {
    const root = await draw({
      assistant: {
        name: 'sol',
        state: 'listening',
        since: null,
        pending: 0,
        waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
      },
    });
    const button = root.querySelector('.ask-btn') as HTMLButtonElement;
    expect(button.hasAttribute('data-connect')).toBe(false);
    expect(button.querySelector('.lb')?.textContent).toBe('Ask your assistant');
  });

  it('opens a dialog on a tap, keeps the focus in it, and Escape closes it and gives the focus back', async () => {
    const root = await draw();
    const button = root.querySelector('.ask-btn') as HTMLButtonElement;
    button.focus();
    await act(async () => button.click());
    await settle();
    const dialog = document.querySelector('[role="dialog"].ap') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    // Te toca is in view under it, and the chip says so, with what waits (the one number).
    expect(dialog.querySelector('.ctx-chip')?.textContent).toContain('Your turn · 1 waiting');

    await key({ key: 'Escape' });
    await gone();
  });

  // The scrim is a press outside: a tap on the page behind the panel puts it away. A toast standing
  // on the page takes its own taps and never keeps the next one outside from closing the panel.
  it('closes on a press on the backdrop, also after a press on a toast', async () => {
    page = mount(
      <AppTestProvider
        value={testApp({
          now: NOW,
          all: [item({ id: 'CAM-4', title: 'Botón rojo', turn: 'human' })],
          route: { view: 'toca' },
        })}
      >
        <AssistantHost />
        <ToastHost />
      </AppTestProvider>,
    );
    await settle();
    await act(async () => assistantPanel.open());
    await settle();
    expect(document.querySelector('.ap')).not.toBeNull();
    await act(async () => toast({ msg: 'Anotado en la Bandeja' }));
    await settle();
    const standing = document.querySelector('.toast') as HTMLElement;
    expect(standing).not.toBeNull();
    await act(async () => standing.click());
    expect(document.querySelector('.ap')).not.toBeNull();

    await act(async () => (document.querySelector('.ap-scrim') as HTMLElement).click());
    await gone();
  });

  // One Escape does one thing: the panel holds the screen (it is modal), so its press goes first; the
  // toast, a passing notice, goes with the next.
  it('with a toast standing, the first Escape closes the panel and the second the toast', async () => {
    page = mount(
      <AppTestProvider
        value={testApp({
          now: NOW,
          all: [item({ id: 'CAM-4', title: 'Botón rojo', turn: 'human' })],
          route: { view: 'toca' },
        })}
      >
        <AssistantHost />
        <ToastHost />
      </AppTestProvider>,
    );
    await settle();
    await act(async () => assistantPanel.open());
    await settle();
    await act(async () => toast({ msg: 'Anotado en la Bandeja' }));
    await settle();
    await key({ key: 'Escape' });
    await gone();
    expect(document.documentElement.hasAttribute('data-toast')).toBe(true);
    await key({ key: 'Escape' });
    await settle();
    expect(document.documentElement.hasAttribute('data-toast')).toBe(false);
  });

  it('opens and closes with Ctrl+J', async () => {
    await draw();
    await key({ key: 'j', ctrlKey: true });
    await settle();
    expect(document.querySelector('.ap')).not.toBeNull();
    // What tells the toast to stand inside the panel: off as the close starts, the panel still there.
    expect(document.documentElement.hasAttribute('data-panel')).toBe(true);
    await key({ key: 'j', ctrlKey: true });
    expect(document.documentElement.hasAttribute('data-panel')).toBe(false);
    await gone();
  });

  // The notice stands in the panel, so Tab reaches it from there and comes back, also where its one
  // control is the button that closes it.
  it.each([
    ['with an Undo', { msg: 'Respondiste', undo: () => undefined }],
    ['with its close button alone', { msg: 'Anotado en la Bandeja' }],
  ])('takes Tab on into a toast standing in it, and back: %s', async (_, words) => {
    page = mount(
      <AppTestProvider
        value={testApp({
          now: NOW,
          all: [item({ id: 'CAM-4', title: 'Botón rojo', turn: 'human' })],
          route: { view: 'toca' },
        })}
      >
        <AssistantHost />
        <ToastHost />
      </AppTestProvider>,
    );
    await settle();
    await act(async () => assistantPanel.open());
    await settle();
    await act(async () => toast(words));
    await settle();
    const panel = document.querySelector('.ap') as HTMLElement;
    const notice = document.querySelector('.toast[data-place="panel"]') as HTMLElement;
    const of = (root: HTMLElement) =>
      [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => !n.closest('[hidden]'));
    const tab = async (shiftKey = false) => {
      await act(async () => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }),
        );
      });
    };
    const last = of(panel).at(-1) as HTMLElement;
    last.focus();
    await tab();
    expect(document.activeElement).toBe(of(notice)[0]);
    await tab(true);
    expect(document.activeElement).toBe(last);
    await tab();
    of(notice).at(-1)?.focus();
    await tab();
    expect(document.activeElement).toBe(of(panel)[0]);
    await tab(true);
    expect(document.activeElement).toBe(of(notice).at(-1));
    await tab();
    // A toast that leaves takes the focus it had to the body: Tab brings it back into the panel.
    (document.activeElement as HTMLElement).blur();
    await tab();
    expect(document.activeElement).toBe(of(panel)[0]);
  });

  it('is not on Hablar, where the conversation is the page, nor on the phone, which has its button', async () => {
    expect((await draw({ route: { view: 'hablar' } })).querySelector('.ask-btn')).toBeNull();
    page?.unmount();
    expect((await draw({ phone: true })).querySelector('.ask-btn')).toBeNull();
  });

  it('lights its edge in the person’s colour while the assistant asks them, and not at rest', async () => {
    const assistant = {
      name: 'sol',
      state: 'listening' as const,
      since: null,
      pending: 0,
      waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
    };
    const light = (root: ParentNode) => root.querySelector('.ask-btn')?.getAttribute('data-light');
    expect(light(await draw({ assistant }))).toBeNull();
    page?.unmount();
    const asks = {
      kind: 'assistant' as const,
      ref: '7',
      text: '¿Qué día?',
      options: ['Lun', 'Mar'],
      turn: 7,
      since: new Date(NOW).toISOString(),
    };
    expect(
      light(await draw({ assistant, pending: { ...testApp().pending, entries: [asks] } as never })),
    ).toBe('yours');
  });

  it('steps back to its mark alone while an item is open', async () => {
    const root = await draw({ route: { view: 'toca', item: 'CAM-4' } });
    expect(root.querySelector('.ask-btn')?.hasAttribute('data-sheet')).toBe(true);
  });
});

describe('what the panel carries from the page under it', () => {
  it('shows the open item as a chip, and a tap on its cross takes it off for that page', async () => {
    await draw({ route: { view: 'toca', item: 'CAM-4' } });
    await act(async () => assistantPanel.open());
    await settle();
    const chip = document.querySelector('.ap .ctx-chip') as HTMLElement;
    expect(chip.textContent).toContain('CAM-4 · Botón rojo');
    await act(async () => (chip.querySelector('.ctx-x') as HTMLButtonElement).click());
    await settle();
    expect(document.querySelector('.ap .ctx-chip')).toBeNull();
  });

  it('shows no chip when nothing meaningful is in view', async () => {
    await draw({ route: { view: 'settings' } });
    await act(async () => assistantPanel.open());
    await settle();
    expect(document.querySelector('.ap')).not.toBeNull();
    expect(document.querySelector('.ap .ctx-chip')).toBeNull();
  });
});
