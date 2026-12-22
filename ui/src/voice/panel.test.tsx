// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount } from '../test-dom.tsx';
import type { Dictation, State } from './controller.ts';
import { VoiceBox } from './panel.tsx';

// What a screen reader hears while it listens: that it listens, and each phrase once it is firm.
// Not the clock, and not the words that are still changing.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  vi.useFakeTimers();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
  vi.useRealTimers();
});

const live = () =>
  [...(page?.root.querySelectorAll('[role="status"], [role="log"], [aria-live]') ?? [])]
    .map((el) => el.textContent)
    .join(' | ');

it('announces the state and the firm phrases, never the clock or provisional words', async () => {
  const state: State = {
    kind: 'listening',
    model: 'parakeet',
    loaded: true,
    since: Date.now(),
    parts: [
      { text: 'Primera frase.', firm: true },
      { text: 'todavía cambia', firm: false },
    ],
  };
  const at = { stop: () => undefined, cancel: () => undefined } as unknown as Dictation;
  page = mount(
    <VoiceBox at={at} state={state} spot={{ before: '', after: '', start: 0, end: 0 }} />,
  );
  const said = live();
  expect(said).toContain('Escuchando');
  expect(said).toContain('Primera frase.');
  expect(said).not.toContain('todavía cambia');
  expect(page.root.textContent).toContain('0:00');
  await act(async () => vi.advanceTimersByTime(3000));
  expect(page.root.textContent).toContain('0:03');
  expect(live()).toBe(said);
});
