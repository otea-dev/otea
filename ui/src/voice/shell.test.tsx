// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, settle } from '../test-dom.tsx';
import { publishHearing } from './hearing.ts';
import { boxKey, keepWords, waitingWords } from './kept.ts';
import { VoiceShell } from './VoiceShell.tsx';

// What the app itself shows about dictation, whatever screen is open: a way to stop a microphone
// that somehow has no box, and the words that have nowhere to go.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  globalThis.localStorage?.clear();
});
afterEach(async () => {
  await act(async () => publishHearing(null));
  page?.unmount();
  page = undefined;
  setLanguage('en');
  vi.restoreAllMocks();
});
const root = () => page?.root as HTMLElement;
const open = async () => {
  page = mount(<VoiceShell />);
  await settle();
};

it('offers to stop when it listens with no box in sight, and only then', async () => {
  await open();
  expect(root().textContent).toBe('');
  const stop = vi.fn();
  await act(async () => publishHearing({ stop }));
  await settle();
  expect(root().textContent).toContain('Escuchando');
  await press(buttonNamed(root(), 'Parar'));
  expect(stop).toHaveBeenCalledTimes(1);
  const box = document.body.appendChild(document.createElement('section'));
  box.className = 'vc-box';
  await act(async () => publishHearing({ stop }));
  await settle();
  expect(buttonNamed(root(), 'Parar')).toBeUndefined();
  box.remove();
});

it('keeps offering words that have no box, to copy or to discard', async () => {
  const copied: string[] = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  });
  keepWords(boxKey('ask:answered'), 'La respuesta que dicté.');
  await open();
  expect(root().textContent).toContain('Lo que dictaste');
  expect(root().textContent).toContain('La respuesta que dicté.');
  await press(buttonNamed(root(), 'Copiar'));
  expect(copied).toEqual(['La respuesta que dicté.']);
  expect(waitingWords()).toHaveLength(1);
  await press(buttonNamed(root(), 'Descartar'));
  expect(waitingWords()).toEqual([]);
  expect(root().textContent).toBe('');
});

it('stops offering words another tab has taken', async () => {
  keepWords(boxKey('ask:elsewhere'), 'Palabras de otra pestaña.');
  await open();
  expect(root().textContent).toContain('Palabras de otra pestaña.');
  localStorage.clear();
  await act(async () => void window.dispatchEvent(new Event('storage')));
  await settle();
  expect(root().textContent).toBe('');
});
