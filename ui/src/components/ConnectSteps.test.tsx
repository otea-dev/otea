// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../app/context.tsx';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle } from '../test-dom.tsx';
import { ConnectSteps } from './ConnectSteps.tsx';

// The three steps that bring the assistant in. The third reads the state the desk already has
// (`app.assistant`), so it says it waits once the text was copied and says it is connected the moment
// the state does: no timer in between.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async () => undefined } });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(String(input instanceof Request ? input.url : input), 'http://x').pathname;
    const body = path.endsWith('/project/settings')
      ? { root: 'D:/work/reparto' }
      : { kind: 'assistant', prompt: 'Eres el asistente de este proyecto.' };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const away = { name: 'quill', state: 'offline', since: null, pending: 0 } as App['assistant'];
const there = { name: 'quill', state: 'listening', since: null, pending: 0 } as App['assistant'];
// The assistant the page reads, changed from outside as the stream changes it.
let change: (next: App['assistant']) => void = () => undefined;
function Harness({ bare = false }: { bare?: boolean }) {
  const [assistant, set] = useState(away);
  change = set;
  return (
    <AppTestProvider value={testApp({ now: NOW, assistant })}>
      <ConnectSteps mode="away" name="quill" {...(bare ? {} : { armed: false })} />
    </AppTestProvider>
  );
}
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();
// The same steps as the project changes.
function Changing({ onVersion }: { onVersion: (set: (version: number) => void) => void }) {
  const [version, set] = useState(1);
  onVersion(set);
  return (
    <AppTestProvider value={testApp({ now: NOW, assistant: away, version })}>
      <ConnectSteps mode="away" name="quill" />
    </AppTestProvider>
  );
}

describe('the third step, where the page holds no state of its own (the dialog)', () => {
  // `useCopy` says «copied» for 1.4 s; the step keeps waiting after it, until a connection.
  it('goes on waiting after the copy’s own words went back, and says connected when it is', async () => {
    page = mount(<Harness bare />);
    await settle();
    const root = page.root;
    await press(buttonNamed(root, 'Copiar el texto'));
    expect(text(root.querySelector('.cs-wait'))).toBe('Esperando a que se conecte…');
    await new Promise((resolve) => setTimeout(resolve, 1600));
    await settle();
    expect(buttonNamed(root, 'Copiar el texto')).toBeDefined();
    expect(text(root.querySelector('.cs-wait'))).toBe('Esperando a que se conecte…');
    await act(async () => change(there));
    expect(text(root.querySelector('.cs-wait'))).toBe('quill está escuchando');
  });
});

describe('a step reads done only when something proves it', () => {
  const done = (root: HTMLElement) =>
    [...root.querySelectorAll('.cs-steps > li')].map((li) => li.hasAttribute('data-done'));

  it('marks none for a path or a text copied, and all of them once the assistant is there', async () => {
    page = mount(<Harness bare />);
    await settle();
    const root = page.root;
    await press(buttonNamed(root, 'Copiar ruta'));
    await press(buttonNamed(root, 'Copiar el texto'));
    expect(done(root)).toEqual([false, false, false]);
    expect(root.querySelector('.cs-line[data-drawn]')).toBeNull();

    await act(async () => change(there));
    expect(done(root)).toEqual([true, true, true]);
  });
});

// The folder comes with the settings, which hold the server while they are read.
describe('the folder the steps name', () => {
  it('is read once, not again on each change of the project', async () => {
    const reads: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      reads.push(String(input instanceof Request ? input.url : input));
      return new Response(JSON.stringify({ root: 'D:/work/reparto' }), {
        headers: { 'content-type': 'application/json' },
      });
    });
    let changed: (version: number) => void = () => undefined;
    page = mount(<Changing onVersion={(set) => (changed = set)} />);
    await settle();
    for (const version of [2, 3]) {
      await act(async () => changed(version));
      await settle();
    }
    expect(reads.filter((url) => url.endsWith('/project/settings'))).toHaveLength(1);
    expect(text(page.root)).toContain('D:/work/reparto');
  });
});

describe('the third step', () => {
  it('says nothing until the text is copied, then waits, then says it is connected from the state', async () => {
    page = mount(<Harness />);
    await settle();
    const root = page.root;
    expect(root.querySelector('.cs-wait')).toBeNull();

    await press(buttonNamed(root, 'Copiar el texto'));
    expect(text(root.querySelector('.cs-wait'))).toBe('Esperando a que se conecte…');
    expect(root.querySelector('.cs-wait')?.getAttribute('data-state')).toBe('wait');

    // Time alone changes nothing; the state does.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(text(root.querySelector('.cs-wait'))).toBe('Esperando a que se conecte…');
    await act(async () => change(there));
    expect(text(root.querySelector('.cs-wait'))).toBe('quill está escuchando');
    expect(root.querySelector('.cs-wait')?.getAttribute('data-state')).toBe('on');
  });
});
