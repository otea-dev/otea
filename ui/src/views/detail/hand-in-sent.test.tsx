// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileBoard } from '../../../../src/core/board/compile.ts';
import { instantiate, requireTemplate } from '../../../../src/core/board/templates.ts';
import { typeViews } from '../../../../src/core/views.ts';
import { moveItem } from '../../api.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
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
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';

// What goes with words typed for a decision (a pick's comment, a discard's reason): the hand-in on
// screen when the person started deciding, never one that came in while they typed.
const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

// The decisions board with its options drawn to pick from, on a review of the person's.
const made = instantiate(requireTemplate('decisions'), 'es', {}, undefined, { keep: true });
const live = {
  ...made,
  parts: { ...made.parts, fopts: { ...made.parts.fopts, show: 'options' as const } },
  steps: made.steps.map((step) =>
    step.id === 'sdig' ? { ...step, reviewer: 'you' as const } : step,
  ),
} as typeof made;
const type = typeViews(compileBoard('b-dec', 1, live).types)[0];
if (!type) throw new Error('fixture');
const decisiones = {
  name: 'decisiones',
  prefix: 'DEC',
  preset: 'b-dec',
  types: [type],
} as unknown as CollectionView;

const deciding = {
  id: 'DEC-1',
  collection: 'decisiones',
  type: type.name,
  title: 'Reintentos de entregas',
  fields: {
    fq: 'Cómo reintentar',
    fopts: '## A. Cola en disco\nGana: aguanta.\n\n## B. Cola en memoria\nCuesta: pierde.',
  },
  presetVersion: 1,
  state: 'sdig__review',
  turn: 'human',
  createdAt: ago(90),
  updatedAt: ago(20),
  createdBy: { kind: 'agent', name: 'scout' },
  lease: null,
  events: [],
  transitions: [
    { to: 'done', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
    { to: 'dropped', by: 'human', reasonRequired: true, turn: 'none', closes: 'discarded' },
  ],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
} as unknown as ItemView;

let page: Mounted | undefined;
let sent: Sent[];
beforeEach(() => {
  setLanguage('es');
  seen.board = { id: 'b-dec', version: 1, live } as unknown as StudioBoard;
  // Nothing of the hand-in is left to see, so a pick goes at the first press.
  sent = stubServer((path) =>
    path.endsWith('/hand-in')
      ? { items: [], progress: { total: 0, seen: 0, unseen: 0, same: 0, ok: 0, fix: 0 } }
      : undefined,
  );
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

let handInAgain = () => undefined as unknown;
function HandedInAgain() {
  const [handIn, setHandIn] = useState('first');
  handInAgain = () => setHandIn('second');
  return (
    <ItemSheet
      item={{ ...deciding, handIn }}
      full={false}
      nav={{ prev: false, next: false }}
      onNav={() => undefined}
      onFull={() => undefined}
      onClose={() => undefined}
    />
  );
}

const open = async (phone: boolean) => {
  const app: App = testApp({
    collections: [decisiones],
    phone,
    move: (id, to, reason = '', _toast, choice, handIn) => moveItem(id, to, reason, choice, handIn),
  });
  page = mount(
    <AppTestProvider value={app}>
      <HandedInAgain />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
};

const surfaces = [
  { where: 'the desk', phone: false },
  { where: 'the phone', phone: true },
];

describe.each(surfaces)('a decision picked with a comment on $where', ({ phone }) => {
  it('says the hand-in the option was picked on', async () => {
    await open(phone);
    if (phone) await press(buttonNamed(document.body, 'Elegir una opción…'));
    await press(document.querySelector<HTMLButtonElement>('[data-option="A"]'));
    await act(async () => {
      handInAgain();
    });
    await typeInto(document.querySelector('.pick textarea'), 'Va la primera.');
    await press(document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]'));
    await settle();

    expect(sent.map((one) => one.body)).toEqual([
      { handoff: 'first', to: 'done', choice: { option: 'A', comment: 'Va la primera.' } },
    ]);
  });
});

// The phone offers it only beside an agent's question, through the same dialog and send.
describe('a discard with its reason on the desk', () => {
  it('says the hand-in on screen when the discard was opened', async () => {
    const root = await open(false);
    await press(buttonNamed(root, 'Descartar…'));
    await act(async () => {
      handInAgain();
    });
    await typeInto(document.querySelector('#bi-drop-why'), 'Ya no hace falta.');
    await press(buttonNamed(document.querySelector('.bi-dlg') as HTMLElement, 'Descartar'));
    await settle();

    expect(sent.map((one) => one.body)).toEqual([
      { handoff: 'first', to: 'dropped', reason: 'Ya no hace falta.' },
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
          message: 'Not moved DEC-1: something else was handed in since it was read.',
          details: { kind: 'handed_again', item: 'DEC-1' },
        },
      }),
      { status: 409, headers: { 'content-type': 'application/json' } },
    );
  });
};
const alertIn = (selector: string) =>
  document.querySelector(`${selector} [role="alert"]`)?.textContent ?? '';

// A box that closed before the answer took what was typed with it, and could say nothing.
describe('a refused act keeps its box, what was typed, and says why', () => {
  it('a discard: the dialog stays open with its reason', async () => {
    const root = await open(false);
    refusing();
    await press(buttonNamed(root, 'Descartar…'));
    await typeInto(document.querySelector('#bi-drop-why'), 'Ya no hace falta.');
    await press(buttonNamed(document.querySelector('.bi-dlg') as HTMLElement, 'Descartar'));
    await settle();

    expect(sent).toHaveLength(1);
    expect(document.querySelector<HTMLTextAreaElement>('#bi-drop-why')?.value).toBe(
      'Ya no hace falta.',
    );
    expect(alertIn('.bi-dlg')).not.toBe('');
    // Closed to look at the page, and opened again: the words are there still.
    await press(buttonNamed(document.querySelector('.bi-dlg') as HTMLElement, 'Cancelar'));
    await settle();
    await press(buttonNamed(root, 'Descartar…'));
    expect(document.querySelector<HTMLTextAreaElement>('#bi-drop-why')?.value).toBe(
      'Ya no hace falta.',
    );
  });

  it('a pick on the phone: the sheet stays open with its comment', async () => {
    await open(true);
    refusing();
    await press(buttonNamed(document.body, 'Elegir una opción…'));
    await press(document.querySelector<HTMLButtonElement>('[data-option="A"]'));
    await typeInto(document.querySelector('.pick textarea'), 'Va la primera.');
    await press(document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]'));
    await settle();

    expect(sent).toHaveLength(1);
    expect(document.querySelector('.p-pick:not([inert])')).not.toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>('.pick textarea')?.value).toBe(
      'Va la primera.',
    );
    expect(alertIn('.p-pick')).not.toBe('');
  });
});

describe.each(surfaces)('a pick on $where', ({ phone }) => {
  const start = async () => {
    await open(phone);
    if (phone) await press(buttonNamed(document.body, 'Elegir una opción…'));
  };
  const option = (letter: string) =>
    document.querySelector<HTMLButtonElement>(`[data-option="${letter}"]`);
  const take = async () => {
    await press(document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]'));
    await settle();
  };

  it('says so when it is refused for a newer hand-in', async () => {
    await start();
    refusing();
    await press(option('A'));
    await take();

    expect(document.body.textContent).toContain('llegó una entrega nueva desde que lo leíste');
  });

  it('is of the hand-in shown when another option was picked', async () => {
    await start();
    await press(option('A'));
    await act(async () => {
      handInAgain();
    });
    await press(option('B'));
    await take();

    expect(sent.map((one) => (one.body as { handoff: string }).handoff)).toEqual(['second']);
  });
});
