// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DiagramChange, DiagramDoc } from '../../../src/core/diagram.ts';
import type { Proposal } from '../../../src/core/note-place.ts';
import { type App, AppTestProvider } from '../app/context.tsx';
import { type ReviewApi, ReviewContext } from '../components/review/context.tsx';
import type { ReviewItem } from '../components/review/model.ts';
import { anchorWord, placeFrom, type ReviewNote } from '../components/review/notes.ts';
import { DiagramView } from '../components/review/views/DiagramView.tsx';
import { type Mounted, mount, press, settle, typeInto } from '../test-dom.tsx';
import type { Evidence } from '../types.ts';
import { arrange, BOX } from './layout.ts';
import type { Looks } from './looks.ts';
import { routeAll } from './route.ts';
import Still from './Still.tsx';
import { heardStyle } from './style-pref.ts';

vi.mock('./route.ts', async (original) => {
  const real = await original<typeof import('./route.ts')>();
  return { ...real, routeAll: vi.fn(real.routeAll) };
});

vi.mock('./layout.ts', async (original) => {
  const real = await original<typeof import('./layout.ts')>();
  return { ...real, arrange: vi.fn(real.arrange) };
});

// The canvas inside the review: what it shows as changed is the server's comparison, what the person
// does on it goes the review's way, and every box and arrow can be reached without a pointer.

// The view fetches its canvas when first drawn: here before the tests, whose waits count turns of
// the event loop and would otherwise also count how long this machine takes to load it.
beforeAll(() => import('../components/review/views/DiagramLive.tsx'));

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  localStorage.clear();
});

const doc: DiagramDoc = {
  format: 1,
  zones: [{ id: 'back', label: 'Backend' }],
  nodes: [
    { id: 'api', label: 'API', kind: 'service', zone: 'back' },
    { id: 'db', label: 'Postgres', kind: 'store', zone: 'back' },
  ],
  edges: [{ id: 'e1', from: 'api', to: 'db', label: 'writes' }],
};

// A file never changes under its address, so each test has files of its own.
let ids = 100;
function itemOf(): ReviewItem {
  ids += 2;
  const file = (id: number) =>
    ({
      id,
      itemId: 'APP-1',
      filename: 'orders.diagram.json',
      kind: 'diagram',
      contentType: 'text/plain',
      size: 1,
      sha256: `${id}`,
    }) as Evidence;
  return {
    key: 'k',
    kind: 'diagram',
    title: 'orders.diagram.json',
    after: file(ids),
    before: file(ids - 1),
    change: 'changed',
    round: 2,
    priorRound: 1,
    files: [],
  } as ReviewItem;
}

type Server = {
  changes?: DiagramChange[];
  was?: DiagramDoc;
  // Where the boxes were put before the diagram was opened.
  saved?: Record<string, { x: number; y: number }>;
  // The arrows shaped by hand before it was opened, and whether keeping the arrangement fails.
  shapes?: Record<string, unknown>;
  keep?: 'refused';
  // The arrangement cannot be read; the comparison cannot be reached, or is of a newer version.
  layout?: 'unreadable';
  diagram?: 'offline' | 'newer';
  // What was chosen for this diagram, and whether the usual style can be kept.
  looks?: Looks;
  usual?: 'refused';
  // Whether this session may set the project up: a paired device may not.
  may?: boolean;
  // The arrows the server does not keep a shape of.
  refuse?: readonly string[];
};

async function open(
  {
    layout,
    diagram,
    saved = {},
    shapes = {},
    keep,
    looks,
    usual,
    may = true,
    refuse = [],
    ...server
  }: Server,
  api: Partial<ReviewApi> = {},
  file: DiagramDoc = doc,
  // As a card among others, the phone's.
  compact = false,
) {
  const item = itemOf();
  const placed: Record<string, unknown>[] = [];
  const shaped: Record<string, unknown>[] = [];
  const dressed: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/diagram-looks')) {
      if (init?.method === 'POST') dressed.push(JSON.parse(String(init.body)));
      return Response.json({ looks: looks ?? { boxes: {}, arrows: {} } });
    }
    if (url.includes('/diagram-style'))
      return usual === 'refused'
        ? new Response('no', { status: 500 })
        : Response.json({ style: null });
    if (url.includes('/diagram-layout')) {
      if (init?.method === 'POST') {
        const sent = JSON.parse(String(init.body));
        placed.push(sent.positions);
        if (sent.paths) shaped.push(sent.paths);
        if (keep === 'refused') return new Response('no', { status: 500 });
        const refused = refuse.filter((id) => sent.paths?.[id]);
        return Response.json({ positions: saved, paths: shapes, refused });
      }
      if (layout === 'unreadable') return new Response('no', { status: 500 });
      return Response.json({ positions: saved, paths: shapes });
    }
    if (url.includes('/diagram?')) {
      if (diagram === 'offline') throw new TypeError('Failed to fetch');
      return Response.json({
        file: item.after.filename,
        evidence: item.after.id + (diagram === 'newer' ? 1000 : 0),
        since: item.after.id - 1,
        ...server,
      });
    }
    return new Response(JSON.stringify(file));
  });
  const review: ReviewApi = {
    phone: false,
    pin: vi.fn(),
    notesOf: () => [],
    draft: null,
    showing: () => () => {},
    size: vi.fn(),
    renderFile: () => null,
    focus: null,
    propose: vi.fn(async () => true),
    withdraw: vi.fn(async () => true),
    change: vi.fn(async () => true),
    // The tests below read a comparison with its changes drawn; the file alone, which a review
    // opens on, has its own.
    diagramMode: { current: 'changes' },
    ...api,
  };
  const again = { draw: () => {} };
  const app = {
    session: { canWrite: true, canConfigure: may, canManageDevices: may },
  } as unknown as App;
  page = mount(
    <AppTestProvider value={app}>
      <Around review={review} item={item} again={again} compact={compact} />
    </AppTestProvider>,
  );
  const root = page.root;
  const drawnAs = compact ? '.dl-box, .rv-card-pic' : '.dl-box';
  for (let i = 0; i < 80 && !root.querySelector(drawnAs); i++) await settle();
  await settle();
  const drawAgain = async () => {
    await act(async () => again.draw());
    await settle();
  };
  return { root, review, placed, shaped, dressed, item, drawAgain };
}

// The review around draws again, as it does for each key typed in one of its boxes.
function Around({
  review,
  item,
  again,
  compact,
}: {
  review: ReviewApi;
  item: ReviewItem;
  again: { draw: () => void };
  compact: boolean;
}) {
  const [drawn, setDrawn] = useState(0);
  again.draw = () => setDrawn((n) => n + 1);
  const value = { ...review, notesOf: (i: ReviewItem) => [...review.notesOf(i)] };
  return (
    <ReviewContext.Provider value={value}>
      <DiagramView item={item} compact={compact} />
      <i hidden>{drawn}</i>
    </ReviewContext.Provider>
  );
}

const note = (id: number, evidence: number, proposal: Proposal, more: Partial<ReviewNote> = {}) =>
  ({
    id,
    item: 'k',
    evidence,
    text: '',
    pending: true,
    anchor: { t: 'proposal', proposal },
    ...more,
  }) as ReviewNote;

// The id the next file opened will have, for a note to be on it.
const nextFile = () => ids + 2;

const buttonIn = (el: ParentNode, label: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);

const card = (root: HTMLElement) => root.querySelector('.dl-card') as HTMLElement;

const box = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`.dl-box[data-id="${id}"]`) as HTMLElement;

const keydown = async (el: Element, key: string, more: KeyboardEventInit = {}) => {
  await act(async () => {
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }),
    );
  });
  await settle();
};

const select = async (root: HTMLElement, id: string) => keydown(box(root, id), 'Enter');

// The round before had a queue the agent took out, joined to the API.
const taken = {
  changes: [{ change: 'removed', what: 'box', id: 'mq', name: 'Queue' }] as DiagramChange[],
  was: {
    ...doc,
    nodes: [...doc.nodes, { id: 'mq', label: 'Queue', kind: 'queue' }],
    edges: [...doc.edges, { id: 'q', from: 'api', to: 'mq' }],
  },
};

describe('a form whose order places its boxes', () => {
  // Places kept from a round before, when the file was drawn as a flow.
  const saved = { api: { x: 900, y: 900 } };

  it.each(['sequence', 'timeline', 'compare'] as const)(
    'offers no way to move the boxes of a %s, and keeps none of its places',
    async (view) => {
      const { root, placed } = await open({ changes: [], saved }, {}, { ...doc, view });
      const before = box(root, 'api').style.transform;
      expect(before).not.toContain('900px');
      expect(buttonIn(root, 'Rearrange')).toBeUndefined();
      await select(root, 'api');
      await keydown(box(root, 'api'), 'ArrowRight');
      expect(box(root, 'api').style.transform).toBe(before);
      expect(placed).toEqual([]);
    },
  );

  it('draws it in its form on a card too, never as the flow a card draws itself', async () => {
    const { root } = await open({ changes: [] }, {}, { ...doc, view: 'sequence' }, true);
    for (let i = 0; i < 80 && !root.querySelector('.rv-card-form .dl-box'); i++) await settle();
    expect(root.querySelector('.rv-card-form [data-form="sequence"]')).not.toBeNull();
  });

  it('says what each stroke of a sequence is, and never that a reply does not wait', async () => {
    const talk: DiagramDoc = {
      ...doc,
      view: 'sequence',
      edges: [
        { id: 'e1', from: 'api', to: 'db', label: 'asks' },
        { id: 'e2', from: 'db', to: 'api', label: 'answers', style: 'async' },
      ],
    };
    const { root } = await open({ changes: [] }, {}, talk);
    const key = root.querySelector('.dl-key')?.textContent;
    expect(key).toContain('reply or notice');
    expect(key).not.toContain('wait');
  });

  it('says a dash waits for no answer only in a drawing of a program', async () => {
    const drawn = (kind?: string): DiagramDoc => ({
      ...doc,
      nodes: doc.nodes.map(({ kind: _, ...node }) => ({ ...node, ...(kind ? { kind } : {}) })),
      edges: [{ id: 'e1', from: 'api', to: 'db', label: 'look again', style: 'async' }],
    });
    expect((await open({ changes: [] }, {}, drawn())).root.querySelector('.dl-key')).toBeNull();
    page?.unmount();
    const { root } = await open({ changes: [] }, {}, drawn('service'));
    expect(root.querySelector('.dl-key')?.textContent).toContain('wait');
  });

  it('names the row of a box of a comparison on its card', async () => {
    const { root } = await open(
      { changes: [] },
      {},
      {
        ...doc,
        view: 'compare',
        nodes: doc.nodes.map((n) => ({ ...n, row: 'Cost a month' })),
      },
    );
    await select(root, 'api');
    expect(card(root).textContent).toContain('Cost a month');
  });

  it('offers it for the same file as a flow', async () => {
    const { root } = await open({ changes: [], saved }, {});
    expect(box(root, 'api').style.transform).toContain('900px');
    expect(buttonIn(root, 'Rearrange')).toBeDefined();
  });
});

describe('the file alone or with what changed', () => {
  const press = async (root: HTMLElement, words: string) => {
    const button = [...root.querySelectorAll<HTMLButtonElement>('.dl-mode button')].find((b) =>
      b.textContent?.startsWith(words),
    ) as HTMLButtonElement;
    await act(async () => button.click());
    await settle();
  };
  const removed = (root: HTMLElement) => ({
    box: box(root, 'mq'),
    line: root.querySelector('[data-mark="removed"]'),
  });

  it('opens on the file alone, with the count in sight, and shows what went when asked', async () => {
    const note = {
      id: 7,
      evidence: itemOf().after.id,
      anchor: { t: 'node', node: 'db' },
      text: 'x',
      pending: true,
      round: 2,
    } as unknown as ReturnType<ReviewApi['notesOf']>[number];
    const { root } = await open(taken, { diagramMode: {}, notesOf: () => [note] });

    expect(removed(root)).toEqual({ box: null, line: null });
    expect(root.querySelector('.dl-changed')).toBeNull();
    expect(root.querySelector('.dl-mode')?.textContent).toContain('1');
    expect(box(root, 'db').querySelector('.dl-pin')).not.toBeNull();

    await press(root, 'Changes');
    expect(box(root, 'mq')?.getAttribute('data-mark')).toBe('removed');
    expect(root.querySelector('.dl-changed')).not.toBeNull();
    expect(box(root, 'db').querySelector('.dl-pin')).not.toBeNull();

    await press(root, 'Final');
    expect(box(root, 'mq')).toBeNull();
  });

  it('keeps the person’s proposal in both', async () => {
    const asked = note(8, nextFile(), { op: 'remove', node: 'db' });
    const { root } = await open(taken, { diagramMode: {}, notesOf: () => [asked] });

    expect(box(root, 'db').getAttribute('data-mine')).toContain('removed');
    await press(root, 'Changes');
    expect(box(root, 'db').getAttribute('data-mine')).toContain('removed');
  });

  it('remembers the look chosen, for the review’s other files', async () => {
    const diagramMode: { current?: 'final' | 'changes' } = {};
    const { root } = await open(taken, { diagramMode });

    await press(root, 'Changes');

    expect(diagramMode.current).toBe('changes');
  });

  it('switches to the changes to show something that was removed', async () => {
    const focus = { anchor: { t: 'node' as const, node: 'mq' } };
    const { root } = await open(taken, { diagramMode: {}, focus });

    expect(box(root, 'mq')?.getAttribute('data-mark')).toBe('removed');
  });

  it('has no switch where nothing changed', async () => {
    const { root } = await open({ changes: [], was: doc }, { diagramMode: {} });

    expect(root.querySelector('.dl-mode')).toBeNull();
  });
});

describe('what the canvas says changed', () => {
  it('is what the server compared, never a difference of its own', async () => {
    // The round before held less than this one, and the server says nothing changed.
    const { root } = await open({
      changes: [],
      was: { ...doc, nodes: doc.nodes.slice(0, 1), edges: [] },
    });

    expect(box(root, 'db').getAttribute('data-mark')).toBeNull();
    expect(root.textContent).toContain('The structure did not change');
  });

  it('marks what the server says was added and draws what it says was taken out', async () => {
    const { root, review } = await open({
      changes: [
        { change: 'added', what: 'box', id: 'db', name: 'Postgres' },
        { change: 'removed', what: 'box', id: 'mq', name: 'Queue' },
      ],
      was: { ...doc, nodes: [...doc.nodes, { id: 'mq', label: 'Queue', kind: 'queue' }] },
    });

    expect(box(root, 'db').getAttribute('data-mark')).toBe('added');
    expect(box(root, 'mq').getAttribute('data-mark')).toBe('removed');
    expect(review.size).toHaveBeenLastCalledWith(expect.anything(), '2 changes');
  });

  it('counts boxes and arrows alike, the same on the rail, the list and the pill', async () => {
    const changes: DiagramChange[] = [
      { change: 'added', what: 'box', id: 'db', name: 'Postgres' },
      { change: 'added', what: 'connection', id: 'e1', name: 'API -> Postgres' },
      {
        change: 'changed',
        what: 'box',
        id: 'api',
        fields: [{ field: 'label', before: 'Gateway' }],
      },
    ];
    const desk = await open({ changes, was: doc });
    expect(desk.review.size).toHaveBeenLastCalledWith(expect.anything(), '3 changes');
    expect(desk.root.querySelectorAll('.dl-changed li')).toHaveLength(3);
    page?.unmount();

    const phone = await open({ changes, was: doc }, { phone: true });
    expect(phone.root.querySelector('.dl-panel-pill')?.textContent).toBe('3 changes');
  });
});

describe('a box moved in the file alone', () => {
  it('moves no other box in the changes', async () => {
    // The queue the agent took out stood between the two, so they stand farther apart there.
    const { root } = await open(
      {
        changes: [{ change: 'removed', what: 'box', id: 'mq', name: 'Queue' }],
        was: {
          ...doc,
          nodes: [...doc.nodes, { id: 'mq', label: 'Queue', zone: 'back' }],
          edges: [
            { id: 'a', from: 'mq', to: 'api' },
            { id: 'b', from: 'api', to: 'db' },
          ],
        },
      },
      { diagramMode: {} },
    );
    const at = () => box(root, 'db').style.transform;
    const show = async (words: string) => {
      const found = [...root.querySelectorAll<HTMLButtonElement>('.dl-mode button')].find((b) =>
        b.textContent?.startsWith(words),
      );
      await press(found);
    };
    const final = at();
    await show('Changes');
    const changes = at();
    expect(changes).not.toBe(final);
    await show('Final');

    await select(root, 'api');
    await keydown(box(root, 'api'), 'ArrowRight');
    await show('Changes');
    expect(at()).toBe(changes);
    await show('Final');
    expect(at()).toBe(final);
  });
});

describe('a box dropped into another zone', () => {
  const two: DiagramDoc = {
    format: 1,
    zones: [
      { id: 'front', label: 'Front' },
      { id: 'back', label: 'Backend' },
    ],
    nodes: [
      { id: 'web', label: 'Web', zone: 'front' },
      { id: 'api', label: 'API', zone: 'back' },
      { id: 'db', label: 'Postgres', zone: 'back' },
    ],
    edges: [
      { id: 'a', from: 'web', to: 'api' },
      { id: 'b', from: 'api', to: 'db' },
    ],
  };

  it('stays where it was let go once proposed, and the rest where it stood', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    let notes: ReviewNote[] = [];
    const { root, drawAgain, item } = await open(
      { changes: [] },
      {
        diagramMode: {},
        notesOf: () => notes,
        propose: vi.fn(async (_item: ReviewItem, _file: Evidence, proposal: Proposal) => {
          notes = [note(1, item.after.id, proposal)];
          return true;
        }),
      },
      two,
    );
    const spot = (id: string) => {
      const [x = 0, y = 0] =
        box(root, id)
          .style.transform.match(/-?[\d.]+/g)
          ?.map(Number) ?? [];
      return { x, y };
    };
    const k = Number(
      (root.querySelector('.dl-world') as HTMLElement).style.transform.match(
        /scale\(([\d.]+)\)/,
      )?.[1],
    );
    const api = spot('api');
    const db = spot('db');
    const from = spot('web');
    const pointer = async (type: string, x: number, y: number) => {
      await act(async () => {
        box(root, 'web').dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: y }),
        );
      });
      await settle();
    };
    // Onto the lower box of the zone, a little below and aside: only that one is in the way.
    const by = { x: (db.x + 30 - from.x) * k, y: (db.y + 30 - from.y) * k };
    await pointer('pointerdown', 100, 100);
    await pointer('pointermove', 100 + by.x, 100 + by.y);
    await pointer('pointerup', 100 + by.x, 100 + by.y);
    const let_go = spot('web');
    expect(Math.abs(let_go.x - db.x - 30)).toBeLessThan(3);
    expect(spot('api')).toEqual(api);
    const made_way = spot('db');
    expect(made_way).not.toEqual(db);

    await press(buttonIn(root, 'Propose the change'));
    await drawAgain();
    expect(spot('web')).toEqual(let_go);
    expect(spot('api')).toEqual(api);
    expect(spot('db')).toEqual(made_way);
  });
});

describe('green and red, a colour of the person’s own drawing', () => {
  const coloured: DiagramDoc = {
    ...doc,
    nodes: doc.nodes.map((n) => (n.id === 'db' ? { ...n, color: 'green' as const } : n)),
  };

  it('is drawn in a diagram that compares nothing', async () => {
    const { root } = await open({}, {}, coloured);
    expect(box(root, 'db').getAttribute('data-hue')).toBe('green');
  });

  it('is not drawn beside a previous version, where they mean added and removed', async () => {
    const changes: DiagramChange[] = [{ change: 'added', what: 'box', id: 'api', name: 'API' }];
    const { root } = await open({ changes }, {}, coloured);
    expect(box(root, 'db').getAttribute('data-hue')).toBeNull();
  });
  // Comparing is having a previous version beside it, whatever it marks: a colour alone, or a
  // zone's, leaves no mark at all.
  it('is not drawn where the previous version differs in nothing that is marked', async () => {
    const { root } = await open({ changes: [] }, {}, coloured);
    expect(box(root, 'db').getAttribute('data-hue')).toBeNull();
  });

  const still = async (drawn: DiagramDoc, before: DiagramDoc | undefined) => {
    page?.unmount();
    page = mount(<Still item="APP-1" file="orders.diagram.json" doc={drawn} before={before} />);
    for (let i = 0; i < 80 && !page.root.querySelector('.dl-box'); i++) await settle();
    return page.root;
  };

  it('is not drawn in the still picture either', async () => {
    expect((await still(coloured, undefined)).querySelector('[data-hue="green"]')).not.toBeNull();
    expect((await still(coloured, doc)).querySelector('[data-hue="green"]')).toBeNull();
  });

  it.each(['timeline', 'compare'] as const)('is not drawn in the bands of a %s', async (view) => {
    const banded: DiagramDoc = {
      ...doc,
      view,
      nodes: doc.nodes.map((n, i) => ({ ...n, zone: i % 2 ? 'b' : 'a' })),
      zones: [
        { id: 'a', label: 'One', color: 'red' },
        { id: 'b', label: 'Two', color: 'green' },
      ],
    };
    const change = '[data-hue="red"], [data-hue="green"]';
    expect((await still(banded, undefined)).querySelector(change)).not.toBeNull();
    expect((await still(banded, banded)).querySelector(change)).toBeNull();
    page?.unmount();
    const { root } = await open({ changes: [] }, {}, banded);
    expect(root.querySelector(change)).toBeNull();
  });
});

describe('how the drawing looks, in the person’s hands', () => {
  afterEach(() => heardStyle(undefined));

  const stylePanel = (root: HTMLElement) => root.querySelector('.dl-style') as HTMLElement;
  const radio = (root: HTMLElement, words: string) =>
    buttonIn(root.querySelector('.dl-whole') as HTMLElement, words);

  it('dresses a box, styles the drawing, takes back only what it counts, and undoes that', async () => {
    // A look kept for a box this version does not have: not counted, so not taken.
    const looks: Looks = { boxes: { gone: { color: 'plum' } }, arrows: {} };
    const { root, dressed } = await open({ changes: [], looks });
    const hue = (id: string) => box(root, id).getAttribute('data-hue');
    const own = hue('db');

    await select(root, 'api');
    await press(root.querySelector('.dl-swatches [data-hue="rose"]')?.closest('button'));
    expect(hue('api')).toBe('rose');

    await press(root.querySelector('.dl-style-open'));
    await press(radio(root, 'Plain'));
    expect(hue('api')).toBe('rose');
    expect(hue('db')).toBeNull();
    expect(stylePanel(root).textContent).toContain('1 box changed by you');

    await press(buttonIn(stylePanel(root), 'Undo just those'));
    expect(hue('api')).toBeNull();

    await keydown(box(root, 'api'), 'z', { ctrlKey: true });
    expect(hue('api')).toBe('rose');

    expect(dressed.map(({ file, ...sent }) => sent)).toEqual([
      { boxes: { api: { color: 'rose' } } },
      { style: { colour: false, kinds: true, icons: true } },
      { boxes: { api: null } },
      { boxes: { api: { color: 'rose' } } },
    ]);
    expect(own).not.toBeNull();
  });

  it('offers «In color» only where it draws something else, and names a mix', async () => {
    const mixed = { colour: true, kinds: false, icons: true };
    const { root } = await open({ changes: [], looks: { boxes: {}, arrows: {}, style: mixed } });
    await press(root.querySelector('.dl-style-open'));

    expect(radio(root, 'In color')).toBeUndefined();
    expect(stylePanel(root).querySelector('[role="radio"][aria-checked="true"]')).toBeNull();
    expect(stylePanel(root).textContent).toContain('Your own mix');

    await act(async () => heardStyle('sober'));
    expect(radio(root, 'In color')).toBeDefined();
  });

  it('draws the person’s picture in the box, on the canvas and in the still picture', async () => {
    const looks: Looks = { boxes: { api: { picture: 7 } }, arrows: {} };
    const pictureOf = (root: HTMLElement) => box(root, 'api')?.querySelector('img')?.src;
    const { root } = await open({ changes: [], looks });
    expect(pictureOf(root)).toContain('/evidence/7/');
    page?.unmount();

    page = mount(<Still item="APP-1" file="orders.diagram.json" doc={doc} before={undefined} />);
    for (let i = 0; i < 80 && !page.root.querySelector('.dl-box'); i++) await settle();
    expect(pictureOf(page.root)).toContain('/evidence/7/');
  });

  it('wears no zone colour in a timeline given «sober», as in a flow', async () => {
    const timeline: DiagramDoc = {
      ...doc,
      view: 'timeline',
      zones: [{ id: 'back', label: 'Backend', color: 'rose' }],
    };
    const sober = { colour: false, kinds: true, icons: true };
    const { root } = await open({ changes: [] }, {}, timeline);
    expect(root.querySelector('[data-hue="rose"]')).not.toBeNull();
    page?.unmount();

    const styled = await open(
      { changes: [], looks: { boxes: {}, arrows: {}, style: sober } },
      {},
      timeline,
    );
    expect(styled.root.querySelector('[data-hue="rose"]')).toBeNull();
  });
});

describe('«Rearrange»', () => {
  const button = (root: HTMLElement) =>
    [...root.querySelectorAll('.dl-zoom button')].find((b) => b.textContent === 'Rearrange');

  it('is offered for a place the person gave a box, not for one kept for a box that is gone', async () => {
    const placed = await open({ changes: [], saved: { db: { x: 900, y: 500 } } });
    expect(button(placed.root)).toBeDefined();
    page?.unmount();
    const gone = await open({ changes: [], saved: { gone: { x: 900, y: 500 } } });
    expect(button(gone.root)).toBeUndefined();
  });
});
