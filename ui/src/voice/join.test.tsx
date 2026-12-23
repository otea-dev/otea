// @vitest-environment happy-dom
import { act, useRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, press, settle } from '../test-dom.tsx';
import { Composer } from '../views/hablar/Composer.tsx';
import { installDictation } from './controller.ts';
import { waitingWords } from './kept.ts';
import { fakeDictation, securePage } from './testing.ts';

// A topic joined into another takes its words with it, also the ones still being written.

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
});

let join: () => void = () => undefined;
let go: (place: string) => void = () => undefined;
function Talk() {
  const [place, setPlace] = useState('t1');
  const carry = useRef<((from: string, to: string) => void) | null>(null);
  go = setPlace;
  join = () => {
    carry.current?.('t1', 't2');
    setPlace('t2');
  };
  return <Composer onSent={() => undefined} place={place} carry={carry} />;
}

const turns = async () => {
  for (let i = 0; i < 8; i++) await settle();
};
const textarea = () => page?.root.querySelector('textarea') as HTMLTextAreaElement;

it('words still being written when a topic is joined go to the topic that took it', async () => {
  page = mount(
    <AppTestProvider value={testApp({})}>
      <Talk />
    </AppTestProvider>,
  );
  await turns();
  await press(page.root.querySelector('.vc-mic'));
  // The tap first loads the dictation's chunk, which takes what the machine takes: what is said
  // before the microphone listens is not heard.
  await vi.waitFor(
    async () => {
      await turns();
      expect(fake.micOpen()).toBe(true);
    },
    { timeout: 20_000 },
  );
  await turns();
  const written = fake.wait('transcribe');
  await act(async () => fake.speak());
  await turns();
  await act(async () => join());
  await turns();
  await act(async () => written());
  await turns();
  expect(textarea().value).toBe('mundo entero.');
  expect(waitingWords()).toEqual([]);
  // And the joined topic has nothing of it left behind.
  await act(async () => go('t3'));
  await turns();
  await act(async () => go('t2'));
  await turns();
  expect(textarea().value).toBe('mundo entero.');
});
