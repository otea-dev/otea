// @vitest-environment happy-dom
import { act, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount } from '../test-dom.tsx';
import { dictation, installDictation } from './controller.ts';
import { installPanel, useDictation } from './Dictation.tsx';
import { waitingWords } from './kept.ts';
import { fakeDictation, securePage, type Wait } from './testing.ts';
// Read ahead: what each test holds back is its own wait, not the first reading of the file.
import './panel.tsx';

// The one rule: dictation is starting or listening only while the box it speaks into is in the
// page and in sight. Every way a box can go, at every state: a new screen cannot break it, since
// none of them is told to the box.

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
  painted();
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
});

interface Shown {
  there: boolean;
  box: boolean;
  field: boolean;
  hidden: boolean;
  unseen: boolean;
  inert: boolean;
  covered: boolean;
  name: string;
}
const SHOWN: Shown = {
  there: true,
  box: true,
  field: true,
  hidden: false,
  unseen: false,
  inert: false,
  covered: false,
  name: 'box:one',
};

// A screen with a box: it says nothing to dictation about being there or not.
function Screen({ name, box, field }: Pick<Shown, 'name' | 'box' | 'field'>) {
  const at = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const voice = useDictation({ field: at, onText: setText, box: name });
  return (
    <>
      {field ? <textarea ref={at} value={text} onChange={(e) => setText(e.target.value)} /> : null}
      {box ? voice.box : null}
      {voice.button}
    </>
  );
}

let show: (change: Partial<Shown>) => void = () => undefined;
function Host() {
  const [shown, set] = useState(SHOWN);
  show = (change) => set((was) => ({ ...was, ...change }));
  return (
    <>
      <div
        hidden={shown.hidden}
        inert={shown.inert}
        style={shown.unseen ? { display: 'none' } : undefined}
      >
        {shown.there ? <Screen name={shown.name} box={shown.box} field={shown.field} /> : null}
      </div>
      {shown.covered ? <div className="layer" /> : null}
      <div className="toast" />
    </>
  );
}

// What a browser paints: a screen over everything while there is one, and a notice that stands on the
// middle of the box without covering it. Every box measures the same here.
const painted = () => {
  const whole = { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
  const small = { left: 40, top: 40, right: 60, bottom: 60, width: 20, height: 20 };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return (this.classList.contains('toast') ? small : whole) as DOMRect;
  });
  Object.assign(document, {
    elementFromPoint: () => document.querySelector('.layer') ?? document.querySelector('.toast'),
  });
};

const $ = (selector: string) => page?.root.querySelector<HTMLElement>(selector) ?? null;
// Turns of the event loop with no timer between them: a timer of nothing takes some 15 ms on Windows,
// and this file waits thousands of times.
const turns = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
  });
};
const to = async (change: Partial<Shown>) => {
  await act(async () => show(change));
  await turns();
};
const speak = async () => {
  await act(async () => fake.speak());
  await turns();
};
const press = async (el: HTMLElement | null) => {
  if (!el) throw new Error('nothing to press');
  await act(async () => el.click());
};
const tapMic = async () => {
  await press($('.vc-mic'));
  await turns();
};

// Brings the page to a state, and gives back what lets go of whatever holds it there.
const held = async (wait: Wait): Promise<() => void> => {
  if (wait === 'alive') fake.otherTabLoading();
  const release = fake.wait(wait);
  await tapMic();
  return release;
};

const STATES: [string, () => Promise<() => void>][] = [
  [
    'waiting for its own code',
    async () => {
      let go: () => void = () => undefined;
      chunk = new Promise((resolve) => {
        go = resolve;
      });
      await tapMic();
      return go;
    },
  ],
  ['asking which tabs are alive', () => held('alive')],
  ['looking at the device', () => held('held')],
  ['asking for the microphone', () => held('mic')],
  ['setting up the audio', () => held('setup')],
  ['listening while the model loads', () => held('load')],
  [
    'listening',
    async () => {
      await tapMic();
      await speak();
      return () => undefined;
    },
  ],
  [
    'writing the last words',
    async () => {
      await tapMic();
      const release = fake.wait('transcribe');
      await speak();
      await act(async () => void dictation().stop());
      await turns();
      return release;
    },
  ],
  [
    'asking to download',
    async () => {
      fake.missing();
      await tapMic();
      return () => undefined;
    },
  ],
  [
    'downloading',
    async () => {
      fake.hangDownload();
      await tapMic();
      // The models' window stands over the page, by the microphone.
      await press(document.querySelector<HTMLElement>('.vc-yes'));
      await turns();
      return () => undefined;
    },
  ],
  [
    'saying why it cannot',
    async () => {
      fake.refuseMic(1);
      await tapMic();
      return () => undefined;
    },
  ],
];

const WAYS: [string, Partial<Shown>][] = [
  ['the screen is left', { there: false }],
  ['the screen stops drawing the box', { box: false }],
  ['the text box goes', { field: false }],
  ['something above is hidden', { hidden: true }],
  ['something above is not displayed', { unseen: true }],
  ['something above is inert', { inert: true }],
  ['it becomes another box', { name: 'box:two' }],
  ['another screen is painted over it', { covered: true }],
];

describe.each(STATES)('%s', (_state, reach) => {
  it.each(WAYS)('no microphone is open once %s', async (_way, change) => {
    page = mount(<Host />);
    const release = await reach();
    await to(change);
    await act(async () => release());
    await turns();
    expect(fake.micOpen()).toBe(false);
    expect(['preparing', 'listening']).not.toContain(dictation().state().kind);
  });
});

describe('what was heard before the box went', () => {
  it.each(WAYS)('is not lost when %s: it goes back in, or stays offered', async (_way, change) => {
    page = mount(<Host />);
    await tapMic();
    await speak();
    await to(change);
    const offered = waitingWords().map((w) => w.words);
    const written = $('textarea') as HTMLTextAreaElement | null;
    expect(offered.join() + (written?.value ?? '')).toContain('mundo entero.');
    await to(SHOWN);
    expect(($('textarea') as HTMLTextAreaElement).value).toContain('mundo entero.');
    expect(waitingWords()).toEqual([]);
  });

  // The bubble is born on the microphone, inside the layer that spans the whole page: it is not
  // another screen over the box.
  it('listens on while its own bubble passes over the box', async () => {
    page = mount(<Host />);
    await tapMic();
    Object.assign(document, {
      elementFromPoint: () => document.querySelector('.vc-bubble .vc-stop'),
    });
    await to({});
    expect(fake.micOpen()).toBe(true);
  });

  it('is not excused by wearing the bubble’s class: only its own element is', async () => {
    page = mount(<Host />);
    await tapMic();
    expect(fake.micOpen()).toBe(true);
    const screen = document.body.appendChild(document.createElement('div'));
    screen.className = 'vc-bubble';
    Object.assign(document, { elementFromPoint: () => screen });
    await to({});
    screen.remove();
    expect(fake.micOpen()).toBe(false);
  });

  it('listens on while nothing happens to the box', async () => {
    page = mount(<Host />);
    await tapMic();
    await speak();
    await to({});
    expect(fake.micOpen()).toBe(true);
    expect(dictation().state().kind).toBe('listening');
  });
});
