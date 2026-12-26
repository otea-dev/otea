// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { installDictation } from './controller.ts';
import { EngineError, type ListeningEvents } from './engine.ts';
import { fakeDictation, securePage } from './testing.ts';
import { VoiceSettings } from './VoiceSettings.tsx';
import { VoiceShell } from './VoiceShell.tsx';

// The computer drops out in the middle of a dictation: what it never wrote firm is kept, said so,
// and written once the computer takes it.

let page: Mounted | undefined;
let fake: ReturnType<typeof fakeDictation>;
let posted: unknown[];
let computer: ReturnType<typeof dropping>;

// The computer as the page's side of it (computer.ts) shows it to the controller.
function dropping() {
  let events: ListeningEvents | undefined;
  const made = {
    asked: 0,
    dropped: 0,
    // What the computer writes of everything said, once it takes what was kept.
    words: 'Hola que tal estás.',
    // The last words never come back: the computer is found gone as the listening ends.
    lostAtEnd: false,
    hears: async () => {
      await act(async () =>
        events?.onText([
          { text: 'Hola', firm: true },
          { text: 'que tal', firm: false },
        ]),
      );
      await settle();
    },
    drops: async () => {
      await act(async () => events?.onError(new EngineError('unreachable')));
      await settle();
    },
    listen: (_model: string, _lang: string, at: ListeningEvents) => {
      events = at;
      return {
        feed: () => undefined,
        stop: async () => {
          if (made.lostAtEnd) throw new EngineError('unreachable');
          return '';
        },
        firm: () => 'Hola',
        cancel: () => {
          made.dropped++;
        },
        unheard: () => 'all' as const,
        again: async () => {
          made.asked++;
          return made.words;
        },
      };
    },
  };
  return made;
}

beforeEach(() => {
  setLanguage('es');
  globalThis.localStorage?.clear();
  securePage(vi, true);
  fake = fakeDictation();
  computer = dropping();
  installDictation({
    ...fake.deps,
    where: 'computer',
    engine: { ...fake.deps.engine, listen: computer.listen },
  });
  posted = stubServer();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
  installDictation(null);
  vi.unstubAllGlobals();
});

const $ = (selector: string) => page?.root.querySelector<HTMLElement>(selector) ?? null;
const until = async (check: () => unknown) => {
  for (let i = 0; i < 400 && !check(); i++) await settle();
};
const turns = async () => {
  for (let i = 0; i < 6; i++) await settle();
};
const box = () => $('textarea') as HTMLTextAreaElement;
const strip = () => document.querySelector('.vc-strip:not([data-leaving])')?.textContent ?? '';

let leave: () => void = () => undefined;
let comeBack: () => void = () => undefined;
let openTopic: (place: string) => void = () => undefined;
// The box cannot send (its topic not read yet).
let block: (is: boolean) => void = () => undefined;
function Talk() {
  const [there, set] = useState(true);
  const [place, go] = useState('t1');
  const [blocked, hold] = useState(false);
  leave = () => set(false);
  comeBack = () => set(true);
  openTopic = go;
  block = hold;
  return there ? <Composer onSent={() => undefined} place={place} blocked={blocked} /> : null;
}

async function droppedOut() {
  page = mount(
    <AppTestProvider value={testApp({})}>
      <Talk />
      <VoiceShell />
    </AppTestProvider>,
  );
  await settle();
  await press($('.vc-mic'));
  await until(() => $('.vc-strip[data-kind="listening"]'));
  await computer.hears();
  expect(box().value).toBe('Hola que tal');
  await computer.drops();
}
const retry = async () => {
  await press(buttonNamed(page?.root as HTMLElement, 'Reintentar'));
  await turns();
};

describe('the computer drops out while it listens', () => {
  it('says the last words are kept, and writes them once over what was still provisional', async () => {
    await droppedOut();
    expect(fake.micOpen()).toBe(false);
    expect(box().value).toBe('Hola que tal');
    expect(strip()).toContain(
      'Ahora no se puede conectar con tu equipo. Lo último que dijiste sigue aquí.',
    );
    await retry();
    expect(computer.asked).toBe(1);
    expect(box().value).toBe('Hola que tal estás.');
  });

  it('gives them to the computer before listening again on the same microphone', async () => {
    await droppedOut();
    await press($('.vc-mic'));
    await turns();
    expect(computer.asked).toBe(1);
    expect(box().value).toContain('Hola que tal estás.');
  });

  it('sends nothing when the last words of a send never come, and says they are kept', async () => {
    page = mount(
      <AppTestProvider value={testApp({})}>
        <Talk />
      </AppTestProvider>,
    );
    await settle();
    await press($('.vc-mic'));
    await until(() => $('.vc-strip[data-kind="listening"]'));
    await computer.hears();
    computer.lostAtEnd = true;
    await press($('.hb-send'));
    await turns();
    expect(posted).toHaveLength(0);
    expect(box().value).toBe('Hola que tal');
    expect(strip()).toContain('Lo último que dijiste sigue aquí.');
  });

  it('does not write again what was sent meanwhile', async () => {
    await droppedOut();
    await press($('.hb-send'));
    await turns();
    expect(posted).toHaveLength(1);
    await retry();
    expect(box().value).toBe('estás.');
  });

  const shell = () => $('.vc-shell');

  it('keeps the audio when the box goes, offered by the app until it is discarded', async () => {
    await droppedOut();
    await act(async () => leave());
    await turns();
    expect(computer.dropped).toBe(0);
    expect(shell()?.textContent).toContain('Lo último que dijiste aún no está escrito.');
    await press(buttonNamed(shell() as HTMLElement, 'Descartar'));
    await turns();
    expect(computer.dropped).toBe(1);
    expect(computer.asked).toBe(0);
  });

  // Another topic is another box, though the same element draws it: a send there is not about the
  // audio held, and a try writes it for its own topic.
  it('writes held audio for its own topic after a send in another', async () => {
    await droppedOut();
    await act(async () => openTopic('t2'));
    await turns();
    expect(computer.dropped).toBe(0);
    expect(shell()?.textContent).toContain('Lo último que dijiste aún no está escrito.');
    await typeInto(box(), 'Otra cosa');
    await press($('.hb-send'));
    await turns();
    await press(buttonNamed(shell() as HTMLElement, 'Reintentar'));
    await turns();
    expect(computer.asked).toBe(1);
    await act(async () => openTopic('t1'));
    await turns();
    expect(box().value).toBe('Hola que tal estás.');
  });
});

describe('with audio held', () => {
  const underline = () => document.querySelector('.vc-mirror');

  // Enter pressed while the conversation cannot send sends nothing, so nothing is taken as sent: a
  // try still writes over what was provisional.
  it('takes nothing as sent when it cannot send', async () => {
    await droppedOut();
    await act(async () => block(true));
    await act(async () =>
      box().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      ),
    );
    await turns();
    expect(posted).toHaveLength(0);
    computer.words = 'Hola qué tal estás.';
    await retry();
    expect(box().value).toBe('Hola qué tal estás.');
  });

  // Sent with what was provisional, the box left and opened again, something typed in it: the word
  // still owed is added, though the box already reads it elsewhere.
  it('adds a late word that the box happens to read already', async () => {
    await droppedOut();
    await press($('.hb-send'));
    await turns();
    await act(async () => leave());
    await turns();
    await act(async () => comeBack());
    await turns();
    await typeInto(box(), 'Dijo que sí.');
    computer.words = 'Hola que tal sí.';
    await press(buttonNamed($('.vc-shell') as HTMLElement, 'Reintentar'));
    await turns();
    expect(box().value).toBe('Dijo que sí. sí.');
  });

  it('takes its underline away when another topic is drawn there', async () => {
    await droppedOut();
    expect(underline()).not.toBeNull();
    await act(async () => openTopic('t2'));
    await turns();
    expect(underline()).toBeNull();
  });

  it('stops drawing its underline when its box goes', async () => {
    await droppedOut();
    expect(underline()).not.toBeNull();
    await act(async () => leave());
    await turns();
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    vi.stubGlobal('requestAnimationFrame', frames);
    await turns();
    expect(underline()).toBeNull();
    expect(frames).not.toHaveBeenCalled();
    frames.mockRestore();
  });
});

// Preferences have no words of the person's to keep: they only say the computer is away.
describe('dictation in Preferences with the computer out of reach', () => {
  it('speaks of no words', async () => {
    installDictation({
      ...fake.deps,
      where: 'computer',
      held: () => Promise.reject(new EngineError('unreachable')),
    });
    page = mount(<VoiceSettings />);
    const gone = 'Ahora no se puede conectar con tu equipo.';
    await until(() => page?.root.textContent?.includes(gone));
    expect(page.root.textContent).toContain(gone);
    expect(page.root.textContent).not.toContain('caja');
    // Nothing is promised to download where the computer cannot be reached.
    expect(page.root.textContent).not.toContain('Se descarga en tu equipo');
  });

  it('says a processor that cannot run the models, and offers no download', async () => {
    installDictation({
      ...fake.deps,
      where: 'computer',
      held: () => Promise.reject(new EngineError('cpu')),
    });
    page = mount(<VoiceSettings />);
    await until(() => page?.root.textContent?.includes('procesador'));
    expect(page.root.textContent).toContain('El procesador de tu equipo es demasiado antiguo');
    expect(page.root.textContent).not.toContain('Descargar');
  });
});
