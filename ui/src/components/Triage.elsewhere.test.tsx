// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { ago, item, moved, you } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  nothingLeft,
  press,
  settle,
  stubServer,
} from '../test-dom.tsx';
import type { ItemView, Move } from '../types.ts';
import { Triage } from './Triage.tsx';

// Truth audit (u2, D-324ead and D-bd5e80): in Review one by one, a card approved on its own page (the
// reader's Aprobar) was no decision of the pass («2 decided · 1 approved» after three), and the card
// that came up after it opened half way down, under the toast, with no title.

const approve: Move = { to: 'done', by: 'human', reasonRequired: false, turn: 'none' };
const sendBack: Move = { to: 'fixing', by: 'human', reasonRequired: false, turn: 'agent' };
const a = item({ id: 'CAM-3', title: 'Sensitivity check', updatedAt: ago(50) });
const b = item({ id: 'CAM-4', title: 'Residual diagnostics', updatedAt: ago(40) });
const c = item({ id: 'CAM-5', title: 'Missing bars', updatedAt: ago(30) });

const view = (it: typeof a): ItemView => ({
  ...it,
  events: [],
  transitions: [approve, sendBack],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
});

let page: Mounted | undefined;
let set: ((o: Partial<App>) => void) | undefined;

// The page, with its app changed from outside as the stream changes it.
function Host({ first }: { first: Partial<App> }) {
  const [more, setMore] = useState<Partial<App>>({});
  set = setMore;
  return (
    <AppTestProvider value={testApp({ ...first, ...more })}>
      <Triage />
    </AppTestProvider>
  );
}

beforeEach(() => {
  localStorage.setItem('otea.motion', 'reduced');
  stubServer((path) => {
    const id = path.split('/').pop();
    return nothingLeft(path) ?? [a, b, c].filter((it) => it.id === id).map(view)[0];
  });
});

afterEach(() => {
  page?.unmount();
  page = undefined;
  set = undefined;
  localStorage.removeItem('otea.motion');
  vi.restoreAllMocks();
  setLanguage('en');
});

const top = (root: HTMLElement) => root.querySelector<HTMLElement>('.tcard:not(.under)');
const counts = (root: HTMLElement) => root.querySelector('.tcounts')?.textContent ?? '';

// The first card, decided on its own page: the item leaves the reviews and the feed has your move.
async function decidedOnItsPage(to: string, from: typeof a, rest: (typeof a)[]) {
  await act(async () => {
    set?.({
      all: [{ ...from, state: to, turn: to === 'done' ? 'none' : 'agent' }, ...rest],
      feed: [moved(from.id, to, you, { from: 'verify', minutes: 1 })],
    });
  });
  await settle();
}

describe('a card you decided on its own page, in Review one by one', () => {
  it('counts as a decision of the pass, on the pile its move put it on', async () => {
    const scrolled = vi.fn();
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(scrolled);
    page = mount(<Host first={{ all: [a, b, c] }} />);
    await settle();
    const { root } = page;
    expect(top(root)?.dataset.tk).toBe('CAM-3');

    // Approved from the item's reader, then another sent back from its page.
    await decidedOnItsPage('done', a, [b, c]);
    expect(top(root)?.dataset.tk).toBe('CAM-4');
    expect(counts(root)).toContain('1 approved');
    expect(root.textContent).toContain('1 decided');
    // The card that came up opens at its top, never where the last one was read to.
    expect(scrolled.mock.contexts.at(-1)).toBe(top(root));

    await decidedOnItsPage('fixing', b, [{ ...a, state: 'done', turn: 'none' }, c]);
    expect(top(root)?.dataset.tk).toBe('CAM-5');
    expect(counts(root)).toContain('1 sent back');
    expect(counts(root)).toContain('1 approved');
    expect(root.textContent).toContain('2 decided');

    // The third is decided on its card (its Approve is armed after a moment): the end says three, as
    // many as were made.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
    });
    await press(buttonNamed(top(root) as HTMLElement, 'Approve'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(root.textContent).toContain('You decided 3.');
  });

  it('is no decision of the pass when an agent moved it, or the move is not in the feed', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    page = mount(<Host first={{ all: [a, b] }} />);
    await settle();
    const { root } = page;

    await act(async () => {
      set?.({
        all: [{ ...a, state: 'done', turn: 'none' }, b],
        feed: [
          {
            ...moved('CAM-3', 'done', { kind: 'agent', name: 'mender' }),
            data: { from: 'verify', to: 'done' },
          },
        ],
      });
    });
    await settle();

    expect(top(root)?.dataset.tk).toBe('CAM-4');
    expect(counts(root)).toBe('');
  });
});
