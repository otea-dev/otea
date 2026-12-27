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
    expect(standing(root, '.paperwork-card')).toHaveLength(1);
    expect(more(root)?.textContent).toBe('y 2 más');
    expect(root.querySelector('.notices')?.hasAttribute('data-compact')).toBe(true);
    // The «no agent» one is as small as the others while items wait.
    expect(root.querySelector('.noagents')?.hasAttribute('data-compact')).toBe(true);
    await press(more(root));
    expect(standing(root, CARDS)).toHaveLength(3);
    expect(more(root)?.textContent).toBe('Menos');
  });

  it('keeps the large «no agent» card when nothing waits for you', async () => {
    const root = await open({ all: [item({ id: 'CAM-3', turn: 'agent', state: 'fixing' })] });
    expect(root.querySelector('.notices')?.hasAttribute('data-compact')).toBe(false);
    expect(root.querySelector('.noagents')?.hasAttribute('data-compact')).toBe(false);
  });
});
