// The live drawing of the page: Otea's canvas, unchanged, with the example of «how it works». The
// reader moves the boxes; the page says which of the three beats is on (by scroll or by a press) and
// asks for the walkthrough. Nothing here starts by itself.
//
// Events on window. In: dg:beat (0..2), dg:walk, dg:reset, dg:view (look where window.DG_VIEW says:
// zoom and the point of the stage the drawing's middle stands on; page.js moves it with the scroll).
// Out: dg:state {moved, walking}.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { type CanvasHandle, DiagramCanvas } from '../../../ui/src/diagram-live/DiagramCanvas.tsx';
import '../../../ui/src/diagram-live/live.css';
import '../../../ui/src/diagram-live/looks.css';
import { arrange, type Positions } from '../../../ui/src/diagram-live/layout.ts';
import { addRoute, addStep } from './playground/app/commands.ts';
import { InWorld } from './playground/app/InWorld.tsx';
import { Playback } from './playground/app/Playback.tsx';
import { playerOf } from './playground/app/player.ts';
import { drawnOf, pictureOf } from './playground/app/view.ts';
import type { Diagram } from './playground/format/diagram.ts';
import { openText } from './playground/format/open.ts';
import { onRoute, planOf } from './playground/play/on-route.ts';
import { say } from './playground/seams/lang.ts';
import { reduced } from './playground/seams/reduced.ts';
import { exampleOf, PLACES, ROUTES } from './playground/section/example.ts';

const BOX = { w: 216, h: 64 };
// The example's places, opened up for the room there is. Only the places: the canvas draws the rest.
// On a wide window the same example lies in three columns, to sit under a centred title (page.js
// knows its measures, and says how far apart the two rows stand to fill a tall stage: DG_VIEW.s); on
// a narrow one it keeps the example's own two. What the reader moved is kept as measured with the
// rows at their own distance, so it keeps its row when they part.
const cell = (col: number, row: number) => ({ x: col * 292, y: row * 184 });
const FIRST = {
  buyer: cell(0, 0),
  shop: cell(1, 0),
  orders: cell(2, 0),
  pay: cell(2, 1),
  bank: cell(1, 1),
};
const WIDE: Positions[] = [
  FIRST,
  { ...FIRST, bank: cell(0, 1) },
  { ...FIRST, bank: cell(0, 1), retry: cell(1, 1) },
];
const LAY = {
  wide: { places: WIDE, x: 1, y: 1 },
  narrow: { places: PLACES as Positions[], x: 1, y: 1.05 },
};
type Lay = (typeof LAY)['wide'];
// The largest the drawing is shown, and the room left around it: the bar of the stage sits below.
const MOST = 1.45;
const INSET = { top: 24, right: 24, bottom: 72, left: 24 };
// (a phone has no width to spare: the arrows' words need the room between the boxes)
const INSET_NARROW = { top: 16, right: 14, bottom: 64, left: 14 };
// The walkthrough rests a moment on its last box before the drawing comes back.
const REST = 1600;

// (the same line page.css and page.js draw)
const narrow = matchMedia('(max-width: 1099px), (max-height: 619px)');
const NONE = new Set<string>();
const NO_PINS = new Map();
const nothing = () => {};

// What the person asks for stands marked, as the review marks what a round changed.
const MARKS: Record<string, 'added' | 'changed'> = { retry: 'added', e5: 'added', e4: 'changed' };

const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) < BOX.w + 16 && Math.abs(a.y - b.y) < BOX.h + 16;

// One beat as a diagram: the example's file read as any file is, then placed. A box the reader put
// somewhere stays there and the others stay where they were; only the box that is new, if it would
// fall on one of theirs, finds another spot.
function sheetOf(beat: number, own: Positions, lay: Lay): Diagram {
  const { before, after } = exampleOf(say('es', 'en') as 'es' | 'en');
  const read = openText(JSON.stringify(beat === 2 ? after : before));
  if (!read.ok) throw new Error(read.why);
  const held: Positions = {};
  for (const n of read.diagram.nodes) {
    const mine = own[n.id];
    if (mine) held[n.id] = { x: mine.x, y: Math.round(mine.y * lay.y) };
  }
  const theirs = Object.values(held);
  for (const [id, p] of Object.entries(lay.places[beat] as Positions)) {
    if (held[id]) continue;
    const at = { x: Math.round(p.x * lay.x), y: Math.round(p.y * lay.y) };
    if (id in (lay.places[0] as Positions) || !theirs.some((o) => overlaps(o, at))) held[id] = at;
  }
  const positions = arrange(drawnOf(read.diagram), held);
  const made = addRoute({ ...read.diagram, positions }, say('Ejemplo', 'Example'), 'package');
  let doc = made.doc;
  for (const box of ROUTES[beat] as string[]) doc = addStep(doc, made.id, box).doc;
  return doc;
}

const themeNow = (): 'light' | 'dark' =>
  document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

function useTheme(): 'light' | 'dark' {
  const [theme, setTheme] = useState(themeNow);
  useEffect(() => {
    const seen = new MutationObserver(() => setTheme(themeNow()));
    seen.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    return () => seen.disconnect();
  }, []);
  return theme;
}

const beatNow = () => Number(document.querySelector<HTMLElement>('.dg-top')?.dataset.beat ?? 0);
type View = { k: number; x: number; top: number; s: number };
const viewNow = () => (window as { DG_VIEW?: View | null }).DG_VIEW;

function Figure() {
  const theme = useTheme();
  const [beat, setBeat] = useState(beatNow);
  const [own, setOwn] = useState<Positions>({});
  const [walking, setWalking] = useState(false);
  const [size, setSize] = useState('');
  const [isNarrow, setNarrow] = useState(narrow.matches);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<CanvasHandle>(null);
  const [spread, setSpread] = useState(() => viewNow()?.s ?? 1);
  const lay = useMemo(
    () => (isNarrow ? LAY.narrow : { ...LAY.wide, y: spread }),
    [isNarrow, spread],
  );

  const doc = useMemo(() => sheetOf(beat, own, lay), [beat, own, lay]);
  const picture = useMemo(() => pictureOf(doc), [doc]);
  const on = useMemo(
    () => onRoute(picture, doc.routes[0] as Diagram['routes'][number]),
    [picture, doc],
  );
  const drawn = useMemo(
    () =>
      beat < 2
        ? picture.drawn
        : {
            ...picture.drawn,
            nodes: picture.drawn.nodes.map((n) => ({
              ...n,
              ...(MARKS[n.id] ? { mark: MARKS[n.id] } : {}),
            })),
            edges: picture.drawn.edges.map((e) => ({
              ...e,
              ...(MARKS[e.id] ? { mark: MARKS[e.id] } : {}),
            })),
          },
    [picture, beat],
  );
  const player = useMemo(() => playerOf(planOf(on, 1.4, reduced()), () => false), [on]);

  useEffect(() => {
    const onBeat = (e: Event) => {
      setWalking(false);
      setBeat((e as CustomEvent<number>).detail);
    };
    const onWalk = () => setWalking((w) => !w);
    const onReset = () => {
      setWalking(false);
      setOwn({});
    };
    const onNarrow = () => {
      setOwn({});
      setNarrow(narrow.matches);
    };
    const onView = () => setSpread((was) => viewNow()?.s ?? was);
    addEventListener('dg:beat', onBeat);
    addEventListener('dg:walk', onWalk);
    addEventListener('dg:reset', onReset);
    addEventListener('dg:view', onView);
    narrow.addEventListener('change', onNarrow);
    setBeat(beatNow());
    onView();
    return () => {
      removeEventListener('dg:view', onView);
      removeEventListener('dg:beat', onBeat);
      removeEventListener('dg:walk', onWalk);
      removeEventListener('dg:reset', onReset);
      narrow.removeEventListener('change', onNarrow);
    };
  }, []);

  useEffect(() => {
    dispatchEvent(
      new CustomEvent('dg:state', { detail: { moved: Object.keys(own).length > 0, walking } }),
    );
  }, [own, walking]);

  // The walkthrough runs only when it was asked for.
  useEffect(() => {
    if (!walking) return;
    let wait = 0;
    // From the first box. This also takes the player out of «playing» where a walk was cut short:
    // stop() only halts its clock, and play() would then do nothing.
    player.to(0);
    const heard = player.subscribe(() => {
      if (!player.read().playing && !wait) wait = window.setTimeout(() => setWalking(false), REST);
    });
    player.play();
    return () => {
      heard();
      clearTimeout(wait);
      player.stop();
    };
  }, [walking, player]);

  // Another size of stage is another first look.
  useEffect(() => {
    const el = host.current as HTMLDivElement;
    let timer = 0;
    const seen = () => {
      if (el.clientWidth)
        setSize(`${Math.round(el.clientWidth / 24)}x${Math.round(el.clientHeight / 24)}`);
    };
    seen();
    const watch = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(seen, 180);
    });
    watch.observe(el);
    return () => {
      clearTimeout(timer);
      watch.disconnect();
    };
  }, []);

  // The canvas opens at its own zoom; here the drawing takes the stage, standing still from the start.
  const boxes = useRef(picture.boxes);
  boxes.current = picture.boxes;
  const frame = useCallback(() => {
    const root = host.current;
    const view = root?.querySelector<HTMLElement>('.dl-view');
    const world = root?.querySelector<HTMLElement>('.dl-world');
    if (!root || !view || !world) return;
    // The entrance of the canvas is over at once: nothing on the page arrives by itself.
    for (const a of world.getAnimations({ subtree: true })) a.finish();
    // The world's own transform says where it stands (the stage may be at an angle).
    const stands = () => {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(
        world.style.transform,
      );
      return m ? { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) } : null;
    };
    // Wide, page.js says where to look, and the drawing's middle is the arrangement's own, so a box
    // the reader moved does not slide the rest. Narrow, the drawing takes the stage.
    const told = isNarrow ? null : viewNow();
    let k: number;
    let to: { x: number; y: number };
    // (the point of the drawing that goes to `to`: told, the middle of its top edge)
    let middle = { x: 400, y: 0 };
    if (told) {
      k = told.k;
      to = { x: told.x, y: told.top };
    } else {
      const all = [...boxes.current.values()];
      const left = Math.min(...all.map((b) => b.x));
      const top = Math.min(...all.map((b) => b.y));
      const wide = Math.max(...all.map((b) => b.x)) + BOX.w - left;
      const high = Math.max(...all.map((b) => b.y)) + BOX.h - top;
      const room = isNarrow ? INSET_NARROW : INSET;
      const w = view.clientWidth - room.left - room.right;
      const h = view.clientHeight - room.top - room.bottom;
      k = Math.min(MOST, w / wide, h / high);
      to = { x: room.left + w / 2, y: room.top + h / 2 };
      middle = { x: left + wide / 2, y: top + high / 2 };
    }
    let m = stands();
    if (!m) return;
    if (Math.abs(k / m.k - 1) > 0.002) {
      const at = view.getBoundingClientRect();
      view.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -Math.log(k / m.k) / 0.0016,
          clientX: at.left + at.width / 2,
          clientY: at.top + at.height / 2,
          bubbles: true,
          cancelable: true,
        }),
      );
      m = stands();
      if (!m) return;
    }
    canvas.current?.pan(to.x - (m.x + middle.x * m.k), to.y - (m.y + middle.y * m.k));
  }, [isNarrow]);

  // (after the canvas's own effects, which is where it starts to listen to the wheel)
  useEffect(() => {
    if (size) frame();
    addEventListener('dg:view', frame);
    return () => removeEventListener('dg:view', frame);
  }, [size, frame]);

  // Arrows are drawn things here, not stops for the keyboard: nothing can be done with one.
  useEffect(() => {
    for (const el of host.current?.querySelectorAll('.dl-edge[tabindex="0"]') ?? []) {
      el.setAttribute('tabindex', '-1');
      el.removeAttribute('role');
      el.removeAttribute('aria-pressed');
    }
  });

  const move = (moves: Positions) => {
    setWalking(false);
    const kept = Object.entries(moves).map(([id, p]) => [id, { x: p.x, y: p.y / lay.y }]);
    setOwn((o) => ({ ...o, ...Object.fromEntries(kept) }));
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move the box that has the focus
    <div
      ref={host}
      className={walking ? 'dl-root fig-root playing' : 'dl-root fig-root'}
      onKeyDown={(e) => {
        const id = (e.target as Element).closest('.dl-box')?.getAttribute('data-id');
        const step = e.shiftKey ? 48 : 12;
        const by = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        }[e.key];
        const at = id ? doc.positions[id] : undefined;
        if (!id || !by || !at) return;
        e.preventDefault();
        move({ [id]: { x: at.x + (by[0] as number), y: at.y + (by[1] as number) } });
      }}
    >
      {size ? (
        <DiagramCanvas
          key={`${size}${isNarrow}`}
          ref={canvas}
          drawn={drawn}
          dressed={picture.dressed}
          arrows={picture.arrows}
          zoneHues={picture.zoneHues}
          positions={doc.positions}
          stage="fig/"
          selection={NONE}
          pins={NO_PINS}
          editable={false}
          movable
          dimSame={false}
          renaming={undefined}
          inset={isNarrow ? INSET_NARROW : INSET}
          map={false}
          onSelect={nothing}
          onMove={move}
          onDropZone={nothing}
          onConnect={nothing}
          onRename={nothing}
          onRenamed={nothing}
          onAddBox={nothing}
          onZoom={nothing}
        />
      ) : null}
      <InWorld canvas=".fig-root">
        {walking ? <Playback picture={picture} on={on} player={player} theme={theme} /> : null}
      </InWorld>
    </div>
  );
}

// The canvas is made for a window of its own. On a page, the wheel, a swipe on the ground and the
// space bar are the page's: only a box is taken in the hand.
const fig = document.getElementById('fig') as HTMLElement;
fig.addEventListener('wheel', (e) => e.isTrusted && e.stopPropagation(), { capture: true });
fig.addEventListener(
  'pointerdown',
  (e) => {
    if (!(e.target as Element).closest('.dl-box')) e.stopPropagation();
  },
  true,
);
addEventListener('keydown', (e) => e.code === 'Space' && e.stopImmediatePropagation(), true);
addEventListener('keyup', (e) => e.code === 'Space' && e.stopImmediatePropagation(), true);

createRoot(document.getElementById('fig-app') as HTMLElement).render(<Figure />);
