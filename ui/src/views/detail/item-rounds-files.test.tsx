// @vitest-environment happy-dom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { step, tareasDeRepo } from '../../../../src/core/board/testing.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { READ_AT } from '../../components/evidence/reader-pick.ts';
import { ago, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { mount, settle, stubServer } from '../../test-dom.tsx';
import type { CollectionView, Evidence, ItemEvent, ItemView, TypeView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';

// B6, second round. On a board of two steps, in the second round of the second step: every file the
// open part of the page draws belongs to this round and is counted in it; the pictures of step 1 and
// the file the person attached fold away with the earlier rounds. A part the board requires, met only
// by an earlier round, says so where it stands; a file that folded still opens in the reader, and the
// agent's note is said once whatever the send-back said.
const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

// The phone's review, said by the one thing asked of it here: the file it opens on.
vi.mock('../../components/review/phone/PhoneReview.tsx', () => ({
  PhoneReview: (p: { open: boolean; files: Evidence[]; at: number }) =>
    p.open ? <i data-opened={p.files[p.at]?.filename} /> : null,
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
    { name: 'sint', turn: 'agent' },
    { name: 'sint__review', turn: 'human' },
    { name: 'done', turn: 'none', closes: 'done' },
  ],
  fields: [{ name: 'title', module: 'text', required: 'create' }],
  layout: {
    ...EMPTY,
    evidence: [
      { id: 'pshots', module: 'images', label: 'Screens' },
      { id: 'ecode', module: 'diff', label: 'Changes' },
    ],
  },
} as unknown as TypeView;
const tareas = { name: 'Tareas', prefix: 'TAR', types: [type] } as unknown as CollectionView;
const you = { kind: 'human', name: 'fede' } as const;
const kiln = { kind: 'agent', name: 'kiln' } as const;

const ev = (id: number, kind: string, actor: ItemEvent['actor'], data: object, m: number) =>
  ({ id, type: kind, actor, at: ago(m), data }) as ItemEvent;

let seq = 0;
const file = (
  name: string,
  m: number,
  o: { module: string | null; kind: 'image' | 'diff'; actor?: Evidence['actor'] },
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
    sha256: `sha-${name}`,
    caption: null,
    createdAt: ago(m),
    actor: o.actor ?? kiln,
  }) as Evidence;

const ASK = 'ASK-INT: the integration must keep the receipt as it was.';
const SAID2 = 'SAID-INT-TWO: the receipt is kept and the check passes.';

const step1Shot = file('step1-shot.png', 305, { module: 'pshots', kind: 'image' });
const int1Shot = file('int1-shot.png', 205, { module: 'pshots', kind: 'image' });
const int1Diff = file('int1.diff', 204, { module: 'ecode', kind: 'diff' });
const personRef = file('person-ref.png', 100, { module: null, kind: 'image', actor: you });
const int2Shot = file('int2-shot.png', 15, { module: 'pshots', kind: 'image' });
const evidence = [step1Shot, int1Shot, int1Diff, personRef, int2Shot];

const events = (askWords: boolean) => [
  ev(1, 'created', you, { state: 'sprop' }, 400),
  ev(2, 'transitioned', you, { from: 'sprop', to: 'simpl' }, 390),
  ev(3, 'claimed', kiln, { holder: 'kiln' }, 380),
  ev(4, 'transitioned', kiln, { from: 'simpl', to: 'simpl__review', note: 'SAID-STEP-ONE' }, 300),
  ev(5, 'transitioned', you, { from: 'simpl__review', to: 'sint' }, 250),
  ev(6, 'claimed', kiln, { holder: 'kiln' }, 240),
  ev(7, 'transitioned', kiln, { from: 'sint', to: 'sint__review', note: 'SAID-INT-ONE' }, 200),
  ev(
    8,
    'transitioned',
    you,
    { from: 'sint__review', to: 'sint', ...(askWords ? { reason: ASK } : {}) },
    150,
  ),
  ev(9, 'transitioned', kiln, { from: 'sint', to: 'sint__review', note: SAID2, reason: SAID2 }, 10),
];

const item = (o: { askWords?: boolean; files?: Evidence[] } = {}): ItemView =>
  ({
    id: 'TAR-9',
    collection: 'Tareas',
    type: 'Tarea de repo',
    title: 'Integrate the discount',
    fields: {},
    presetVersion: 1,
    state: 'sint__review',
    turn: 'human',
    createdAt: ago(400),
    updatedAt: ago(5),
    createdBy: you,
    lease: null,
    events: events(o.askWords ?? true),
    transitions: [],
    relayable: [],
    missing: [],
    evidence: o.files ?? evidence,
    relations: [],
  }) as unknown as ItemView;

const app = {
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
  phone: false,
} as unknown as App;

const sheet = (shown: ItemView, on: App = app) => (
  <AppTestProvider value={on}>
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
const render = (shown: ItemView) => renderToStaticMarkup(sheet(shown));
const times = (html: string, text: string) => html.split(text).length - 1;

beforeEach(() => {
  const live = tareasDeRepo();
  const [prop, impl] = live.steps;
  if (!prop || !impl) throw new Error('fixture');
  // The second step asks for the diff (not new each round), as a board's step does.
  live.steps = [
    prop,
    impl,
    step('sint', 'Integrar', {
      reviewer: 'you',
      hand: [{ ref: 'ecode', req: 'always', fresh: false }],
    }),
  ];
  seen.board = { id: 'b-tareas', version: 1, changed: false, live };
});
afterEach(() => setLanguage('en'));

describe('the second round of the second step', () => {
  it('draws in the open only this round’s files, and counts them with the ones that fold', () => {
    const html = render(item());
    const fold = html.indexOf('ev-earlier');
    expect(fold).toBeGreaterThan(-1);
    // Step 1's picture stands in the fold, never beside this round's.
    for (const other of ['step1-shot.png', 'int1-shot.png'])
      expect(html.slice(0, fold)).not.toContain(other);
    for (const other of ['step1-shot.png', 'int1-shot.png'])
      expect(html.slice(fold)).toContain(other);
    expect(html.slice(0, fold)).toContain('int2-shot.png');
    // The header, the fold and the item's files add up: one here, three elsewhere, four in all.
    expect(html).toContain('1 file this round · 4 in all');
    expect(html).toContain('3 not in this round');
  });

  it('keeps the person’s own file apart, under its name, by the button that attaches', () => {
    const html = render(item());
    const from = html.indexOf('iv2-yours');
    const yours = html.slice(from, html.indexOf('</details>', from));
    expect(yours).toContain('Your attachments · 1');
    expect(yours).toContain('person-ref.png');
    // Before anything the agent delivered, and nowhere among it.
    expect(from).toBeLessThan(html.indexOf('int2-shot.png'));
    expect(html.slice(from + yours.length)).not.toContain('person-ref.png');
  });

  it('takes off a file of the person’s only after asking, and only where the server lets it', async () => {
    const sent = stubServer();
    const one = item();
    const evidence = one.evidence.map((e) =>
      e.filename === 'person-ref.png' ? { ...e, removable: true as const } : e,
    );
    const m = mount(sheet({ ...one, evidence }));
    await settle();
    const removes = document.querySelectorAll<HTMLElement>('.file-remove');
    expect(removes).toHaveLength(1);
    const gone = () => sent.filter(({ url }) => url.endsWith('/remove'));
    act(() => removes[0]?.click());
    await settle();
    expect(gone()).toEqual([]);
    const yes = document.querySelector<HTMLElement>('.dialog .dbtns button:last-child');
    await act(async () => yes?.click());
    await settle();
    const mine = evidence.find((e) => e.removable);
    expect(gone().map(({ url }) => url.split('/evidence/')[1])).toEqual([`${mine?.id}/remove`]);
    m.unmount();
  });

  it('opens when a file is attached with the page open, and not before', async () => {
    stubServer();
    const one = item();
    const m = mount(sheet(one));
    await settle();
    const fold = () => document.querySelector<HTMLDetailsElement>('.iv2-yours');
    expect(fold()?.open).toBe(false);
    const mine = one.evidence.find(({ filename }) => filename === 'person-ref.png');
    if (!mine) throw new Error('no file of the person');
    const added = { ...mine, id: 900, sha256: 'x900', filename: 'second.png' };
    act(() => m.render(sheet({ ...one, evidence: [...one.evidence, added] })));
    await settle();
    expect(fold()?.open).toBe(true);
    expect(fold()?.textContent).toContain('second.png');
    m.unmount();
  });
});

describe('a part the board requires, met only by an earlier round', () => {
  it('says this round brought none and where the last one is, instead of vanishing', () => {
    const html = render(item());
    expect(html).toContain('This round brought none; the last is from round 1');
    // Not as an empty, required well: the part is met.
    expect(html).not.toContain('class="ev-empty well"');
  });
});

describe('the agent’s note', () => {
  it('is said once when the send-back had no words', () => {
    const html = render(item({ askWords: false }));
    expect(times(html, SAID2)).toBe(1);
  });

  it('is said once when the send-back had words too', () => {
    const html = render(item());
    expect(times(html, SAID2)).toBe(1);
    expect(times(html, ASK)).toBe(1);
  });
});

describe('a file that folded', () => {
  it('opens in the reader when something names it, never another one', async () => {
    stubServer();
    const m = mount(sheet(item()));
    await settle();
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(READ_AT, { detail: { evidence: step1Shot.id, pick: undefined } }),
      );
    });
    await settle();
    const current = document.body.querySelector('.rv-row[aria-current="true"] b');
    expect(current?.textContent).toBe('step1-shot.png');
    m.unmount();
  });

  it('stays closed when its last file was taken off and another one comes', async () => {
    stubServer();
    const m = mount(sheet(item({ files: [personRef] })));
    await settle();
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(READ_AT, { detail: { evidence: personRef.id, pick: undefined } }),
      );
    });
    await settle();
    expect(document.querySelector('.rd-dialog')).not.toBeNull();

    await act(async () => m.render(sheet(item({ files: [] }))));
    await settle();
    await act(async () => m.render(sheet(item({ files: [int2Shot] }))));
    await settle();

    expect(document.querySelector('.rd-dialog')).toBeNull();
    m.unmount();
  });

  it('opens on the phone at this round’s first file, as on the desk', async () => {
    stubServer();
    // The order the files were attached in is not the review's, which starts at the pictures.
    const diff = file('int2.diff', 16, { module: 'ecode', kind: 'diff' });
    const files = [...evidence.filter((e) => e !== int2Shot), diff, int2Shot];
    const desk = mount(sheet(item({ files })));
    await settle();
    await act(async () => document.querySelector<HTMLElement>('.iv2-review')?.click());
    await settle();
    const first = document.querySelector('.rv-row[aria-current="true"] b')?.textContent;
    desk.unmount();

    const m = mount(sheet(item({ files }), { ...app, phone: true }));
    await settle();
    await act(async () => document.querySelector<HTMLElement>('.p-review')?.click());
    await settle();

    expect(document.querySelector('[data-opened]')?.getAttribute('data-opened')).toBe(first);
    expect(first).toBe('int2-shot.png');
    m.unmount();
  });
});
