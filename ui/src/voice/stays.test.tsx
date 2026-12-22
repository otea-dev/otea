// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  press,
  settle,
  stubServer,
  typeInto,
} from '../test-dom.tsx';
import { Composer } from '../views/hablar/Composer.tsx';
import { bytesOf, MODELS } from './catalog.ts';
import { type Deps, installDictation } from './controller.ts';
import { RATE } from './live.ts';
import { mounted, seated, watchSeats } from './seats.ts';

// The person's audio stays on the device and nothing is sent by itself: what is dictated goes into
// the box as words, and leaves only when the person presses Send, as words.

let page: Mounted | undefined;
let chunk: (samples: Float32Array) => void = () => undefined;
let have = false;
let micOpen = false;
const downloads: string[] = [];

const deps: Deps = {
  seats: { seated, mounted, watch: watchSeats },
  engine: {
    load: async () => undefined,
    transcribe: async () => 'mundo entero.',
    release: () => undefined,
  },
  mic: async (onChunk) => {
    chunk = onChunk;
    micOpen = true;
    return {
      close: () => {
        micOpen = false;
      },
      ready: Promise.resolve(),
    };
  },
  held: async (id) => ({
    bytes: have ? bytesOf(MODELS[id]) : 0,
    total: bytesOf(MODELS[id]),
    complete: have,
  }),
  download: async (id) => {
    downloads.push(id);
    have = true;
  },
  remove: async () => undefined,
  online: () => true,
  storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
  hold: async () => undefined,
  alive: async () => new Set(),
};

// What makes a page one where the microphone can be used.
function securePage(secure: boolean) {
  vi.stubGlobal('isSecureContext', secure);
  vi.stubGlobal('AudioWorkletNode', class {});
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('caches', {});
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: secure ? { getUserMedia: () => Promise.reject() } : undefined,
  });
}

beforeEach(() => {
  setLanguage('es');
  globalThis.localStorage?.clear();
  have = false;
  micOpen = false;
  downloads.length = 0;
  securePage(true);
  installDictation(deps);
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
  installDictation(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = async (phone = false) => {
  page = mount(
    <AppTestProvider value={testApp({ phone })}>
      <Composer onSent={() => undefined} />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
};
const mic = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.vc-mic');
// A tap on the microphone, and what it opens: the first one brings dictation's chunk, which on a
// busy machine takes longer than the page's own turns.
const tapMic = async (root: HTMLElement) => {
  await press(mic(root));
  for (let i = 0; i < 400 && !root.querySelector('.vc-box'); i++) await settle();
};
const speak = async () => {
  await act(async () => chunk(new Float32Array(RATE).fill(0.2)));
  await settle();
};

it('is not offered where the browser gives no microphone (plain HTTP)', async () => {
  securePage(false);
  const root = await open(true);
  expect(root.querySelector('textarea')).not.toBeNull();
  expect(mic(root)).toBeNull();
});

it('asks before anything is downloaded, saying the size and that the audio stays', async () => {
  const sent = stubServer();
  const root = await open();
  await tapMic(root);
  const box = root.querySelector('.vc-box');
  expect(box?.textContent).toContain(`${Math.round(bytesOf(MODELS.parakeet) / 1e6)} MB`);
  expect(box?.textContent).toContain('El audio no sale de este dispositivo');
  expect(downloads).toEqual([]);
  expect(micOpen).toBe(false);
  await press(root.querySelector('.vc-yes'));
  expect(downloads).toEqual(['parakeet']);
  expect(micOpen).toBe(false);
  expect(sent).toEqual([]);
});

it('writes at the caret, and sends nothing until the person presses Send', async () => {
  have = true;
  const sent = stubServer();
  const root = await open();
  const field = root.querySelector('textarea') as HTMLTextAreaElement;
  await typeInto(field, 'Hola  y adiós');
  field.focus();
  field.setSelectionRange(5, 5);
  await tapMic(root);
  await speak();
  // While listening: the words so far are marked as provisional, not by colour alone, and nothing
  // can be sent.
  const provisional = root.querySelector('.vc-provisional');
  expect(provisional?.textContent).toBe('mundo entero.');
  expect(provisional?.getAttribute('title')).toBe('Provisional: puede cambiar');
  expect(root.querySelector<HTMLButtonElement>('.hb-send')?.disabled).toBe(true);
  expect(sent).toEqual([]);

  await press(buttonNamed(root, 'Listo'));
  expect(field.value).toBe('Hola mundo entero. y adiós');
  expect(micOpen).toBe(false);
  expect(sent).toEqual([]);

  await press(root.querySelector('.hb-send'));
  expect(sent.map((s) => s.url.split('/api/')[1])).toEqual(['conversation/messages']);
  const body = sent[0]?.body;
  const words = body instanceof FormData ? body.get('text') : (body as { text: string }).text;
  expect(words).toBe('Hola mundo entero. y adiós');
  const files = body instanceof FormData ? [...body.values()].filter((v) => v instanceof Blob) : [];
  expect(files).toEqual([]);
});

it('leaving the conversation closes the microphone and keeps the words in its draft', async () => {
  have = true;
  let root = await open();
  await typeInto(root.querySelector('textarea'), 'Antes.');
  await tapMic(root);
  await speak();
  page?.unmount();
  await settle();
  expect(micOpen).toBe(false);
  root = await open();
  expect(root.querySelector('textarea')?.value).toBe('Antes. mundo entero.');
});

it('cancel leaves what was typed as it was', async () => {
  have = true;
  const root = await open();
  const field = root.querySelector('textarea') as HTMLTextAreaElement;
  await typeInto(field, 'Lo que escribí');
  await tapMic(root);
  await speak();
  await press(buttonNamed(root, 'Cancelar'));
  expect(field.value).toBe('Lo que escribí');
  expect(micOpen).toBe(false);
});
