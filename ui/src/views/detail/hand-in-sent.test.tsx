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
import { askPick } from './pick-intent.ts';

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
  shown = deciding;
  window.localStorage.clear();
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

// Another hand-in lands under the open page; with `fopts`, one that offers other options.
let handInAgain = (_named?: string, _fopts?: string) => undefined as unknown;
// The item as the test has it, with a way back to the agent where the test adds one.
let shown = deciding;
function HandedInAgain() {
  const [{ handIn, fopts }, setHandIn] = useState<{ handIn: string; fopts?: string }>({
    handIn: 'first',
  });
  handInAgain = (named = 'second', others) =>
    setHandIn({ handIn: named, ...(others ? { fopts: others } : {}) });
  return (
    <ItemSheet
      item={{ ...shown, handIn, fields: { ...shown.fields, ...(fopts ? { fopts } : {}) } }}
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

// The phone only read links, and an item with none had no section at all.
describe('links on the phone', () => {
  it('are added from the item’s page, one with none included', async () => {
    const root = await open(true);
    const links = buttonNamed(root, 'Enlaces') ?? root.querySelector('.p-more[aria-expanded]');
    await press(links as HTMLButtonElement);
    expect(root.querySelectorAll('.addrow .addbtn')).toHaveLength(2);
  });
});

// The same dialog and send on both: the phone's button stands at the page's end.
describe.each(surfaces)('a discard with its reason on $where', ({ phone }) => {
  it('says the hand-in on screen when the discard was opened', async () => {
    const root = await open(phone);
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
// The press never reaches the server.
const offline = () => {
  const quiet = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (init.method !== 'POST') return quiet(input, init);
    sent.push({ method: 'POST', url: String(input), body: JSON.parse(String(init.body)) });
    throw new TypeError('Failed to fetch');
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

  it('is of the hand-in shown when another option was picked, or of the one the sheet opened on', async () => {
    await start();
    await press(option('A'));
    await act(async () => {
      handInAgain();
    });
    await press(option('B'));
    await take();

    // The phone's sheet covers the page, so it keeps what it was opened on.
    expect(sent.map((one) => (one.body as { handoff: string }).handoff)).toEqual([
      phone ? 'first' : 'second',
    ]);
  });
});

describe('a pick on its way', () => {
  it('is not sent twice by a second click', async () => {
    await open(false);
    const quiet = globalThis.fetch;
    // The server takes its time: nothing comes back.
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (init.method !== 'POST') return quiet(input, init);
      sent.push({ method: 'POST', url: String(input), body: JSON.parse(String(init.body)) });
      return new Promise<Response>(() => undefined);
    });
    await press(document.querySelector<HTMLButtonElement>('[data-option="A"]'));
    const way = () => document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]');
    await press(way());
    await press(way());
    await settle();

    expect(sent).toHaveLength(1);
  });
});

// The box holds what it was begun on: the way past a refusal is through the page, never through a
// second press with the new hand-in unread under the box.
describe('after a refused act, the way to what is new', () => {
  const dialog = () => document.querySelector('.bi-dlg') as HTMLElement;
  const handoffs = () => sent.map((one) => (one.body as { handoff: string }).handoff);

  it('a discard goes with the new hand-in only once the dialog was left for it', async () => {
    const root = await open(false);
    refusing();
    await press(buttonNamed(root, 'Descartar…'));
    await typeInto(document.querySelector('#bi-drop-why'), 'Ya no hace falta.');
    await press(buttonNamed(dialog(), 'Descartar'));
    await settle();
    await act(async () => {
      handInAgain();
    });
    await press(buttonNamed(dialog(), 'Descartar'));
    await settle();
    expect(handoffs()).toEqual(['first', 'first']);

    await press(buttonNamed(dialog(), 'Ver lo nuevo'));
    await settle();
    await press(buttonNamed(root, 'Descartar…'));
    expect(document.querySelector<HTMLTextAreaElement>('#bi-drop-why')?.value).toBe(
      'Ya no hace falta.',
    );
    await press(buttonNamed(dialog(), 'Descartar'));
    await settle();
    expect(handoffs()).toEqual(['first', 'first', 'second']);
    window.localStorage.clear();
  });

  it('a pick on the phone does too, whatever is tapped in the sheet meanwhile', async () => {
    await open(true);
    refusing();
    const sheet = () => document.querySelector('.p-pick:not([inert])') as HTMLElement;
    const option = (letter: string) =>
      document.querySelector<HTMLButtonElement>(`[data-option="${letter}"]`);
    const take = async () => {
      await press(document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]'));
      await settle();
    };
    await press(buttonNamed(document.body, 'Elegir una opción…'));
    await press(option('A'));
    await typeInto(document.querySelector('.pick textarea'), 'Va la primera.');
    await take();
    await act(async () => {
      handInAgain();
    });
    await take();
    await press(option('B'));
    await take();
    expect(handoffs()).toEqual(['first', 'first', 'first']);

    await press(buttonNamed(sheet(), 'Ver lo nuevo'));
    await settle();
    await press(buttonNamed(document.body, 'Elegir una opción…'));
    expect(document.querySelector<HTMLTextAreaElement>('.pick textarea')?.value).toBe(
      'Va la primera.',
    );
    await take();
    expect(sent.at(-1)?.body).toMatchObject({
      handoff: 'second',
      choice: { option: 'B', comment: 'Va la primera.' },
    });
  });
});

// The words a sheet gives back were read against what is on screen when it is opened again.
describe('the pick sheet opened again after a refusal', () => {
  const option = (letter: string) =>
    document.querySelector<HTMLButtonElement>(`[data-option="${letter}"]`);
  const comment = () => document.querySelector<HTMLTextAreaElement>('.pick textarea');
  const openSheet = () => press(buttonNamed(document.body, 'Elegir una opción…'));
  const take = async () => {
    await press(document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]'));
    await settle();
  };
  // Refused for a newer hand-in, and left to look at it.
  const refusedAndLeft = async (fopts?: string) => {
    await open(true);
    refusing();
    await openSheet();
    await press(option('A'));
    await typeInto(comment(), 'Va la primera.');
    await act(async () => {
      handInAgain('second', fopts);
    });
    await take();
    await press(buttonNamed(document.querySelector('.p-pick') as HTMLElement, 'Ver lo nuevo'));
    await settle();
    // The sheet has left the page, so the next one is drawn anew from what was kept.
    for (let i = 0; document.querySelector('.p-pick') && i < 40; i++)
      await act(async () => {
        await new Promise((done) => setTimeout(done, 50));
      });
    expect(document.querySelector('.p-pick')).toBeNull();
    await openSheet();
  };

  it('sends the hand-in it gave the words back on, not one that came in since', async () => {
    await refusedAndLeft();
    await act(async () => {
      handInAgain('third');
    });
    await take();

    expect(sent.at(-1)?.body).toMatchObject({ handoff: 'second' });
  });

  it('keeps the comment and picks nothing where the options are others', async () => {
    await refusedAndLeft('## A. Cola en la nube\nGana: escala.\n\n## B. Sin cola\nCuesta: pierde.');

    expect(comment()?.value).toBe('Va la primera.');
    expect(document.querySelectorAll('[data-option][aria-pressed="true"]')).toHaveLength(0);
  });
});

describe('a way to what is new that was not followed', () => {
  it('is not offered in the pick opened after a refused send-back was cancelled', async () => {
    shown = {
      ...deciding,
      transitions: [
        ...deciding.transitions,
        { to: 'sdig', by: 'human', reasonRequired: true, turn: 'agent' },
      ],
    } as ItemView;
    await open(true);
    refusing();
    await press(document.querySelector<HTMLButtonElement>('.p-dock [data-move="sdig"]'));
    await typeInto(document.querySelector('.p-sb-area'), 'Falta una opción.');
    const sheet = () => document.querySelector('.p-sb:not([inert])') as HTMLElement;
    await press(sheet().querySelector<HTMLButtonElement>('.p-sb-acts .btn.primary'));
    await settle();
    expect(buttonNamed(sheet(), 'Ver lo nuevo')).toBeDefined();
    await press(buttonNamed(sheet(), 'Cancelar'));
    await settle();

    await press(buttonNamed(document.body, 'Elegir una opción…'));
    expect(document.querySelector('.p-pick')?.textContent).not.toContain('Ver lo nuevo');
  });
});

// The sheet covers the page: what comes in under it was never seen.
describe('the pick sheet holds the hand-in it was opened on', () => {
  const others = '## A. Cola en la nube\nGana: escala.\n\n## B. Sin cola\nCuesta: pierde.';
  const openSheet = () => press(buttonNamed(document.body, 'Elegir una opción…'));
  const under = (named: string, fopts?: string) =>
    act(async () => {
      handInAgain(named, fopts);
    });
  const take = async () => {
    await press(document.querySelector<HTMLButtonElement>('[data-option="A"]'));
    await press(document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]'));
    await settle();
  };
  const handoffs = () => sent.map((one) => (one.body as { handoff: string }).handoff);

  it('whatever is tapped after another came in under it', async () => {
    await open(true);
    refusing();
    await openSheet();
    await under('second', others);
    await take();

    expect(handoffs()).toEqual(['first']);
    expect(document.querySelector('.p-pick')?.textContent).toContain('Ver lo nuevo');
  });

  it('and holds the new one once left and opened again, also while it closes', async () => {
    await open(true);
    await openSheet();
    await press(document.querySelector<HTMLButtonElement>('[data-option="A"]'));
    await typeInto(document.querySelector('.pick textarea'), 'Va la primera.');
    await under('second');
    const comment = document.querySelector('.pick textarea');
    // Each on its own, with nothing waited for between: the sheet has not left the page.
    act(() => document.querySelector<HTMLButtonElement>('.p-pick .nsheet-head .ibtn')?.click());
    act(() => buttonNamed(document.body, 'Elegir una opción…')?.click());
    expect(document.querySelector('.pick textarea')).toBe(comment);
    // Nothing tapped again: the option and the comment are still there.
    await press(document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]'));
    await settle();

    expect(handoffs()).toEqual(['second']);
  });

  it('a refusal for another reason and a press with nothing new go through', async () => {
    await open(true);
    const server = globalThis.fetch;
    offline();
    await openSheet();
    await take();
    vi.stubGlobal('fetch', server);
    await take();

    expect(handoffs()).toEqual(['first', 'first']);
    expect(alertIn('.p-pick')).toBe('');
  });

  it('after a refusal for another reason, never one read under it since', async () => {
    await open(true);
    offline();
    await openSheet();
    await take();
    await under('second');
    await take();

    expect(handoffs()).toEqual(['first', 'first']);
  });

  it('opened from Triage, the one on screen then', async () => {
    askPick('DEC-1');
    await open(true);
    await under('second');
    await take();

    expect(handoffs()).toEqual(['first']);
  });

  it('opened from Triage, the one on screen once the pick could be drawn', async () => {
    const board = seen.board;
    seen.board = null;
    askPick('DEC-1');
    await open(true);
    expect(document.querySelector('.p-pick')).toBeNull();
    seen.board = board;
    await under('second');
    await settle();
    await under('third');
    await take();

    expect(handoffs()).toEqual(['second']);
  });
});

// A refusal that says to reload must not cost the comment.
describe.each(surfaces)('the comment of a refused pick on $where', ({ phone }) => {
  const comment = () => document.querySelector<HTMLTextAreaElement>('.pick textarea');
  const reload = async () => {
    page?.unmount();
    await open(phone);
    if (phone) await press(buttonNamed(document.body, 'Elegir una opción…'));
  };
  const pick = async () => {
    await press(document.querySelector<HTMLButtonElement>('[data-option="A"]'));
    await press(document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]'));
    await settle();
  };

  it('is there after a reload, and gone once the pick went', async () => {
    await open(phone);
    const server = globalThis.fetch;
    refusing();
    if (phone) await press(buttonNamed(document.body, 'Elegir una opción…'));
    await typeInto(comment(), 'Va la primera.');
    await pick();
    await reload();
    expect(comment()?.value).toBe('Va la primera.');

    vi.stubGlobal('fetch', server);
    await pick();
    await reload();
    expect(comment()?.value).toBe('');
  });
});
