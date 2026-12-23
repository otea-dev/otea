// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveItem, Unheard } from '../../api.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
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
import type { CollectionView, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';

// What a press on the item page sends: Aprobar and Devolver as the person makes them, checked at
// the request the server gets. The app's move runs api.ts's moveItem (app/context.tsx), as here.

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;

const item: ItemView = {
  id: 'ERR-214',
  collection: 'Errores',
  type: bug.name,
  title: 'Los lobos no cruzan el puente',
  fields: { severity: 'high', category: 'gameplay' },
  presetVersion: 3,
  state: 'verify',
  turn: 'human',
  createdAt: ago(900),
  updatedAt: ago(14),
  createdBy: { kind: 'agent', name: 'Scout' },
  lease: null,
  events: [],
  transitions: [
    { to: 'fixed', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
    { to: 'fixing', by: 'human', reasonRequired: true, turn: 'agent' },
  ],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
};

let page: Mounted | undefined;
let sent: Sent[];

beforeEach(() => {
  setLanguage('es');
  sent = stubServer();
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const app: App = testApp({
  collections: [errores],
  move: (id, to, reason = '', _toast, choice) => moveItem(id, to, reason, choice),
});

const open = () => {
  page = mount(
    <AppTestProvider value={app}>
      <ItemSheet
        item={item}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>,
  );
  return page.root;
};

// rc18 t05 F3: the words of Devolver were taken out of the box when sent; a connection cut at that
// moment lost them. They stay, like a capture's after a failed save, and the person is told.
describe('Devolver when the connection drops', () => {
  it('keeps the note, says it was not sent, and gives it back when Devolver is opened again', async () => {
    const down: App = testApp({
      collections: [errores],
      move: async () => {
        throw new Unheard('No se puede conectar con Otea.');
      },
    });
    page = mount(
      <AppTestProvider value={down}>
        <ToastHost />
        <ItemSheet
          item={item}
          full={false}
          nav={{ prev: false, next: false }}
          onNav={() => undefined}
          onFull={() => undefined}
          onClose={() => undefined}
        />
      </AppTestProvider>,
    );
    const root = page.root;
    await press(buttonNamed(root, 'Devolver…'));
    await typeInto(root.querySelector('.notes textarea'), 'El último lobo se queda.');
    await press(buttonNamed(root, 'Devolver'));
    await settle();

    expect(root.ownerDocument.body.textContent).toContain('No se puede conectar con Otea.');
    expect(root.ownerDocument.body.textContent).toContain('No se envió; tu nota sigue guardada');
    await press(buttonNamed(root, 'Devolver…'));
    expect((root.querySelector('.notes textarea') as HTMLTextAreaElement).value).toBe(
      'El último lobo se queda.',
    );
  });
});

describe('a move pressed on the item page', () => {
  it('sends Aprobar as the move to its state, with no reason', async () => {
    const root = open();
    await press(buttonNamed(root, 'Aprobar'));

    expect(sent).toEqual([
      { method: 'POST', url: '/api/items/ERR-214/move', body: { to: 'fixed' } },
    ]);
  });

  it('sends Devolver only with the reason typed, as the move back to the agent', async () => {
    const root = open();
    await press(buttonNamed(root, 'Devolver…'));
    expect(sent).toEqual([]);

    await typeInto(root.querySelector('.notes textarea'), '  El último lobo se queda.  ');
    // The button says what it does: Devolver, not a plain «Enviar».
    await press(buttonNamed(root, 'Devolver'));

    expect(sent).toEqual([
      {
        method: 'POST',
        url: '/api/items/ERR-214/move',
        body: { to: 'fixing', reason: 'El último lobo se queda.' },
      },
    ]);
  });
});

// A move that asks a reason is pressed first and sent after the reason is typed, however long that
// takes: what goes with it is what was on screen at the press, never what came in since.
const asksWhy: ItemView = {
  ...item,
  transitions: [
    { to: 'fixed', by: 'human-ui', reasonRequired: true, turn: 'none', closes: 'done' },
    { to: 'fixing', by: 'human', reasonRequired: true, turn: 'agent' },
  ],
};

let handInAgain = () => undefined as unknown;

function HandedInAgain() {
  const [handIn, setHandIn] = useState('first');
  handInAgain = () => setHandIn('second');
  return (
    <ItemSheet
      item={{ ...asksWhy, handIn }}
      full={false}
      nav={{ prev: false, next: false }}
      onNav={() => undefined}
      onFull={() => undefined}
      onClose={() => undefined}
    />
  );
}

const desk = { where: 'the desk', phone: false, box: '.notes textarea', form: '.notes' };
const phone = { where: 'the phone', phone: true, box: '.p-sb-area', form: '.p-sb-acts' };

describe.each([
  { ...desk, opens: 'Mover a Arreglado', sends: 'Enviar', to: 'fixed' },
  { ...desk, opens: 'Devolver…', sends: 'Devolver', to: 'fixing' },
  { ...phone, opens: 'Mover a Arreglado', sends: 'Enviar', to: 'fixed' },
  { ...phone, opens: 'Devolver…', sends: 'Devolver', to: 'fixing' },
])('a move that asks a reason, $opens on $where', (at) => {
  it('says the hand-in on screen at the press, not one that came while it was typed', async () => {
    const shown: App = testApp({
      collections: [errores],
      phone: at.phone,
      move: (id, to, reason = '', _toast, choice, handIn) =>
        moveItem(id, to, reason, choice, handIn),
    });
    page = mount(
      <AppTestProvider value={shown}>
        <HandedInAgain />
      </AppTestProvider>,
    );
    await press(buttonNamed(page.root, at.opens));
    await act(async () => {
      handInAgain();
    });
    await typeInto(document.querySelector(at.box), 'Va bien así.');
    const form = document.querySelector<HTMLElement>(at.form);
    await press(form && buttonNamed(form, at.sends));

    expect(sent.map((one) => one.body)).toEqual([
      { handoff: 'first', to: at.to, reason: 'Va bien así.' },
    ]);
  });
});

// A handoff that asked (before `otea ask`) is answered by sending it back with the answer: the
// words are typed too, and go with the hand-in on screen when they were started.
const asked: ItemView = {
  ...item,
  events: [
    {
      id: 1,
      type: 'transitioned',
      actor: { kind: 'agent', name: 'Mender' },
      at: ago(14),
      data: { from: 'fixing', to: 'verify', reason: '¿Arreglo también el río?' },
    },
  ] as unknown as ItemView['events'],
};

let answeredAgain = () => undefined as unknown;

function AskedAndHandedAgain() {
  const [handIn, setHandIn] = useState('first');
  answeredAgain = () => setHandIn('second');
  return (
    <ItemSheet
      item={{ ...asked, handIn }}
      full={false}
      nav={{ prev: false, next: false }}
      onNav={() => undefined}
      onFull={() => undefined}
      onClose={() => undefined}
    />
  );
}

describe('an answer typed to a handoff that asked', () => {
  it('says the hand-in on screen when the person started typing it', async () => {
    window.localStorage.clear();
    const shown: App = testApp({
      collections: [errores],
      move: (id, to, reason = '', _toast, choice, handIn) =>
        moveItem(id, to, reason, choice, handIn),
    });
    page = mount(
      <AppTestProvider value={shown}>
        <AskedAndHandedAgain />
      </AppTestProvider>,
    );
    const box = () => document.querySelector<HTMLTextAreaElement>('.qa textarea');
    await typeInto(box(), 'Sí,');
    await act(async () => {
      answeredAgain();
    });
    await typeInto(box(), 'Sí, también.');
    const qa = document.querySelector<HTMLElement>('.qa') as HTMLElement;
    await press(qa.querySelector<HTMLButtonElement>('.btn.primary'));
    await settle();

    expect(sent.map((one) => one.body)).toEqual([
      { handoff: 'first', to: 'fixing', reason: 'Sí, también.' },
    ]);
  });
});

// The server refuses the move: something else was handed in since it was read.
const refusing = () => {
  const quiet = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (init.method !== 'POST') return quiet(input, init);
    sent.push({ method: 'POST', url: String(input), body: JSON.parse(String(init.body)) });
    return new Response(
      JSON.stringify({
        error: {
          code: 'invalid_transition',
          message: 'Not moved ERR-214: something else was handed in since it was read.',
          details: { kind: 'handed_again', item: 'ERR-214' },
        },
      }),
      { status: 409, headers: { 'content-type': 'application/json' } },
    );
  });
};

describe('a reason typed for Devolver on the phone, refused', () => {
  it('keeps the sheet open with the words and says why, and gives them back once closed', async () => {
    const shown: App = testApp({
      collections: [errores],
      phone: true,
      move: (id, to, reason = '', _toast, choice, handIn) =>
        moveItem(id, to, reason, choice, handIn),
    });
    page = mount(
      <AppTestProvider value={shown}>
        <HandedInAgain />
      </AppTestProvider>,
    );
    await settle();
    refusing();
    await press(buttonNamed(document.body, 'Devolver…'));
    await typeInto(document.querySelector('.p-sb-area'), 'El último lobo se queda.');
    await press(buttonNamed(document.querySelector('.p-sb-acts') as HTMLElement, 'Devolver'));
    await settle();

    expect(sent).toHaveLength(1);
    const sheet = () => document.querySelector('.p-sb:not([inert])');
    expect(sheet()).not.toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>('.p-sb-area')?.value).toBe(
      'El último lobo se queda.',
    );
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).not.toBe('');

    await press(buttonNamed(document.querySelector('.p-sb-acts') as HTMLElement, 'Cancelar'));
    await settle();
    await press(buttonNamed(document.body, 'Devolver…'));
    expect(document.querySelector<HTMLTextAreaElement>('.p-sb-area')?.value).toBe(
      'El último lobo se queda.',
    );
    window.localStorage.clear();
  });
});

describe('a reason refused on the phone, for a newer hand-in', () => {
  it('goes with the new one only once the sheet was left for it', async () => {
    window.localStorage.clear();
    const shown: App = testApp({
      collections: [errores],
      phone: true,
      move: (id, to, reason = '', _toast, choice, handIn) =>
        moveItem(id, to, reason, choice, handIn),
    });
    page = mount(
      <AppTestProvider value={shown}>
        <HandedInAgain />
      </AppTestProvider>,
    );
    await settle();
    refusing();
    const acts = () => document.querySelector('.p-sb-acts') as HTMLElement;
    const give = async () => {
      await press(buttonNamed(acts(), 'Devolver'));
      await settle();
    };
    const handoffs = () => sent.map((one) => (one.body as { handoff: string }).handoff);
    await press(buttonNamed(document.body, 'Devolver…'));
    await typeInto(document.querySelector('.p-sb-area'), 'El último lobo se queda.');
    await give();
    await act(async () => {
      handInAgain();
    });
    await give();
    expect(handoffs()).toEqual(['first', 'first']);

    const sheet = document.querySelector('.p-sb:not([inert])') as HTMLElement;
    await press(buttonNamed(sheet, 'Ver lo nuevo'));
    await settle();
    await press(buttonNamed(document.body, 'Devolver…'));
    expect(document.querySelector<HTMLTextAreaElement>('.p-sb-area')?.value).toBe(
      'El último lobo se queda.',
    );
    await give();
    expect(handoffs()).toEqual(['first', 'first', 'second']);
    window.localStorage.clear();
  });
});

// The refusal is of a newer hand-in: said so, never «look at what is missing».
const newer = 'llegó una entrega nueva desde que lo leíste';

describe.each([
  { where: 'the desk', phone: false, box: '.notes textarea', form: '.notes' },
  { where: 'the phone', phone: true, box: '.p-sb-area', form: '.p-sb-acts' },
])('a move refused for a newer hand-in, on $where', (at) => {
  const mountIt = async () => {
    const shown: App = testApp({
      collections: [errores],
      phone: at.phone,
      move: (id, to, reason = '', _toast, choice, handIn) =>
        moveItem(id, to, reason, choice, handIn),
    });
    page = mount(
      <AppTestProvider value={shown}>
        <ToastHost />
        <ItemSheet
          item={{ ...item, handIn: 'first' }}
          full={false}
          nav={{ prev: false, next: false }}
          onNav={() => undefined}
          onFull={() => undefined}
          onClose={() => undefined}
        />
      </AppTestProvider>,
    );
    await settle();
    refusing();
  };

  it('says so to Aprobar', async () => {
    await mountIt();
    await press(buttonNamed(document.body, 'Aprobar'));
    await settle();

    expect(sent).toHaveLength(1);
    expect(document.body.textContent).toContain(newer);
  });

  it('says so to a reason typed for Devolver', async () => {
    await mountIt();
    await press(buttonNamed(document.body, 'Devolver…'));
    await typeInto(document.querySelector(at.box), 'El último lobo se queda.');
    await press(buttonNamed(document.querySelector(at.form) as HTMLElement, 'Devolver'));
    await settle();

    expect(sent).toHaveLength(1);
    expect(document.body.textContent).toContain(newer);
    window.localStorage.clear();
  });
});

// An agent's question of the old kind, asked in its handoff and answered with a send-back.
const question: ItemView = {
  ...item,
  type: 'with-options',
  fields: { ...item.fields, options: '## A. Por el puente\n\n## B. Por el río' },
  events: [
    {
      id: 1,
      type: 'transitioned',
      actor: { kind: 'agent', name: 'Scout' },
      at: ago(5),
      data: { from: 'fixing', to: 'verify', reason: '¿Por dónde cruzan?' },
    },
  ],
};
const withOptions = {
  ...errores,
  types: [
    {
      ...bug,
      name: 'with-options',
      fields: [...bug.fields, { name: 'options', module: 'options' }],
    },
  ],
} as unknown as CollectionView;

let askAgain = () => undefined as unknown;
function Asking() {
  const [handIn, setHandIn] = useState('first');
  askAgain = () => setHandIn('second');
  return (
    <ItemSheet
      item={{ ...question, handIn }}
      full={false}
      nav={{ prev: false, next: false }}
      onNav={() => undefined}
      onFull={() => undefined}
      onClose={() => undefined}
    />
  );
}

describe('an answer typed to the agent’s question', () => {
  const ask = async () => {
    window.localStorage.clear();
    const shown: App = testApp({
      collections: [withOptions],
      move: (id, to, reason = '', _toast, choice, handIn) =>
        moveItem(id, to, reason, choice, handIn),
    });
    page = mount(
      <AppTestProvider value={shown}>
        <Asking />
      </AppTestProvider>,
    );
    await settle();
  };
  const box = () => document.querySelector('.qa textarea');
  const send = async () => {
    await press(buttonNamed(document.querySelector('.qa') as HTMLElement, 'Enviar respuesta'));
    await settle();
  };
  const handed = () => sent.map((one) => (one.body as { handoff: string }).handoff);

  it('says so when it is refused', async () => {
    await ask();
    refusing();
    await typeInto(box(), 'Por el puente.');
    await send();

    expect(document.querySelector('.qa [role="alert"]')?.textContent).toContain(newer);
    window.localStorage.clear();
  });

  it('is of the hand-in shown when it is written again after being erased', async () => {
    await ask();
    await typeInto(box(), 'Por el puente.');
    await act(async () => {
      askAgain();
    });
    await typeInto(box(), '');
    await typeInto(box(), 'Por el río.');
    await send();

    expect(handed()).toEqual(['second']);
  });

  it('is of the hand-in shown when another option was picked', async () => {
    await ask();
    await press(buttonNamed(document.body, 'A · Por el puente'));
    await act(async () => {
      askAgain();
    });
    await press(buttonNamed(document.body, 'B · Por el río'));
    await send();

    expect(handed()).toEqual(['second']);
  });
});

const piece = officialType('review');
const pieces = {
  name: 'Piezas',
  prefix: 'PIE',
  preset: 'review',
  types: [piece],
} as unknown as CollectionView;
const stepOf = (turn: string) => piece.states.find((s) => s.turn === turn)?.name ?? '';
const reviewed: ItemView = {
  ...item,
  id: 'PIE-1',
  collection: 'Piezas',
  type: piece.name,
  state: stepOf('human'),
  fields: { brief: 'Un cartel' },
  events: [
    {
      id: 1,
      type: 'transitioned',
      actor: { kind: 'agent', name: 'Scout' },
      at: ago(5),
      data: { from: stepOf('agent'), to: stepOf('human') },
    },
  ],
  transitions: [
    { to: 'done', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
  ],
};

let handedAnew = () => undefined as unknown;
function Compared() {
  const [handIn, setHandIn] = useState('first');
  handedAnew = () => setHandIn('second');
  return (
    <ItemSheet
      item={{ ...reviewed, handIn }}
      full={false}
      nav={{ prev: false, next: false }}
      onNav={() => undefined}
      onFull={() => undefined}
      onClose={() => undefined}
    />
  );
}

describe('a note typed beside the rounds compared', () => {
  it('goes with the hand-in on screen when it was begun', async () => {
    page = mount(
      <AppTestProvider value={testApp({ collections: [pieces] })}>
        <Compared />
      </AppTestProvider>,
    );
    await settle();
    await typeInto(document.querySelector('.rd-note-input'), 'Bien así.');
    await act(async () => {
      handedAnew();
    });
    await press(document.querySelector<HTMLButtonElement>('.rd-verdict-actions button'));
    await settle();

    expect(sent.map((one) => (one.body as { handoff: string }).handoff)).toEqual(['first']);
  });
});
