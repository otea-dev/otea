// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  press,
  type Sent,
  settle,
  stubServer,
  typeInto,
} from '../test-dom.tsx';
import { Composer } from '../views/hablar/Composer.tsx';
import { installDictation } from './controller.ts';
import { fakeDictation, securePage } from './testing.ts';

// The words are written straight in the text box as they are heard, the part that may still change
// underlined in the box itself; what the person does meanwhile is never undone.

let page: Mounted | undefined;
let fake: ReturnType<typeof fakeDictation>;
let sent: Sent[];

beforeEach(async () => {
  setLanguage('es');
  globalThis.localStorage?.clear();
  securePage(vi, true);
  fake = fakeDictation();
  installDictation(fake.deps);
  sent = stubServer();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
  installDictation(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const root = () => page?.root as HTMLElement;
const field = () => root().querySelector('textarea') as HTMLTextAreaElement;
const mic = () => root().querySelector<HTMLButtonElement>('.vc-mic') as HTMLButtonElement;
const underlined = () => document.querySelector('.vc-mirror span')?.textContent ?? null;
const turns = async () => {
  for (let i = 0; i < 4; i++) await settle();
};
const hear = async (words: string, how: () => void = fake.speak) => {
  fake.hears(words);
  await act(async () => how());
  await turns();
};

const open = async (typed = '', caret?: [number, number]) => {
  page = mount(
    <AppTestProvider value={testApp({})}>
      <Composer onSent={() => undefined} />
    </AppTestProvider>,
  );
  await settle();
  if (typed !== '') await typeInto(field(), typed);
  if (caret) {
    field().focus();
    field().setSelectionRange(...caret);
  }
  await press(mic());
  for (let i = 0; i < 400 && mic().getAttribute('data-state') !== 'listening'; i++) await settle();
};
// The person writes over what is between `from` and `to`.
const edit = async (from: number, to: number, text: string) => {
  const was = field().value;
  await typeInto(field(), was.slice(0, from) + text + was.slice(to));
  field().setSelectionRange(from + text.length, from + text.length);
};

describe('the words as they come', () => {
  it('are in the box at the caret, the provisional part underlined there, with no box of its own', async () => {
    await open('Hola adiós', [4, 4]);
    await hear('mundo');
    expect(field().value).toBe('Hola mundo adiós');
    expect(underlined()).toBe('mundo');
    await hear('mundo entero', fake.speakOn);
    expect(field().value).toBe('Hola mundo entero adiós');
    expect(underlined()).toBe('mundo entero');
    for (const word of ['Listo', 'Cancelar']) expect(buttonNamed(root(), word)).toBeUndefined();
    await hear('mundo entero.', fake.pause);
    expect(field().value).toBe('Hola mundo entero. adiós');
    // Firm: nothing is underlined, and there is no layer behind the words any more.
    expect(document.querySelector('.vc-mirror')).toBeNull();
    expect(fake.micOpen()).toBe(true);
    await press(mic());
    expect(fake.micOpen()).toBe(false);
    expect(field().value).toBe('Hola mundo entero. adiós');
    expect(sent).toEqual([]);
  });

  it('replace what was selected, and only once there are words', async () => {
    await open('uno DOS tres', [4, 7]);
    expect(field().value).toBe('uno DOS tres');
    await hear('dos');
    expect(field().value).toBe('uno dos tres');
  });

  it('are ended by Escape, which keeps them', async () => {
    await open();
    await hear('mundo entero.');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await turns();
    expect(fake.micOpen()).toBe(false);
    expect(field().value).toBe('mundo entero.');
  });
});

describe('the person writing while it listens', () => {
  it('after the dictated words keeps what they wrote, and the next words go before it', async () => {
    await open('Nota:');
    await hear('mundo');
    await edit(field().value.length, field().value.length, ' (yo)');
    await hear('mundo entero', fake.speakOn);
    expect(field().value).toBe('Nota: mundo entero (yo)');
    expect(underlined()).toBe('mundo entero');
  });

  it('before them moves the place the words go on', async () => {
    await open('fin', [0, 0]);
    await hear('mundo');
    await edit(0, 0, 'Ayer. ');
    await hear('mundo entero.', fake.pause);
    expect(field().value).toBe('Ayer. mundo entero. fin');
  });

  it('inside the provisional part makes it theirs: nothing they did is written over', async () => {
    await open();
    await hear('hola mundo');
    await edit(5, 10, 'MUNDO');
    await hear('hola mundo entero', fake.speakOn);
    expect(field().value).toBe('hola MUNDO entero');
    await hear('Hola, mundo entero.', fake.pause);
    expect(field().value).toBe('hola MUNDO entero.');
  });

  it('deleting it all does not bring it back', async () => {
    await open();
    await hear('hola mundo');
    await edit(0, field().value.length, '');
    await hear('hola mundo.', fake.pause);
    await press(mic());
    expect(field().value).toBe('');
  });

  it('waits for an input method to finish before it writes', async () => {
    await open();
    await act(async () => field().dispatchEvent(new CompositionEvent('compositionstart')));
    await hear('mundo');
    expect(field().value).toBe('');
    await act(async () => field().dispatchEvent(new CompositionEvent('compositionend')));
    await turns();
    expect(field().value).toBe('mundo');
  });
});

describe('sending while it listens', () => {
  it('ends it, waits for the last words and sends what is seen', async () => {
    await open('Antes.');
    await hear('mundo');
    const last = fake.wait('transcribe');
    fake.hears('mundo entero.');
    const send = root().querySelector<HTMLButtonElement>('.hb-send') as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    await press(send);
    // Said on the button while the last words come.
    expect(send.textContent).toContain('Escribiendo');
    expect(sent).toEqual([]);
    await act(async () => last());
    await turns();
    expect(fake.micOpen()).toBe(false);
    const body = sent[0]?.body;
    const words = body instanceof FormData ? body.get('text') : (body as { text: string }).text;
    expect(words).toBe('Antes. mundo entero.');
    expect(sent).toHaveLength(1);
  });
});

describe('what a screen reader hears', () => {
  it('the start, each firm phrase and the end, each once, never the words still changing', async () => {
    await open();
    const said = () =>
      [...(root().querySelector('[role="log"]')?.children ?? [])].map((p) => p.textContent);
    expect(said()).toEqual(['Escuchando']);
    await hear('primera');
    expect(said()).toEqual(['Escuchando']);
    await hear('Primera frase.', fake.pause);
    expect(said()).toEqual(['Escuchando', 'Primera frase.']);
    await press(mic());
    expect(said()).toEqual(['Escuchando', 'Primera frase.', 'Dictado terminado']);
  });
});
