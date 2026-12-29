// @vitest-environment happy-dom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { step, tareasDeRepo } from '../../../../src/core/board/testing.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { mount, settle, stubServer } from '../../test-dom.tsx';
import type { CollectionView, Evidence, ItemEvent, ItemView, TypeView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';

// B6: after a send-back the desk's page said everything of every round, in full, with nothing marked
// new: 17 screens at the third review. A review after a send-back reads what you asked beside what
// the agent answered, marks what this round brought, folds the rounds before it and says each note
// once. The first review looks as it always did.
const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

// The route draws only once measured: the words it is given are what is checked.
vi.mock('./Route.tsx', () => ({
  Route: (p: { lane: string; dips: { label: string }[] }) => (
    <i data-lane={p.lane} data-dips={p.dips.map((d) => d.label).join('|')} />
  ),
  drawRoute: () => undefined,
  undrawRoute: () => undefined,
}));

const EMPTY = { header: [], evidence: [], body: [], side: [], row: [], phone: [], intake: [] };
const type = {
  name: 'Tarea de repo',
  label: 'Tarea de repo',
  initial: 'sprop',
  states: [
    { name: 'sprop', turn: 'human' },
    { name: 'simpl', turn: 'agent' },
    { name: 'simpl__review', turn: 'human' },
    { name: 'done', turn: 'none', closes: 'done' },
  ],
  fields: [{ name: 'title', module: 'text', required: 'create' }],
  layout: {
    ...EMPTY,
    evidence: [
      { id: 'pshots', module: 'images', label: 'Screens' },
      { id: 'pcode', module: 'diff', label: 'Changes' },
    ],
  },
} as unknown as TypeView;
const tareas = { name: 'Tareas', prefix: 'TAR', types: [type] } as unknown as CollectionView;
const you = { kind: 'human', name: 'fede' } as const;
const kiln = { kind: 'agent', name: 'kiln' } as const;
const otea = { kind: 'otea', name: 'otea' } as const;

const ev = (
  id: number,
  kind: string,
  actor: ItemEvent['actor'],
  data: object,
  m: number,
): ItemEvent => ({ id, type: kind, actor, at: ago(m), data }) as ItemEvent;

let seq = 0;
const file = (
  name: string,
  m: number,
  o: { module: string; kind: 'image' | 'diff'; sha: string; actor?: Evidence['actor'] },
): Evidence =>
  ({
    id: ++seq,
    itemId: 'TAR-9',
    role: 'single',
    module: o.module,
    kind: o.kind,
    filename: name,
    contentType: o.kind === 'image' ? 'image/png' : 'text/x-diff',
    size: 100,
    sha256: o.sha,
    caption: null,
    createdAt: ago(m),
    actor: o.actor ?? kiln,
  }) as Evidence;

const ASK1 = 'ASK-ONE: the discount must not touch gift cards.';
const ASK2 = 'ASK-TWO: the sentence under the total is still missing in the email.';
const SAID1 = 'SAID-ONE: first cut, the total drops by eight percent.';
const SAID2 = 'SAID-TWO: gift cards are out, the email still lacks its sentence.';
const SAID3 = 'SAID-THREE: the sentence is in the email and the gift card line is gone.';

const handoff = (id: number, note: string, m: number) =>
  ev(id, 'transitioned', kiln, { from: 'simpl', to: 'simpl__review', note, reason: note }, m);
const back = (id: number, reason: string, m: number) =>
  ev(id, 'transitioned', you, { from: 'simpl__review', to: 'simpl', reason }, m);

// Three reviews: round 1's files, round 2 changed the code and brought a picture, round 3 brought a
// new picture, changed the code again and attached the same branch diff and the same first picture
// once more.
const evidence = [
  file('shot-first.png', 205, { module: 'pshots', kind: 'image', sha: 'a1' }),
  file('otea-branch.diff', 204, {
    module: 'pcode',
    kind: 'diff',
    sha: 'b1',
    actor: otea as unknown as Evidence['actor'],
  }),
  file('shot-second.png', 105, { module: 'pshots', kind: 'image', sha: 'a2' }),
  file('otea-branch.diff', 104, {
    module: 'pcode',
    kind: 'diff',
    sha: 'b2',
    actor: otea as unknown as Evidence['actor'],
  }),
  file('shot-third.png', 15, { module: 'pshots', kind: 'image', sha: 'a3' }),
  file('shot-first.png', 14, { module: 'pshots', kind: 'image', sha: 'a1' }),
  file('otea-branch.diff', 13, {
    module: 'pcode',
    kind: 'diff',
    sha: 'b3',
    actor: otea as unknown as Evidence['actor'],
  }),
];

const events = [
  ev(1, 'created', you, { state: 'sprop' }, 300),
  ev(2, 'transitioned', you, { from: 'sprop', to: 'simpl' }, 290),
  ev(3, 'claimed', kiln, { holder: 'kiln' }, 280),
  handoff(4, SAID1, 200),
  back(5, ASK1, 150),
  handoff(6, SAID2, 100),
  back(7, ASK2, 60),
  handoff(8, SAID3, 10),
];

const item = (upTo: number, turnOf: 'human' | 'none' = 'human'): ItemView =>
  ({
    id: 'TAR-9',
    collection: 'Tareas',
    type: 'Tarea de repo',
    title: 'Discount on the total',
    fields: {},
    presetVersion: 1,
    state: 'simpl__review',
    turn: turnOf,
    createdAt: ago(300),
    updatedAt: ago(5),
    createdBy: you,
    lease: null,
    events: events.filter((e) => e.id <= upTo),
    transitions: [],
    relayable: [],
    missing: [],
    // What had been attached by the time of the last event shown.
    evidence: evidence.filter((e) => e.createdAt <= (events.find((x) => x.id === upTo)?.at ?? '')),
    relations: [],
  }) as unknown as ItemView;

const app = (phone: boolean) =>
  ({
    connection: 'live',
    version: 1,
    now: NOW,
    session: { canWrite: true, canConfigure: true, canManageDevices: true },
    all: [],
    collections: [tareas],
    collectionOf: (n: string) => (n === 'Tareas' ? tareas : undefined),
    agents: [],
    feed: [],
    route: { view: 'toca', item: 'TAR-9' },
    phone,
  }) as unknown as App;

const render = (shown: ItemView, phone = false) =>
  renderToStaticMarkup(
    <AppTestProvider value={app(phone)}>
      <ItemSheet
        item={shown}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>,
  );

const times = (html: string, text: string) => html.split(text).length - 1;

beforeEach(() => {
  const live = tareasDeRepo();
  const [prop, impl] = live.steps;
  if (!prop || !impl) throw new Error('fixture');
  live.steps = [prop, impl, step('sint', 'Integrar', { reviewer: 'none' })];
  seen.board = { id: 'b-tareas', version: 1, changed: false, live };
});
afterEach(() => setLanguage('en'));

describe('a third review, on the desk', () => {
  it('reads what you asked beside what the agent says it did, near the top', () => {
    const html = render(item(8));
    const asked = html.indexOf(ASK2);
    const said = html.indexOf(SAID3);
    expect(asked).toBeGreaterThan(-1);
    expect(said).toBeGreaterThan(asked);
    // Both before the metadata grid, and nothing but them between the two.
    expect(said).toBeLessThan(html.indexOf('class="d-details"'));
    expect(html.slice(asked, said)).not.toContain('data-key="evidence"');
  });

  it('says each note of this round once on the whole page', () => {
    const html = render(item(8));
    expect(times(html, ASK2)).toBe(1);
    expect(times(html, SAID3)).toBe(1);
  });

  it('keeps the notes of the rounds before in full', () => {
    const html = render(item(8));
    for (const words of [ASK1, SAID1, SAID2]) expect(html).toContain(words);
  });

  it('marks only what this round brought: the files that are not the same as the round before', () => {
    const html = render(item(8));
    // shot-third.png is new; the phone's judgement reads by name, and the second round had no
    // shot-first.png, so it is new too. Nothing of the rounds before carries a mark.
    const fold = html.indexOf('ev-earlier');
    const third = html.slice(
      html.indexOf('>shot-third.png'),
      html.indexOf('>shot-third.png') + 120,
    );
    expect(third).toContain('ev-mk new');
    expect(html.slice(fold)).not.toContain('ev-mk');
    expect(html).toContain('new in round 3');
  });

  it('folds the rounds before it behind one line that counts their files', () => {
    const html = render(item(8));
    const fold = html.indexOf('ev-earlier');
    expect(fold).toBeGreaterThan(-1);
    // shot-first.png came back with the bytes of round 1's: counted once, in this round.
    expect(html).toContain('Earlier rounds and other files · 3 not in this round');
    // The earlier rounds' files stand only inside the fold; this round's stand outside it.
    expect(html.slice(0, fold)).not.toContain('shot-second.png');
    expect(html.slice(fold)).toContain('shot-second.png');
    expect(html.slice(0, fold)).toContain('shot-third.png');
  });

  it('says in the header how many files are this round’s and how many there are in all', () => {
    const html = render(item(8));
    expect(html).toContain('3 files this round · 6 in all');
  });
});

describe('a delivery that is text', () => {
  const only = (fields: Record<string, unknown>): ItemView =>
    ({ ...item(4), evidence: [], fields }) as unknown as ItemView;
  const withDraft = () => {
    const live = seen.board?.live;
    const impl = live?.steps.find((s) => s.id === 'simpl');
    if (!live || !impl) throw new Error('fixture');
    live.parts.fdraft = { id: 'fdraft', name: 'Draft', kind: 'long', hint: '', options: [] };
    impl.hand = [{ ref: 'fdraft', req: 'always', fresh: false }];
    // A long part of a board is a markdown field of the item's type.
    type.fields.push({ name: 'fdraft', module: 'markdown', label: 'Draft' } as never);
    type.layout.body.push({ id: 'fdraft', field: 'fdraft', module: 'markdown' } as never);
  };
  afterEach(() => {
    for (const list of [type.fields, type.layout.body] as { id?: string; name?: string }[][]) {
      const at = list.findIndex((f) => (f.name ?? f.id) === 'fdraft');
      if (at >= 0) list.splice(at, 1);
    }
  });

  it('is not said to have no evidence', () => {
    withDraft();
    const html = render(only({ fdraft: 'DRAFT-WORDS' }));
    const delivery = html.slice(html.indexOf('iv2-delivery'), html.indexOf('iv2-decision'));
    expect(delivery).toContain('DRAFT-WORDS');
    expect(delivery).not.toContain('No evidence yet');
  });

  it('still says there is none when nothing at all was delivered', () => {
    withDraft();
    expect(render(only({}))).toContain('No evidence yet');
  });
});

describe('a question that waits for you', () => {
  const asked = (): ItemView =>
    ({
      ...item(3),
      state: 'simpl',
      turn: 'human',
      asks: { question: 1, by: 'kiln', text: 'Which total?', at: ago(5), options: [] },
    }) as unknown as ItemView;

  it('draws on your lane, without the list of what the agent still has to hand in', () => {
    const html = render(asked());
    expect(html).toContain('data-lane="you"');
    expect(html).not.toContain('bi-hand');
  });

  it('keeps the agent’s list, said to be the agent’s, while it is at work', () => {
    const html = render({ ...item(3), state: 'simpl', turn: 'agent' } as unknown as ItemView);
    expect(html).toContain('data-lane="ag"');
    expect(html).toContain('What the agent has to hand in');
  });

  it('follows the same rule on the phone', () => {
    expect(render(asked(), true)).not.toContain('bi-hand');
    expect(
      render({ ...item(3), state: 'simpl', turn: 'agent' } as unknown as ItemView, true),
    ).toContain('What the agent has to hand in');
  });
});

describe('the send-backs under the route', () => {
  const dips = (html: string) => /data-dips="([^"]*)"/.exec(html)?.[1] ?? '';

  it('says how many times it went back, never a round that reads as the one under review', () => {
    const third = dips(render(item(8)));
    expect(third).toContain('sent back 2 times');
    expect(third).not.toMatch(/round \d/);
    expect(dips(render(item(6)))).toBe('sent back today');
  });
});

describe('a round that brought no file', () => {
  it('says so and leaves the earlier files one click away', () => {
    const quiet = { ...item(8), evidence: item(6).evidence } as ItemView;
    const html = render(quiet);
    expect(html).toContain('This round brought no files');
    expect(html).toContain('none this round · 4 in all');
    expect(html).toContain('Earlier rounds and other files · 4 not in this round');
  });
});

describe('the first review', () => {
  it('has no marks, no fold and no change in how it reads', () => {
    const html = render(item(4));
    expect(html).not.toContain('ev-mk');
    expect(html).not.toContain('ev-earlier');
    expect(html).not.toContain('new in round');
    expect(html).toContain(SAID1);
  });
});

// At full width «Rondas y notas» said the rounds three times: the board's cards, then the Rounds
// module's path between the lanes with a box for the newest, then «Earlier» again.
describe('a board whose layout places Rounds too', () => {
  const placed = {
    ...type,
    layout: { ...type.layout, body: [{ module: 'rounds' }] },
  } as unknown as TypeView;
  const both = { ...tareas, types: [placed] } as CollectionView;
  const page = (upTo: number) =>
    renderToStaticMarkup(
      <AppTestProvider
        value={{ ...app(false), collections: [both], collectionOf: () => both } as unknown as App}
      >
        <ItemSheet
          item={item(upTo)}
          full={false}
          nav={{ prev: false, next: false }}
          onNav={() => undefined}
          onFull={() => undefined}
          onClose={() => undefined}
        />
      </AppTestProvider>,
    );

  it('says each round once: the cards, with no second path or list of the same rounds', () => {
    const html = page(8);
    expect(html).toContain('bi-rounds');
    // The module draws no path, no box of the newest round and no earlier list: only the
    // comparison of files, which the cards do not have.
    for (const again of ['rd-head', 'rd-rail', 'rd-current', 'rd-earlier'])
      expect(html).not.toContain(again);
    expect(html).toContain('cr-pins');
    // The notes of the rounds before are still read.
    for (const words of [ASK1, SAID1, SAID2]) expect(html).toContain(words);
  });
});

describe('a closed item on the phone', () => {
  it('does not say «new in round 3» and does not say it is your turn', () => {
    const done = { ...item(8, 'none'), state: 'done' } as ItemView;
    const html = render(done, true);
    expect(html).not.toContain('new in round');
    expect(html).not.toContain('Your turn');
  });
});

describe('the phone’s back link', () => {
  it('says «Your turn» for the items Te toca lists, a stuck one among them', () => {
    const stuck = {
      ...item(8),
      state: 'simpl',
      turn: 'agent',
      expiredLease: { holder: 'kiln', expiresAt: ago(30) },
    } as unknown as ItemView;
    expect(render(stuck, true)).toContain('Your turn</button>');
    const waiting = { ...stuck, expiredLease: undefined } as unknown as ItemView;
    expect(render(waiting, true)).not.toContain('Your turn</button>');
  });
});

// The line of the rounds: the one in front, the comparison with the one before it, and the menu of
// the earlier ones.
const line = () => document.querySelector('.rbar');
const lineButton = (name: string) =>
  [...(line()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) =>
    // By its name: the phone's menu button shows a short word.
    (b.getAttribute('aria-label') ?? b.textContent)?.startsWith(name),
  );
const inFront = () => line()?.querySelector('.rbar-now')?.textContent ?? '';
const listed = (phone: boolean) => [
  ...document.querySelectorAll<HTMLButtonElement>(
    phone ? '.rbar-sheet [data-round]' : '.rbar-menu [role=menuitemradio]',
  ),
];
const openEarlier = async () => {
  act(() => lineButton('Earlier rounds')?.click());
  await settle();
};
const pickEarlier = async (n: number, phone = false) => {
  await openEarlier();
  const row = listed(phone).find((b) => b.textContent?.startsWith(`Round ${n}`));
  expect(row).toBeDefined();
  act(() => row?.click());
  await settle();
};

describe.each([
  ['the desk', false],
  ['the phone', true],
] as const)('the line of the rounds, on %s', (_, phone) => {
  const sheet = (shown: ItemView) => (
    <AppTestProvider value={app(phone)}>
      <ItemSheet
        item={shown}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>
  );
  const page = () => document.body.textContent ?? '';

  it('names the round in front, and lists the earlier ones newest first with how each ended', async () => {
    stubServer();
    const m = mount(sheet(item(8)));
    await settle();
    expect(inFront()).toBe('Round 3 · current');
    expect(line()?.querySelectorAll('button')).toHaveLength(2);
    expect(lineButton('Earlier rounds')?.getAttribute('aria-expanded')).toBe('false');
    await openEarlier();
    expect(lineButton('Earlier rounds')?.getAttribute('aria-expanded')).toBe('true');
    const rows = listed(phone).map((b) => b.textContent ?? '');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/^Round 2.*sent back.*ago/);
    expect(rows[1]).toMatch(/^Round 1.*sent back.*ago/);
    m.unmount();
  });

  it('shows an earlier round, compares a round with the one before it, and goes back', async () => {
    stubServer();
    const m = mount(sheet(item(8)));
    await settle();
    await pickEarlier(2, phone);
    expect(inFront()).toBe('Round 2 · sent back');
    expect(page()).toContain(SAID2);
    expect(page()).not.toContain(SAID3);
    expect(page()).toContain('shot-second.png');
    expect(page()).not.toContain('shot-third.png');
    act(() => lineButton('Compare with 1')?.click());
    expect(lineButton('Comparing 1 → 2')?.getAttribute('aria-pressed')).toBe('true');
    act(() => lineButton('Comparing 1 → 2')?.click());
    expect(lineButton('Compare with 1')?.getAttribute('aria-pressed')).toBe('false');
    await pickEarlier(1, phone);
    // The first round has none before it.
    expect(lineButton('Compar')).toBeUndefined();
    m.unmount();
  });

  it('stays the same line, with the focus where it was, through a comparison', async () => {
    stubServer();
    const m = mount(sheet(item(8)));
    await settle();
    const stood = line();
    const said = line()?.querySelector('.rbar-now');
    const press = async (name: string) => {
      const button = lineButton(name);
      button?.focus();
      act(() => button?.click());
      await settle();
      expect(line()).toBe(stood);
      expect(line()?.querySelector('.rbar-now')).toBe(said);
      expect(document.activeElement).toBe(button);
    };
    await press('Compare with 2');
    await press('Comparing 2 → 3');
    await press('Compare with 2');
    // An earlier round picked while comparing: the line that says it is still the one there.
    await pickEarlier(2, phone);
    expect(line()).toBe(stood);
    expect(said?.textContent).toBe('Round 2 · sent back');
    await press('Compare with 1');
    m.unmount();
  });

  it('is not there with one round', async () => {
    stubServer();
    const m = mount(sheet(item(4)));
    await settle();
    expect(line()).toBeNull();
    m.unmount();
  });
});

const base = item;

// A move is made on the hand-in of the newest round: with an older one in front there is none to
// press, on the desk or the phone.
describe.each([
  ['the desk', false],
  ['the phone', true],
] as const)('an earlier round in front decides nothing, on %s', (_, phone) => {
  // The same item with the two moves of its review.
  const item = (upTo: number): ItemView => ({
    ...base(upTo),
    transitions: [
      { to: 'done', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
      { to: 'simpl', by: 'human', reasonRequired: true, turn: 'agent' },
    ] as unknown as ItemView['transitions'],
  });
  const sheet = (shown: ItemView) => (
    <AppTestProvider value={app(phone)}>
      <ItemSheet
        item={shown}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>
  );
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];
  const back = () => buttons().filter((b) => b.textContent === 'Back to the current one');
  const moves = () => document.querySelectorAll('[data-move]').length;
  const page = () => document.body.textContent ?? '';

  it('says which round is in front and offers the way to the one to decide', async () => {
    stubServer();
    const m = mount(sheet(item(8)));
    await settle();
    expect(moves()).toBeGreaterThan(0);
    await pickEarlier(2, phone);
    expect(moves()).toBe(0);
    expect(page()).toContain('You are looking at round 2');
    // The send-back note stands once, at the top of the page or in the round, never both.
    expect(times(page(), ASK2)).toBe(1);
    // One way back, not two.
    expect(back()).toHaveLength(1);
    act(() => back()[0]?.click());
    expect(moves()).toBeGreaterThan(0);
    expect(page()).not.toContain('You are looking at round');
    m.unmount();
  });

  it.skipIf(phone)('opens a reader that approves nothing from a past round', async () => {
    stubServer();
    const m = mount(sheet(item(8)));
    await settle();
    await pickEarlier(2);
    const before = buttons().length;
    act(() => document.querySelector<HTMLButtonElement>('.iv2-delivery .iv2-review')?.click());
    await settle();
    // The reader is open, and nothing in the page or in it approves.
    expect(buttons().length).toBeGreaterThan(before);
    expect(buttons().some((b) => b.textContent?.startsWith('Approve'))).toBe(false);
    m.unmount();
  });

  it('keeps the moves on Compare, says their round, and keeps what bears on them', async () => {
    stubServer();
    const m = mount(sheet(item(8)));
    await settle();
    act(() => lineButton('Compare with 2')?.click());
    expect(lineButton('Comparing 2 → 3')).toBeDefined();
    expect(moves()).toBeGreaterThan(0);
    expect(page()).toContain('These buttons act on round 3');
    // The part the step requires and nobody attached is said here as on the newest round.
    expect(page()).toContain('Cambios de código');
    m.unmount();
  });

  it('decides nothing on a comparison of two earlier rounds', async () => {
    stubServer();
    const m = mount(sheet(item(8)));
    await settle();
    await pickEarlier(2, phone);
    act(() => lineButton('Compare with 1')?.click());
    expect(moves()).toBe(0);
    expect(page()).toContain('You are looking at round 2');
    expect(page()).not.toContain('These buttons act on round');
    m.unmount();
  });

  it('keeps a way back where the turn is not the person’s', async () => {
    stubServer();
    const m = mount(sheet({ ...item(8), turn: 'agent', state: 'simpl' } as ItemView));
    await settle();
    await pickEarlier(1, phone);
    expect(back()).toHaveLength(1);
    act(() => back()[0]?.click());
    expect(inFront()).toContain('Round 3');
    m.unmount();
  });

  it('goes to the newest round when another is handed in, or it is sent back elsewhere', async () => {
    stubServer();
    const m = mount(sheet(item(6)));
    await settle();
    await pickEarlier(1, phone);
    expect(moves()).toBe(0);
    act(() => m.render(sheet(item(8))));
    await settle();
    expect(page()).not.toContain('You are looking at round');
    expect(moves()).toBeGreaterThan(0);
    await pickEarlier(1, phone);
    act(() => m.render(sheet({ ...item(8), turn: 'agent', state: 'simpl' } as ItemView)));
    await settle();
    expect(page()).not.toContain('You are looking at round');
    m.unmount();
  });
});
