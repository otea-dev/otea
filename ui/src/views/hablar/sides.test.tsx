// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import type { Message } from '../../conversation.ts';
import { NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer, typeInto } from '../../test-dom.tsx';
import { HablarView } from './HablarView.tsx';
import { LANES_KEY } from './sides-look.ts';

// The lanes together or apart: one state of the device, read by the page and its button. The move
// itself needs a browser's layout (scripts/toast-check/lanes-run-check.mjs checks it on the real page);
// here it is the choice that is kept, what the press does to the page and what it must not touch.

const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();
const said = (id: number, author: Message['author'], text: string): Message => ({
  id,
  by: author === 'person' ? 'tú' : 'quill',
  author,
  text,
  at: at(-600 + id * 10),
  replyTo: author === 'person' ? null : id - 1,
  root: author === 'person' ? id : id - 1,
  kind: null,
  kindBy: null,
  links: [],
  made: [],
  attachments: [],
  delivery: 'read',
  readAt: at(-590 + id * 10),
  options: [],
  recommended: null,
  action: null,
  unverified: false,
  optionText: [],
  closed: null,
  choice: null,
  heardAt: at(-595 + id * 10),
  context: null,
  kindNews: false,
  topics: [],
  cites: null,
  citesGone: false,
});

const listening = {
  name: 'quill',
  state: 'listening' as const,
  since: null,
  pending: 0,
  waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
};

let thread: Message[] = [];
let page: Mounted | undefined;

beforeEach(() => {
  setLanguage('es');
  localStorage.clear();
  thread = [];
  stubServer((path) =>
    path.endsWith('/assistant')
      ? { assistant: listening }
      : path.endsWith('/conversation')
        ? {
            messages: thread,
            more: false,
            takeovers: [],
            noteOrders: [],
            assistant: listening,
            waiting: listening.waiting,
          }
        : undefined,
  );
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function open(compact = false) {
  page = mount(
    <AppTestProvider value={testApp({ now: NOW, assistant: listening })}>
      <HablarView compact={compact} />
    </AppTestProvider>,
  );
  await settle();
  await settle();
  return page.root;
}
const hb = (root: HTMLElement) => root.querySelector<HTMLElement>('.hb');
const lanes = (root: HTMLElement) => root.querySelector<HTMLElement>('.hb-lanes');
const button = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.sd-switch');
const talk = () => {
  thread = [said(1, 'person', 'Hola'), said(2, 'assistant', 'Buenas, ¿en qué te ayudo?')];
};

describe('which look a device starts in', () => {
  it('shows the lanes apart to someone new, and keeps it', async () => {
    const root = await open();
    expect(hb(root)?.dataset.sides).toBe('apart');
    expect(localStorage.getItem(LANES_KEY)).toBe('apart');
  });

  it('keeps today’s look for someone who already has a conversation, until they press', async () => {
    talk();
    const root = await open();
    expect(hb(root)?.dataset.sides).toBe('together');
    expect(lanes(root)?.dataset.sides).toBe('together');
    expect(localStorage.getItem(LANES_KEY)).toBe('together');
  });

  it('keeps what the person chose, whatever the conversation holds', async () => {
    talk();
    localStorage.setItem(LANES_KEY, 'apart');
    const root = await open();
    expect(hb(root)?.dataset.sides).toBe('apart');
    expect(lanes(root)?.dataset.sides).toBe('apart');
  });

  it('keeps the new person’s look after they write: a first message does not change it', async () => {
    const root = await open();
    expect(hb(root)?.dataset.sides).toBe('apart');
    page?.unmount();
    talk();
    const again = await open();
    expect(hb(again)?.dataset.sides).toBe('apart');
  });
});

describe('the button', () => {
  it('names what a press does, in both languages, and says what it did', async () => {
    talk();
    const root = await open();
    expect(button(root)?.getAttribute('aria-label')).toBe('Separar los carriles');
    expect(button(root)?.dataset.tip).toBe('Separar los carriles');
    expect(root.querySelector('.hb-title [role=status]')?.textContent).toBe('Carriles juntos');
    await press(button(root));
    expect(button(root)?.getAttribute('aria-label')).toBe('Juntar los carriles');
    expect(root.querySelector('.hb-title [role=status]')?.textContent).toBe('Carriles separados');
    page?.unmount();
    setLanguage('en');
    const en = await open();
    expect(button(en)?.getAttribute('aria-label')).toBe('Join the lanes');
  });

  it('is a button of the page’s own, reachable by the keyboard', async () => {
    talk();
    const root = await open();
    const b = button(root);
    expect(b?.tagName).toBe('BUTTON');
    expect(b?.getAttribute('type')).toBe('button');
    expect(b?.tabIndex).toBe(0);
    expect(b?.disabled).toBe(false);
  });

  it('is not there with nothing to move, nor in the narrow panel', async () => {
    expect(button(await open())).toBeNull();
    page?.unmount();
    talk();
    expect(button(await open(true))).toBeNull();
  });

  it('moves the page and the thread together and keeps the choice on this device', async () => {
    talk();
    const root = await open();
    await press(button(root));
    expect(hb(root)?.dataset.sides).toBe('apart');
    expect(lanes(root)?.dataset.sides).toBe('apart');
    expect(localStorage.getItem(LANES_KEY)).toBe('apart');
    await press(button(root));
    expect(hb(root)?.dataset.sides).toBe('together');
    expect(lanes(root)?.dataset.sides).toBe('together');
    expect(localStorage.getItem(LANES_KEY)).toBe('together');
  });

  it('is followed by a page opened later, and by another tab', async () => {
    talk();
    const root = await open();
    await press(button(root));
    page?.unmount();
    const later = await open();
    expect(hb(later)?.dataset.sides).toBe('apart');
    // another tab pressed it: the storage event reaches this page
    localStorage.setItem(LANES_KEY, 'together');
    window.dispatchEvent(new StorageEvent('storage', { key: LANES_KEY, newValue: 'together' }));
    await settle();
    expect(hb(later)?.dataset.sides).toBe('together');
  });
});

describe('what the press does not touch', () => {
  it('keeps what is typed in the box and the focus', async () => {
    talk();
    const root = await open();
    const box = root.querySelector<HTMLTextAreaElement>('.hb-composer textarea');
    await typeInto(box, 'a half written thought');
    box?.focus();
    await press(button(root));
    expect(root.querySelector<HTMLTextAreaElement>('.hb-composer textarea')?.value).toBe(
      'a half written thought',
    );
    expect(root.querySelector('.hb-composer textarea')).toBe(box);
  });

  it('keeps the order and the words a screen reader goes through', async () => {
    talk();
    const root = await open();
    const reading = () => {
      const log = root.querySelector('[role=log]');
      return {
        order: [...(log?.querySelectorAll('article, h2') ?? [])].map(
          (el) => `${el.tagName}:${el.id}:${el.getAttribute('aria-labelledby') ?? ''}`,
        ),
        words: log?.textContent,
        label: log?.getAttribute('aria-label'),
      };
    };
    const before = reading();
    expect(before.order.length).toBeGreaterThan(3);
    await press(button(root));
    expect(reading()).toEqual(before);
    await press(button(root));
    expect(reading()).toEqual(before);
  });

  it('does not draw the thread again: the same rows stay in the page', async () => {
    talk();
    const root = await open();
    const rows = [...(root.querySelectorAll('.hb-lanes > .hb-turn') ?? [])];
    expect(rows.length).toBe(2);
    await press(button(root));
    expect([...root.querySelectorAll('.hb-lanes > .hb-turn')]).toEqual(rows);
  });
});

describe('the panel', () => {
  it('takes the look the device chose', async () => {
    talk();
    localStorage.setItem(LANES_KEY, 'apart');
    const root = await open(true);
    expect(hb(root)?.dataset.sides).toBe('apart');
    expect(lanes(root)?.dataset.sides).toBe('apart');
  });

  it('follows at once a press made in the Assistant view', async () => {
    talk();
    const panel = await open(true);
    const view = mount(
      <AppTestProvider value={testApp({ now: NOW, assistant: listening })}>
        <HablarView />
      </AppTestProvider>,
    );
    await settle();
    await settle();
    expect(hb(panel)?.dataset.sides).toBe('together');
    await press(button(view.root));
    expect(hb(panel)?.dataset.sides).toBe('apart');
    expect(lanes(panel)?.dataset.sides).toBe('apart');
    await press(button(view.root));
    expect(hb(panel)?.dataset.sides).toBe('together');
    view.unmount();
  });
});
