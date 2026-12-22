// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, stubServer } from '../../test-dom.tsx';
import type { CollectionView, Evidence, ItemEvent, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';

// What moves on an open item page: only what the data brings while it is open, nothing the person
// typed themselves, nothing left behind when it is interrupted.

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;

const justNow = () => new Date().toISOString();
const agent = { kind: 'agent', name: 'Scout' } as const;
const person = { kind: 'human', name: 'Fede' } as const;

let seq = 0;
const event = (
  type: string,
  data: Record<string, unknown>,
  actor: ItemEvent['actor'] = agent,
  at = justNow(),
): ItemEvent => ({ id: ++seq, type, actor, at, data });

const file = (id: number): Evidence =>
  ({
    id,
    itemId: 'ERR-214',
    role: 'single',
    module: null,
    kind: 'file',
    filename: `nota-${id}.txt`,
    contentType: 'text/plain',
    size: 10,
    sha256: `s${id}`,
    caption: null,
    createdAt: justNow(),
    actor: agent,
    channel: 'cli',
  }) as Evidence;

const base: ItemView = {
  id: 'ERR-214',
  collection: 'Errores',
  type: bug.name,
  title: 'Los lobos no cruzan el puente',
  fields: { description: 'Se quedan en la orilla.', steps: 'Ir al puente.' },
  presetVersion: 3,
  state: 'fixing',
  turn: 'human',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  createdBy: { kind: 'agent', name: 'Scout' },
  lease: null,
  events: [],
  transitions: [],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
};

const asking: ItemView = {
  ...base,
  asks: {
    question: 1,
    by: 'Scout',
    text: '¿Arreglo también el río?',
    at: justNow(),
    options: ['Sí', 'No'],
  },
};

const answered = (from: ItemView, question: number): ItemView => {
  const { asks: _asks, ...rest } = from;
  return {
    ...rest,
    turn: 'agent',
    events: [...from.events, event('question_answered', { question, text: 'Sí' }, person)],
  };
};

type Played = { el: Element; delay: number; cancelled: boolean; finish: () => void };
let played: Played[] = [];
let page: Mounted | undefined;
let show: (item: ItemView, offline?: boolean) => void;

beforeEach(() => {
  seq = 0;
  played = [];
  setLanguage('es');
  stubServer();
  window.localStorage.clear();
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, _, options) {
    let finish = () => {};
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const one: Played = {
      el: this,
      delay: Number((options as KeyframeAnimationOptions)?.delay ?? 0),
      cancelled: false,
      finish: () => finish(),
    };
    played.push(one);
    return {
      cancel: () => {
        one.cancelled = true;
      },
      finished,
    } as unknown as Animation;
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  setLanguage('en');
});

const app = (offline: boolean): App =>
  testApp({
    collections: [errores],
    sync: { offline, syncedAt: null },
    answer: async () => undefined,
  });

// The open page, fed as the server would feed it: `show` is the next read of the item.
function Page({ first }: { first: ItemView }) {
  const [[item, offline], set] = useState<[ItemView, boolean]>([first, false]);
  show = (next, away = false) => act(() => set([next, away]));
  return (
    <AppTestProvider value={app(offline)}>
      <ItemSheet
        item={item}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>
  );
}

function open(first: ItemView): HTMLElement {
  page = mount(<Page first={first} />);
  return page.root;
}

const sweep = (root: HTMLElement) => root.querySelector('.o-sweep');
const of = (el: Element | null) => played.filter((p) => el && p.el === el);
const field = (root: HTMLElement, name: string) => root.querySelector(`[data-key="f:${name}"]`);
const fileRow = (root: HTMLElement, id: number) => root.querySelector(`[data-ev-ids="${id}"]`);

const filled = (from: ItemView, actor: ItemEvent['actor'] = agent, at = justNow()): ItemView => ({
  ...from,
  fields: { ...from.fields, steps: 'Ir al puente de noche.' },
  events: [
    ...from.events,
    event('updated', { changes: { steps: { from: 'Ir al puente.', to: 'De noche.' } } }, actor, at),
  ],
});

const attached = (from: ItemView, id: number): ItemView => ({
  ...from,
  evidence: [...from.evidence, file(id)],
  events: [...from.events, event('evidence_added', { evidenceId: id })],
});

describe('what an agent adds while the page is open', () => {
  it('moves nothing on the first look, however new its events are', () => {
    const root = open(attached(filled(base), 7));

    expect(sweep(root)).toBeNull();
    expect(of(field(root, 'steps'))).toEqual([]);
    expect(of(fileRow(root, 7))).toEqual([]);
  });

  it('resolves one block where it stands, with no line', () => {
    const root = open(base);

    show(filled(base));

    expect(of(field(root, 'steps')).map((p) => p.delay)).toEqual([80]);
    expect(sweep(root)).toBeNull();
  });

  it('sweeps several at once, and the next arrival leaves the first ones shown', () => {
    const root = open(base);

    const two = attached(filled(base), 7);
    show(two);

    expect(sweep(root)).not.toBeNull();
    const first = [...of(field(root, 'steps')), ...of(fileRow(root, 7))];
    expect(first).toHaveLength(2);

    show(attached(two, 8));

    expect(first.every((p) => p.cancelled)).toBe(true);
    expect(sweep(root)).toBeNull();
    expect(of(fileRow(root, 8))).toHaveLength(1);
  });

  it('only fades with motion reduced', () => {
    window.localStorage.setItem('otea.motion', 'reduced');
    const root = open(base);

    show(attached(filled(base), 7));

    expect(sweep(root)).toBeNull();
    expect([...of(field(root, 'steps')), ...of(fileRow(root, 7))].map((p) => p.delay)).toEqual([
      0, 0,
    ]);
  });

  it('moves nothing for what the person typed, old news, or a computer back in reach', () => {
    const root = open(base);

    const mine = filled(base, person);
    show(mine);
    expect(of(field(root, 'steps'))).toEqual([]);

    const old = filled(mine, agent, new Date(Date.now() - 600_000).toISOString());
    show(old);
    expect(of(field(root, 'steps'))).toEqual([]);

    show(old, true);
    show(filled(old));
    expect(of(field(root, 'steps'))).toEqual([]);
  });
});

describe('a new point in History', () => {
  const history = (root: HTMLElement) =>
    root.querySelector<HTMLDetailsElement>('details.iv2-fold[data-key="history"]');
  const created = (): ItemView => ({ ...base, events: [event('created', {})] });

  it('grows the lane to it while History is open', () => {
    const was = created();
    const root = open(was);
    const fold = history(root);
    if (fold) fold.open = true;

    show({ ...was, events: [...was.events, event('claimed', {})] });

    const grown = root.querySelector('.tl .o-grow');
    expect(of(grown)).toHaveLength(1);
    const point = root.querySelector('.tl li[data-ev="2"] .dt');
    expect(of(point)[0]?.delay).toBeGreaterThan(0);
    expect(of(root.querySelector('.tl li[data-ev="1"] .dt'))).toEqual([]);
  });

  it('draws nothing while History is folded', () => {
    const was = created();
    const root = open(was);

    show({ ...was, events: [...was.events, event('claimed', {})] });

    expect(root.querySelector('.o-grow')).toBeNull();
  });
});

describe('a decision answered', () => {
  const copy = (root: HTMLElement) => root.querySelectorAll('.o-gather');

  it('stays put until the data says it was answered, then gathers', async () => {
    const root = open(asking);
    await press(buttonNamed(root, 'Sí'));
    expect(copy(root)).toHaveLength(0);

    show(answered(asking, 1));

    expect(copy(root)).toHaveLength(1);
    // The copy is not a second question: it takes no focus, and the page does not find it.
    expect(copy(root)[0]?.hasAttribute('inert')).toBe(true);
    expect(root.querySelector('[data-key="qa"]')).toBeNull();
  });

  it('ends the first one when a second answer comes', async () => {
    const root = open(asking);
    await press(buttonNamed(root, 'Sí'));
    const one = answered(asking, 1);
    show(one);
    const first = copy(root)[0];

    const again: ItemView = {
      ...one,
      turn: 'human',
      asks: { ...(asking.asks as NonNullable<ItemView['asks']>), question: 2 },
      events: [...one.events, event('question_asked', { question: 2 })],
    };
    show(again);
    await press(buttonNamed(root, 'No'));
    show(answered(again, 2));

    expect(copy(root)).toHaveLength(1);
    expect(first?.isConnected).toBe(false);
  });

  it('does not move for an answer given elsewhere, or with motion reduced', async () => {
    const root = open(asking);
    show(answered(asking, 1));
    expect(copy(root)).toHaveLength(0);

    window.localStorage.setItem('otea.motion', 'reduced');
    page?.unmount();
    const other = open(asking);
    await press(buttonNamed(other, 'Sí'));
    show(answered(asking, 1));
    expect(copy(other)).toHaveLength(0);
  });
});
