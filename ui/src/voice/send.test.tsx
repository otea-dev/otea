// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creatures } from '../../../src/core/board/testing.ts';
import { type App, AppTestProvider } from '../app/context.tsx';
import { NoteBox } from '../components/annotate/NoteBox.tsx';
import { NoteCapture } from '../components/NoteCapture.tsx';
import { ago } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { CaptureSheet } from '../phone/CaptureSheet.tsx';
import { closeCapture, openCapture } from '../phone/capture.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, stubServer } from '../test-dom.tsx';
import type { CollectionView, ItemEvent, ItemView } from '../types.ts';
import type { StudioBoard } from '../views/board/studio-board.tsx';
import { ItemSheet } from '../views/detail/ItemSheet.tsx';
import { AskCard } from '../views/hablar/Branch.tsx';
import { Composer } from '../views/hablar/Composer.tsx';
import { remoteDictation } from './computer.ts';
import { dictation, installDictation } from './controller.ts';
import { SEND_WAIT_MS } from './Dictation.tsx';
import { fakeDictation, securePage } from './testing.ts';
import { VoiceShell } from './VoiceShell.tsx';

// A send pressed while it listens waits for the last words. What the person does meanwhile is the
// last thing they said: a Cancel, or leaving the box, and nothing is sent.

const seen = vi.hoisted(() => ({
  board: null as StudioBoard | null,
  toasts: [] as string[],
}));
vi.mock('../views/board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../views/board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));
vi.mock('../kit/index.ts', async (actual) => ({
  ...(await actual<typeof import('../kit/index.ts')>()),
  toast: ({ msg }: { msg: string }) => seen.toasts.push(msg),
}));
vi.mock('../board-studio/home/boards-store.ts', () => ({
  useBoards: () => ({ status: 'ready', boards: [] }),
  boardsOf: () => [],
  boardOfCollection: () => undefined,
  publishedDefinition: () => undefined,
}));

let page: Mounted | undefined;
let fake: ReturnType<typeof fakeDictation>;
let posted: { url: string }[];
// What the app was asked to do with the words.
let made: string[];

// Nothing here waits on the real clock: the page's timers are the test's, and a turn is the loop's
// next round (as in table.test.tsx).
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  setLanguage('es');
  globalThis.localStorage?.clear();
  securePage(vi, true);
  fake = fakeDictation();
  installDictation(fake.deps);
  posted = stubServer();
  made = [];
  seen.toasts = [];
  seen.board = { id: 'b-cri', version: 1, changed: false, live: creatures() };
});
afterEach(() => {
  closeCapture();
  page?.unmount();
  page = undefined;
  setLanguage('en');
  installDictation(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Lets what a press started settle: the fetches it awaits, the renders after them.
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      vi.advanceTimersByTime(1);
    }
  });
};
const press = async (el: Element | null | undefined) => {
  if (!(el instanceof HTMLElement)) throw new Error('nothing to press');
  await act(async () => el.click());
  await settle();
};
const typeInto = async (el: HTMLInputElement, text: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const turns = async () => {
  for (let i = 0; i < 8; i++) await settle();
};
const until = async (check: () => unknown) => {
  for (let i = 0; i < 400 && !check(); i++) await settle();
};
const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const named = (name: string, within: string = 'body') => {
  const root = $(within) as HTMLElement;
  return buttonNamed(root, name) as HTMLElement;
};

const criaturas = {
  name: 'Criaturas',
  prefix: 'CRI',
  types: [
    {
      name: 'item',
      label: 'Criatura',
      initial: 'sconcept',
      states: [],
      fields: [{ name: 'title', module: 'text', required: 'create' }],
      layout: { header: [], evidence: [], body: [], side: [], row: [], phone: [], intake: [] },
    },
  ],
  view: { kind: 'list' },
  icon: null,
} as unknown as CollectionView;

// A board the phone can capture for.
const pedidos = {
  name: 'Pedidos',
  prefix: 'PED',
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
} as unknown as CollectionView;

const quill = { kind: 'agent', name: 'quill' } as const;
const ev = (id: number, type: string, actor: ItemEvent['actor'], data: object, m: number) =>
  ({ id, type, actor, at: ago(m), data }) as ItemEvent;
const item = (over: Partial<ItemView> = {}): ItemView =>
  ({
    id: 'CRI-1',
    collection: 'Criaturas',
    type: 'item',
    title: 'Tortuga',
    fields: { title: 'Tortuga' },
    presetVersion: 1,
    state: 'sconcept__review',
    turn: 'human',
    createdAt: ago(60),
    updatedAt: ago(5),
    createdBy: { kind: 'human', name: 'fede' },
    lease: null,
    events: [
      ev(1, 'created', quill, { state: 'sconcept' }, 60),
      ev(2, 'claimed', quill, { holder: 'quill' }, 50),
      ev(3, 'transitioned', quill, { from: 'sconcept', to: 'sconcept__review', note: 'Listo' }, 5),
    ],
    transitions: [
      { to: 'sanimate', by: 'human', reasonRequired: false, turn: 'agent' },
      { to: 'sconcept', by: 'human', reasonRequired: true, turn: 'agent' },
    ],
    relayable: [],
    missing: [],
    evidence: [],
    relations: [],
    ...over,
  }) as unknown as ItemView;

const phone = (over: Partial<App> = {}): App =>
  testApp({
    collections: [criaturas],
    phone: true,
    canCapture: true,
    sync: { offline: false, syncedAt: 1 },
    route: { view: 'toca', item: 'CRI-1' },
    move: async (_id, _to, reason = '') => void made.push(`move ${reason}`),
    note: async (_id, text) => void made.push(`note ${text}`),
    answer: async (_id, given) => void made.push(`answer ${(given as { text?: string }).text}`),
    ...over,
  });

// A place the box stands in, taken out of sight or out of the page from outside.
let put: (change: { there?: boolean; shown?: boolean; place?: string }) => void = () => undefined;
function Place({ draw }: { draw: (place: string) => React.ReactNode }) {
  const [at, set] = useState({ there: true, shown: true, place: 't1' });
  put = (change) => set((was) => ({ ...was, ...change }));
  return <div hidden={!at.shown}>{at.there ? draw(at.place) : null}</div>;
}
const change = async (to: Parameters<typeof put>[0]) => {
  await act(async () => put(to));
  await settle();
};
const sheet = (node: ItemView) => (
  <AppTestProvider value={phone()}>
    <ItemSheet
      item={node}
      full={false}
      nav={{ prev: false, next: false }}
      onNav={() => undefined}
      onFull={() => undefined}
      onClose={() => undefined}
    />
  </AppTestProvider>
);

interface Box {
  // Draws the box and leaves it ready to be spoken into.
  open: () => Promise<void>;
  send: () => HTMLElement;
  mic: () => HTMLElement;
  // The box is still there after it sends.
  stays?: boolean;
  // What went out: how many times, and the words of the first.
  sent: () => number;
  words: () => unknown;
  away: [string, () => Promise<void>][];
}

const body = () =>
  (posted[0] as { body?: { text?: string; fields?: Record<string, string> } } | undefined)?.body;

const left = (): [string, () => Promise<void>] => [
  'its view is left',
  () => change({ there: false }),
];

// A phone's bottom sheet: its own Cancel, its X and the scrim around it.
const sheetAway = (cancel: boolean): [string, () => Promise<void>][] => [
  ...(cancel
    ? ([['Cancelar', () => press(named('Cancelar', '.nsheet'))]] as [string, () => Promise<void>][])
    : []),
  ['the sheet’s X', () => press($('.nsheet [aria-label="Cerrar"]'))],
  ['a tap outside the sheet', () => press($('.scrim'))],
  left(),
];

const BOXES: [string, Box][] = [
  [
    'the assistant’s box',
    {
      open: async () => {
        page = mount(
          <AppTestProvider value={phone()}>
            <Place draw={(place) => <Composer onSent={() => undefined} place={place} />} />
          </AppTestProvider>,
        );
        await settle();
      },
      send: () => $('.hb-send') as HTMLElement,
      mic: () => $('.vc-mic') as HTMLElement,
      stays: true,
      sent: () => posted.length,
      words: () => body()?.text,
      away: [
        left(),
        ['another topic is opened', () => change({ place: 't2' })],
        [
          'another topic is opened and this one again',
          async () => {
            await change({ place: 't2' });
            await change({ place: 't1' });
          },
        ],
      ],
    },
  ],
  [
    'the answer of my own in Talk',
    {
      open: async () => {
        const asks = item({
          turn: 'human',
          asks: { question: 1, by: 'quill', text: '¿Qué clave uso?', at: ago(3) },
        });
        page = mount(
          <AppTestProvider value={phone()}>
            <Place draw={() => <AskCard item={asks} />} />
          </AppTestProvider>,
        );
        await settle();
        await press(named('Escribir otra cosa'));
      },
      send: () => $('.hb-own .btn.primary') as HTMLElement,
      mic: () => $('.vc-mic') as HTMLElement,
      sent: () => made.length,
      words: () => made[0]?.replace(/^answer /, ''),
      away: [['Cancelar', () => press(named('Cancelar', '.hb-own'))], left()],
    },
  ],
  [
    'the answer on the item’s page',
    {
      open: async () => {
        const asks = item({
          turn: 'human',
          state: 'sconcept',
          asks: { question: 1, by: 'quill', text: '¿Qué clave uso?', at: ago(3) },
        });
        page = mount(<Place draw={() => sheet(asks)} />);
        await settle();
      },
      send: () => $('.qa .actions .btn.primary') as HTMLElement,
      mic: () => $('.qa .vc-mic') as HTMLElement,
      sent: () => made.length,
      words: () => made[0]?.replace(/^answer /, ''),
      away: [left(), ['the page is out of sight', () => change({ shown: false })]],
    },
  ],
  [
    'the note to the agent',
    {
      open: async () => {
        const working = item({
          state: 'sconcept',
          turn: 'agent',
          lease: { holder: 'quill', expiresAt: ago(-30) },
          events: [
            ev(1, 'created', quill, { state: 'sconcept' }, 60),
            ev(2, 'claimed', quill, { holder: 'quill' }, 5),
          ],
        });
        page = mount(<Place draw={() => sheet(working)} />);
        await settle();
        await press($('.nt-dock'));
      },
      send: () => $('.nsheet .p-sb-acts .btn.primary') as HTMLElement,
      mic: () => $('.nsheet .vc-mic') as HTMLElement,
      sent: () => made.length,
      words: () => made[0]?.replace(/^note /, ''),
      away: sheetAway(true),
    },
  ],
  [
    'Devolver with words',
    {
      open: async () => {
        page = mount(<Place draw={() => sheet(item())} />);
        await settle();
        await press($('.p-dock .btn.quiet:not(.nt-dock)'));
      },
      send: () => $('.nsheet .p-sb-acts .btn.primary') as HTMLElement,
      mic: () => $('.nsheet .vc-mic') as HTMLElement,
      sent: () => made.length,
      words: () => made[0]?.replace(/^move /, ''),
      away: sheetAway(true),
    },
  ],
  [
    'a note for the Bandeja',
    {
      open: async () => {
        page = mount(
          <AppTestProvider value={phone()}>
            <Place draw={() => <NoteCapture onSent={() => undefined} />} />
          </AppTestProvider>,
        );
        await settle();
      },
      send: () => $('.bn-save') as HTMLElement,
      mic: () => $('.vc-mic') as HTMLElement,
      sent: () => posted.length,
      words: () => body()?.text,
      away: [left(), ['its sheet closes', () => change({ shown: false })]],
    },
  ],
  [
    'a capture for a board',
    {
      open: async () => {
        page = mount(
          <AppTestProvider value={phone({ collections: [pedidos], collectionOf: () => pedidos })}>
            <CaptureSheet />
          </AppTestProvider>,
        );
        await act(async () => openCapture({ mode: 'board' }));
        await settle();
        const title = $('.capture input:not([type="file"])') as HTMLInputElement;
        await typeInto(title, 'Niebla');
      },
      send: () => $('.capture .cap-acts .btn.primary') as HTMLElement,
      mic: () => $('.capture .vc-mic') as HTMLElement,
      sent: () => posted.length,
      words: () => body()?.fields?.description,
      away: [
        ['its sheet is closed', async () => void (await act(async () => closeCapture()))],
        ['a tap outside the sheet', () => press($('.scrim'))],
      ],
    },
  ],
];

// Listens, says something and presses the box's send while the last words are still on their way.
async function sendWhileListening(box: Box): Promise<() => void> {
  await box.open();
  await until(() => box.mic());
  await press(box.mic());
  await until(() => $('.vc-strip[data-kind="listening"]'));
  await act(async () => fake.speak());
  await turns();
  const words = fake.wait('transcribe');
  await act(async () => fake.speakOn());
  await turns();
  await press(box.send());
  await turns();
  return words;
}

describe.each(BOXES)('%s, sent while it listens', (_name, box) => {
  it('goes once the last words are there', async () => {
    const words = await sendWhileListening(box);
    expect(box.sent()).toBe(0);
    await act(async () => words());
    await turns();
    expect(box.sent()).toBe(1);
    expect(box.words()).toBe('mundo entero.');
    expect(seen.toasts.filter((msg) => msg.startsWith('No se envió'))).toEqual([]);
  });

  it.each(box.away)('sends nothing after %s', async (how, away) => {
    const words = await sendWhileListening(box);
    await away();
    await act(async () => words());
    await turns();
    expect(box.sent()).toBe(0);
    // Leaving the box in the wait is said: the person pressed send and nothing went.
    if (how !== 'Cancelar') expect(seen.toasts.join(' ')).toContain('No se envió nada');
  });
});

// The last words may take longer than a send waits: it goes with what is seen.
describe('a send that stops waiting for the last words', () => {
  const box = () => $('textarea') as HTMLTextAreaElement;
  const text = (at: number) => {
    const body = (posted[at] as { body?: unknown } | undefined)?.body;
    return (body as { text?: string } | undefined)?.text;
  };
  const listen = async () => {
    page = mount(
      <AppTestProvider value={phone()}>
        <Composer onSent={() => undefined} />
      </AppTestProvider>,
    );
    await settle();
    await press($('.vc-mic'));
    await until(() => $('.vc-strip[data-kind="listening"]'));
    fake.hears('mundo');
    await act(async () => fake.speak());
    await turns();
    expect(box().value).toBe('mundo');
  };
  // Holds the computer's answer to what is sent, until the function returned is called.
  const slowServer = () => {
    const now = fetch;
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await now(input, init);
      if (init?.method === 'POST') await held;
      return response;
    });
    return answer;
  };
  // Sends while the last words are on their way, and gives up waiting for them.
  const sendLate = async (last: string) => {
    const words = fake.wait('transcribe');
    fake.hears(last);
    await act(async () => fake.speakOn());
    await turns();
    await press($('.hb-send'));
    await act(async () => vi.advanceTimersByTimeAsync(SEND_WAIT_MS));
    await turns();
    expect(text(0)).toBe('mundo');
    return async () => {
      await act(async () => words());
      await turns();
    };
  };

  it('leaves in the box only the words it did not send', async () => {
    await listen();
    const come = await sendLate('mundo entero.');
    expect(box().value).toBe('');
    await come();
    expect(box().value).toBe('entero.');
    expect(posted).toHaveLength(1);
  });

  it('leaves the box empty when it had sent them all', async () => {
    await listen();
    await (await sendLate('Mundo.'))();
    expect(box().value).toBe('');
  });

  it('does the same when the words come before the server answers', async () => {
    await listen();
    const answer = slowServer();
    await (await sendLate('Mundo entero.'))();
    await act(async () => answer());
    await turns();
    expect(box().value).toBe('entero.');
  });
});

// The computer as computer.ts reaches it. `down`: nothing comes back, and a request gives up at the
// time limit the browser would hold it to. The last words are never written, unless `takes` says how
// long they take, or `end` what comes of them at once.
function line() {
  const made = {
    down: false,
    takes: undefined as undefined | number,
    end: undefined as undefined | { text: string; error: string },
    // Asked whether it is there, it says nothing.
    mute: false,
  };
  const answer = (body: unknown) => new Response(JSON.stringify(body));
  const silence = (ms: number) =>
    new Promise<Response>((_, reject) => {
      setTimeout(() => reject(new TypeError('timed out')), ms);
    });
  // The answer to the end of a dictation, when the words are written; none if it dropped before.
  const written = (ms: number) =>
    new Promise<Response>((resolve, reject) => {
      setTimeout(() => {
        const last = made.end ?? { text: 'mundo entero.' };
        if (!made.down) resolve(answer(last));
        else silence(120_000 - ms).catch(reject);
      }, ms);
    });
  const request = (path: string, init: RequestInit): Promise<Response> => {
    if (made.down) return silence(15_000);
    if (made.mute && path === '/api/voice') return silence(10_000);
    if (path === '/api/voice/sessions') return Promise.resolve(answer({ session: 's' }));
    const at = /\/audio\?at=(\d+)/.exec(path)?.[1];
    if (at !== undefined) {
      const received = Number(at) + (init.body as Uint8Array).length / 2;
      const parts = [{ text: 'mundo', firm: false }];
      return Promise.resolve(answer({ received, from: 0, parts }));
    }
    if (path.endsWith('/end')) {
      if (made.takes !== undefined) return written(made.takes);
      return made.end ? Promise.resolve(answer(made.end)) : silence(120_000);
    }
    return Promise.resolve(answer({}));
  };
  return { made, request };
}

const textBox = () => $('textarea') as HTMLTextAreaElement | null;
const strip = () => $('.vc-strip:not([data-leaving])')?.textContent ?? '';
const shell = () => $('.vc-shell')?.textContent ?? '';
const pass = async (ms: number) => {
  await act(async () => vi.advanceTimersByTimeAsync(ms));
  await turns();
};
const said = () => seen.toasts.join(' ');

// Draws a box on a phone, the app's own dictation shell beside it, and speaks into it with the
// computer transcribing.
async function dictateTo(draw: (place: string) => React.ReactNode) {
  const computer = line();
  const { engine } = remoteDictation({ request: computer.request });
  installDictation({ ...fake.deps, where: 'computer', engine });
  page = mount(
    <AppTestProvider value={phone()}>
      <Place draw={draw} />
      <VoiceShell />
    </AppTestProvider>,
  );
  await settle();
  await press($('.vc-mic'));
  await until(() => $('.vc-strip[data-kind="listening"]'));
  await act(async () => fake.speak());
  await until(() => textBox()?.value === 'mundo');
  expect(textBox()?.value).toBe('mundo');
  return computer;
}
const bandeja = () => <NoteCapture onSent={() => put({ there: false })} />;
const conversation = (place: string) => <Composer onSent={() => undefined} place={place} />;

// The whole wait of a send goes by on the fake clock, drawing as it goes: seconds of real work.
const SLOW = { timeout: 30_000 };

// A note for the Bandeja closes its box when it is sent: a send that goes without the words the
// computer never wrote would lose them with it.
describe('a send that waits for a computer that stops answering', () => {
  it.each(['before the last audio went', 'while the last words were being written'])(
    'sends nothing when it dropped %s, and says so',
    async (when) => {
      const computer = await dictateTo(bandeja);
      if (when === 'before the last audio went') {
        computer.made.down = true;
        await act(async () => fake.speakOn());
        await press($('.bn-save'));
      } else {
        await press($('.bn-save'));
        await pass(500);
        computer.made.down = true;
      }
      await pass(SEND_WAIT_MS + 3_000);
      expect(posted).toHaveLength(0);
      expect(textBox()?.value).toBe('mundo');
      expect(said()).toContain('No se envió nada: tu equipo no responde');
      // Given up after the wait: the audio is still held for the box that is still there.
      await pass(180_000);
      expect(posted).toHaveLength(0);
      expect(strip()).toContain('Lo último que dijiste sigue aquí.');
    },
  );

  // The wait ran out and the computer is being asked whether it is there: the words fail and the
  // person closes the notice before it answers.
  it.each([
    ['a note', bandeja, '.bn-save'],
    ['the conversation', () => conversation('t1'), '.hb-send'],
  ])(
    'sends nothing from %s when the words fail while the computer is asked',
    SLOW,
    async (_name, draw, button) => {
      const computer = await dictateTo(draw);
      // The computer is asked when the wait ends and has two seconds to answer: the words fail and
      // the notice is closed inside them.
      computer.made.takes = SEND_WAIT_MS + 100;
      computer.made.end = { text: '', error: 'memory' };
      computer.made.mute = true;
      await press($(button));
      await pass(SEND_WAIT_MS + 200);
      await press($('.vc-strip [aria-label="Cerrar"]'));
      await pass(3_000);
      expect(posted).toHaveLength(0);
      expect(said()).toContain('No se envió nada');
    },
  );

  it('sends nothing when the last words fail while it waits', async () => {
    const computer = await dictateTo(bandeja);
    computer.made.end = { text: '', error: 'memory' };
    await press($('.bn-save'));
    await pass(1_000);
    expect(posted).toHaveLength(0);
    expect(textBox()?.value).toBe('mundo');
  });
});

// The note of the mark editor is saved, not sent: what it says of late words never speaks of
// sending.
describe('a note of the mark editor whose words are late', SLOW, () => {
  it('says it is not saved yet', async () => {
    const computer = await dictateTo(() => (
      <NoteBox
        name="mark:a:new"
        words={{ label: 'n', placeholder: '', save: 'Guardar', cancel: 'c', remove: 'r' }}
        where=""
        keeps
        onSave={() => undefined}
        onCancel={() => undefined}
      />
    ));
    computer.made.takes = 12_000;
    await press($('.rv-composer button[type=submit]'));
    await pass(SEND_WAIT_MS + 2_000);

    expect(said()).toContain('Aún no se guardó');
    expect(said()).not.toMatch(/envi/i);
  });
});

// A box that goes when it sends does not send without words still on their way, however well the
// computer answers. Only the conversation is there afterwards to take them.
const CLOSING = BOXES.filter(([, box]) => !box.stays);
describe.each(CLOSING)('%s, when the words are late', SLOW, (_name, box) => {
  it('holds the send, and sends them whole at the next tap', async () => {
    const words = await sendWhileListening(box);
    await pass(SEND_WAIT_MS + 3_000);
    expect(box.sent()).toBe(0);
    expect(said()).toContain('todavía se está escribiendo');
    await act(async () => words());
    await turns();
    expect(box.sent()).toBe(0);
    await press(box.send());
    await turns();
    expect(box.sent()).toBe(1);
    expect(box.words()).toBe('mundo entero.');
  });
});

describe('words that arrive at 12 s from a computer that answers', SLOW, () => {
  it('keep a note open, which sends them whole at the next tap', async () => {
    const computer = await dictateTo(bandeja);
    computer.made.takes = 12_000;
    await press($('.bn-save'));
    await pass(SEND_WAIT_MS + 2_000);
    expect(posted).toHaveLength(0);
    expect(said()).toContain('todavía se está escribiendo');
    await pass(3_000);
    expect(textBox()?.value).toBe('mundo entero.');
    await press($('.bn-save'));
    await turns();
    expect(posted).toHaveLength(1);
    expect(body()?.text).toBe('mundo entero.');
  });

  it('are kept for a note when the computer drops at 10 s, and go only if let go', async () => {
    const computer = await dictateTo(bandeja);
    computer.made.takes = 12_000;
    await press($('.bn-save'));
    await pass(10_000);
    computer.made.down = true;
    await pass(200_000);
    expect(posted).toHaveLength(0);
    expect(strip()).toContain('Lo último que dijiste sigue aquí.');
    // A send would close the box, and the audio with it.
    await press($('.bn-save'));
    await turns();
    expect(posted).toHaveLength(0);
    expect(said()).toContain('lo último que dijiste aún no está escrito');
    // Closing the notice is how the person lets it go.
    await press($('.vc-strip [aria-label="Cerrar"]'));
    await turns();
    await press($('.bn-save'));
    await turns();
    expect(posted).toHaveLength(1);
    expect(body()?.text).toBe('mundo');
  });

  // The conversation is still there after a send: the message goes, the late words land in it.
  const sendLate = async () => {
    const computer = await dictateTo(conversation);
    computer.made.takes = 12_000;
    await press($('.hb-send'));
    await pass(SEND_WAIT_MS + 1_000);
    expect(posted).toHaveLength(1);
    expect(body()?.text).toBe('mundo');
    expect(textBox()?.value).toBe('');
    return computer;
  };

  it('land in the empty box of the conversation', async () => {
    await sendLate();
    await pass(5_000);
    expect(textBox()?.value).toBe('entero.');
    expect(posted).toHaveLength(1);
  });

  it('are offered by the app, and wait for their topic, when another one is open', async () => {
    await sendLate();
    await change({ place: 't2' });
    await pass(5_000);
    expect(textBox()?.value).toBe('');
    expect(shell()).toContain('Lo que dictaste');
    expect(shell()).toContain('entero.');
    await change({ place: 't1' });
    await turns();
    expect(textBox()?.value).toBe('entero.');
  });

  it('are offered to be tried again when another topic is open and the computer drops', async () => {
    const computer = await sendLate();
    await change({ place: 't2' });
    await pass(500);
    computer.made.down = true;
    await pass(200_000);
    expect(shell()).toContain('Lo último que dijiste aún no está escrito.');
    computer.made.down = false;
    computer.made.takes = 100;
    await press(named('Reintentar', '.vc-shell'));
    await pass(5_000);
    expect(shell()).toContain('entero.');
    expect(textBox()?.value).toBe('');
  });

  it('are said to be lost when they cannot be written and their box is not there', async () => {
    const computer = await sendLate();
    computer.made.end = { text: '', error: 'memory' };
    await change({ place: 't2' });
    await pass(5_000);
    expect(said()).toContain('parte de lo último que dijiste no haya quedado escrito');
  });

  it('are said to be lost when a change of model lets held audio go', async () => {
    const computer = await sendLate();
    await pass(500);
    computer.made.down = true;
    await pass(200_000);
    await act(async () => dictation().choose('whisper'));
    await turns();
    expect(said()).toContain('parte de lo último que dijiste no haya quedado escrito');
  });
});
