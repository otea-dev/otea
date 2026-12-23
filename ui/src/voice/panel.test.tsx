// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, press, settle } from '../test-dom.tsx';
import { Composer } from '../views/hablar/Composer.tsx';
import { installDictation } from './controller.ts';
import { fakeDictation, securePage } from './testing.ts';

// What a screen reader hears while it listens: that it listens, and each phrase once it is firm.
// Not the clock, and not the words that are still changing.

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
});

const turns = async () => {
  for (let i = 0; i < 4; i++) await settle();
};
const live = () =>
  [...document.querySelectorAll('[role="status"], [role="log"], [aria-live]')]
    .map((el) => el.textContent)
    .join(' | ');

it('announces the state and the firm phrases, never the clock or provisional words', async () => {
  page = mount(
    <AppTestProvider value={testApp({})}>
      <Composer onSent={() => undefined} />
    </AppTestProvider>,
  );
  await settle();
  await press(page.root.querySelector('.vc-mic'));
  // The strip stands from the tap; the microphone is open once it says it listens.
  for (let i = 0; i < 400 && !live().includes('Escuchando'); i++) await settle();
  await turns();
  await act(async () => fake.speak());
  await turns();
  fake.hears('Primera frase.');
  await act(async () => fake.pause());
  await turns();
  fake.hears('todavía cambia');
  await act(async () => fake.speak());
  await turns();
  const said = live();
  expect(said).toContain('Escuchando');
  expect(said).toContain('Primera frase.');
  expect(said).not.toContain('todavía cambia');
  // The clock's seconds so far: a slow runner takes more than one to get here.
  const clock = () =>
    Number(document.querySelector('.vc-strip .vc-time')?.textContent?.split(':')[1]);
  const before = clock();
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3000);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 600)));
  expect(clock() - before).toBeGreaterThanOrEqual(3);
  expect(live()).toBe(said);
});
