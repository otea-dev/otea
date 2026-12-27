// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pending } from '../../../../src/core/pending.ts';
import { AppTestProvider } from '../../app/context.tsx';
import { item, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { forgetPhoneNote } from '../../phone-offer.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer } from '../../test-dom.tsx';
import { TocaView } from './TocaView.tsx';

// B52: three cards stacked over Te toca (Otea's work, the phone, no agent) and the first item
// started two screens' thirds down. One notice stands, the rest are behind «y N más».

let page: Mounted | undefined;

beforeEach(() => {
  setLanguage('es');
  forgetPhoneNote();
  // The first moment of the phone was put away, so the review is its second (never beside «no agent»).
  localStorage.setItem('otea.phoneNote', JSON.stringify({ first: true }));
  stubServer((path) =>
    path.endsWith('/project/paperwork')
      ? { mode: 'otea', dismissed: false, proposal: false, firstNote: true }
      : undefined,
  );
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  localStorage.clear();
  setLanguage('en');
});

const pending: Pending = {
  count: 1,
  entries: [{ kind: 'review', ref: 'CAM-2', title: 'Modo oscuro', since: null }],
  blocks: [],
  queues: [],
  assistant: null,
};

async function open(o: Parameters<typeof testApp>[0] = {}) {
  page = mount(
    <AppTestProvider
      value={testApp({
        now: NOW,
        pending,
        agents: [],
        all: [item({ id: 'CAM-2', title: 'Modo oscuro', turn: 'human' })],
        phoneOffer: { paired: false, taken: true, notices: false },
        guide: { on: false, seen: [] } as never,
        session: { canWrite: true, canConfigure: true, canManageDevices: true },
        ...o,
      })}
    >
      <TocaView />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
}

const standing = (root: Element, selector: string) =>
  [...root.querySelectorAll(selector)].filter((el) => !el.closest('[hidden]'));
const CARDS = '.phonenote, .noagents';
const more = (root: Element) =>
  root.querySelector<HTMLButtonElement>('.notices > button') ?? undefined;

describe('the notices over Te toca', () => {
  it('stand one at a time while items wait, the rest behind «y N más», none lost', async () => {
    const root = await open();
    expect(standing(root, CARDS)).toHaveLength(1);
    // What is true now stands, announced; the note of a first run waits behind it.
    expect(standing(root, '.noagents')).toHaveLength(1);
    expect(standing(root, '.noagents[role="status"]')).toHaveLength(1);
    expect(standing(root, '.paperwork-card')).toHaveLength(0);
    expect(more(root)?.textContent).toBe('y 2 avisos más');
    expect(root.querySelector('.notices')?.hasAttribute('data-compact')).toBe(true);
    // The «no agent» one is as small as the others while items wait.
    expect(root.querySelector('.noagents')?.hasAttribute('data-compact')).toBe(true);
    await press(more(root));
    expect(standing(root, CARDS)).toHaveLength(3);
    expect(more(root)?.textContent).toBe('Menos');
  });

  it('puts the assistant away before «no agent» and the note of a first run', async () => {
    const assistant = {
      name: 'sol',
      state: 'offline' as const,
      since: new Date(NOW).toISOString(),
      pending: 0,
      waiting: { count: 1, since: new Date(NOW).toISOString(), messages: 1, notes: 0, reports: 0 },
    };
    const root = await open({ assistant });
    expect(standing(root, '.assistant-off[role="status"]')).toHaveLength(1);
    expect(standing(root, '.noagents')).toHaveLength(0);
    expect(standing(root, '.paperwork-card')).toHaveLength(0);
  });

  // The style sheets hide the install banner on a phone on its side (phone.css).
  it.each([
    [390, 844, 'y 1 aviso más'],
    [844, 390, undefined],
  ])('counts the install banner only where it is drawn (%i x %i)', async (width, height, line) => {
    const view = window as unknown as { happyDOM: { setViewport(v: object): void } };
    const touch = (points: number) =>
      Object.defineProperty(window.navigator, 'maxTouchPoints', {
        configurable: true,
        value: points,
      });
    vi.stubGlobal('navigator', {
      ...navigator,
      userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120',
      maxTouchPoints: 5,
    });
    touch(5);
    view.happyDOM.setViewport({ width, height });
    try {
      const root = await open({
        phone: true,
        assistant: {
          name: 'sol',
          state: 'offline',
          since: new Date(NOW).toISOString(),
          pending: 0,
          waiting: {
            count: 1,
            since: new Date(NOW).toISOString(),
            messages: 1,
            notes: 0,
            reports: 0,
          },
        },
      });
      // Upright: the assistant away and the banner. On its side the banner is not drawn, so it is
      // not counted and there is nothing behind the line.
      expect(root.querySelector('.install-banner')).not.toBeNull();
      expect(more(root)?.textContent).toBe(line);
    } finally {
      view.happyDOM.setViewport({ width: 1024, height: 768 });
      touch(0);
    }
  });

  it('keeps the large «no agent» card when nothing waits for you', async () => {
    const root = await open({ all: [item({ id: 'CAM-3', turn: 'agent', state: 'fixing' })] });
    expect(root.querySelector('.notices')?.hasAttribute('data-compact')).toBe(false);
    expect(root.querySelector('.noagents')?.hasAttribute('data-compact')).toBe(false);
  });
});
