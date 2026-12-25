// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileBoard } from '../../../../src/core/board/compile.ts';
import { instantiate, requireTemplate } from '../../../../src/core/board/templates.ts';
import { typeViews } from '../../../../src/core/views.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';

// On the Changes board as it ships, what the person wants stands at the top of the layout, and the
// page left it out of «what was asked»: only how it is checked was there.
const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

const live = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
const type = typeViews(compileBoard('b-cam', 1, live).types)[0];
if (!type) throw new Error('no type');
const board = { name: live.name, prefix: 'CAM', types: [type] } as unknown as CollectionView;
const you = { kind: 'human', name: 'fede' } as const;
const orion = { kind: 'agent', name: 'orion' } as const;
const SAID = 'Conclusión: el texto quedó en tono neutro.';
const WANT = 'Toda la web en tono neutro.';
const CHECK = 'Abrir la web: no queda ningún «vos».';

const item = {
  id: 'CAM-6',
  collection: live.name,
  type: type.name,
  title: 'Pasar la web al tono neutro',
  fields: { want: WANT, check: CHECK, effort: 'large' },
  presetVersion: 1,
  state: 'done',
  turn: 'none',
  closes: 'done',
  createdAt: ago(400),
  updatedAt: ago(5),
  createdBy: you,
  lease: null,
  events: [
    { id: 1, type: 'created', actor: you, at: ago(400), data: { state: type.initial } },
    {
      id: 2,
      type: 'transitioned',
      actor: orion,
      at: ago(300),
      data: { from: 'clarify', to: 'doit' },
    },
    {
      id: 3,
      type: 'transitioned',
      actor: orion,
      at: ago(200),
      data: { from: 'doit', to: 'doit__review', note: SAID },
    },
    {
      id: 4,
      type: 'transitioned',
      actor: you,
      at: ago(100),
      data: { from: 'doit__review', to: 'done' },
    },
  ],
  fromMessages: [
    {
      id: 7,
      at: ago(401),
      author: 'human',
      kind: null,
      snippet: 'Me gustaría que empecemos todo de vuelta',
    },
  ],
  transitions: [],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
} as unknown as ItemView;

const app = (phone: boolean) =>
  ({
    connection: 'live',
    version: 1,
    now: NOW,
    session: { canWrite: true, canConfigure: true, canManageDevices: true },
    all: [],
    collections: [board],
    collectionOf: (n: string) => (n === live.name ? board : undefined),
    agents: [],
    feed: [],
    route: { view: 'toca', item: 'CAM-6' },
    phone,
  }) as unknown as App;

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  stubServer();
  seen.board = { id: 'b-cam', version: 1, changed: false, live };
});
afterEach(() => {
  page?.unmount();
  board.types = [type];
  setLanguage('en');
});
const open = async (phone: boolean, shown: ItemView = item) => {
  page = mount(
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
  await settle();
  return page.root;
};
const times = (text: string | null | undefined, of: string) => (text ?? '').split(of).length - 1;

describe('what was asked, on the Changes board', () => {
  it('says on the desk what the person wants, before how it is checked, and once on the page', async () => {
    const root = await open(false);
    const asked = root.querySelector('.iv2-asked')?.textContent ?? '';

    expect(asked).toContain(WANT);
    expect(asked.indexOf(WANT)).toBeLessThan(asked.indexOf(CHECK));
    expect(times(root.textContent, WANT)).toBe(1);
  });

  it('says it on the phone: its first words on the closed fold, the whole of it once open', async () => {
    const root = await open(true);
    const fold = () => root.querySelector('.p-fold-sec');
    const button = fold()?.querySelector<HTMLElement>('.p-more');
    expect(button?.textContent).toContain(WANT);
    expect(fold()?.textContent).not.toContain(CHECK);

    act(() => button?.click());

    expect(button?.textContent).not.toContain(WANT);
    expect(times(fold()?.textContent, WANT)).toBe(1);
    expect(fold()?.textContent).toContain(CHECK);
  });
});

// The same person looked at one done item on both and found each lacked what the other had.
describe('a done item, the same on the desk and the phone', () => {
  it('leads what was delivered with what the agent said, on the desk too', async () => {
    const root = await open(false);
    const delivered = root.querySelector('[data-key="say"]');

    expect(delivered?.textContent).toContain(SAID);
  });

  it('says on the phone where it came from under its title, and folds the rest as the desk does', async () => {
    const root = await open(true);
    const text = root.textContent ?? '';

    expect(text.indexOf('Me gustaría que empecemos')).toBeGreaterThan(text.indexOf(item.title));
    expect(text.indexOf('Me gustaría que empecemos')).toBeLessThan(text.indexOf('Lo que se pidió'));
    const foot = text.slice(text.indexOf('Más información'));
    for (const fold of ['Datos', 'Rondas y notas', 'Historial']) expect(foot).toContain(fold);
    // The effort is a cell of the data, not a section of its own between the files and the folds.
    expect(text).not.toContain('Esfuerzo');
  });

  // A board may place no rounds: the fold opened on nothing, and only on the phone.
  it('offers no rounds where the item has none', async () => {
    const { rounds: _rounds, ...layout } = live.layout;
    const plain = { ...live, layout };
    seen.board = { id: 'b-cam', version: 1, changed: false, live: plain };
    board.types = typeViews(compileBoard('b-cam', 1, plain).types);
    const once = {
      ...item,
      events: [
        item.events[0],
        {
          id: 2,
          type: 'transitioned',
          actor: orion,
          at: ago(300),
          data: { from: 'doit', to: 'done' },
        },
      ],
    } as unknown as ItemView;

    const root = await open(true, once);

    expect(root.textContent).toContain('Historial');
    expect(root.textContent).not.toContain('Rondas y notas');
  });

  it.each([true, false])('shows the parts an item was split into (phone: %s)', async (phone) => {
    seen.board = {
      id: 'b-cam',
      version: 1,
      changed: false,
      live: { ...live, split: { board: 'same', always: false } },
    };
    const whole = {
      ...item,
      relations: [
        { kind: 'child', id: 'CAM-7', title: 'La portada', state: 'done', collection: live.name },
      ],
    } as unknown as ItemView;

    const root = await open(phone, whole);
    for (const fold of root.querySelectorAll<HTMLElement>('button[aria-expanded="false"]'))
      if (fold.textContent?.includes('CAM-7') || fold.textContent?.includes('Enlaces'))
        act(() => fold.click());

    expect(root.textContent).toContain('La portada');
  });
});
