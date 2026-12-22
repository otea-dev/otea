// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DiagramChange, DiagramDoc } from '../../../src/core/diagram.ts';
import { type ReviewApi, ReviewContext } from '../components/review/context.tsx';
import type { ReviewItem } from '../components/review/model.ts';
import { placeFrom, type ReviewNote } from '../components/review/notes.ts';
import { DiagramView } from '../components/review/views/DiagramView.tsx';
import { type Mounted, mount, press, settle } from '../test-dom.tsx';
import type { Evidence } from '../types.ts';

// The canvas inside the review: what it shows as changed is the server's comparison, what the person
// does on it goes the review's way, and every box and arrow can be reached without a pointer.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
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

type Server = { changes: DiagramChange[]; was?: DiagramDoc };

async function open(server: Server, api: Partial<ReviewApi> = {}) {
  const item = itemOf();
  const placed: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/diagram-layout')) {
      if (init?.method === 'POST') placed.push(JSON.parse(String(init.body)).positions);
      return Response.json({ positions: {} });
    }
    if (url.includes('/diagram?'))
      return Response.json({
        file: item.after.filename,
        evidence: item.after.id,
        since: item.after.id - 1,
        ...server,
      });
    return new Response(JSON.stringify(doc));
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
    withdraw: vi.fn(async () => {}),
    ...api,
  };
  page = mount(
    <ReviewContext.Provider value={review}>
      <DiagramView item={item} />
    </ReviewContext.Provider>,
  );
  const root = page.root;
  for (let i = 0; i < 80 && !root.querySelector('.dl-box'); i++) await settle();
  await settle();
  return { root, review, placed, item };
}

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
