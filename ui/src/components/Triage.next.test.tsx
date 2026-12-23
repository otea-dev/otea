// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { ago, item } from '../derive/fixtures.ts';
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
  typeInto,
} from '../test-dom.tsx';
import type { ItemView, Move } from '../types.ts';
import { Triage } from './Triage.tsx';

// D-eccc6d (real-n4-r1): in Review one by one, after Approve the next card opened scrolled to its
// bottom, its title hidden, and its own Approve sat about 24 px from where the pointer had just
// clicked: a second click would approve a change nobody had seen.

const approve: Move = { to: 'done', by: 'human', reasonRequired: false, turn: 'none' };
const first = item({ id: 'CAM-3', title: 'Sensitivity check', updatedAt: ago(50) });
const second = item({ id: 'CAM-4', title: 'Residual diagnostics', updatedAt: ago(40) });

const view = (it: typeof first): ItemView => ({
  ...it,
  handIn: `todo:${it.id}`,
  events: [],
  transitions: [approve],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
});

let page: Mounted | undefined;
const move = vi.fn(async () => undefined);

beforeEach(() => {
  // Motion reduced: a decided card fades in place (160 ms), the same flow without the flight.
  localStorage.setItem('otea.motion', 'reduced');
  move.mockClear();
  stubServer((path) => {
    const id = path.split('/').pop();
    return nothingLeft(path) ?? [first, second].filter((it) => it.id === id).map(view)[0];
  });
});

afterEach(() => {
  page?.unmount();
  page = undefined;
  localStorage.removeItem('otea.motion');
  vi.restoreAllMocks();
  vi.useRealTimers();
  setLanguage('en');
});

async function open() {
  page = mount(
    <AppTestProvider value={testApp({ all: [first, second], move })}>
      <Triage />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
}

// What the next card is once the first is decided: the flight (160 ms) lands, then the pass moves on.
async function afterApproving(root: HTMLElement) {
  await press(buttonNamed(root, 'Approve'));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
}

const top = (root: HTMLElement) => root.querySelector<HTMLElement>('.tcard:not(.under)');

describe('the card that comes up after a decision in Review one by one', () => {
  it('opens at its top, its title and what was asked first, never at the bottom the last one was read to', async () => {
    const scrolled = vi.fn();
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(scrolled);
    const root = await open();
    expect(top(root)?.dataset.tk).toBe('CAM-3');

    await afterApproving(root);

    expect(top(root)?.dataset.tk).toBe('CAM-4');
    const to = scrolled.mock.contexts.at(-1);
    expect(to).toBe(top(root));
    expect(scrolled.mock.calls.at(-1)?.[0]).toMatchObject({ block: 'start' });
  });

  it('keeps its Approve still for a moment, so the click that decided the last card cannot decide this one', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    const root = await open();

    await afterApproving(root);

    expect(top(root)?.dataset.tk).toBe('CAM-4');
    // A second click lands on it at once: it is not armed yet, and nothing is approved.
    const button = buttonNamed(top(root) as HTMLElement, 'Approve');
    expect(button?.disabled).toBe(true);
    move.mockClear();
    await press(button);
    expect(move).not.toHaveBeenCalled();

    // A moment later it is the card's own primary action again.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
    });
    const armed = buttonNamed(top(root) as HTMLElement, 'Approve');
    expect(armed?.disabled).toBe(false);
    await press(armed);
    // The approval says which hand-in the card showed: another one since, and the server refuses it.
    expect(move).toHaveBeenCalledWith(
      'CAM-4',
      'done',
      '',
      expect.any(String),
      undefined,
      'todo:CAM-4',
    );
  });

  it('is armed from the start for the first card of a pass', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    const root = await open();

    expect(buttonNamed(top(root) as HTMLElement, 'Approve')?.disabled).toBe(false);
  });
});

// A reason is typed after the press: what goes with it is the hand-in the card showed at the press,
// though the item was handed in again while it was typed and the card read it.
const again: Move = { to: 'doing', by: 'human', reasonRequired: true, turn: 'agent' };
let handIn = 'first';
let changed = () => undefined as unknown;

function Live() {
  const [version, setVersion] = useState(1);
  changed = () => setVersion((v) => v + 1);
  return (
    <AppTestProvider value={testApp({ all: [first], move, version })}>
      <Triage />
    </AppTestProvider>
  );
}

describe('a send-back asked on a card of Review one by one', () => {
  it('says the hand-in on the card when it was pressed, not one that came while it was typed', async () => {
    handIn = 'first';
    stubServer((path) => {
      const asked = { ...view(first), handIn, transitions: [approve, again] };
      return nothingLeft(path) ?? (path.endsWith('/CAM-3') ? asked : undefined);
    });
    page = mount(<Live />);
    await settle();

    await press(buttonNamed(top(page.root) as HTMLElement, 'Send back…'));
    handIn = 'second';
    await act(async () => {
      changed();
    });
    await settle();
    await typeInto(page.root.querySelector('.tri-notes textarea'), 'One plot is missing.');
    await press(buttonNamed(page.root.querySelector('.tri-notes') as HTMLElement, 'Send back'));

    expect(move).toHaveBeenCalledWith(
      'CAM-3',
      'doing',
      'One plot is missing.',
      expect.any(String),
      undefined,
      'first',
    );
  });
});
