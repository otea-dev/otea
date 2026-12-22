// @vitest-environment happy-dom
import { act, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../test-dom.tsx';
import { installDictation } from './controller.ts';
import { installPanel, useDictation } from './Dictation.tsx';
import { fakeDictation, securePage, type Wait } from './testing.ts';
// Read ahead: what each test holds back is the tap, not the first reading of the file.
import './panel.tsx';

// Between the tap and the microphone there are waits: the dictation's own code arriving, which tabs
// are alive, what is on the device, the microphone itself. Whatever makes the tap stale meanwhile
// (the box closed or left or changed, the page hidden, another tap, Cancel) ends it: no microphone
// stays open with nothing on screen.

let page: Mounted | undefined;
let fake: ReturnType<typeof fakeDictation>;
let chunk: Promise<void> = Promise.resolve();

beforeEach(() => {
  setLanguage('es');
  globalThis.localStorage?.clear();
  securePage(vi, true);
  fake = fakeDictation();
  installDictation(fake.deps);
  chunk = Promise.resolve();
  installPanel(async () => {
    await chunk;
    return import('./panel.tsx');
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
  installDictation(null);
  installPanel(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'visibilityState');
});

function Box({ id, name, open }: { id: string; name: string; open: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const voice = useDictation({ field, onText: setText, box: name });
  return (
    // A closed sheet: its box is out of sight, and nothing says so to dictation.
    <div id={id} hidden={!open}>
      <textarea ref={field} value={text} onChange={(e) => setText(e.target.value)} />
      {voice.box}
      {voice.button}
      <button type="button" className="host-cancel" onClick={voice.cancel}>
        x
      </button>
    </div>
  );
}

interface Shown {
  open: boolean;
  there: boolean;
  name: string;
}
let show: (change: Partial<Shown>) => void = () => undefined;
function Host() {
  const [shown, set] = useState<Shown>({ open: true, there: true, name: 'talk:t1' });
  show = (change) => set((was) => ({ ...was, ...change }));
  return (
    <>
      {shown.there ? <Box id="first" name={shown.name} open={shown.open} /> : null}
      <Box id="second" name="note" open />
    </>
  );
}

const $ = (selector: string) => page?.root.querySelector<HTMLElement>(selector) ?? null;
// The strip over the box at work, and what each microphone says of itself.
const bubble = () => document.querySelector<HTMLElement>('.vc-strip:not([data-leaving])');
const state = (box: string) => $(`#${box} .vc-mic`)?.dataset.state;
const turns = async () => {
  for (let i = 0; i < 6; i++) await settle();
};
const to = async (change: Partial<Shown>) => {
  await act(async () => show(change));
  await settle();
};

const STALE: [string, () => Promise<void>][] = [
  ['its sheet closes', () => to({ open: false })],
  ['its view is left', () => to({ there: false })],
  ['another topic is opened', () => to({ name: 'talk:t2' })],
  [
    'the page is hidden',
    async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await settle();
    },
  ],
  ['its own Cancel is pressed', () => press($('#first .host-cancel'))],
];

// Holds one of the waits open; the function returned lets it go.
function hold(wait: Wait | 'chunk'): () => void {
  if (wait !== 'chunk') {
    if (wait === 'alive') fake.otherTabLoading();
    return fake.wait(wait);
  }
  let go: () => void = () => undefined;
  chunk = new Promise((resolve) => {
    go = resolve;
  });
  return go;
}

const WAITS = ['chunk', 'alive', 'held', 'mic'] as const;

describe.each(WAITS)('a tap still waiting for %s', (wait) => {
  it.each(STALE)('opens no microphone when %s', async (_name, stale) => {
    page = mount(<Host />);
    const release = hold(wait);
    await press($('#first .vc-mic'));
    await turns();
    // Said from the tap, whatever it is waiting for.
    expect(state('first')).toBe('preparing');
    expect(bubble()?.dataset.kind).toBe('preparing');
    expect(bubble()?.textContent).toContain('Preparando');
    await stale();
    await act(async () => release());
    await turns();
    expect(fake.micOpen()).toBe(false);
    expect(bubble()).toBeNull();
  });

  it('is replaced by a tap on another box', async () => {
    page = mount(<Host />);
    const release = hold(wait);
    await press($('#first .vc-mic'));
    await turns();
    await press($('#second .vc-mic'));
    await act(async () => release());
    await turns();
    expect(fake.micOpened()).toBeLessThanOrEqual(wait === 'mic' ? 2 : 1);
    expect(state('first')).toBeUndefined();
    expect(state('second')).toBe('listening');
    // One strip on the page, the second box's.
    expect(document.querySelectorAll('.vc-strip:not([data-leaving])')).toHaveLength(1);
    expect(bubble()?.dataset.kind).toBe('listening');
    expect(fake.micOpen()).toBe(true);
    await press($('#second .host-cancel'));
    expect(fake.micOpen()).toBe(false);
  });

  it('listens when nothing made it stale', async () => {
    page = mount(<Host />);
    const release = hold(wait);
    await press($('#first .vc-mic'));
    await turns();
    await act(async () => release());
    await turns();
    expect(state('first')).toBe('listening');
    expect(bubble()?.dataset.kind).toBe('listening');
    expect(fake.micOpen()).toBe(true);
  });
});

describe('the box over the message box', () => {
  it('stands outside it, and leaves it as it was once it goes', async () => {
    page = mount(<Host />);
    const field = $('#first textarea') as HTMLTextAreaElement;
    await press($('#first .vc-mic'));
    await turns();
    // Before the box in the page, never around it or inside it; the box lights with it (voice.css).
    const strip = bubble() as HTMLElement;
    expect(strip.contains(field)).toBe(false);
    expect(strip.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(field.dataset.voiced).toBe('lit');
    await press($('#first .host-cancel'));
    await turns();
    expect(document.querySelector('.vc-strip')).toBeNull();
    expect(field.dataset.voiced).toBeUndefined();
    expect(field.getAttribute('style') ?? '').not.toMatch(/margin/);
  });
});

describe('Escape', () => {
  it('during an input method composition is the composition’s, not a cancel', async () => {
    page = mount(<Host />);
    await press($('#first .vc-mic'));
    await turns();
    const key = async (init: KeyboardEventInit) => {
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
      });
      await settle();
    };
    await key({ key: 'Escape', isComposing: true });
    await key({ key: 'Escape', keyCode: 229 });
    expect(fake.micOpen()).toBe(true);
    await key({ key: 'Escape' });
    expect(fake.micOpen()).toBe(false);
  });
});
