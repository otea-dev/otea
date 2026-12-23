// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, settle } from '../test-dom.tsx';
import { installDictation } from '../voice/controller.ts';
import { fakeDictation, securePage } from '../voice/testing.ts';
import { type Asking, Card, type CardActions } from './Card.tsx';
import type { Drawn } from './model.ts';

// A question about a box of the live diagram is dictated as a note is: the words go into its box,
// nothing is sent by itself, and no key pressed there acts on the diagram or on the review.

const drawn = {
  nodes: [{ id: 'api', label: 'API', kind: 'service', mine: [] }],
  edges: [],
  zones: [],
} as unknown as Drawn;

const actions = { close: () => undefined, asked: () => undefined } as unknown as CardActions;

let page: Mounted | undefined;
let fake: ReturnType<typeof fakeDictation>;
const send = vi.fn(async () => true);
let kept = '';
const around = vi.fn();
const ask: Asking = {
  hint: 'goes to kit',
  box: () => 'diagram-ask:CAM-9:orders.diagram.json:node:api',
  words: () => kept,
  keep: (_t, text) => {
    kept = text;
  },
  send,
};

beforeEach(async () => {
  setLanguage('es');
  securePage(vi, true);
  fake = fakeDictation();
  installDictation(fake.deps);
  send.mockClear();
  around.mockClear();
  kept = '';
  window.addEventListener('keydown', around);
  page = mount(
    // biome-ignore lint/a11y/noStaticElementInteractions: stands for the diagram's own keys
    <div onKeyDown={(e) => around(e.nativeEvent)}>
      <Card
        target={{ node: 'api' }}
        drawn={drawn}
        zones={[]}
        mine={[]}
        notes={[]}
        editable={false}
        phone={false}
        ask={ask}
        actions={actions}
      />
    </div>,
  );
  await press(buttonNamed(document.body, 'Preguntar sobre esto'));
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  installDictation(null);
  window.removeEventListener('keydown', around);
  setLanguage('en');
});

const box = () => document.querySelector<HTMLTextAreaElement>('.dl-composer textarea');
const mic = () => document.querySelector<HTMLButtonElement>('.dl-composer .vc-mic');
const dictate = async () => {
  await press(mic());
  for (let i = 0; i < 400 && !document.querySelector('.vc-strip[data-kind="listening"]'); i++)
    await settle();
  await act(async () => fake.speak());
  await settle();
};

describe('dictating a question about a box', () => {
  it('writes the words in its box, keeps them, and sends nothing until the person does', async () => {
    await dictate();
    await press(mic());
    for (let i = 0; i < 400 && !box()?.value; i++) await settle();

    expect(box()?.value).toBe('mundo entero.');
    expect(kept).toBe('mundo entero.');
    expect(send).not.toHaveBeenCalled();
  });

  it('takes the words still to come along when sent while it listens', async () => {
    await dictate();
    await press(document.querySelector('.dl-composer button[type="submit"]'));
    for (let i = 0; i < 400 && !send.mock.calls.length; i++) await settle();

    expect(send).toHaveBeenCalledExactlyOnceWith({ node: 'api' }, 'mundo entero.');
  });

  it('keeps the keys pressed on its buttons to itself', async () => {
    const cancel = buttonNamed(document.querySelector('.dl-composer') as HTMLElement, 'Cancelar');
    await act(async () => {
      for (const at of [mic() ?? cancel, cancel])
        for (const key of ['x', 'o', 'Delete', 'ArrowLeft'])
          at?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });

    expect(around).not.toHaveBeenCalled();
  });

  it('stops listening when the question is cancelled', async () => {
    await dictate();
    expect(fake.micOpen()).toBe(true);
    await press(buttonNamed(document.querySelector('.dl-composer') as HTMLElement, 'Cancelar'));
    await settle();

    expect(fake.micOpen()).toBe(false);
  });
});
