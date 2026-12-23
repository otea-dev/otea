// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileBoard } from '../../../../src/core/board/compile.ts';
import { instantiate, requireTemplate } from '../../../../src/core/board/templates.ts';
import { typeViews } from '../../../../src/core/views.ts';
import { moveItem } from '../../api.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { Triage } from '../../components/Triage.tsx';
import { ago, item, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  nothingLeft,
  press,
  type Sent,
  settle,
  stubServer,
  typeInto,
} from '../../test-dom.tsx';
import type { CollectionView, Evidence, ItemView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';

// The server approves an item with a changed file only for a move that says the page named it
// (`shownChanged`). So every place of the item page that draws Aprobar draws the notice too, and
// its press sends it: a place that did not would be refused for ever. Pressed through the real
// ItemSheet.

const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

const file = (id: number, changed = false): Evidence => ({
  id,
  itemId: 'ERR-214',
  role: 'single',
  module: null,
  kind: 'image',
  filename: `prueba-${id}.png`,
  contentType: 'image/png',
  size: 12,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: ago(30),
  actor: { kind: 'agent', name: 'Scout' },
  channel: 'cli',
  ...(changed ? { changed: true as const } : {}),
});
const changed = {
  evidence: [file(1), file(2, true)],
  altered: [{ id: 2, filename: 'prueba-2.png' }],
};

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;

const review = {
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
  relations: [],
  ...changed,
} as ItemView;

// An agent's question is open (otea ask) on the item that waits for you.
const asking: ItemView = {
  ...review,
  asks: { question: 1, by: 'Scout', text: '¿Arreglo también el río?', at: ago(5) },
} as ItemView;

// A handoff that asked, as before `otea ask`.
const askedInHandoff: ItemView = {
  ...review,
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

// A delivery in its second round, its rounds compared on the page.
const piece = officialType('review');
const pieces = {
  name: 'Piezas',
  prefix: 'PIE',
  preset: 'review',
  types: [piece],
} as unknown as CollectionView;
const stepOf = (turn: string) => piece.states.find((s) => s.turn === turn)?.name ?? '';
const compared: ItemView = {
  ...review,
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
  ] as unknown as ItemView['events'],
  transitions: [
    { to: 'done', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
  ],
};

// The decisions board, its options drawn to pick from: a pick approves.
const made = instantiate(requireTemplate('decisions'), 'es', {}, undefined, { keep: true });
const live = {
  ...made,
  parts: { ...made.parts, fopts: { ...made.parts.fopts, show: 'options' as const } },
  steps: made.steps.map((step) =>
    step.id === 'sdig' ? { ...step, reviewer: 'you' as const } : step,
  ),
} as typeof made;
const decision = typeViews(compileBoard('b-dec', 1, live).types)[0];
if (!decision) throw new Error('fixture');
const decisiones = {
  name: 'decisiones',
  prefix: 'DEC',
  preset: 'b-dec',
  types: [decision],
} as unknown as CollectionView;
const deciding = {
  ...review,
  id: 'DEC-1',
  collection: 'decisiones',
  type: decision.name,
  fields: {
    fq: 'Cómo reintentar',
    fopts: '## A. Cola en disco\nGana: aguanta.\n\n## B. Cola en memoria\nCuesta: pierde.',
  },
  presetVersion: 1,
  state: 'sdig__review',
  transitions: [
    { to: 'done', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
  ],
} as unknown as ItemView;

// The server's reading of the round, all of it already seen: Aprobar goes at the first press.
const handIn = {
  item: 'ERR-214',
  round: 1,
  handoff: ':0',
  rounds: [1],
  progress: { total: 2, seen: 2, unseen: 0, same: 0, ok: 0, fix: 0 },
  items: changed.evidence.map((f) => ({
    evidence: f.id,
    filename: f.filename,
    kind: f.kind,
    module: null,
    role: 'single',
    sha256: f.sha256,
    size: f.size,
    change: 'new',
    changed: false,
    how: 'none',
    delta: { bytes: 0 },
    mark: { seen: true, seenAt: ago(1), verdict: null },
    facts: {},
  })),
};

let page: Mounted | undefined;
let sent: Sent[];

beforeEach(() => {
  setLanguage('es');
  seen.board = null;
  sent = stubServer((path) => (path.endsWith('/hand-in') ? handIn : undefined));
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function open(item: ItemView, phone: boolean, collection = errores) {
  const app: App = testApp({
    collections: [collection],
    phone,
    move: (id, to, reason = '', _toast, choice, on) => moveItem(id, to, reason, choice, on),
  });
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
  await settle();
  await settle();
}

const notice = () => document.querySelector('[data-notice="altered"]')?.textContent ?? '';
const told = () =>
  sent
    .filter((one) => one.url.endsWith('/move'))
    .map((one) => (one.body as { shownChanged?: number[] }).shownChanged);
// A closing reader presses the page's button after its movement.
async function frames() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    await settle();
  }
}
const click = async (selector: string) => {
  await press(document.querySelector<HTMLButtonElement>(selector));
  await frames();
};
// The reader closes with a movement before the page's button is pressed, and on a loaded runner the
// frames above end before it: the move sent is what is waited for. The deadline only says it never
// came, and ends before the test's own limit.
vi.setConfig({ testTimeout: 30_000 });
const moveSent = async () => {
  const deadline = Date.now() + 4_000;
  while (told().length === 0 && Date.now() < deadline) await frames();
};

describe.each([
  { where: 'the desk', phone: false, bar: '.iv2-approve' },
  { where: 'the phone', phone: true, bar: '.p-dock .iv2-approve' },
])('Aprobar with a changed file on $where', ({ phone, bar }) => {
  it('in a review: names the file beside the button, and says it was named', async () => {
    await open(review, phone);
    // Where Aprobar is pinned: the rest of the page may be scrolled away from it.
    const pinned = document.querySelector(phone ? '.p-dock' : '.iv2-bar');
    expect(pinned?.querySelector('[data-notice="altered"]')?.textContent).toContain('prueba-2.png');
    await click(bar);
    expect(told()).toEqual([[2]]);
  });

  it.each([
    { kind: 'an agent’s question open', item: asking },
    { kind: 'a question asked in the handoff', item: askedInHandoff },
  ])('with $kind: names the file, and says it was named', async ({ item }) => {
    await open(item, phone);
    expect(notice()).toContain('prueba-2.png');
    await press(buttonNamed(document.querySelector('.qa') as HTMLElement, 'Aprobar'));
    await settle();
    expect(told()).toEqual([[2]]);
  });

  it('picking an option: names the file, and says it was named', async () => {
    seen.board = { id: 'b-dec', version: 1, live } as unknown as StudioBoard;
    await open(deciding, phone, decisiones);
    expect(notice()).toContain('prueba-2.png');
    if (phone) await press(buttonNamed(document.body, 'Elegir una opción…'));
    await press(document.querySelector<HTMLButtonElement>('[data-option="A"]'));
    await click('.pick-ways [data-move="done"]');
    expect(told()).toEqual([[2]]);
  });

  it('from the review of its files: names the file, and says it was named', async () => {
    await open(review, phone);
    await press(document.querySelector<HTMLElement>(phone ? '.p-shot' : '.iv2-review'));
    await settle();
    const reader = document.querySelector<HTMLElement>(phone ? '.rvp' : '.rv');
    expect(reader?.textContent).toContain('prueba-2.png');
    await click(phone ? '.rvp .btn.primary' : '.rv-approve');
    await moveSent();
    expect(told()).toEqual([[2]]);
  });
});

describe.each([
  { where: 'the desk', phone: false },
  { where: 'the phone', phone: true },
])('Aprobar on a card of Review one by one with a changed file, on $where', ({ phone }) => {
  it('names the file on the card, and says it was named', async () => {
    const card = item({ id: 'CAM-3', title: 'Sensitivity check', updatedAt: ago(50) });
    const view = {
      ...review,
      ...card,
      transitions: [{ to: 'done', by: 'human', reasonRequired: false, turn: 'none' }],
    } as ItemView;
    sent = stubServer((path) => nothingLeft(path) ?? (path.endsWith('/CAM-3') ? view : undefined));
    const app: App = testApp({
      all: [card],
      phone,
      move: (id, to, reason = '', _toast, choice, on) => moveItem(id, to, reason, choice, on),
    });
    page = mount(
      <AppTestProvider value={app}>
        <Triage />
      </AppTestProvider>,
    );
    await settle();
    expect(notice()).toContain('prueba-2.png');
    await press(buttonNamed(page.root, 'Aprobar'));
    await frames();
    expect(told()).toEqual([[2]]);
  });
});

// The file changed after the page was drawn: the server refuses the move, and says which refusal.
function refuseChanged() {
  const inner = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
    init?.method === 'POST' && String(input).endsWith('/move')
      ? Response.json(
          {
            error: {
              code: 'file_changed',
              message: 'Not approved ERR-214: #2 prueba-2.png is not the file handed in.',
              details: { kind: 'changed_file', item: 'DEC-1', files: ['prueba-2.png'] },
            },
          },
          { status: 409 },
        )
      : inner(input, init),
  );
}

describe.each([
  { where: 'the desk', phone: false },
  { where: 'the phone', phone: true },
])('a pick refused for a changed file on $where', ({ phone }) => {
  it('says that reason, and keeps what was typed', async () => {
    seen.board = { id: 'b-dec', version: 1, live } as unknown as StudioBoard;
    await open(deciding, phone, decisiones);
    refuseChanged();
    const option = () => press(buttonNamed(document.body, 'Elegir una opción…'));
    const comment = () => document.querySelector<HTMLTextAreaElement>('.pick textarea');
    if (phone) await option();
    await press(document.querySelector<HTMLButtonElement>('[data-option="A"]'));
    await typeInto(comment(), 'Va la primera.');
    await click('.pick-ways [data-move="done"]');
    expect(document.body.textContent).toContain('prueba-2.png no es el archivo que se entregó');
    // On the phone the file is named under the sheet: it is left to be looked at.
    if (phone) {
      await press(document.querySelector<HTMLButtonElement>('.p-pick button[aria-label="Cerrar"]'));
      await frames();
      await option();
    }
    expect(comment()?.value).toBe('Va la primera.');
  });
});

// A sheet covers the page: what stands under it is not on screen.
describe('the phone’s sheets over a changed file', () => {
  const named = (sheet: string) =>
    document.querySelector(`${sheet} [data-notice="altered"]`)?.textContent ?? '';
  const sendBack = async () => {
    const sheet = document.querySelector('.p-sb:not(.p-pick)') as HTMLElement;
    await typeInto(sheet.querySelector('.p-sb-area'), 'Falta la prueba.');
    await press(sheet.querySelector<HTMLButtonElement>('.p-sb-acts .btn.primary'));
    await frames();
  };

  it('the pick sheet names it', async () => {
    seen.board = { id: 'b-dec', version: 1, live } as unknown as StudioBoard;
    await open(deciding, true, decisiones);
    await press(buttonNamed(document.body, 'Elegir una opción…'));
    expect(named('.p-pick')).toContain('prueba-2.png');
  });

  it('a move from a sheet that names nothing does not say the file was named', async () => {
    await open(review, true);
    await click('.p-dock [data-move="fixing"]');
    await sendBack();
    expect(told()).toEqual([undefined]);
  });

  it('an approval that asks for a reason names it in its sheet, and says so', async () => {
    const [approve, back] = review.transitions;
    const transitions = [{ ...approve, reasonRequired: true }, back] as ItemView['transitions'];
    await open({ ...review, transitions }, true);
    // With a reason to give it stands under Devolver, among the other ways on.
    await click('.p-dock [data-move="fixed"]');
    expect(named('.p-sb')).toContain('prueba-2.png');
    await sendBack();
    expect(told()).toEqual([[2]]);
  });
});

describe('Aprobar beside the rounds compared, with a changed file', () => {
  it('stands on a page that names the file, and says it was named', async () => {
    await open(compared, false, pieces);
    expect(notice()).toContain('prueba-2.png');
    await click('.rd-verdict-actions button');
    expect(told()).toEqual([[2]]);
  });
});
