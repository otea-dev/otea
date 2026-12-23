// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveItem } from '../../api.ts';
import { AppTestProvider } from '../../app/context.tsx';
import { ago, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { ToastHost } from '../../kit/pop/toast.tsx';
import { testApp } from '../../shell/test-app.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  press,
  type Sent,
  settle,
  stubServer,
  typeInto,
} from '../../test-dom.tsx';
import type { CollectionView, Item, ItemView } from '../../types.ts';
import { Tray } from './Tray.tsx';

// What a bulk move sends: the tray under ticked rows moves each ticked item, one after another,
// through the move the person pressed; Devolver asks its reason once, for all of them.

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;

const row = (id: string): Item => ({
  id,
  collection: 'Errores',
  type: bug.name,
  title: `Error ${id}`,
  fields: {},
  presetVersion: 3,
  state: 'verify',
  turn: 'human',
  createdAt: ago(90),
  updatedAt: ago(10),
  createdBy: { kind: 'agent', name: 'Scout' },
  lease: null,
});

// Each ticked item as the server reads it: the moves it can take where it stands.
let standsAt: string | undefined;
const view = (id: string): ItemView => ({
  ...row(id),
  state: standsAt ?? row(id).state,
  events: [],
  transitions: [
    { to: 'fixed', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
    { to: 'fixing', by: 'human', reasonRequired: true, turn: 'agent' },
  ],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
});

let page: Mounted | undefined;
let sent: Sent[];

beforeEach(() => {
  setLanguage('es');
  // Each move waits for the list to carry the last one (handedOff): frames and the clock advance
  // only when the test says so.
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  sent = stubServer((path) => {
    const id = /\/api\/items\/([^/]+)$/.exec(path)?.[1];
    return id
      ? view(decodeURIComponent(id))
      : path.endsWith('/api/boards')
        ? { boards: [] }
        : undefined;
  });
});
afterEach(() => {
  page?.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setLanguage('en');
  standsAt = undefined;
});

const app = testApp({
  collections: [errores],
  move: (id, to, reason = '', _toast, choice, handIn) => moveItem(id, to, reason, choice, handIn),
});

const tray = async (ids: string[]) => {
  page = mount(
    <AppTestProvider value={app}>
      <Tray
        items={ids.map(row)}
        collection={errores}
        onUntick={() => undefined}
        onKeep={() => undefined}
        onClear={() => undefined}
      />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
};

// Lets a run go through every item: each one's handoff wait ends.
const runThrough = async (items: number) => {
  for (let i = 0; i < items; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await settle();
  }
};

describe('a bulk move from the tray', () => {
  it('sends Aprobar for each ticked item, in the order ticked', async () => {
    const root = await tray(['ERR-1', 'ERR-2']);
    await press(buttonNamed(root, 'Aprobar'));
    await runThrough(2);

    expect(sent).toEqual([
      { method: 'POST', url: '/api/items/ERR-1/move', body: { to: 'fixed' } },
      { method: 'POST', url: '/api/items/ERR-2/move', body: { to: 'fixed' } },
    ]);
  });

  it('sends Devolver with the one reason typed, to each item, and nothing before it', async () => {
    const root = await tray(['ERR-1', 'ERR-2']);
    await press(buttonNamed(root, 'Devolver…'));
    expect(buttonNamed(root, 'Enviar')?.disabled).toBe(true);
    expect(sent).toEqual([]);

    await typeInto(root.querySelector('.tnote input'), ' Faltan las pruebas ');
    await press(buttonNamed(root, 'Enviar'));
    await runThrough(2);

    const back = { to: 'fixing', reason: 'Faltan las pruebas' };
    expect(sent).toEqual([
      { method: 'POST', url: '/api/items/ERR-1/move', body: back },
      { method: 'POST', url: '/api/items/ERR-2/move', body: back },
    ]);
  });
});

// A tick is a choice of what the person saw: an item handed in again since is not approved over
// their head, the rest go on, and the result says which one and why.
const ticked = (id: string, handIn: string): Item => ({ ...row(id), handIn });
let handInAgain = () => undefined as unknown;

function Listed() {
  const [items, setItems] = useState([ticked('ERR-1', 'a'), ticked('ERR-2', 'b')]);
  handInAgain = () => setItems([ticked('ERR-1', 'a2'), ticked('ERR-2', 'b')]);
  return (
    <Tray
      items={items}
      collection={errores}
      onUntick={() => undefined}
      onKeep={() => undefined}
      onClear={() => undefined}
    />
  );
}

describe('a bulk move over what was ticked', () => {
  const open = async () => {
    page = mount(
      <AppTestProvider value={app}>
        <ToastHost />
        <Listed />
      </AppTestProvider>,
    );
    await settle();
    return page.root;
  };

  it('does not approve one handed in again since it was ticked, and says which and why', async () => {
    const root = await open();
    await act(async () => {
      handInAgain();
    });
    await press(buttonNamed(root, 'Aprobar'));
    await runThrough(2);

    expect(sent).toEqual([
      { method: 'POST', url: '/api/items/ERR-2/move', body: { handoff: 'b', to: 'fixed' } },
    ]);
    expect(document.body.textContent).toContain(
      'ERR-1 no se movió: llegó una entrega nueva desde que lo marcaste',
    );
  });

  // Refused by the server, when the list had not heard yet: in the same words, never its English.
  it('words the refusal of a newer hand-in in the desk’s language', async () => {
    const read = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(
            JSON.stringify({
              error: {
                code: 'invalid_transition',
                message: 'Not moved ERR-1: something else was handed in since it was read.',
                details: { kind: 'handed_again', item: 'ERR-1' },
              },
            }),
            { status: 409, headers: { 'content-type': 'application/json' } },
          )
        : read(input, init),
    );
    const root = await open();
    await press(buttonNamed(root, 'Aprobar'));
    await runThrough(2);

    expect(document.body.textContent).toContain(
      'ERR-1 no se movió: llegó una entrega nueva desde que lo marcaste',
    );
    expect(document.body.textContent).not.toContain('handed in');
  });

  it('says of each the hand-in it was ticked on', async () => {
    const root = await open();
    await press(buttonNamed(root, 'Aprobar'));
    await runThrough(2);

    expect(sent.map((one) => one.body)).toEqual([
      { handoff: 'a', to: 'fixed' },
      { handoff: 'b', to: 'fixed' },
    ]);
  });
});

// An agent's item that was ticked and then asked a question: nothing was delivered.
let ask = () => undefined as unknown;

function Asked() {
  const working: Item = { ...row('ERR-1'), turn: 'agent' };
  const [items, setItems] = useState([working, ticked('ERR-2', 'b')]);
  ask = () =>
    setItems([
      {
        ...working,
        turn: 'human',
        handIn: '',
        asks: { question: 1, by: 'Mender', text: '¿Cuál?', at: ago(1) },
      },
      ticked('ERR-2', 'b'),
    ]);
  return (
    <Tray
      items={items}
      collection={errores}
      onUntick={() => undefined}
      onKeep={() => undefined}
      onClear={() => undefined}
    />
  );
}

describe('a bulk move over an item whose agent asked since it was ticked', () => {
  it('leaves it where it is and says it asked, not that something was delivered', async () => {
    page = mount(
      <AppTestProvider value={app}>
        <ToastHost />
        <Asked />
      </AppTestProvider>,
    );
    await settle();
    await act(async () => {
      ask();
    });
    await press(buttonNamed(page.root, 'Aprobar'));
    await runThrough(2);

    expect(sent.map((one) => one.url)).toEqual(['/api/items/ERR-2/move']);
    expect(document.body.textContent).toContain('ERR-1 no se movió: su agente te preguntó algo');
    expect(document.body.textContent).not.toContain('entrega nueva');
  });
});

// Field study s-real (D-1a3b09): a notice stands for the person's time, not the page's. The tray's
// receipt said «closes in 6 s», shorter than the toast beside it, which stands ten.
describe('the receipt a bulk move leaves', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
        'setTimeout',
        'clearTimeout',
      ],
      shouldAdvanceTime: true,
    });
  });
  const receipt = (root: Element) => root.querySelector('.swin .tprog b');
  const pass = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it('stays at least ten seconds, as long as a notice stands', async () => {
    const root = await tray(['ERR-1']);
    await press(buttonNamed(root, 'Aprobar'));
    await runThrough(1);
    expect(receipt(root)).not.toBeNull();

    await pass(8000);
    expect(receipt(root)).not.toBeNull();
    // …and is not the notice that stays for ever: it goes in the end.
    await pass(30_000);
    expect(receipt(root)).toBeNull();
  });
});

// The tray closes over about half a second after the last item is unticked: what it says then is
// what it said, never a count of none.
let clearTicks = () => undefined as unknown;

function Ticked() {
  const [ids, setIds] = useState(['ERR-1']);
  clearTicks = () => setIds([]);
  return (
    <Tray
      items={ids.map(row)}
      collection={errores}
      onUntick={() => undefined}
      onKeep={() => undefined}
      onClear={() => undefined}
    />
  );
}

describe('the tray closing', () => {
  it('keeps saying what was ticked, not "0", while it closes', async () => {
    page = mount(
      <AppTestProvider value={app}>
        <Ticked />
      </AppTestProvider>,
    );
    await settle();
    expect(page.root.querySelector('.ttitle')?.textContent).toContain('1');

    await act(async () => {
      clearTicks();
    });

    const said = page.root.textContent ?? '';
    expect(page.root.querySelector('.tray')).not.toBeNull();
    expect(said).not.toContain('0');
    expect(said).not.toContain('ninguna acción');
  });
});

describe('a bulk send-back the server refuses', () => {
  it('keeps the reason typed for the next try', async () => {
    // The receipt stands a while before the moves are offered again.
    vi.useFakeTimers({
      toFake: [
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
        'setTimeout',
        'clearTimeout',
      ],
      shouldAdvanceTime: true,
    });
    const read = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ error: { code: 'invalid_transition', message: 'no' } }), {
            status: 409,
            headers: { 'content-type': 'application/json' },
          })
        : read(input, init),
    );
    const root = await tray(['ERR-1']);
    await press(buttonNamed(root, 'Devolver…'));
    await typeInto(root.querySelector('.tnote input'), 'Faltan las pruebas');
    await press(buttonNamed(root, 'Enviar'));
    await runThrough(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await press(buttonNamed(root, 'Devolver…'));

    expect(root.querySelector<HTMLInputElement>('.tnote input')?.value).toBe('Faltan las pruebas');
  });
});

// The item went to another step since it was ticked: said as that, not as a new delivery.
let moveOn = () => undefined as unknown;

function Moved() {
  const [items, setItems] = useState([ticked('ERR-1', 'a'), ticked('ERR-2', 'b')]);
  moveOn = () => {
    standsAt = 'fixing';
    setItems([
      { ...ticked('ERR-1', 'c'), state: 'fixing' },
      { ...ticked('ERR-2', 'b'), state: 'fixing' },
    ]);
  };
  return (
    <Tray
      items={items}
      collection={errores}
      onUntick={() => undefined}
      onKeep={() => undefined}
      onClear={() => undefined}
    />
  );
}

describe('a bulk move over an item that went to another step', () => {
  const listed = async () => {
    page = mount(
      <AppTestProvider value={app}>
        <ToastHost />
        <Moved />
      </AppTestProvider>,
    );
    await settle();
    return page.root;
  };

  it('says that it moved', async () => {
    const root = await listed();
    await act(async () => {
      moveOn();
    });
    await settle();
    await settle();
    await press(buttonNamed(root, 'Aprobar'));
    await runThrough(2);

    expect(sent.map((one) => one.url)).toEqual(['/api/items/ERR-2/move']);
    expect(document.body.textContent).toContain('ERR-1 no se movió: pasó a otro paso');
  });

  it('says that it moved when the server is the first to know', async () => {
    const read = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(
            JSON.stringify({
              error: {
                code: 'invalid_transition',
                message: 'Not moved ERR-1: it went to another step since it was read.',
                details: { kind: 'moved_since', item: 'ERR-1' },
              },
            }),
            { status: 409, headers: { 'content-type': 'application/json' } },
          )
        : read(input, init),
    );
    const root = await listed();
    await press(buttonNamed(root, 'Aprobar'));
    await runThrough(2);

    expect(document.body.textContent).toContain('ERR-1 no se movió: pasó a otro paso');
  });
});

// An item at its agent has a hand-in too, none yet included: a move of it says which was ticked.
describe('a bulk move over an item at its agent', () => {
  it('says that nothing had been handed in when it was ticked', async () => {
    page = mount(
      <AppTestProvider value={app}>
        <Tray
          items={[{ ...row('ERR-1'), turn: 'agent', handIn: '' }]}
          collection={errores}
          onUntick={() => undefined}
          onKeep={() => undefined}
          onClear={() => undefined}
        />
      </AppTestProvider>,
    );
    await settle();
    await press(buttonNamed(page.root, 'Aprobar'));
    await runThrough(1);

    expect(sent.map((one) => one.body)).toEqual([{ handoff: '', to: 'fixed' }]);
  });
});
