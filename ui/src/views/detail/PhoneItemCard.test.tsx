// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, NOW, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { CollectionView, ItemEvent, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';

// On the phone the Responsive card's files are said to be in the card only for the round that is
// the card's: the newest, while the card is current. An older round, shown from its tab, did not have
// them, and the comparison of two rounds says so only for the newest.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;
let seq = 0;
const ev = (
  type: string,
  actor: ItemEvent['actor'],
  data: Record<string, unknown>,
  m: number,
): ItemEvent => ({ id: ++seq, type, actor, at: ago(m), data });
const mender = { kind: 'agent', name: 'Mender' } as const;
const you = { kind: 'human', name: 'fede' } as const;

const summary = {
  format: 1 as const,
  version: '0.1.1',
  url: 'http://localhost:5173/',
  measuredAt: '2026-12-21T10:00:00.000Z',
  exitCode: 0 as const,
  failOn: [],
  widths: [
    { width: 390, height: 1800, shot: '390.png', truncated: false, overflow: 0, counts: {} },
  ],
  faults: [],
  omitted: 0,
  faultWidths: [],
  truncated: false,
  partial: false,
};
const item = (current: boolean): ItemView =>
  ({
    id: 'ERR-214',
    collection: 'Errores',
    type: bug.name,
    title: 'Los lobos no cruzan el puente de cuerda',
    fields: { severity: 'high', category: 'gameplay' },
    presetVersion: 3,
    state: 'verify',
    turn: 'human',
    createdAt: ago(900),
    updatedAt: ago(14),
    createdBy: { kind: 'agent', name: 'Scout' },
    lease: null,
    events: [
      ev('created', { kind: 'agent', name: 'Scout' }, { state: 'reported' }, 900),
      ev('transitioned', you, { from: 'reported', to: 'accepted' }, 800),
      ev('transitioned', mender, { from: 'accepted', to: 'fixing' }, 700),
      ev('transitioned', mender, { from: 'fixing', to: 'verify', reason: 'Lo probé.' }, 600),
      ev('transitioned', you, { from: 'verify', to: 'fixing', reason: 'Otra vez.' }, 500),
      ev('transitioned', mender, { from: 'fixing', to: 'verify', reason: 'Ya cruzan.' }, 14),
    ],
    transitions: [
      { to: 'fixed', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
      { to: 'fixing', by: 'human', reasonRequired: true, turn: 'agent' },
    ],
    relayable: [],
    missing: [],
    evidence: [],
    relations: [],
    responsive: {
      reading: { kind: 'ok', summary },
      at: ago(14),
      by: 'Mender',
      mode: null,
      current,
      olderThanRound: false,
      report: {},
      shots: [],
      page: 'https://widthlens.lartweib.com/cli/',
    },
  }) as unknown as ItemView;

const app = {
  connection: 'live',
  version: 1,
  now: NOW,
  session: { canWrite: true, canConfigure: true, canManageDevices: true },
  all: [],
  collections: [errores],
  collectionOf: (n: string) => (n === 'Errores' ? errores : undefined),
  agents: [],
  feed: [],
  route: { view: 'toca', item: 'ERR-214' },
  phone: true,
} as unknown as App;

const open = async (shown: ItemView) => {
  page = mount(
    <AppTestProvider value={app}>
      <ItemSheet
        item={shown}
        full={false}
        nav={{ prev: false, next: true }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>,
  );
  await settle();
};
const text = () => page?.root.textContent ?? '';
// The line of the rounds, and the rows of the sheet of the earlier ones.
const tab = (label: RegExp) =>
  [...document.querySelectorAll<HTMLButtonElement>('.rbar button, .rbar-sheet [data-round]')].find(
    (b) => label.test(b.textContent ?? ''),
  );
const round = async (n: number) => {
  await press(tab(/^Earlier rounds/));
  await press(tab(new RegExp(`^Round ${n}`)));
};
const CARD = 'The files of this round are in the Responsive card.';
// An earlier round is not the one under review: it is named.
const NONE = 'No files in round 1.';

describe('the phone, with the Responsive card of this round', () => {
  it('says the files are in the card for the newest round only', async () => {
    await open(item(true));
    expect(text()).toContain(CARD);
    await round(1);
    expect(text()).toContain(NONE);
    expect(text()).not.toContain(CARD);
    await press(document.querySelector<HTMLButtonElement>('[data-see]') ?? undefined);
    expect(text()).toContain(CARD);
  });

  it('says it in the comparison of two rounds, which is of the newest, and not when the card is of an earlier round', async () => {
    await open(item(true));
    await press(tab(/^Compare/));
    expect(text()).toContain(CARD);
    expect(text()).not.toContain('No files in this round.');
    page?.unmount();
    await open(item(false));
    await press(tab(/^Compare/));
    expect(text()).toContain('No files in this round.');
    expect(text()).not.toContain(CARD);
  });
});
