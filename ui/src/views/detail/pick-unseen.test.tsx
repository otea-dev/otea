// @vitest-environment happy-dom
import { act } from 'react';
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
import type { CollectionView, Evidence, ItemView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ARM_GUARD_MS } from './caution.ts';
import { ItemSheet } from './ItemSheet.tsx';

// A decision taken by picking an option approves the review: it says what was not seen, once, and
// asks before it goes, as Aprobar does.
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

const file = (id: number): Evidence => ({
  id,
  itemId: 'DEC-1',
  role: 'single',
  module: null,
  kind: 'image',
  filename: `prueba-${id}.png`,
  contentType: 'image/png',
  size: 12,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: ago(30),
  actor: { kind: 'agent', name: 'scout' },
  channel: 'cli',
});
const files = [file(1), file(2)];
const handIn = {
  item: 'DEC-1',
  round: 1,
  handoff: 'sdig:3',
  rounds: [1],
  progress: { total: 2, seen: 0, unseen: 2, same: 0, ok: 0, fix: 0 },
  items: files.map((f) => ({
    evidence: f.id,
    filename: f.filename,
    kind: f.kind,
    module: null,
    role: 'single',
    sha256: f.sha256,
    size: f.size,
    change: 'new',
    changed: true,
    how: 'none',
    delta: { bytes: 0 },
    mark: { seen: false, seenAt: null, verdict: null },
    facts: {},
  })),
};

let page: Mounted | undefined;
let sent: Sent[];
let now: number;
beforeEach(() => {
  setLanguage('es');
  vi.useFakeTimers({ toFake: ['Date'] });
  now = Date.UTC(2026, 11, 23, 12);
  vi.setSystemTime(now);
  seen.board = { id: 'b-dec', version: 1, live } as unknown as StudioBoard;
  sent = stubServer((path) => (path.endsWith('/hand-in') ? handIn : undefined));
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setLanguage('en');
});

const open = async (phone: boolean) => {
  const app: App = testApp({
    collections: [decisiones],
    phone,
    move: (id, to, reason = '', _toast, choice, on) => moveItem(id, to, reason, choice, on),
  });
  page = mount(
    <AppTestProvider value={app}>
      <ItemSheet
        item={{ ...deciding, handIn: 'sdig:3', evidence: files }}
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
};

// What a person reads of the page: nothing hidden from sight or out of reach.
const mentions = () => {
  const copy = document.body.cloneNode(true) as HTMLElement;
  for (const el of copy.querySelectorAll('.visually-hidden, [hidden], [aria-hidden="true"]'))
    el.remove();
  return copy.textContent?.match(/sin ver|sin leer|no revisaste/gi)?.length ?? 0;
};
const way = () => document.querySelector<HTMLButtonElement>('.pick-ways [data-move="done"]');

describe.each([
  { where: 'the desk', phone: false },
  { where: 'the phone', phone: true },
])('a pick with files not seen, on $where', ({ phone }) => {
  it('says so once, and asks before the pick goes', async () => {
    await open(phone);
    expect(mentions()).toBe(1);
    if (phone) await press(buttonNamed(document.body, 'Elegir una opción…'));
    await press(document.querySelector<HTMLButtonElement>('[data-option="A"]'));
    await typeInto(document.querySelector('.pick textarea'), 'Va la primera.');
    await press(way());

    expect(sent.filter((one) => one.url.endsWith('/move'))).toEqual([]);
    expect(document.querySelector('.pick [role="alert"]')?.textContent).toContain(
      'No revisaste 2 de 2',
    );

    await act(async () => {
      now += ARM_GUARD_MS + 50;
      vi.setSystemTime(now);
    });
    await press(way());
    await settle();
    expect(sent.filter((one) => one.url.endsWith('/move')).map((one) => one.body)).toEqual([
      { handoff: 'sdig:3', to: 'done', choice: { option: 'A', comment: 'Va la primera.' } },
    ]);
  });
});

describe.each([
  { where: 'the desk', phone: false },
  { where: 'the phone', phone: true },
])('a pick with a file too large to show, on $where', ({ phone }) => {
  it('says so once where the pick is made', async () => {
    const all = { total: 2, seen: 2, unseen: 0, same: 0, ok: 0, fix: 0, unshown: 1 };
    sent = stubServer((path) =>
      path.endsWith('/hand-in') ? { ...handIn, progress: all } : undefined,
    );
    await open(phone);
    if (phone) await press(buttonNamed(document.body, 'Elegir una opción…'));
    // Where the pick is made: the page on the desk, the sheet over it on the phone.
    const where = phone ? (document.querySelector('.p-pick') as HTMLElement) : document.body;
    const copy = where.cloneNode(true) as HTMLElement;
    for (const el of copy.querySelectorAll('.visually-hidden, [hidden], [aria-hidden="true"]'))
      el.remove();
    expect(copy.textContent?.match(/demasiado grande, sin mostrar/g)).toHaveLength(1);
    expect(copy.textContent).not.toContain('Todo visto');
  });
});
