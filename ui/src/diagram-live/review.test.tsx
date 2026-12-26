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
  changes: DiagramChange[];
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
      <Around review={review} item={item} again={again} />
    </AppTestProvider>,
  );
  const root = page.root;
  for (let i = 0; i < 80 && !root.querySelector('.dl-box'); i++) await settle();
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
}: {
  review: ReviewApi;
  item: ReviewItem;
  again: { draw: () => void };
}) {
  const [drawn, setDrawn] = useState(0);
  again.draw = () => setDrawn((n) => n + 1);
  const value = { ...review, notesOf: (i: ReviewItem) => [...review.notesOf(i)] };
  return (
    <ReviewContext.Provider value={value}>
      <DiagramView item={item} />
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
  it('is the only one kept: the places Otea gave the others are not the person’s', async () => {
    const changes: DiagramChange[] = [{ change: 'added', what: 'box', id: 'db', name: 'Postgres' }];
    const { root, placed } = await open(
      { changes, was: { ...doc, nodes: doc.nodes.slice(0, 1), edges: [] } },
      { diagramMode: { current: 'final' } },
    );

    await select(root, 'db');
    await keydown(box(root, 'db'), 'ArrowRight');

    expect(Object.keys(placed.at(-1) as object)).toEqual(['db']);
  });
});

describe('lines and notes on what was removed', () => {
  const was = { ...doc, nodes: [...doc.nodes, { id: 'mq', label: 'Queue' }] };
  const gone: DiagramChange = { change: 'removed', what: 'box', id: 'mq', name: 'Queue' };

  it('draws the line that left with its box though another now bears its number', async () => {
    const { root } = await open(
      {
        changes: [gone, { change: 'changed', what: 'connection', id: 'e2', fields: [] }],
        was: { ...was, edges: [...was.edges, { id: 'e2', from: 'api', to: 'mq' }] },
      },
      {},
      { ...doc, edges: [...doc.edges, { id: 'e2', from: 'db', to: 'api' }] },
    );

    expect(root.querySelector('.dl-edge[data-id="was:e2"]')).not.toBeNull();
  });

  it('says in the file alone how many notes are on what was removed, and goes to them', async () => {
    const note = {
      id: 1,
      number: 1,
      text: 'keep it',
      target: { node: 'mq' },
      anchor: { t: 'node', node: 'mq' },
      pending: false,
    } as unknown as ReviewNote;
    const { root } = await open(
      { changes: [gone], was },
      { diagramMode: { current: 'final' }, notesOf: () => [note] },
    );
    expect(root.querySelector('.dl-box[data-id="mq"]')).toBeNull();

    const chip = root.querySelector('.dl-panel-pill') as HTMLElement;
    expect(chip.textContent).toBe('1 note on what was removed');
    await press(chip);
    expect(root.querySelector('.dl-box[data-id="mq"]')).not.toBeNull();
  });
});

describe('what a change and a box say', () => {
  it('says from which group to which a box moved', async () => {
    const two = { ...doc, zones: [...(doc.zones ?? []), { id: 'data', label: 'Data' }] };
    const { root } = await open(
      {
        changes: [
          { change: 'moved', what: 'box', id: 'db', name: 'Postgres', from: 'back', to: 'data' },
        ],
        was: two,
      },
      {},
      { ...two, nodes: two.nodes.map((n) => (n.id === 'db' ? { ...n, zone: 'data' } : n)) },
    );

    expect(root.querySelector('.dl-changed li')?.textContent).toContain('from Backend to Data');
  });

  it('shows what a box holds before how it looks', async () => {
    const told = {
      ...doc,
      nodes: doc.nodes.map((n) => (n.id === 'db' ? { ...n, description: 'Keeps orders' } : n)),
    };
    const { root } = await open({ changes: [] }, {}, told);
    await select(root, 'db');

    const card_ = card(root);
    const look = card_.querySelector('.dl-card-look') as HTMLElement;
    const text = card_.querySelector('.dl-text') as HTMLElement;
    expect(text.textContent).toBe('Keeps orders');
    expect(text.compareDocumentPosition(look) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('moving a box', () => {
  it('is kept on the server and asks nothing of anyone', async () => {
    const { root, review, placed } = await open({ changes: [] });

    await select(root, 'api');
    await keydown(box(root, 'api'), 'ArrowRight');
    const first = placed.at(-1) as Record<string, { x: number; y: number }>;
    await keydown(box(root, 'api'), 'ArrowRight');
    const second = placed.at(-1) as Record<string, { x: number; y: number }>;

    expect(second.api?.x).toBe((first.api?.x as number) + 8);
    expect(second.db).toEqual(first.db);
    expect(review.propose).not.toHaveBeenCalled();
    expect(review.pin).not.toHaveBeenCalled();
  });

  it('follows a drag', async () => {
    const { root, review, placed } = await open({ changes: [] });
    const at = async (type: string, x: number) => {
      await act(async () => {
        box(root, 'db').dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: 0 }),
        );
      });
      await settle();
    };

    await at('pointerdown', 0);
    await at('pointermove', 40);
    await at('pointermove', 80);
    await at('pointerup', 80);

    const x = () => Number(/translate\((-?[\d.]+)px/.exec(box(root, 'db').style.transform)?.[1]);
    expect(placed).toHaveLength(1);
    expect((placed[0] as Record<string, { x: number }>).db?.x).toBe(x());
    expect(review.propose).not.toHaveBeenCalled();
  });
});

describe('rearranging what was put by hand', () => {
  const places = (root: HTMLElement) =>
    Object.fromEntries(
      ['api', 'db'].map((id) => {
        const found = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(box(root, id).style.transform);
        return [id, { x: Number(found?.[1]), y: Number(found?.[2]) }];
      }),
    );

  it('leaves a box where it was moved, and writes where the saved one under it went', async () => {
    const saved = { api: { x: 0, y: 0 }, db: { x: BOX.w + 1, y: 0 } };
    const { root, placed } = await open({ changes: [], saved });

    await select(root, 'db');
    await keydown(box(root, 'db'), 'ArrowLeft');

    const at = places(root) as Record<'api' | 'db', { x: number; y: number }>;
    expect(at.db.y).toBe(0);
    expect(at.db.x).toBeLessThan(BOX.w);
    expect(at.api.y).toBeGreaterThan(0);
    expect(placed).toEqual([at]);
  });

  it('drops what was saved, on screen and in what the next box moved writes', async () => {
    const computed = places((await open({ changes: [] })).root);
    page?.unmount();

    const saved = { api: { x: 900, y: 40 }, db: { x: 40, y: 700 } };
    const { root, placed } = await open({ changes: [], saved });
    expect(places(root)).toEqual(saved);

    await press(buttonIn(root, 'Rearrange'));
    expect(places(root)).toEqual(computed);

    await select(root, 'api');
    await keydown(box(root, 'api'), 'ArrowRight');

    // The box moved, where it went, and no other: where Otea put them is not the person's.
    const api = computed.api as { x: number; y: number };
    expect(placed.at(-1)).toEqual({ api: { x: api.x + 8, y: api.y } });
    await keydown(box(root, 'api'), 'z', { ctrlKey: true });
    expect(placed.at(-1)).toEqual({ api: null });
  });
});

describe('a name the computer did not take', () => {
  it('is kept in sight until put away, through the diagram closed and opened again', async () => {
    const why = 'No change proposed on APP-1: an agent is at work on it.';
    const refuse = { propose: vi.fn(async () => why) };
    const first = await open({ changes: [] }, refuse);
    await select(first.root, 'db');
    await keydown(box(first.root, 'db'), 'F2');
    const field = first.root.querySelector<HTMLInputElement>('.dl-rename') as HTMLInputElement;
    await typeInto(field, 'Orders base');
    await keydown(field, 'Enter');
    // Why, said by the canvas itself.
    expect(first.root.querySelector('.dl-said-toast')?.textContent).toBe(why);

    const kept = () => page?.root.querySelector('.dl-unsent')?.textContent ?? '';
    expect(kept()).toContain('Orders base');

    // The same file of the same item, opened again.
    page?.unmount();
    ids -= 2;
    const again = await open({ changes: [] }, refuse);
    expect(kept()).toContain('Orders base');

    await press(buttonIn(again.root.querySelector('.dl-unsent') as Element, 'Discard'));
    expect(again.root.querySelector('.dl-unsent')).toBeNull();
    page?.unmount();
    ids -= 2;
    const last = await open({ changes: [] }, refuse);
    expect(last.root.querySelector('.dl-unsent')).toBeNull();
  });
});

describe('a change the person asks for', () => {
  it('is proposed as a note of the review, and taken back the same way', async () => {
    const { root, review, placed } = await open({ changes: [] });

    await select(root, 'db');
    await keydown(box(root, 'db'), 'Delete');

    expect(review.propose).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.anything(), {
      op: 'remove',
      node: 'db',
    });
    expect(placed).toEqual([]);
  });

  it('is shown from the notes of the round, and undone by taking the note back', async () => {
    const note: ReviewNote = {
      id: 7,
      item: 'k',
      evidence: ids + 2,
      text: '',
      pending: true,
      anchor: { t: 'proposal', proposal: { op: 'remove', node: 'db', name: 'Postgres' } },
    };
    const { root, review } = await open({ changes: [] }, { notesOf: () => [note] });

    expect(box(root, 'db').getAttribute('data-mine')).toBe('removed');
    await select(root, 'db');
    await keydown(box(root, 'db'), 'Delete');

    expect(review.withdraw).toHaveBeenCalledExactlyOnceWith(7);
    expect(review.propose).not.toHaveBeenCalled();
  });

  it('is not offered on the phone', async () => {
    const { root, review } = await open({ changes: [] }, { phone: true });

    await select(root, 'db');
    await keydown(box(root, 'db'), 'Delete');

    expect(review.propose).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain('Add a box');
  });
});

describe('without a pointer', () => {
  it('keeps the focus in the canvas when what held it closes', async () => {
    const ask = {
      to: 'assistant' as const,
      words: () => '',
      keep: () => {},
      send: async () => true,
    };
    const { root } = await open({ changes: [] }, { ask });

    await select(root, 'db');
    const card = () => root.querySelector('.dl-card') as HTMLElement;
    const button = (label: string) =>
      [...card().querySelectorAll('button')].find((b) => b.textContent === label);
    await press(button('Ask about this'));
    const textarea = card().querySelector('textarea') as HTMLTextAreaElement;
    await keydown(textarea, 'Escape');
    expect(document.activeElement?.textContent).toBe('Ask about this');

    const close = card().querySelector<HTMLButtonElement>('.dl-x') as HTMLButtonElement;
    await act(async () => close.focus());
    await press(close);
    expect(document.activeElement?.closest('.dl-root')).not.toBeNull();
  });

  it('reaches every box and arrow by name', async () => {
    const { root } = await open({ changes: [] });

    for (const id of ['api', 'db']) expect(box(root, id).tabIndex).toBe(0);
    expect(box(root, 'db').getAttribute('aria-label')).toContain('Postgres');
    const arrow = root.querySelector('.dl-edge[role="button"]');
    expect(arrow?.getAttribute('tabindex')).toBe('0');
    expect(arrow?.getAttribute('aria-label')).toMatch(/API.*Postgres.*writes/);

    const list = [...root.querySelectorAll('button')].find((b) => b.textContent === 'List');
    await press(list);
    const names = [...root.querySelectorAll('.dl-panel button')].map((b) => b.textContent);
    expect(names.join('|')).toContain('API');
    expect(names.join('|')).toContain('Postgres');
    expect(names.join('|')).toMatch(/API → Postgres/);
  });
});

describe('a name being typed', () => {
  // A toast that goes, or the pointer over a box, draws the canvas again: the next key must not
  // wipe what is written.
  it.each(['a box', 'an arrow'])('stays as typed while the canvas draws again (%s)', async (of) => {
    const { root, drawAgain } = await open({ changes: [] });

    if (of === 'a box') {
      await select(root, 'db');
      await keydown(box(root, 'db'), 'F2');
    } else {
      const arrow = root.querySelector('.dl-edge[role="button"]') as Element;
      await keydown(arrow, 'Enter');
      await keydown(arrow, 'F2');
    }
    const field = root.querySelector<HTMLInputElement>('.dl-rename') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    await typeInto(field, 'Po');
    field.setSelectionRange(2, 2);

    await act(async () => {
      box(root, 'api').dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, pointerId: 1 }),
      );
    });
    await drawAgain();

    const now = root.querySelector<HTMLInputElement>('.dl-rename') as HTMLInputElement;
    expect([now.value, now.selectionStart, now.selectionEnd]).toEqual(['Po', 2, 2]);
  });
});

describe('while an agent works on the item', () => {
  const held = { atWork: true, propose: undefined, change: undefined };

  it('moves boxes and offers nothing that would be sent at once', async () => {
    const { root, review, placed } = await open({ changes: [] }, held);

    expect(root.textContent).toContain('come back when this is handed in');
    expect(buttonIn(root, 'Add a box')).toBeUndefined();
    await select(root, 'db');
    expect(buttonIn(card(root), 'Rename')).toBeUndefined();
    expect(buttonIn(card(root), 'Remove box')).toBeUndefined();
    expect(card(root).textContent).not.toContain('Connect with…');
    expect(buttonIn(card(root), 'Add a note')).toBeDefined();
    await keydown(box(root, 'db'), 'Delete');
    await keydown(box(root, 'db'), 'F2');
    expect(root.querySelector('.dl-rename')).toBeNull();
    expect(review.withdraw).not.toHaveBeenCalled();

    await keydown(box(root, 'db'), 'ArrowRight');
    expect(placed).toHaveLength(1);
  });

  it('says nothing of it when nothing is held back', async () => {
    const { root } = await open({ changes: [] });

    expect(root.textContent).not.toContain('come back when this is handed in');
  });
});

describe('something new, changed or taken back', () => {
  const added: Proposal = { op: 'add-node', id: 'new-x', label: 'Cache', nodeKind: 'service' };
  const both = (of: number) => [
    note(7, of, added),
    note(8, of, { op: 'add-edge', from: 'api', to: 'new-x' }),
  ];
  const rename = async (root: HTMLElement, to: string) => {
    await select(root, 'new-x');
    await keydown(box(root, 'new-x'), 'F2');
    const field = root.querySelector<HTMLInputElement>('.dl-rename') as HTMLInputElement;
    await typeInto(field, to);
    await keydown(field, 'Enter');
  };

  it('is renamed in its own note, never taken back and asked for again', async () => {
    const notes = both(nextFile());
    const { root, review } = await open({ changes: [] }, { notesOf: () => notes });

    await rename(root, 'Store');

    expect(review.change).toHaveBeenCalledExactlyOnceWith(7, { ...added, label: 'Store' });
    expect(review.withdraw).not.toHaveBeenCalled();
    expect(review.propose).not.toHaveBeenCalled();
  });

  it('asks for nothing more when the change did not take', async () => {
    const notes = both(nextFile());
    const { root, review } = await open(
      { changes: [] },
      { notesOf: () => notes, change: vi.fn(async () => false) },
    );

    await rename(root, 'Store');

    expect(review.withdraw).not.toHaveBeenCalled();
    expect(review.propose).not.toHaveBeenCalled();
  });

  // What hangs from it goes with it where the notes are kept, for every place it is taken back from.
  it.each(['the key', 'its card', 'the list'])('is taken back once, from %s', async (from) => {
    const notes = both(nextFile());
    const { root, review } = await open({ changes: [] }, { notesOf: () => notes });

    if (from === 'the list') {
      if (!root.querySelector('.dl-panel')) await press(root.querySelector('.dl-panel-pill'));
      const row = [...root.querySelectorAll('.dl-asked li')].find((li) =>
        li.textContent?.includes('Cache'),
      ) as HTMLElement;
      await press(buttonIn(row, 'Undo'));
    } else {
      await select(root, 'new-x');
      if (from === 'the key') await keydown(box(root, 'new-x'), 'Delete');
      else await press(buttonIn(card(root), 'Undo'));
    }

    expect(review.withdraw).toHaveBeenCalledExactlyOnceWith(7);
    expect(review.propose).not.toHaveBeenCalled();
  });

  // One call, so one question asks about all of them.
  it('goes with the others taken out in the same stroke, in one call', async () => {
    const id = nextFile();
    const other: Proposal = { op: 'add-node', id: 'new-y', label: 'Queue', nodeKind: 'service' };
    const notes = [note(7, id, added), note(9, id, other)];
    const { root, review } = await open({ changes: [] }, { notesOf: () => notes });

    await select(root, 'new-x');
    await keydown(box(root, 'new-y'), 'Enter', { shiftKey: true });
    await keydown(box(root, 'new-y'), 'Delete');

    expect(review.withdraw).toHaveBeenCalledExactlyOnceWith(7, 9);
  });
});

describe('an addition asked for on an earlier round', () => {
  const earlier = (proposal: Proposal) => [note(3, 1, proposal, { pending: false, round: 1 })];
  const cases: [string, Proposal, boolean][] = [
    ['a box now there', { op: 'add-node', id: 'db', label: 'Database' }, true],
    ['a box now there under its name', { op: 'add-node', id: 'new-q', label: 'Postgres' }, true],
    ['a box still missing', { op: 'add-node', id: 'new-q', label: 'Cache' }, false],
    ['an arrow now there', { op: 'add-edge', from: 'api', to: 'db' }, true],
    ['an arrow still missing', { op: 'add-edge', from: 'db', to: 'api' }, false],
  ];

  it.each(cases)('says %s is there or says nothing of it', async (_, proposal, there) => {
    const notes = earlier(proposal);
    const { root } = await open({ changes: [], was: doc }, { notesOf: () => notes });
    if (!root.querySelector('.dl-panel')) await press(root.querySelector('.dl-panel-pill'));

    const said = root.querySelector('.dl-panel')?.textContent ?? '';
    expect(said).not.toContain('This place changed');
    expect(said.includes('Already there')).toBe(there);
  });
});

describe('a comparison that could not be read', () => {
  it.each([
    ['offline', 'No connection to Otea'],
    ['newer', 'A newer version of this diagram was handed in'],
  ] as const)('says it is %s', async (diagram, words) => {
    const { root } = await open({ changes: [], diagram });

    expect(root.textContent).toContain(words);
    expect(root.textContent).not.toContain('could not be read');
    expect(root.textContent).not.toContain('The structure did not change');
  });
});

describe('an arrangement that could not be read', () => {
  it('is never written over by a box moved', async () => {
    const { root, placed } = await open({ changes: [], layout: 'unreadable' });

    await select(root, 'api');
    await keydown(box(root, 'api'), 'ArrowRight');

    expect(placed).toEqual([]);
  });
});

describe('joining two boxes without a pointer', () => {
  it('is asked for from the card', async () => {
    const { root, review } = await open({ changes: [] });

    await select(root, 'db');
    await press(buttonIn(card(root), 'Connect with…'));
    const choice = [...document.querySelectorAll('[role^="menuitem"]')].find(
      (b) => b.textContent === 'API',
    );
    await press(choice);
    // A menu shows the choice a moment before it acts on it.
    await act(async () => new Promise((done) => setTimeout(done, 200)));

    expect(review.propose).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.anything(), {
      op: 'add-edge',
      from: 'db',
      to: 'api',
      style: 'sync',
    });
  });
});

describe('a question being typed', () => {
  it('does not lay the diagram out again', async () => {
    const ask = {
      to: 'assistant' as const,
      words: () => '',
      keep: () => {},
      send: async () => true,
    };
    const notes = [note(9, nextFile(), { op: 'remove', node: 'db' })];
    const { root, drawAgain } = await open(
      { changes: [], was: doc },
      { ask, notesOf: () => notes },
    );
    await select(root, 'db');
    await press(buttonIn(card(root), 'Ask about this'));
    const before = vi.mocked(arrange).mock.calls.length;

    await typeInto(card(root).querySelector('textarea'), 'why');
    await drawAgain();

    expect(vi.mocked(arrange).mock.calls.length).toBe(before);
  });
});

describe('where a question goes, said on its card', () => {
  it.each([
    ['no assistant is connected', { to: 'assistant', unheard: true }, 'read when one connects'],
    ['no agent holds the item', { to: 'agent' }, 'the one that takes it reads'],
  ] as const)('says %s', async (_, to, words) => {
    const ask = { ...to, words: () => '', keep: () => {}, send: async () => true };
    const { root } = await open({ changes: [] }, { ask });

    await select(root, 'db');
    await press(buttonIn(card(root), 'Ask about this'));

    expect(card(root).querySelector('.dl-hint')?.textContent).toContain(words);
  });
});

describe('where nothing can be taken back', () => {
  it.each([
    ['the review cannot withdraw', { withdraw: undefined }],
    ['this note cannot be', { canWithdraw: () => false }],
  ])('offers no Undo and no Remove when %s', async (_, api) => {
    const notes = [
      note(9, nextFile(), { op: 'remove', node: 'db' }),
      note(
        10,
        nextFile(),
        { op: 'remove', node: 'db' },
        {
          anchor: { t: 'node', node: 'db' },
          text: 'why',
        },
      ),
    ];
    const { root } = await open(
      { changes: [] },
      { phone: true, propose: undefined, notesOf: () => notes, ...api },
    );

    await select(root, 'db');

    expect(card(root).textContent).toContain('why');
    expect(buttonIn(card(root), 'Undo')).toBeUndefined();
    expect(buttonIn(card(root), 'Remove box')).toBeUndefined();
  });
});

describe('how the diagram looks', () => {
  afterEach(() => heardStyle(undefined));

  const plain = { colour: false, kinds: true, icons: true };
  const always = async (usual?: 'refused') => {
    const opened = await open({
      changes: [],
      looks: { boxes: {}, arrows: {}, style: plain },
      ...(usual ? { usual } : {}),
    });
    await press(opened.root.querySelector('.dl-style-open'));
    await press(buttonIn(opened.root, 'Always use this'));
    await settle();
    return opened;
  };

  it('keeps the diagram’s own style when the usual one could not be kept', async () => {
    const { root, dressed } = await always('refused');

    expect(dressed).toEqual([]);
    expect(root.textContent).toContain('The look was not saved');
    expect(root.textContent).not.toContain('Saved. Your diagrams will open like this.');
  });

  it('lets the diagram follow the usual style once it was kept', async () => {
    const { root, dressed } = await always();

    expect(dressed).toEqual([expect.objectContaining({ style: null })]);
    expect(root.textContent).toContain('Saved. Your diagrams will open like this.');
  });

  it('draws plain boxes in one tap, also the ones added after, and goes back', async () => {
    const shaped: DiagramDoc = {
      ...doc,
      nodes: [{ id: 'api', label: 'API', kind: 'store', shape: 'hexagon', icon: 'star' }],
      edges: [],
    };
    const { root, dressed } = await open({ changes: [] }, {}, shaped);
    await press(root.querySelector('.dl-style-open'));
    await press(buttonIn(root, 'Plain boxes'));

    expect(dressed.at(-1)).toEqual(
      expect.objectContaining({ style: { colour: false, kinds: false, icons: false } }),
    );
    await press(buttonIn(root, 'Box'));
    await settle();
    const all = [...root.querySelectorAll('.dl-box')];
    expect(all).toHaveLength(2);
    for (const each of all) {
      expect(each.getAttribute('data-shape')).toBe('rounded');
      expect(each.hasAttribute('data-noicon')).toBe(true);
      expect(each.getAttribute('data-hue')).toBeNull();
    }
    if (!root.querySelector('.dl-style')) await press(root.querySelector('.dl-style-open'));
    await press(buttonIn(root, 'Back to my usual style'));
    expect(box(root, 'api').getAttribute('data-shape')).toBe('hexagon');
  });

  // A Mermaid file whose «reads» left: «writes» now answers to the id «reads» had.
  const counted: DiagramDoc = {
    ...doc,
    edges: [{ id: 'api->db', from: 'api', to: 'db', label: 'writes' }],
  };
  const dressedWith = async (words: string, among: number) => {
    const rose = { color: 'rose' as const, line: 'dotted' as const, words, among };
    const looks: Looks = { boxes: {}, arrows: { 'api->db': rose } };
    const opened = await open({ changes: [], looks }, {}, counted);
    const drawn = opened.root.querySelector('.dl-edge[data-id="api->db"]') as Element;
    return { ...opened, drawn };
  };

  it('gives an arrow’s look to no other arrow that now has its id', async () => {
    for (const [words, among] of [
      ['reads', 2],
      ['writes', 2],
    ] as const) {
      const { drawn } = await dressedWith(words, among);
      expect(drawn.getAttribute('data-hue')).toBeNull();
      expect(drawn.getAttribute('data-line')).toBe('solid');
      page?.unmount();
    }
    const { drawn } = await dressedWith('writes', 1);
    expect(drawn.getAttribute('data-hue')).toBe('rose');
    expect(drawn.getAttribute('data-line')).toBe('dotted');
  });

  it('keeps the arrow’s words with a look, and builds on none kept for another arrow', async () => {
    const { root, dressed } = await dressedWith('reads', 2);

    await keydown(
      root.querySelector('.dl-edge[role="button"][data-id="api->db"]') as Element,
      'Enter',
    );
    await press(root.querySelector('[aria-label="Amber"]'));
    await settle();

    expect(dressed).toEqual([
      expect.objectContaining({
        arrows: { 'api->db': { color: 'amber', words: 'writes', among: 1 } },
      }),
    ]);
  });

  it('offers no look for a box that is not in the file, whose choice nothing would keep', async () => {
    const { root } = await open({
      changes: [{ change: 'removed', what: 'box', id: 'mq', name: 'Queue' }],
      was: { ...doc, nodes: [...doc.nodes, { id: 'mq', label: 'Queue', kind: 'queue' }] },
    });

    await select(root, 'db');
    expect(card(root).querySelector('.dl-card-look')).not.toBeNull();

    await select(root, 'mq');
    expect(card(root).textContent).toContain('Queue');
    expect(card(root).querySelector('.dl-card-look')).toBeNull();
  });
});

describe('an arrow shaped by hand', () => {
  const places = { api: { x: 0, y: 0 }, db: { x: 500, y: 200 } };
  // Down at x = 260, where the automatic path turns further on.
  const path = { from: { side: 'r', at: 0 }, to: { side: 'l', at: 0 }, via: [260] };
  const made = { ends: ['api', 'db'], words: 'writes', among: 1, places: [places.api, places.db] };
  const kept = { e1: { ...made, path } };
  // The same shape, made while «API» stood 80 px higher.
  const elsewhere = { e1: { ...made, places: [{ x: 0, y: -80 }, places.db], path, label: 0.25 } };
  // A third box, that no shape is about.
  const trio: DiagramDoc = {
    ...doc,
    nodes: [...doc.nodes, { id: 'cache', label: 'Redis', kind: 'store', zone: 'back' }],
  };
  const same = { changes: [] };
  const sent = (shaped: Record<string, unknown>[]) =>
    shaped.at(-1)?.e1 as { label?: number; path: { via: number[] }; words: string } | undefined;
  // The line of the arrow once `box_` is moved by a key, with the shapes given.
  const movedLine = async (
    saved: Record<string, { x: number; y: number }>,
    shapes: Record<string, unknown>,
    box_: string,
  ) => {
    const { root, shaped } = await open({ ...same, saved, shapes }, {}, trio);
    await select(root, box_);
    await keydown(box(root, box_), 'ArrowRight');
    const drawnLine = line(root);
    page?.unmount();
    return { drawnLine, shaped };
  };
  const said = (root: HTMLElement) => root.querySelector('.dl-said-toast')?.textContent;
  const hold = async (el: Element, type: string, x: number, pointerId = 1) => {
    await act(async () => {
      el.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerId, clientX: x, clientY: x }),
      );
    });
    await settle();
  };
  const held = (root: HTMLElement) =>
    root.querySelector('.dl-edge[data-id="e1"] .dl-line') as Element;

  const line = (root: HTMLElement) =>
    root.querySelector('.dl-edge[data-id="e1"] .dl-line')?.getAttribute('d');
  const arrow = async (root: HTMLElement, id = 'e1') =>
    keydown(root.querySelector(`.dl-edge[role="button"][data-id="${id}"]`) as Element, 'Enter');
  const grip = (root: HTMLElement, name: string) =>
    root.querySelector(`[data-grip="${name}"]`) as HTMLElement;

  it('is drawn as it was left, on the desk and on the phone; only the desk has its handles', async () => {
    const desk = await open({ ...same, saved: places, shapes: kept });
    expect(line(desk.root)).toContain('Q260 ');
    await arrow(desk.root);
    expect(desk.root.querySelector('.dl-grips')).not.toBeNull();
    page?.unmount();

    const phone = await open({ ...same, saved: places, shapes: kept }, { phone: true });
    expect(line(phone.root)).toContain('Q260 ');
    await arrow(phone.root);
    expect(phone.root.querySelector('.dl-grips')).toBeNull();
  });

  it('is not used for an arrow with other ends, nor where the boxes were not put there', async () => {
    const turned = await open({
      ...same,
      saved: places,
      shapes: { e1: { ...made, ends: ['db', 'api'], path } },
    });
    expect(line(turned.root)).not.toContain('Q260 ');
    page?.unmount();

    const loose = await open({ ...same, shapes: kept });
    expect(line(loose.root)).not.toContain('Q260 ');
  });

  it('keeps what the keys shape, with the places, and takes it back', async () => {
    const { root, placed, shaped } = await open({ ...same, saved: places });
    await arrow(root);

    await keydown(grip(root, 'end:from'), 'ArrowDown');

    expect(shaped).toEqual([
      { e1: { ...made, path: expect.objectContaining({ from: { side: 'r', at: 1 } }) } },
    ]);
    expect(placed).toEqual([places]);

    await keydown(grip(root, 'end:from'), 'z', { ctrlKey: true });

    expect(shaped.at(-1)).toEqual({ e1: null });
  });

  it('goes along with its two boxes when both are moved', async () => {
    const { root, shaped } = await open({ ...same, saved: places, shapes: kept });
    await keydown(box(root, 'api'), 'a', { ctrlKey: true });

    await keydown(box(root, 'api'), 'ArrowRight');

    const there = [
      { x: 8, y: 0 },
      { x: 508, y: 200 },
    ];
    expect(shaped).toEqual([{ e1: { ...made, places: there, path: { ...path, via: [268] } } }]);
    expect(line(root)).toContain('Q268 ');
  });

  it('offers a session that may not set the project up no handles, and sends no shape with its moves', async () => {
    const { root, placed, shaped } = await open({
      ...same,
      saved: places,
      shapes: kept,
      may: false,
    });
    expect(line(root)).toContain('Q260 ');
    await arrow(root);
    expect(root.querySelector('.dl-grips')).toBeNull();

    await keydown(box(root, 'api'), 'a', { ctrlKey: true });
    await keydown(box(root, 'api'), 'ArrowRight');
    // Both boxes carried together: the shape is drawn carried with them, and not sent.
    expect(line(root)).toContain('Q268 ');
    await press(buttonIn(root, 'Rearrange'));
    await settle();

    expect(placed).toHaveLength(2);
    expect(shaped).toEqual([]);
  });

  it('is not drawn for places Otea worked out, after a move of another box', async () => {
    // As a «Rearrange» elsewhere leaves it, and as a draft without «Postgres» leaves it.
    for (const saved of [{}, { api: places.api, cache: { x: 0, y: 300 } }]) {
      const plain = await movedLine(saved, {}, 'cache');
      const kept_ = await movedLine(saved, kept, 'cache');

      expect(kept_.drawnLine).toBe(plain.drawnLine);
      expect(kept_.shaped).toEqual([]);
    }
  });

  it('is saved again with the places when the desk moves one of its boxes', async () => {
    const { root, shaped } = await open({ ...same, saved: places, shapes: kept });
    await select(root, 'api');

    await keydown(box(root, 'api'), 'ArrowDown');

    expect(shaped).toEqual([{ e1: { ...made, places: [{ x: 0, y: 8 }, places.db], path } }]);
    expect(line(root)).toContain('Q260 ');
  });

  it('set aside by a paired device that moved one of its boxes, is drawn again once the box is back', async () => {
    const { root, shaped } = await open({ ...same, saved: places, shapes: kept, may: false });
    await select(root, 'api');

    await keydown(box(root, 'api'), 'ArrowDown');
    expect(line(root)).not.toContain('Q260 ');
    await keydown(box(root, 'api'), 'z', { ctrlKey: true });

    expect(line(root)).toContain('Q260 ');
    expect(shaped).toEqual([]);
  });

  it('keeps where its boxes stood when none had ever been moved, through a round that adds one', async () => {
    const first = await open({ ...same });
    await arrow(first.root);
    await keydown(grip(first.root, 'end:from'), 'ArrowDown');
    const boxes = first.placed.at(-1) as typeof places;
    const shapes = first.shaped.at(-1) as Record<string, unknown>;
    const drawnLine = line(first.root);
    expect(sent(first.shaped)).toMatchObject({ places: [boxes.api, boxes.db] });
    page?.unmount();

    const next = await open({ ...same, saved: boxes, shapes }, {}, trio);

    expect(line(next.root)).toBe(drawnLine);
  });

  it('goes with its boxes when both stand the same distance from where it was made', async () => {
    const saved = { api: { x: 40, y: 24 }, db: { x: 540, y: 224 } };
    const { root } = await open({ ...same, saved, shapes: kept });

    expect(line(root)).toContain('Q300 ');
    expect(said(root)).toBe('');
  });

  it('is not set aside by a tenth of a pixel', async () => {
    const saved = { api: { x: 0.1, y: 0 }, db: { x: 499.9, y: 200.1 } };
    const { root } = await open({ ...same, saved, shapes: kept });

    expect(line(root)).toContain('Q260');
    expect(said(root)).toBe('');
  });

  it('is saved again when its box is carried into another zone and the change proposed', async () => {
    const zoned: DiagramDoc = {
      ...trio,
      zones: [...trio.zones, { id: 'front', label: 'Front' }],
      nodes: trio.nodes.map((n) => (n.id === 'cache' ? { ...n, zone: 'front' } : n)),
    };
    const saved = { ...places, cache: { x: 600, y: 600 } };
    const { root, shaped } = await open({ ...same, saved, shapes: kept }, {}, zoned);

    // The room has no size here, so a few pixels of the pointer carry the box far.
    await hold(box(root, 'api'), 'pointerdown', 0);
    await hold(box(root, 'api'), 'pointermove', 54);
    await hold(box(root, 'api'), 'pointerup', 54);
    const propose = buttonIn(root, 'Propose the change');
    expect(propose).toBeDefined();
    await act(async () => propose?.click());
    await settle();

    const again = sent(shaped) as { places?: { x: number }[]; path: unknown } | undefined;
    expect(again?.path).toEqual(path);
    expect(again?.places?.[0]?.x).toBeGreaterThan(400);
    expect(said(root) ?? '').not.toContain('An arrow you shaped');
  });

  it('is saved again when undo takes back a box that a zone change had carried', async () => {
    const zoned: DiagramDoc = {
      ...trio,
      zones: [...trio.zones, { id: 'front', label: 'Front' }],
      nodes: trio.nodes.map((n) => (n.id === 'cache' ? { ...n, zone: 'front' } : n)),
    };
    const saved = { ...places, cache: { x: 600, y: 600 } };
    const { root } = await open({ ...same, saved, shapes: kept }, {}, zoned);
    // A step that no shape is about, so that there is something to undo.
    await select(root, 'cache');
    await keydown(box(root, 'cache'), 'ArrowRight');
    await hold(box(root, 'api'), 'pointerdown', 0);
    await hold(box(root, 'api'), 'pointermove', 54);
    await hold(box(root, 'api'), 'pointerup', 54);
    await act(async () => buttonIn(root, 'Propose the change')?.click());
    await settle();

    await keydown(box(root, 'cache'), 'z', { ctrlKey: true });

    expect(line(root)).toContain('Q260');
    expect(said(root) ?? '').not.toContain('An arrow you shaped');
  });

  it('made while a zone change is proposed, still fits once the proposal is gone', async () => {
    const zoned: DiagramDoc = {
      ...trio,
      zones: [...trio.zones, { id: 'front', label: 'Front' }],
      nodes: trio.nodes.map((n) => (n.id === 'cache' ? { ...n, zone: 'front' } : n)),
    };
    const saved = { ...places, cache: { x: 0, y: 400 } };
    const file = nextFile();
    const proposal: Proposal = { op: 'move-zone', node: 'api', zone: 'front' };
    const during = await open(
      { ...same, saved },
      { notesOf: () => [note(1, file, proposal)] },
      zoned,
    );
    await arrow(during.root);
    await keydown(grip(during.root, 'end:from'), 'ArrowDown');
    const drawnLine = line(during.root);
    const shapes = during.shaped.at(-1) as Record<string, unknown>;
    page?.unmount();

    const after = await open({ ...same, saved, shapes }, {}, zoned);

    expect(line(after.root)).toBe(drawnLine);
  });

  it('refused by the server, is said, no longer drawn and never sent again', async () => {
    const { root, shaped, placed } = await open({ ...same, saved: places, refuse: ['e1'] });
    const automatic = line(root);
    await arrow(root);

    await keydown(grip(root, 'end:from'), 'ArrowDown');

    expect(said(root)).toBe('The path of API → Postgres was not saved.');
    expect(line(root)).toBe(automatic);
    expect(root.querySelector('.dl-grips')).toBeNull();
    await keydown(box(root, 'api'), 'a', { ctrlKey: true });
    await keydown(box(root, 'api'), 'ArrowRight');
    expect(placed).toHaveLength(2);
    expect(shaped).toHaveLength(1);
  });

  it('of a Mermaid arrow is set aside when one of the arrows between its boxes left', async () => {
    const id = 'api->db';
    const mermaid: DiagramDoc = { ...doc, edges: [{ id, from: 'api', to: 'db', label: 'writes' }] };
    const d = (root: HTMLElement) =>
      root.querySelector(`.dl-edge[data-id="${id}"] .dl-line`)?.getAttribute('d');
    const plain = await open({ ...same, saved: places }, {}, mermaid);
    const automatic = d(plain.root);
    page?.unmount();

    const shapes = { [id]: { ...made, among: 2, path, label: 0.25 } };
    const gone = await open({ ...same, saved: places, shapes }, {}, mermaid);

    expect(d(gone.root)).toBe(automatic);
  });

  it('is set aside once its boxes stand otherwise, after a move too, and says so once', async () => {
    const first = await open({ ...same, saved: places, shapes: elsewhere });
    expect(line(first.root)).not.toContain('Q260 ');
    expect(said(first.root)).toContain('An arrow you shaped');

    await keydown(box(first.root, 'api'), 'a', { ctrlKey: true });
    await keydown(box(first.root, 'api'), 'ArrowRight');

    expect(line(first.root)).not.toContain('Q268 ');
    expect(first.shaped).toEqual([]);
    page?.unmount();

    const again = await open({ ...same, saved: places, shapes: elsewhere });
    expect(line(again.root)).not.toContain('Q260 ');
    expect(said(again.root)).toBe('');
  });

  it('is shaped anew from the line as drawn once set aside; undo brings the old one back, still aside', async () => {
    const { root, shaped } = await open({ ...same, saved: places, shapes: elsewhere });
    await arrow(root);

    await keydown(grip(root, 'end:from'), 'ArrowDown');

    // Its turn is the automatic one, and the words stay where the person put them.
    expect(sent(shaped)?.path.via).not.toEqual([260]);
    expect(sent(shaped)).toMatchObject({ label: 0.25, places: [places.api, places.db] });

    await keydown(grip(root, 'end:from'), 'z', { ctrlKey: true });

    expect(shaped.at(-1)).toEqual(elsewhere);
    expect(line(root)).not.toContain('Q260 ');
  });

  it('carries no place of the words to an arrow that became another', async () => {
    const turned = { e1: { ...elsewhere.e1, ends: ['db', 'api'] } };
    const { root, shaped } = await open({ ...same, saved: places, shapes: turned });
    await arrow(root);

    await keydown(grip(root, 'end:from'), 'ArrowDown');

    expect(sent(shaped)?.label).toBeUndefined();
    await keydown(grip(root, 'end:from'), 'z', { ctrlKey: true });
    expect(shaped.at(-1)).toEqual(turned);
  });

  it('of a Mermaid arrow is set aside when other words stand under its id, and a named one is not', async () => {
    const id = 'api->db';
    const mermaid: DiagramDoc = {
      ...doc,
      edges: [{ id, from: 'api', to: 'db', label: 'writes' }],
    };
    const gone = await open(
      { ...same, saved: places, shapes: { [id]: { ...made, words: 'reads', path } } },
      {},
      mermaid,
    );
    const d = gone.root.querySelector(`.dl-edge[data-id="${id}"] .dl-line`)?.getAttribute('d');
    expect(d).toBeTruthy();
    expect(d).not.toContain('Q260 ');
    page?.unmount();

    // An id of the file's own says which arrow it is, whatever its words say now.
    const named = await open({
      ...same,
      saved: places,
      shapes: { e1: { ...made, words: 'reads', path } },
    });
    expect(line(named.root)).toContain('Q260 ');
  });

  it('leaves nothing behind when a drag is cut by Escape or by a second finger', async () => {
    for (const cut of ['Escape', 'finger'] as const) {
      const { root, shaped } = await open({ ...same, saved: places, shapes: kept });
      await arrow(root);
      const before = line(root);

      await hold(held(root), 'pointerdown', 0);
      await hold(held(root), 'pointermove', 40);
      expect(line(root), cut).not.toBe(before);
      if (cut === 'Escape') await keydown(held(root), 'Escape');
      else await hold(held(root), 'pointerdown', 90, 2);

      expect(line(root), cut).toBe(before);
      await hold(held(root), 'pointerup', 40);
      await hold(held(root), 'pointerup', 90, 2);
      expect(shaped, cut).toEqual([]);
      // The arrow is still in hand, and a key shapes what was saved.
      await keydown(grip(root, 'end:from'), 'ArrowDown');
      expect(sent(shaped)?.path.via, cut).toEqual([260]);
      page?.unmount();
    }
  });

  it('draws again only the arrow in hand while it is dragged', async () => {
    const { root } = await open({ ...same, saved: places, shapes: kept });
    await hold(held(root), 'pointerdown', 0);
    vi.mocked(routeAll).mockClear();
    const before = line(root);

    await hold(held(root), 'pointermove', 40);
    await hold(held(root), 'pointermove', 60);

    expect(line(root)).not.toBe(before);
    expect(vi.mocked(routeAll)).not.toHaveBeenCalled();
    await hold(held(root), 'pointerup', 60);
  });

  it('is forgotten by «Rearrange», with the places', async () => {
    // One of an arrow this version lacks is kept, and goes with the rest.
    const shapes = { ...kept, e9: { ...made, path } };
    const { root, shaped } = await open({ ...same, saved: places, shapes });

    await press(buttonIn(root, 'Rearrange'));
    await settle();

    expect(shaped).toEqual([{ e1: null, e9: null }]);
    expect(line(root)).not.toContain('Q260 ');
  });

  it('says when a path was not saved', async () => {
    const { root } = await open({ ...same, saved: places, keep: 'refused' });
    await arrow(root);

    await keydown(grip(root, 'end:from'), 'ArrowDown');

    expect(root.querySelector('.dl-said-toast')?.textContent).toBe(
      'The arrow’s path was not saved.',
    );
  });

  it('gives no handles to an arrow the file does not have', async () => {
    const add: Proposal = { op: 'add-edge', from: 'db', to: 'api' };
    const file = nextFile();
    const { root } = await open(
      { ...same, saved: places },
      { notesOf: () => [note(1, file, add)] },
    );

    await arrow(root, 'new:db->api');

    expect(root.querySelector('.dl-grips')).toBeNull();
  });
});

describe('a place of a diagram, as a note keeps it', () => {
  it('keeps an arrow and a proposal as what they are', () => {
    const rounds = { round: 1 };
    expect(placeFrom({ t: 'edge', edge: 'e1' }, rounds)).toMatchObject({
      kind: 'edge',
      edge: 'e1',
    });
    expect(
      placeFrom({ t: 'proposal', proposal: { op: 'rename', node: 'db', to: 'DB' } }, rounds),
    ).toMatchObject({ kind: 'proposal', op: 'rename', node: 'db', to: 'DB' });
  });
});

describe('a note on a box, from its card', () => {
  it('is on the box by its name, and each removal says what it takes', async () => {
    const { root, review } = await open({ changes: [] });

    await select(root, 'db');
    await press(buttonIn(card(root), 'Add a note'));

    expect(review.pin).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      t: 'node',
      node: 'db',
      name: 'Postgres',
    });
    expect(anchorWord({ t: 'node', node: 'db', name: 'Postgres' })).toBe('box «Postgres»');
    expect(buttonIn(card(root), 'Remove box')).toBeDefined();
  });
});
