// @vitest-environment happy-dom
import { act, createElement, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { CaptureBody, type CaptureBodyProps } from '../phone/CaptureSheet.tsx';
import { captureBoards } from '../phone/capture.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, typeInto } from '../test-dom.tsx';
import type { CollectionView } from '../types.ts';
import { Composer } from '../views/hablar/Composer.tsx';
import { remoteDictation } from './computer.ts';
import { installDictation } from './controller.ts';
import { useDictation } from './Dictation.tsx';
import { fakeDictation, securePage } from './testing.ts';
import { VoiceSettings } from './VoiceSettings.tsx';

// Each box dictation writes in: the words go where the caret is when listening starts, they never
// overwrite what was typed, they stay with the box they were begun in, and Ctrl+Z takes them back.

let page: Mounted | undefined;
let fake: ReturnType<typeof fakeDictation>;

beforeEach(() => {
  setLanguage('es');
  globalThis.localStorage?.clear();
  securePage(vi, true);
  fake = fakeDictation();
  installDictation(fake.deps);
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
  installDictation(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'execCommand');
});

const $ = <T extends Element = HTMLElement>(selector: string) =>
  page?.root.querySelector<T & HTMLElement>(selector) as T & HTMLElement;
const textarea = (selector = 'textarea') => $<HTMLTextAreaElement>(selector);
const appears = async (check: () => unknown) => {
  for (let i = 0; i < 400 && !check(); i++) await settle();
};
const bubble = () => document.querySelector('.vc-strip:not([data-leaving])');
const tap = async (el: Element) => {
  await press(el);
  await appears(() => $('.vc-box') ?? document.querySelector('.vc-strip[data-kind="listening"]'));
};
const speak = async () => {
  await act(async () => fake.speak());
  await settle();
};
// The same microphone ends it.
const done = () => press($('.vc-mic'));
const retry = () => press(buttonNamed(page?.root as HTMLElement, 'Reintentar'));
const caretAt = (el: HTMLTextAreaElement, at: number) => {
  el.focus();
  el.setSelectionRange(at, at);
};

// The capture form's body, its note kept by the sheet around it.
const BOARDS = captureBoards([
  {
    name: 'Pedidos',
    prefix: 'P',
    preset: 'Pedidos',
    types: [
      {
        name: 'item',
        label: 'Item',
        initial: 'todo',
        incomplete: '',
        states: [],
        fields: [
          { name: 'title', module: 'text', required: 'create' },
          { name: 'description', module: 'markdown', required: 'complete' },
        ],
        layout: { header: [], evidence: [], body: [], side: [], row: [], phone: [], intake: [] },
      },
    ],
    view: { kind: 'list' },
    icon: null,
  } as unknown as CollectionView,
]);

function CaptureForm() {
  const [note, setNote] = useState('');
  const props: CaptureBodyProps = {
    boards: BOARDS,
    board: BOARDS[0],
    why: 'last',
    picking: false,
    title: 'x',
    note,
    photo: null,
    values: {},
    onValue: () => undefined,
    posting: false,
    onPick: () => undefined,
    onChoose: () => undefined,
    onTitle: () => undefined,
    onNote: setNote,
    onPhoto: () => undefined,
    onSave: () => undefined,
  };
  return createElement(CaptureBody, props);
}

// The conversation's box, with the topic it writes in changed from outside.
let go: (place: string) => void = () => undefined;
function Talk() {
  const [place, setPlace] = useState('t1');
  go = setPlace;
  return <Composer onSent={() => undefined} place={place} />;
}

describe('where the words go', () => {
  it('at the caret there is when listening starts, not when the microphone was first tapped', async () => {
    fake.refuseMic(1);
    page = mount(
      <AppTestProvider value={testApp({})}>
        <Composer onSent={() => undefined} />
      </AppTestProvider>,
    );
    await settle();
    await tap($('.vc-mic'));
    await typeInto(textarea(), 'Hola adiós');
    caretAt(textarea(), 4);
    await retry();
    await speak();
    await done();
    expect(textarea().value).toBe('Hola mundo entero. adiós');
  });

  it('never over what was typed in the capture form meanwhile', async () => {
    fake.refuseMic(1);
    page = mount(<CaptureForm />);
    await tap($('.vc-mic'));
    await typeInto(textarea(), 'escrito');
    caretAt(textarea(), 7);
    await retry();
    await speak();
    await done();
    expect(textarea().value).toBe('escrito mundo entero.');
  });

  it('stay in the topic they were begun in when another topic is opened', async () => {
    page = mount(
      <AppTestProvider value={testApp({})}>
        <Talk />
      </AppTestProvider>,
    );
    await settle();
    await typeInto(textarea(), 'uno');
    caretAt(textarea(), 3);
    await tap($('.vc-mic'));
    await speak();
    await act(async () => go('t2'));
    await settle();
    expect(fake.micOpen()).toBe(false);
    expect(bubble()).toBeNull();
    expect(textarea().value).toBe('');
    expect(document.querySelector('.vc-mirror')).toBeNull();
    await act(async () => go('t1'));
    await settle();
    expect(textarea().value).toBe('uno mundo entero.');
  });
});

// A box as the sheets are: emptied each time it opens, and gone with its view.
function Sheet({ open }: { open: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [was, setWas] = useState(open);
  if (was !== open) {
    setWas(open);
    if (open) setText('');
  }
  const voice = useDictation({ field, onText: setText, box: 'sheet:A-1' });
  return (
    <div hidden={!open}>
      <textarea ref={field} value={text} onChange={(e) => setText(e.target.value)} />
      {voice.box}
      {voice.button}
      <button type="button" className="host-cancel" onClick={voice.cancel}>
        x
      </button>
    </div>
  );
}

let show: (props: { there: boolean; open: boolean }) => void = () => undefined;
function Host() {
  const [{ there, open }, set] = useState({ there: true, open: true });
  show = set;
  return there ? <Sheet open={open} /> : null;
}

describe('a box that goes away while it listens', () => {
  const to = async (there: boolean, open: boolean) => {
    await act(async () => show({ there, open }));
    await settle();
  };

  it.each([
    ['its sheet closes', { there: true, open: false }],
    ['its view is left', { there: false, open: false }],
  ])('has what was heard when it is back (%s)', async (_name, away) => {
    page = mount(<Host />);
    await tap($('.vc-mic'));
    await speak();
    await to(away.there, away.open);
    expect(fake.micOpen()).toBe(false);
    await to(true, true);
    await appears(() => textarea().value);
    expect(textarea().value).toBe('mundo entero.');
    // Once: not again the next time.
    await to(away.there, away.open);
    await to(true, true);
    expect(textarea().value).toBe('');
  });

  it("keeps nothing when the box's own Cancel closed it", async () => {
    page = mount(<Host />);
    await tap($('.vc-mic'));
    await speak();
    await press($('.host-cancel'));
    await to(true, false);
    await to(true, true);
    expect(textarea().value).toBe('');
  });
});

describe('undo', () => {
  it("writes through the browser's own editing, so Ctrl+Z takes the dictation back", async () => {
    const edits: [string, string, number, number][] = [];
    Object.assign(document, {
      execCommand: (command: string, _ui: boolean, value: string) => {
        const el = document.activeElement as HTMLTextAreaElement;
        edits.push([command, value, el.selectionStart, el.selectionEnd]);
        // As the browser edits: under the value React watches, then the input event.
        const next = el.value.slice(0, el.selectionStart) + value + el.value.slice(el.selectionEnd);
        const proto = Object.getPrototypeOf(el) as object;
        Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, next);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      },
    });
    page = mount(
      <AppTestProvider value={testApp({})}>
        <Composer onSent={() => undefined} />
      </AppTestProvider>,
    );
    await settle();
    await typeInto(textarea(), 'Hola adiós');
    caretAt(textarea(), 4);
    await tap($('.vc-mic'));
    await speak();
    await done();
    // One edit that replaces nothing: undoing it takes out the dictation and only that.
    expect(edits.map(([command, , from, to]) => [command, to - from])).toEqual([['insertText', 0]]);
    expect(textarea().value).toBe('Hola mundo entero. adiós');
  });
});

describe('dictation asked for in Preferences', () => {
  it('never opens a microphone, on a retry either', async () => {
    fake.failLoad(1);
    page = mount(<VoiceSettings />);
    await settle();
    await press($('[data-model="parakeet"] .btn'));
    await press($('.vc-yes'));
    await appears(() => buttonNamed(page?.root as HTMLElement, 'Reintentar'));
    await retry();
    expect(fake.micOpened()).toBe(0);
    expect($('.vc-box')?.textContent).toContain('Listo');
  });

  // The computer says who may delete its models: a paired phone may not.
  it('offers no Delete of the computer’s model on a phone', async () => {
    const there = { bytes: 10, total: 10, complete: true };
    const computer = remoteDictation({
      request: async () =>
        Response.json({ models: { parakeet: there, whisper: there }, deletable: false }),
    });
    installDictation({ ...fake.deps, where: 'computer', held: computer.held });
    page = mount(<VoiceSettings />);
    await appears(() => page?.root.textContent?.includes('En tu equipo'));
    expect(buttonNamed(page.root, 'Borrar de tu equipo')).toBeUndefined();
    expect(page.root.textContent).toContain('Para borrarlo, usa Preferencias en tu equipo.');
  });

  it('is cancelled when the person leaves', async () => {
    fake.hangDownload();
    page = mount(<VoiceSettings />);
    await settle();
    await press($('[data-model="parakeet"] .btn'));
    await press($('.vc-yes'));
    expect(fake.downloading()?.aborted).toBe(false);
    page.unmount();
    page = undefined;
    // At once: in the same turn, once the page has settled what it drew.
    await settle();
    expect(fake.downloading()?.aborted).toBe(true);
  });
});
