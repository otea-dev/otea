// @vitest-environment happy-dom
import { act, createRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount, settle } from '../test-dom.tsx';
import { type CanvasHandle, DiagramCanvas } from './DiagramCanvas.tsx';
import type { Drawn } from './model.ts';

vi.mock('../motion/reduced.ts', () => ({ reduced: () => true }));

// What the website's playground turns on and the app does not: an arrow's end taken to another box, and
// room made for a panel however the view stands.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
});

const drawing: Drawn = {
  nodes: ['a', 'b', 'c'].map((id) => ({ id, label: id.toUpperCase(), mine: [] })),
  edges: [{ id: 'e1', from: 'a', to: 'b', mine: [] }],
  zones: [],
};
const places = { a: { x: 0, y: 0 }, b: { x: 500, y: 0 }, c: { x: 500, y: 300 } };
const none = () => {};

type Asked = Partial<Parameters<typeof DiagramCanvas>[0]>;
let change: (more: Asked) => void = none;

const canvas = createRef<CanvasHandle>();
const chosen = new Set(['e:e1']);
const no = new Map<never, never>();
const open_ = { top: 0, right: 0, bottom: 0, left: 0 };

function Page({ asked }: { asked: Asked }) {
  const [more, setMore] = useState(asked);
  change = setMore;
  return (
    <DiagramCanvas
      ref={canvas}
      drawn={drawing}
      dressed={no}
      arrows={no}
      zoneHues={no}
      positions={places}
      stage="1"
      selection={chosen}
      pins={no}
      editable
      movable
      dimSame={false}
      renaming={undefined}
      inset={open_}
      map={false}
      onSelect={none}
      onMove={none}
      onDropZone={none}
      onConnect={none}
      onRename={none}
      onRenamed={none}
      onAddBox={none}
      onZoom={none}
      {...more}
    />
  );
}

async function open(asked: Asked) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
  page = mount(<Page asked={asked} />);
  await settle();
  return page.root;
}

async function pointer(on: Element, type: string, x: number, y: number) {
  await act(async () => {
    on.dispatchEvent(
      new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x, clientY: y }),
    );
  });
  await settle();
}

// The end of the arrow that reaches «B», held and let go over the box «C».
async function carryEndOntoC(root: HTMLElement) {
  const end = root.querySelector('[data-grip="end:to"]') as HTMLElement;
  await pointer(end, 'pointerdown', 100, 100);
  document.elementsFromPoint = () => [root.querySelector('.dl-box[data-id="c"]') as Element];
  await pointer(end, 'pointermove', 400, 300);
  await pointer(end, 'pointerup', 400, 300);
}

// The app's desk, as LiveDiagram sets it up: the map on, and none of the playground's options given.
const APP = { map: true };

describe('an arrow end dragged onto another box', () => {
  const shaping = () => ({ shapeable: new Set(['e1']), onHand: vi.fn() });

  it('asks to reach that box, where the page takes it', async () => {
    const asked = { ...shaping(), onReconnect: vi.fn() };
    await carryEndOntoC(await open(asked));

    expect(asked.onReconnect).toHaveBeenCalledWith('e1', 'to', 'c');
    expect(asked.onHand).not.toHaveBeenCalled();
  });

  it('only shapes the arrow in the app', async () => {
    const asked = shaping();
    await carryEndOntoC(await open({ ...APP, ...asked }));

    expect(asked.onHand).toHaveBeenCalledTimes(1);
  });
});

describe('a panel that comes over the drawing', () => {
  const world = (root: HTMLElement) => (root.querySelector('.dl-world') as HTMLElement).style;
  const panel = { inset: { top: 0, right: 700, bottom: 0, left: 0 } };

  // The person moved the view, then a panel comes over the arrow they have chosen.
  async function panelOverChosen(asked: Asked) {
    const root = await open(asked);
    await act(async () => canvas.current?.pan(-40, 0));
    await settle();
    const before = world(root).transform;
    await act(async () => change({ ...asked, ...panel }));
    await settle();
    return { before, after: world(root).transform };
  }

  it('moves nothing in the app, where the person set the view', async () => {
    const { before, after } = await panelOverChosen(APP);
    expect(after).toBe(before);
  });

  it('is made room for with `fitRoom`', async () => {
    const { before, after } = await panelOverChosen({ ...APP, fitRoom: true });
    expect(after).not.toBe(before);
  });
});

const zoom = (root: HTMLElement) =>
  Number(
    /scale\(([\d.]+)\)/.exec((root.querySelector('.dl-world') as HTMLElement).style.transform)?.[1],
  );

describe('one column of boxes on a narrow window', () => {
  const column = {
    positions: { a: { x: 0, y: 0 }, b: { x: 0, y: 600 }, c: { x: 0, y: 1200 } },
  };
  const narrow = async (asked: Asked) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    page = mount(<Page asked={asked} />);
    await settle();
    return page.root;
  };

  it('opens as wide as the window, not shrunk to hold its whole length', async () => {
    expect(zoom(await narrow({ ...column, column: true }))).toBeGreaterThan(1.3);
    page?.unmount();
    expect(zoom(await narrow(column))).toBeLessThan(1);
  });
});

describe('the drawing changed under the same window', () => {
  const beside = { inset: { top: 0, right: 0, bottom: 0, left: 500 } };
  const world = (root: HTMLElement) => (root.querySelector('.dl-world') as HTMLElement).style;
  const changed = async (root: HTMLElement) => {
    await act(async () =>
      change({ ...APP, ...beside, positions: { ...places, c: { x: 2000, y: 300 } } }),
    );
    await act(async () => canvas.current?.keepInSight());
    await settle();
    return world(root).transform;
  };

  it('fits again into what the panel leaves free, where the camera chose the view', async () => {
    // Wider than can be read whole: it opens on the start of the flow.
    const root = await open({ ...APP, positions: { ...places, c: { x: 2000, y: 300 } } });
    const x = (t: string) => Number(/translate\((-?[\d.]+)px/.exec(t)?.[1]);

    expect(x(await changed(root))).toBeGreaterThanOrEqual(500);
  });

  it('keeps the view the person set', async () => {
    const root = await open(APP);
    await act(async () => canvas.current?.pan(-40, 0));
    const before = world(root).transform;

    expect(await changed(root)).toBe(before);
  });
});
