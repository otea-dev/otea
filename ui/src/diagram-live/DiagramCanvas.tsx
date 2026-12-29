// The canvas of our own: one world moved and scaled by a single transform, the boxes as elements
// (so they are read, focused and styled as any control) and the zones and arrows in one drawing
// under them. Panning and zooming write one style; dragging writes the boxes held and their arrows.

import {
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Hue } from '../../../src/core/diagram-look.ts';
import { t } from '../i18n/i18n.ts';
import { F } from '../motion/curves.ts';
import { reduced } from '../motion/reduced.ts';
import { Box, mineTag, type Pin } from './Box.tsx';
import { boxHeight, boxWidth } from './box-size.ts';
import {
  COLUMN_MOST,
  clampK,
  clearHeading,
  fitClear,
  fitView,
  type Inset,
  levelOf,
  MIN_K,
  OPENS,
  toWorld,
  type View,
  viewOn,
  zoomAt,
} from './camera.ts';
import { captionsOf } from './captions.ts';
import { selectOnce } from './focus.ts';
import { FormShapes, FormText } from './forms/FormLayer.tsx';
import { inReading, type Scene, signOf, type Text } from './forms/scene.ts';
import { type Grip, Grips, gripOf, withoutTurn } from './Grips.tsx';
import {
  addBreak,
  carried,
  fractionAt,
  type Hand,
  moveEnd,
  moveRun,
  moveTurn,
  pathOf,
  snapTo,
  type Trace,
  traceOf,
} from './hand.ts';
import {
  BOX,
  LARGE,
  nameGround,
  type Positions,
  type Rect,
  setSpot,
  spotOf,
  union,
  zoneRects,
} from './layout.ts';
import { type Dressed, type DressedArrow, outlineOf } from './looks.ts';
import { frameOf, Minimap, mapBounds } from './Minimap.tsx';
import {
  type Drawn,
  type DrawnEdge,
  type DrawnNode,
  keyOf,
  type Point,
  type Target,
} from './model.ts';
import { settlePins } from './pins.ts';
import {
  groundOf,
  type Route,
  reshapedRoute,
  rounded,
  routeAll,
  type Shaped,
  spreadLabels,
  wordsWidth,
} from './route.ts';
import { arrive, change, type Snapshot, settle, unchanged } from './stage-motion.ts';

export type CanvasHandle = {
  fit: () => void;
  zoom: (factor: number) => void;
  pan: (dx: number, dy: number) => void;
  focus: (t: Target) => void;
  // After what is drawn changed: fits it only when no box is left in sight.
  keepInSight: () => void;
  // Moves just enough for a box to be clear of the floating controls.
  reveal: (id: string) => void;
  // The middle of what is in sight, in the world.
  center: () => Point;
  // Boxes already standing where they are about to be written: nothing to show for them.
  settled: (moves: Positions) => void;
  // Where a box stands, in the world.
  boxRect: (id: string) => Rect | undefined;
  // Brings a part of the drawing into view, over `bottom` px of the window, only as far as it needs
  // to: nothing moves while it is in sight at a size that reads, or while the person holds the
  // drawing. False when it cannot all be read at once (`try`: then nothing moves either).
  // `least`: how small it may go so that all of `r` is in view, where the usual would not fit it.
  show: (
    r: Rect,
    how: { bottom: number; ms?: number; try?: boolean; least?: number | undefined },
  ) => boolean;
  // All that is drawn.
  whole: () => Rect;
  // Remembers the view; the answer goes back to it, unless the person moved the drawing since.
  keep: () => () => void;
};

type Props = {
  ref: Ref<CanvasHandle>;
  drawn: Drawn;
  // How each box, arrow and zone is drawn (looks.ts).
  dressed: ReadonlyMap<string, Dressed>;
  arrows: ReadonlyMap<string, DressedArrow>;
  zoneHues: ReadonlyMap<string, Hue>;
  positions: Positions;
  // Names the picture (sample and round): when it changes, the change is shown.
  stage: string;
  selection: ReadonlySet<string>;
  pins: ReadonlyMap<string, Pin[]>;
  // The desk: boxes move, connect and rename. A phone only looks, asks and notes.
  // Changes can be asked for.
  editable: boolean;
  // Boxes can be carried and picked together: layout, asked of nobody.
  movable: boolean;
  dimSame: boolean;
  renaming: Target | undefined;
  // What the floating controls cover, so fitting and focusing keep clear of them.
  inset: Inset;
  map: boolean;
  onSelect: (keys: Set<string>) => void;
  onMove: (moves: Positions) => void;
  // Arrows shaped by hand (hand.ts): layout, like the positions. With `onHand`, the one arrow
  // chosen has its handles when `shapeable` holds it; without it they are only drawn.
  hands?: ReadonlyMap<string, Hand> | undefined;
  shapeable?: ReadonlySet<string> | undefined;
  onHand?: ((edge: string, hand: Hand | undefined) => void) | undefined;
  // Something asked of an arrow that cannot be done.
  onRefused?: ((text: string) => void) | undefined;
  onDropZone: (node: string, zone: string, at: Point) => void;
  onConnect: (from: string, to: string) => void;
  onRename: (target: Target) => void;
  onRenamed: (target: Target, label: string | undefined) => void;
  onAddBox: (at: Point) => void;
  onZoom: (percent: number) => void;
  // The three below are for the website's playground: without them the canvas is the app's.
  // An end of a shaped arrow dragged onto another box asks to reach that one.
  onReconnect?: ((edge: string, end: 'from' | 'to', node: string) => void) | undefined;
  // What comes over the drawing is made room for, however the view stands (the app does it only on the
  // desk, and only where fitting left the view).
  fitRoom?: boolean | undefined;
  // A narrow window on one column of boxes: it opens as wide as the window, read from the top.
  column?: boolean | undefined;
  // A picture of the diagram, outside the reader: it opens whole, however small, and writes on each
  // box all it says.
  still?: boolean | undefined;
  // Drawn in the world, over the diagram: it pans and zooms with it.
  overlay?: React.ReactNode;
  // Of a sequence, a timeline or a comparison (forms/): what it draws besides the boxes, and where
  // its messages go. `positions` are the scene's.
  scene?: Scene | undefined;
  // A phone's window: words a step larger.
  narrow?: boolean | undefined;
  // A conversation's drawing in a narrow room: its caption stands over it as wide as it, and a
  // story frames its step whole, however small that reads.
  slim?: boolean | undefined;
  // It never opens smaller than this: where it does not fit, it opens on its start.
  floor?: number | undefined;
  // How much of the drawing's width is seen, in the world: its title and caption keep within it.
  across?: number | undefined;
  // The person placed boxes of it: its arrows are found as they were for them (route.ts).
  arranged?: boolean | undefined;
  // The person moved or zoomed the drawing themselves.
  onByHand?: (() => void) | undefined;
};

type Gesture = {
  start: Point;
  last: Point;
  moved: boolean;
  tap: { key: string | undefined; shift: boolean };
} & (
  | { t: 'pan'; view: View }
  | { t: 'drag'; ids: string[]; from: Positions; to: Positions; over?: string | undefined }
  | { t: 'marquee'; base: Set<string> }
  | { t: 'connect'; from: string; at: Point; over?: string | undefined }
  | {
      t: 'shape';
      id: string;
      grip: Grip;
      trace: Trace;
      hand: Hand | undefined;
      next?: Hand | undefined;
      over?: string | undefined;
    }
);

const NO_HANDS: ReadonlyMap<string, Hand> = new Map();

// How near, on screen, a stretch is pulled into line.
const SNAP = 7;

// A box where it stands, as tall as it is; a taller one is a plain sheet, with no shape's edge.
const rectOf = (
  p: Point,
  shape?: Pick<Shaped, 'edge' | 'bleed'>,
  h: number = BOX.h,
  w: number = BOX.w,
): Shaped => ({
  x: p.x,
  y: p.y,
  w,
  h,
  edge: h === BOX.h && w === BOX.w ? shape?.edge : undefined,
  bleed: h === BOX.h && w === BOX.w ? shape?.bleed : undefined,
});

const UNWIRED: Map<string, Route> = new Map();

const inside = (p: Point, r: Rect) =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

export function DiagramCanvas({
  ref,
  drawn,
  dressed,
  arrows,
  zoneHues,
  positions,
  stage,
  selection,
  pins,
  editable,
  movable,
  dimSame,
  renaming,
  inset,
  map,
  onSelect,
  onMove,
  onDropZone,
  onConnect,
  onRename,
  onRenamed,
  onAddBox,
  onZoom,
  hands = NO_HANDS,
  shapeable,
  onHand,
  onRefused,
  onReconnect,
  fitRoom,
  column,
  still,
  overlay,
  scene,
  narrow,
  slim,
  floor,
  across,
  arranged,
  onByHand,
}: Props) {
  // What a hand moved is counted, so a view is never given back over the person's own.
  const moved = useRef(0);
  const told = useRef(onByHand);
  told.current = onByHand;
  const byHand = useRef(() => {
    moved.current++;
    told.current?.();
  });
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const frame = useRef<SVGRectElement>(null);
  const over = useRef<SVGPathElement>(null);
  const marquee = useRef<SVGRectElement>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const size = useRef({ w: 0, h: 0 });
  const flight = useRef(0);
  // The camera is still where fitting left it: a resize fits again.
  const fitted = useRef(true);
  // The camera is still where opening left it: a resize opens again.
  const opened = useRef(true);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const space = useRef(false);
  const insetNow = useRef(inset);
  insetNow.current = inset;
  const percent = useRef(0);
  const [hover, setHover] = useState<string | undefined>();

  const { nodes, edges, zones } = drawn;
  const boxes = useMemo(() => {
    const m = new Map<string, Shaped>();
    for (const n of nodes) {
      const p = spotOf(positions, n.id);
      if (p)
        m.set(
          n.id,
          rectOf(p, outlineOf(n.kind, dressed.get(n.id)?.shape), boxHeight(n), boxWidth(n)),
        );
    }
    return m;
  }, [nodes, positions, dressed]);
  // A form draws its own grounds, one zone perhaps in several.
  const zoned = useMemo(
    () =>
      scene
        ? new Map(scene.grounds.map((g) => [g.key, g.rect]))
        : zoneRects(nodes, zones, positions),
    [nodes, zones, positions, scene],
  );
  const names = useMemo(
    () =>
      scene
        ? []
        : zones.flatMap((z) => {
            const r = zoned.get(z.id);
            return r ? [nameGround(r, z.label)] : [];
          }),
    [zones, zoned, scene],
  );
  const heads = useRef<HTMLDivElement>(null);
  const sceneNow = useRef(scene);
  sceneNow.current = scene;
  // In a large diagram the boxes are drawn first and what joins them on the frame after.
  const large = nodes.length > LARGE;
  const [wired, setWired] = useState(!large);
  useEffect(() => {
    if (wired) return;
    let timer = 0;
    const next = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setWired(true));
    });
    return () => {
      cancelAnimationFrame(next);
      window.clearTimeout(timer);
    };
  }, [wired]);
  // Set on the element before anything measures it, so hundreds of names are never laid out only to
  // be put away.
  const [firstLevel] = useState(() => (large ? 'far' : undefined));
  const detailed = useRef(false);
  // The arrow being shaped, as it stands under the pointer.
  const [draft, setDraft] = useState<{ id: string; hand: Hand }>();
  const handed = useMemo(
    () => (draft ? new Map(hands).set(draft.id, draft.hand) : hands),
    [hands, draft],
  );
  // The arrow with handles: the only thing chosen.
  const [only] = selection;
  const chosenEdge = selection.size === 1 && only?.startsWith('e:') ? only.slice(2) : undefined;
  const shaping =
    onHand && movable && chosenEdge !== undefined && shapeable?.has(chosenEdge)
      ? chosenEdge
      : undefined;
  const shapingNow = useRef(shaping);
  shapingNow.current = shaping;
  // The handles keep their size on screen: the zoom the camera rests at.
  const [rested, setRested] = useState(1);
  useEffect(() => {
    if (shaping) setRested(view.current.k);
  }, [shaping]);
  const standingRoutes = useMemo(
    () =>
      scene?.routes ??
      (wired ? routeAll(boxes, edges, undefined, names, undefined, hands, arranged) : UNWIRED),
    [wired, boxes, edges, names, hands, scene, arranged],
  );
  // While an arrow is held only it is drawn again.
  const routes = useMemo(() => {
    const edge = draft && edges.find((e) => e.id === draft.id);
    const route = edge && standingRoutes.get(edge.id);
    const a = edge && boxes.get(edge.from);
    const b = edge && boxes.get(edge.to);
    if (!draft || !route || !a || !b) return standingRoutes;
    return new Map(standingRoutes).set(draft.id, reshapedRoute(route, draft.hand, a, b));
  }, [standingRoutes, draft, edges, boxes]);
  const words = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of edges) if (e.label) m.set(e.id, signOf(e) + e.label);
    return m;
  }, [edges]);
  // Arrows' words keep off what is already written: boxes, zone names and the name a box had.
  const labels = useMemo(() => {
    // A sequence places its own words.
    if (scene?.routes) return new Map<string, Route['label']>();
    const written = [...boxes.values()].map(groundOf);
    written.push(...names);
    for (const n of nodes) {
      const r = boxes.get(n.id);
      if (!r) continue;
      if (n.was) written.push({ x: r.x + 12, y: r.y + r.h + 2, w: 190, h: 16 });
      // The tag over its top edge and the numbers on its corner.
      if (n.mark || n.mine.length) written.push({ x: r.x + r.w - 104, y: r.y - 10, w: 90, h: 19 });
      const held = pins.get(keyOf({ node: n.id }))?.length;
      if (held) written.push({ x: r.x - 8, y: r.y - 11, w: held * 21, h: 21 });
    }
    const pinned = new Map<string, number>();
    for (const e of edges) {
      const held = pins.get(keyOf({ edge: e.id }))?.length;
      if (held) pinned.set(e.id, held);
    }
    return spreadLabels(routes, words, written, pinned);
  }, [routes, words, boxes, nodes, edges, names, pins, scene]);
  const drawing = useMemo(() => {
    if (scene) return scene.bounds;
    // An arrow may run out past every box: one shaped by hand, and in a drawing nobody arranged
    // any that had to go round.
    const far = [...routes.values()].flatMap((r) =>
      r.hand || !arranged ? r.points.map((p) => ({ x: p.x - 2, y: p.y - 2, w: 4, h: 4 })) : [],
    );
    return (
      union([...[...boxes.values()].map(groundOf), ...zoned.values(), ...far]) ?? {
        x: 0,
        y: 0,
        w: 1,
        h: 1,
      }
    );
  }, [boxes, zoned, routes, scene, arranged]);
  const captions = useMemo(
    () => captionsOf(drawn, drawing, !!narrow, across ?? (slim ? 250 : undefined)),
    [drawn, drawing, narrow, across, slim],
  );
  const captioned = !!(captions.title || captions.why);
  const all = useMemo(
    () =>
      union([drawing, ...[captions.title, captions.why].filter((r) => r !== undefined)]) as Rect,
    [drawing, captions],
  );
  const bounds = useMemo(() => mapBounds(all), [all]);
  const allNow = useRef(all);
  allNow.current = all;
  const headingNow = useRef(captions.title);
  headingNow.current = captions.title;
  // What no control may cover: the zones' names, and each box, with the name it had before when
  // that stands under it.
  const shownNow = useRef<Rect[]>([]);
  shownNow.current = [
    ...names,
    ...(scene || captioned ? [all] : []),
    ...nodes.flatMap((n) => {
      const box = boxes.get(n.id);
      if (!box) return [];
      const r = groundOf(box);
      return [n.was ? { ...r, h: r.h + 18 } : r];
    }),
  ];
  // The desk, where the map stands and controls float over the drawing.
  const desk = useRef(map);
  desk.current = map;

  // ---- the camera ----
  // How much is written on a box follows how far the camera is. Changing it restyles every box, so
  // it is done when the camera rests, not on each step of a zoom.
  const rest = useRef(0);
  const detail = useCallback(() => {
    const { k } = view.current;
    const el = root.current;
    if (!el || !world.current) return;
    const level = still ? 'near' : levelOf(k);
    if (el.dataset.level !== level) el.dataset.level = level;
    const zs = still ? '1' : `${Math.round(Math.min(7, Math.max(1, 0.72 / k)) * 4) / 4}`;
    if (world.current.style.getPropertyValue('--zs') !== zs)
      world.current.style.setProperty('--zs', zs);
    world.current.style.setProperty('--ik', `${Math.round((1 / k) * 100) / 100}`);
    if (shapingNow.current) setRested(k);
    settlePins(el, k);
  }, [still]);

  // A sequence's participants and a comparison's options stay at the top while the rest is read.
  const stick = useCallback(() => {
    const layer = heads.current;
    const form = sceneNow.current;
    if (!layer || !form) return;
    const v = view.current;
    const top = still ? 0 : Math.max(8, insetNow.current.top);
    const { heads: held, bounds: whole } = form;
    const by = still
      ? 0
      : Math.max(0, Math.min((top - v.y) / v.k - held.top, whole.y + whole.h - held.foot - 120));
    layer.style.transform = by ? `translateY(${by}px)` : '';
    layer.toggleAttribute('data-stuck', by > 0);
  }, [still]);

  const apply = useCallback(() => {
    const v = view.current;
    const el = root.current;
    if (!el || !world.current) return;
    world.current.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
    // The dotted ground moves with the world, its dots never closer than 14 px.
    let dot = 22 * v.k;
    while (dot < 14) dot *= 2;
    el.style.backgroundSize = `${dot}px ${dot}px`;
    el.style.backgroundPosition = `${v.x}px ${v.y}px`;
    stick();
    window.clearTimeout(rest.current);
    if (detailed.current) rest.current = window.setTimeout(detail, 90);
    else {
      detailed.current = true;
      detail();
    }
    const p = Math.round(v.k * 100);
    if (p !== percent.current) {
      percent.current = p;
      onZoom(p);
    }
    // The small map is for what is out of sight: off the window, or under the list or a card. Its
    // frame is what is in sight by that same measure, never the window behind the list.
    const a = allNow.current;
    const i = insetNow.current;
    const left = i.left > 100 ? i.left - 16 : 0;
    const right = size.current.w - (i.right > 100 ? i.right - 16 : 0);
    const f = frame.current;
    if (f) {
      const r = frameOf({ ...v, x: v.x - left }, { w: right - left, h: size.current.h });
      f.setAttribute('x', `${r.x}`);
      f.setAttribute('y', `${r.y}`);
      f.setAttribute('width', `${r.w}`);
      f.setAttribute('height', `${r.h}`);
    }
    el.toggleAttribute(
      'data-whole',
      a.x * v.k + v.x >= left - 1 &&
        (a.x + a.w) * v.k + v.x <= right + 1 &&
        a.y * v.k + v.y >= -1 &&
        (a.y + a.h) * v.k + v.y <= size.current.h + 1,
    );
  }, [onZoom, detail, stick]);

  const stop = useCallback(() => cancelAnimationFrame(flight.current), []);
  // The camera travels as a surface does; with less motion it is just there.
  const flyTo = useCallback(
    (to: View, ms = 620) => {
      stop();
      const from = view.current;
      if (reduced()) {
        view.current = to;
        apply();
        return;
      }
      const mid = { x: size.current.w / 2, y: size.current.h / 2 };
      const a = toWorld(from, mid);
      const b = toWorld(to, mid);
      let t0: number | undefined;
      const tick = (now: number) => {
        t0 ??= now;
        const t = F.settle(Math.min(1, (now - t0) / ms));
        const k = from.k * (to.k / from.k) ** t;
        const c = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        view.current = { k, x: mid.x - c.x * k, y: mid.y - c.y * k };
        apply();
        if (now - t0 < ms) flight.current = requestAnimationFrame(tick);
      };
      flight.current = requestAnimationFrame(tick);
    },
    [apply, stop],
  );
  const fitted_ = useCallback(() => {
    const covers = desk.current && root.current ? coversOf(root.current) : [];
    return fitClear(allNow.current, size.current, insetNow.current, shownNow.current, covers);
  }, []);
  // How it opens: never so far out that a box's name cannot be read. A diagram that does not fit at
  // that zoom opens on what changed, or where the flow starts; «Fit» shows all of it.
  const changedNow = useRef<Rect[]>([]);
  const columnNow = useRef(column);
  columnNow.current = column;
  const startNow = useRef<Rect>(undefined);
  const first = (list: readonly DrawnNode[]) =>
    list.flatMap((n) => boxes.get(n.id) ?? []).sort((a, b) => a.x + a.y - (b.x + b.y));
  changedNow.current = first(nodes.filter((n) => n.mark || n.mine.length));
  // In a sequence the messages are what changes: where each one runs.
  if (scene?.routes)
    changedNow.current.push(
      ...edges.flatMap((e) =>
        e.mark || e.mine.length ? (boundsOfRoute(scene.routes?.get(e.id)) ?? []) : [],
      ),
    );
  const entered = new Set(edges.map((e) => e.to));
  startNow.current = first(nodes.filter((n) => !entered.has(n.id)))[0] ?? first(nodes)[0];
  const opening = useCallback((): View => {
    const all = fitted_();
    if (floor !== undefined && size.current.w) {
      fitted.current = all.k >= floor;
      if (fitted.current) return all;
      const r = allNow.current;
      const i = insetNow.current;
      const free = size.current.w - i.left - i.right;
      const tall = size.current.h - i.top - i.bottom;
      const k = Math.max(floor, Math.min(1, free / r.w));
      return {
        k,
        x: i.left + Math.max(0, (free - r.w * k) / 2) - r.x * k,
        y: i.top + Math.max(0, (tall - r.h * k) / 2) - r.y * k,
      };
    }
    if (still) {
      fitted.current = true;
      return all;
    }
    const changed = union(changedNow.current);
    const i = insetNow.current;
    // A form is read from its start, at a size that reads: as wide as the window takes it, and the
    // rest by moving along it.
    if (sceneNow.current) {
      const r = allNow.current;
      const room = { ...i, top: Math.max(i.top, 60), bottom: Math.max(i.bottom, 60) };
      const free = size.current.w - room.left - room.right;
      const tall = size.current.h - room.top - room.bottom;
      const { least } = sceneNow.current;
      fitted.current = all.k >= least || !size.current.w;
      if (fitted.current) return all;
      const k = Math.max(least, Math.min(1, free / r.w));
      const at = {
        k,
        x: r.w * k <= free ? room.left + (free - r.w * k) / 2 - r.x * k : room.left - r.x * k,
        y: r.h * k <= tall ? room.top + (tall - r.h * k) / 2 - r.y * k : room.top - r.y * k,
      };
      const first_ = changedNow.current[0];
      // What changed out of sight is brought in, a little below the heads.
      if (first_) {
        if ((first_.y + first_.h) * k + at.y > size.current.h - room.bottom)
          at.y = room.top + 120 - first_.y * k;
        if ((first_.x + first_.w) * k + at.x > size.current.w - room.right)
          at.x = room.left + 24 - first_.x * k;
      }
      return at;
    }
    if (columnNow.current) {
      const r = allNow.current;
      const free = size.current.w - i.left - i.right;
      const k = clampK(Math.min(free / r.w, COLUMN_MOST));
      if (k > all.k) {
        fitted.current = false;
        const first_ = changedNow.current[0];
        const below = first_ && (first_.y + first_.h - r.y) * k > size.current.h - i.top - i.bottom;
        const top = {
          k,
          x: i.left + (free - r.w * k) / 2 - r.x * k,
          y: i.top - (below ? first_.y - 8 : r.y) * k,
        };
        return clearHeading(top, headingNow.current, first_, size.current, i);
      }
    }
    // Clear of the controls over the top and the bottom edge.
    const room = { ...i, top: Math.max(i.top, 60), bottom: Math.max(i.bottom, 60) };
    // All that changed when it fits in sight at that zoom, else the first of it.
    const fits =
      changed &&
      changed.w * OPENS <= size.current.w - room.left - room.right &&
      changed.h * OPENS <= size.current.h - room.top - room.bottom;
    const at = fits ? changed : (changedNow.current[0] ?? startNow.current);
    fitted.current = all.k >= OPENS || !at || !size.current.w;
    if (fitted.current) return all;
    const on = viewOn(allNow.current, at as Rect, size.current, room, OPENS);
    return clearHeading(on, headingNow.current, at as Rect, size.current, room);
  }, [fitted_, still, floor]);
  const go = useCallback(
    (to: View) => {
      stop();
      fitted.current = false;
      opened.current = false;
      view.current = to;
      apply();
    },
    [apply, stop],
  );

  // What a drag or a nudge already shows is not shown again as a change.
  const snapshot = useRef<Snapshot | null>(null);
  const settled = useCallback(
    (moves: Positions) => {
      const s = snapshot.current;
      const el = world.current;
      if (!s || !el) return;
      for (const [id, p] of Object.entries(moves)) {
        const was = s.boxes.get(id);
        if (was) s.boxes.set(id, { ...was, x: p.x, y: p.y });
      }
      // All of them: setting overlapping runs apart looks at every arrow.
      const rects = new Map<string, Shaped>();
      for (const [id, b] of s.boxes) rects.set(id, rectOf(b, boxes.get(id), boxes.get(id)?.h));
      const going = new Map([...handed, ...carried(edges, handed, movedBy(positions, moves))]);
      for (const [id, r] of routeAll(rects, edges, undefined, names, undefined, going, arranged)) {
        const was = s.edges.get(id);
        if (was) s.edges.set(id, { ...was, d: r.d });
      }
    },
    [edges, boxes, names, handed, positions, arranged],
  );

  useImperativeHandle(
    ref,
    () => ({
      fit: () => {
        byHand.current?.();
        fitted.current = true;
        opened.current = false;
        flyTo(fitted_());
      },
      boxRect: (id) => boxes.get(id),
      whole: () => allNow.current,
      keep: () => {
        const was = { ...view.current };
        const [fit, open, at] = [fitted.current, opened.current, moved.current];
        return () => {
          if (moved.current !== at) return;
          fitted.current = fit;
          opened.current = open;
          flyTo(was);
        };
      },
      show: (r, how) => {
        if (gesture.current) return true;
        const v = view.current;
        // Where it may not open small (`floor`), a step is not framed smaller either, while it fits.
        const least = how.least ?? floor ?? sceneNow.current?.least ?? 0.8;
        const form = sceneNow.current;
        // Where it must go small to hold everything, the margins at the sides go thin too.
        const side = how.least === undefined ? 14 : 6;
        // A sequence's heads stay at the top: what is under them is brought below them.
        const held =
          form?.heads.boxes.size && r.y > form.heads.foot ? form.heads.foot - form.heads.top : 0;
        const room = (k: number) => ({
          top: 14 + held * k,
          right: side,
          bottom: how.bottom,
          left: side,
        });
        const free = (k: number) => {
          const i = room(k);
          return { i, w: size.current.w - i.left - i.right, h: size.current.h - i.top - i.bottom };
        };
        const now = free(v.k);
        const x = r.x * v.k + v.x;
        const y = r.y * v.k + v.y;
        const seen =
          v.k >= least - 0.001 &&
          x >= now.i.left - 1 &&
          y >= now.i.top - 1 &&
          x + r.w * v.k <= now.i.left + now.w + 1 &&
          y + r.h * v.k <= now.i.top + now.h + 1;
        if (seen) return true;
        const max = free(least);
        const most = Math.min(max.w / r.w, max.h / r.h);
        const read = Math.max(least, Math.min(slim || v.k < least ? 1 : v.k, most));
        const k = clampK(slim && !how.try ? Math.min(read, most) : read);
        const f = free(k);
        const fits = r.w * k <= f.w + 1 && r.h * k <= f.h + 1;
        if (!fits && how.try) return false;
        fitted.current = false;
        opened.current = false;
        flyTo(
          {
            k,
            x: fits ? f.i.left + (f.w - r.w * k) / 2 - r.x * k : f.i.left - r.x * k,
            y: fits ? f.i.top + (f.h - r.h * k) / 2 - r.y * k : f.i.top - r.y * k,
          },
          how.ms ?? 760,
        );
        return fits;
      },
      zoom: (factor) => {
        byHand.current?.();
        fitted.current = false;
        opened.current = false;
        const i = insetNow.current;
        const mid = {
          x: (size.current.w + i.left - i.right) / 2,
          y: (size.current.h + i.top - i.bottom) / 2,
        };
        flyTo(zoomAt(view.current, mid, factor), 360);
      },
      pan: (dx, dy) => {
        byHand.current?.();
        go({ ...view.current, x: view.current.x + dx, y: view.current.y + dy });
      },
      focus: (t) => {
        let r: Rect | undefined;
        if ('node' in t) r = boxes.get(t.node);
        else if (scene?.routes) r = boundsOfRoute(scene.routes.get(t.edge));
        else {
          const e = edges.find((x) => x.id === t.edge);
          const a = e && boxes.get(e.from);
          const b = e && boxes.get(e.to);
          r = a && b ? union([a, b]) : undefined;
        }
        if (!r) return;
        fitted.current = false;
        opened.current = false;
        // A form's words keep their least size on screen.
        const least = sceneNow.current?.least ?? 0.6;
        const k = clampK(Math.max(view.current.k, 'node' in t ? 0.9 : least));
        const i = insetNow.current;
        const room = fitView(r, size.current, i, k);
        flyTo(room);
      },
      reveal: (id) => {
        const r = boxes.get(id);
        // Fitted, everything is already in the clear.
        if (!r || fitted.current) return;
        const v = view.current;
        const i = insetNow.current;
        const x = r.x * v.k + v.x;
        const y = r.y * v.k + v.y;
        const over_ = (from: number, long: number, lo: number, hi: number) =>
          from < lo ? lo - from : from + long > hi ? Math.max(lo - from, hi - from - long) : 0;
        const dx = over_(x, r.w * v.k, i.left, size.current.w - i.right);
        const dy = over_(y, r.h * v.k, i.top, size.current.h - i.bottom);
        if (!dx && !dy) return;
        fitted.current = false;
        opened.current = false;
        flyTo({ k: v.k, x: v.x + dx, y: v.y + dy }, 440);
      },
      // What is drawn changed. A view the camera chose is chosen again, clear of what now covers
      // part of the window; one the person set moves only if no box is left in it.
      keepInSight: () => {
        if (fitted.current || opened.current) {
          flyTo(opening());
          return;
        }
        const v = view.current;
        const seen = [...boxes.values()].some((r) => {
          const x = r.x * v.k + v.x;
          const y = r.y * v.k + v.y;
          return x < size.current.w && x + r.w * v.k > 0 && y < size.current.h && y + r.h * v.k > 0;
        });
        if (!seen) flyTo(fitted_());
      },
      center: () => toWorld(view.current, { x: size.current.w / 2, y: size.current.h / 2 }),
      settled,
    }),
    [boxes, edges, flyTo, fitted_, opening, go, settled, scene, slim, floor],
  );

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    size.current = { w: el.clientWidth, h: el.clientHeight };
    view.current = opening();
    apply();
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === size.current.w && el.clientHeight === size.current.h) return;
      size.current = { w: el.clientWidth, h: el.clientHeight };
      if (opened.current) view.current = opening();
      else if (fitted.current) view.current = fitted_();
      apply();
    });
    watch.observe(el);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(flight.current);
      window.clearTimeout(rest.current);
    };
  }, [apply, fitted_, opening]);

  const selected = useRef(selection);
  selected.current = selection;
  const onStage = useRef({ boxes, routes });
  onStage.current = { boxes, routes };
  // `fitRoom`: a view the camera chose is fitted into what is left, when some of the drawing would be under
  // what came; one the person set only slides, as little as shows what is chosen.
  const makeRoom = useCallback(
    (grew: boolean) => {
      const v = view.current;
      const i = insetNow.current;
      const clear = (r: Rect) =>
        r.x * v.k + v.x >= i.left - 1 &&
        (r.x + r.w) * v.k + v.x <= size.current.w - i.right + 1 &&
        r.y * v.k + v.y >= i.top - 1 &&
        (r.y + r.h) * v.k + v.y <= size.current.h - i.bottom + 1;
      if (fitted.current || opened.current) {
        if (grew && clear(allNow.current)) return;
        opened.current = false;
        fitted.current = true;
        flyTo(fitted_(), 440);
        return;
      }
      if (!grew) return;
      const chosen = union(
        [...selected.current].flatMap((key) => {
          if (key.startsWith('n:')) return onStage.current.boxes.get(key.slice(2)) ?? [];
          const points = onStage.current.routes.get(key.slice(2))?.points ?? [];
          return points.map((p) => ({ ...p, w: 0, h: 0 }));
        }),
      );
      if (!chosen || clear(chosen)) return;
      const slide = (from: number, long: number, lo: number, hi: number) =>
        from < lo ? lo - from : from + long > hi ? Math.max(lo - from, hi - from - long) : 0;
      const dx = slide(chosen.x * v.k + v.x, chosen.w * v.k, i.left, size.current.w - i.right);
      const dy = slide(chosen.y * v.k + v.y, chosen.h * v.k, i.top, size.current.h - i.bottom);
      flyTo({ k: v.k, x: v.x + dx, y: v.y + dy }, 440);
    },
    [flyTo, fitted_],
  );

  // A list, a card or the bar of changes came or went: still fitted, it makes room.
  const room = `${inset.top} ${inset.right} ${inset.bottom} ${inset.left}`;
  const roomed = useRef({ room, inset });
  useEffect(() => {
    const was = roomed.current;
    if (was.room === room) return;
    const i = insetNow.current;
    roomed.current = { room, inset: i };
    if (fitRoom) {
      makeRoom(
        i.top > was.inset.top ||
          i.right > was.inset.right ||
          i.bottom > was.inset.bottom ||
          i.left > was.inset.left,
      );
      return;
    }
    if (!desk.current || !fitted.current) return;
    const to = fitted_();
    // Never shrunk past reading to make room: what is chosen is brought clear by a slide instead.
    if (to.k >= Math.min(view.current.k, sceneNow.current?.least ?? OPENS)) flyTo(to, 440);
    else fitted.current = false;
  }, [room, flyTo, fitted_, fitRoom, makeRoom]);

  // The map is drawn again: its frame is written again.
  useLayoutEffect(() => {
    apply();
    stick();
  });

  // ---- the change of picture ----
  const handsSeen = useRef(handed);
  useLayoutEffect(() => {
    const el = world.current;
    if (!el || !wired) return;
    const now: Snapshot = {
      stage,
      boxes: new Map(
        nodes.map((n) => [
          n.id,
          {
            x: spotOf(positions, n.id)?.x ?? 0,
            y: spotOf(positions, n.id)?.y ?? 0,
            mark: n.mine.join() || (n.mark ?? ''),
          },
        ]),
      ),
      edges: new Map(
        edges.map((e) => [
          e.id,
          { d: routes.get(e.id)?.d ?? '', mark: e.mine.join() || (e.mark ?? '') },
        ]),
      ),
      zones: zoned,
    };
    const was = snapshot.current;
    snapshot.current = now;
    // An arrow the person shapes is where they put it: nothing to show them arriving.
    const reshaped = handsSeen.current !== handed;
    handsSeen.current = handed;
    if (!was) arrive(el, now);
    else if (unchanged(was, now) || (reshaped && was.stage === stage)) return;
    else if (was.stage.split('/')[0] !== stage.split('/')[0]) {
      // Another diagram altogether: fit it and let it arrive. A flight still on its way to the one
      // before would win over the fit.
      stop();
      settle(el);
      opened.current = true;
      view.current = opening();
      apply();
      arrive(el, now);
    } else {
      change(el, was, now);
      if (was.stage !== stage && fitted.current) flyTo(fitted_(), 760);
    }
  }, [
    wired,
    stage,
    nodes,
    edges,
    positions,
    routes,
    handed,
    zoned,
    apply,
    stop,
    flyTo,
    fitted_,
    opening,
  ]);

  // ---- wheel and space ----
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      // A still picture leaves the wheel and the keys to the page it is on.
      if ((e.target as Element).closest('.dl-float') || el.closest('[data-flat]')) return;
      e.preventDefault();
      byHand.current?.();
      const r = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 24 : 1;
      if (e.shiftKey && !e.ctrlKey) {
        go({ ...view.current, x: view.current.x - (e.deltaY || e.deltaX) * unit });
        return;
      }
      // A trackpad pinch comes as a wheel with Ctrl held, in small steps.
      const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0016));
      go(zoomAt(view.current, { x: e.clientX - r.left, y: e.clientY - r.top }, factor));
    };
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || el.closest('[data-flat]')) return;
      const t = e.target as Element;
      if (t.closest('input, textarea, button, select, [role="button"]')) return;
      space.current = e.type === 'keydown';
      el.toggleAttribute('data-space', space.current);
      e.preventDefault();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    return () => {
      el.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
    };
  }, [go]);

  // ---- dragging ----
  // Writes the boxes held and their arrows where they are now, without a render.
  const paint = useCallback(
    (ids: readonly string[], at: Positions) => {
      const el = world.current;
      if (!el) return;
      const moved = new Map(boxes);
      for (const id of ids) {
        const p = spotOf(at, id);
        if (!p) continue;
        moved.set(id, rectOf(p, boxes.get(id), boxes.get(id)?.h));
        const box = el.querySelector<HTMLElement>(`.dl-box[data-id="${CSS.escape(id)}"]`);
        if (box) box.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }
      const held = new Set(ids);
      const attached = new Set(
        edges.filter((e) => held.has(e.from) || held.has(e.to)).map((e) => e.id),
      );
      const going = handed.size
        ? new Map([...handed, ...carried(edges, handed, movedBy(positions, at))])
        : handed;
      for (const [id, r] of routeAll(moved, edges, attached, names, routes, going))
        write(el, id, r);
    },
    [boxes, edges, names, routes, handed, positions],
  );

  // ---- shaping an arrow ----
  // The arrow as it stands, ready to be shaped.
  function standingPath(id: string): Trace | undefined {
    const edge = edges.find((x) => x.id === id);
    const route = routes.get(id);
    const a = edge && boxes.get(edge.from);
    const b = edge && boxes.get(edge.to);
    if (!route || !a || !b) return undefined;
    const path = handed.get(id)?.path;
    return path
      ? traceOf(path, a, b)
      : { points: route.points, from: route.ports[0].side, to: route.ports[1].side, a, b };
  }

  // What a press on an arrow takes hold of: its words, or the stretch under it.
  function graspOf(target: Element, trace: Trace, at: Point): Grip {
    if (target.closest('.dl-label')) return { t: 'label' };
    const p = toWorld(view.current, at);
    let best = 0;
    let near = Number.POSITIVE_INFINITY;
    for (let i = 0; i < trace.points.length - 1; i++) {
      const a = trace.points[i] as Point;
      const b = trace.points[i + 1] as Point;
      const x = Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), p.x));
      const y = Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), p.y));
      const far = Math.hypot(x - p.x, y - p.y);
      if (far < near) {
        near = far;
        best = i;
      }
    }
    return { t: 'run', i: best };
  }

  // The places a stretch is pulled into line with: box middles, the arrow's own stretches, and the
  // other arrows, on them or at an even gap.
  function targets(id: string, trace: Trace, axis: 'x' | 'y', skip: readonly number[]) {
    const out: number[] = [];
    for (const r of boxes.values()) out.push(axis === 'x' ? r.x + r.w / 2 : r.y + r.h / 2);
    for (const [edge, r] of routes) {
      const points = edge === id ? trace.points : r.points;
      for (let i = 0; i < points.length - 1; i++) {
        const p = points[i] as Point;
        const q = points[i + 1] as Point;
        if (Math.abs(p[axis] - q[axis]) > 0.5) continue;
        if (edge !== id) out.push(p[axis], p[axis] - 14, p[axis] + 14);
        else if (!skip.includes(i)) out.push(p[axis]);
      }
    }
    return out;
  }

  // The hand as the pointer asks it: `p` in the world, `by` how far it came.
  function shaped(
    g: Extract<Gesture, { t: 'shape' }>,
    p: Point,
    by: Point,
    free: boolean,
  ): Hand | undefined {
    const { trace, grip, hand } = g;
    const reach = free ? 0 : SNAP / view.current.k;
    const path = () => hand?.path ?? pathOf(trace.points, trace.from, trace.to, trace.a, trace.b);
    const kept = (next: Trace): Hand => ({
      ...hand,
      path: pathOf(next.points, next.from, next.to, next.a, next.b),
    });
    const put = (value: number, axis: 'x' | 'y', skip: readonly number[]) =>
      Math.round(snapTo(value, targets(g.id, trace, axis, skip), reach));
    if (grip.t === 'run' || grip.t === 'break') {
      const a = trace.points[grip.i] as Point;
      const b = trace.points[grip.i + 1] as Point;
      const axis = Math.abs(a.y - b.y) < 0.5 ? 'y' : 'x';
      const value = put(a[axis] + by[axis], axis, [grip.i]);
      if (grip.t === 'run') return kept(moveRun(trace, grip.i, value));
      if (Math.abs(value - a[axis]) < 1) return hand;
      // The new turn stands where the hand took hold.
      return kept(addBreak(trace, grip.i, { x: p.x - by.x, y: p.y - by.y }, value));
    }
    if (grip.t === 'turn') {
      const at = trace.points[grip.k] as Point;
      const near = [grip.k - 1, grip.k];
      const to = { x: put(at.x + by.x, 'x', near), y: put(at.y + by.y, 'y', near) };
      return kept(moveTurn(trace, grip.k, to));
    }
    if (grip.t === 'end')
      return { ...hand, path: moveEnd(path(), grip.end, p, trace.a, trace.b, reach) };
    const along = fractionAt(trace.points, p);
    return { ...hand, label: free ? along : snapTo(along, [0.5], 0.03) };
  }

  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = (root.current as HTMLDivElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const boxAt = (e: React.PointerEvent) =>
    document
      .elementsFromPoint(e.clientX, e.clientY)
      .find((x) => x.classList.contains('dl-box'))
      ?.getAttribute('data-id') ?? undefined;

  function down(e: React.PointerEvent<HTMLDivElement>) {
    const target = e.target as Element;
    if (target.closest('.dl-float, .dl-map, input, [data-grip-auto]')) return;
    if (e.button === 2) return;
    stop();
    const at = local(e);
    pointers.current.set(e.pointerId, at);
    root.current?.setPointerCapture(e.pointerId);
    if (pointers.current.size > 1) {
      // Two fingers move the view: what one had begun is given up.
      giveUp();
      return;
    }
    const port = target.closest('[data-port]');
    const box = target.closest('.dl-box')?.getAttribute('data-id') ?? undefined;
    const edge = target.closest('.dl-edge')?.getAttribute('data-id') ?? undefined;
    const key = box ? keyOf({ node: box }) : edge ? keyOf({ edge }) : undefined;
    const base = { start: at, last: at, moved: false, tap: { key, shift: e.shiftKey } };
    const panning = e.button === 1 || space.current;
    // A handle of the chosen arrow, or the line or words of any arrow of the file taken in the hand.
    const held = target.closest('[data-grip]')?.getAttribute('data-grip');
    const taken = held
      ? shaping
      : onHand && movable && !e.shiftKey && edge && shapeable?.has(edge)
        ? edge
        : undefined;
    const trace = !panning && taken ? standingPath(taken) : undefined;
    if (trace && taken) {
      const grip = held ? gripOf(held) : graspOf(target, trace, at);
      const hand = handed.get(taken);
      gesture.current = { ...base, t: 'shape', id: taken, grip, trace, hand };
    } else if (!panning && editable && port && box) {
      const r = boxes.get(box) as Rect;
      const side = port.getAttribute('data-port');
      const from =
        side === 't'
          ? { x: r.x + r.w / 2, y: r.y }
          : side === 'b'
            ? { x: r.x + r.w / 2, y: r.y + r.h }
            : side === 'l'
              ? { x: r.x, y: r.y + r.h / 2 }
              : { x: r.x + r.w, y: r.y + r.h / 2 };
      gesture.current = { ...base, t: 'connect', from: box, at: from };
    } else if (!panning && movable && box) {
      const held = selection.has(keyOf({ node: box }))
        ? nodes.filter((n) => selection.has(keyOf({ node: n.id }))).map((n) => n.id)
        : [box];
      const from: Positions = {};
      for (const id of held) setSpot(from, id, spotOf(positions, id) as Point);
      gesture.current = { ...base, t: 'drag', ids: held, from, to: from };
    } else if (!panning && movable && e.shiftKey && !key) {
      gesture.current = { ...base, t: 'marquee', base: new Set(selection) };
    } else gesture.current = { ...base, t: 'pan', view: view.current };
  }

  function move(e: React.PointerEvent<HTMLDivElement>) {
    const at = local(e);
    const map_ = pointers.current;
    if (map_.has(e.pointerId) && map_.size === 2) {
      // Two fingers: the world follows the point between them and the distance they open.
      const [a, b] = [...map_.values()] as [Point, Point];
      map_.set(e.pointerId, at);
      const [c, d] = [...map_.values()] as [Point, Point];
      const mid0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const mid1 = { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 };
      const factor = Math.hypot(c.x - d.x, c.y - d.y) / (Math.hypot(a.x - b.x, a.y - b.y) || 1);
      const zoomed = zoomAt(view.current, mid0, factor);
      byHand.current?.();
      go({ ...zoomed, x: zoomed.x + mid1.x - mid0.x, y: zoomed.y + mid1.y - mid0.y });
      return;
    }
    const g = gesture.current;
    if (!g) {
      const t = e.target as Element;
      setHover(t.closest('.dl-box')?.getAttribute('data-id') ?? undefined);
      return;
    }
    map_.set(e.pointerId, at);
    g.last = at;
    if (!g.moved && Math.hypot(at.x - g.start.x, at.y - g.start.y) < 6) return;
    if (!g.moved) {
      g.moved = true;
      root.current?.setAttribute('data-doing', g.t);
    }
    const dx = at.x - g.start.x;
    const dy = at.y - g.start.y;
    if (g.t === 'pan') {
      byHand.current?.();
      go({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
    } else if (g.t === 'shape') {
      const k = view.current.k;
      g.next = shaped(g, toWorld(view.current, at), { x: dx / k, y: dy / k }, e.altKey);
      // An end over another box asks to reach it instead.
      const end = onReconnect && g.grip.t === 'end' ? g.grip.end : undefined;
      const hit = end ? boxAt(e) : undefined;
      g.over = hit && hit !== edges.find((x) => x.id === g.id)?.[end ?? 'from'] ? hit : undefined;
      if (onReconnect) mark('.dl-box', 'data-id', g.over, 'data-target');
      if (g.next) setDraft({ id: g.id, hand: g.next });
    } else if (g.t === 'drag') {
      const k = view.current.k;
      g.to = {};
      for (const id of g.ids) {
        const p = spotOf(g.from, id) as Point;
        setSpot(g.to, id, { x: Math.round(p.x + dx / k), y: Math.round(p.y + dy / k) });
      }
      paint(g.ids, g.to);
      // What is carried passes over the rest.
      for (const id of g.ids)
        world.current
          ?.querySelector(`.dl-box[data-id="${CSS.escape(id)}"]`)
          ?.setAttribute('data-carried', '');
      // Carried into another zone it asks for that change; where none can be asked, it just moves.
      g.over = editable ? otherZone(g.ids, g.to) : undefined;
      mark('.dl-zone', 'data-zone', g.over, 'data-drop');
    } else if (g.t === 'connect') {
      const to = toWorld(view.current, at);
      const hit = boxAt(e);
      g.over = hit && hit !== g.from ? hit : undefined;
      mark('.dl-box', 'data-id', g.over, 'data-target');
      const mx = (g.at.x + to.x) / 2;
      over.current?.setAttribute(
        'd',
        rounded([g.at, { x: mx, y: g.at.y }, { x: mx, y: to.y }, to]),
      );
    } else {
      const a = toWorld(view.current, g.start);
      const b = toWorld(view.current, at);
      const r = {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.abs(a.x - b.x),
        h: Math.abs(a.y - b.y),
      };
      const m = marquee.current;
      m?.setAttribute('x', `${r.x}`);
      m?.setAttribute('y', `${r.y}`);
      m?.setAttribute('width', `${r.w}`);
      m?.setAttribute('height', `${r.h}`);
      const picked = new Set(g.base);
      for (const [id, q] of boxes)
        if (q.x < r.x + r.w && r.x < q.x + q.w && q.y < r.y + r.h && r.y < q.y + q.h)
          picked.add(keyOf({ node: id }));
      onSelect(picked);
    }
  }

  // The zone a single box was carried into, when it is not its own.
  function otherZone(ids: readonly string[], to: Positions): string | undefined {
    const [id, more] = ids;
    if (!id || more) return undefined;
    const n = nodes.find((x) => x.id === id);
    const p = spotOf(to, id);
    if (!n || !p) return undefined;
    const c = { x: p.x + BOX.w / 2, y: p.y + boxHeight(n) / 2 };
    const own = n.zone ? zoned.get(n.zone) : undefined;
    if (own && inside(c, own)) return undefined;
    // The smallest zone under it: the innermost.
    const hit = [...zoned]
      .filter(([z, r]) => z !== n.zone && inside(c, r))
      .sort((a, b) => a[1].w * a[1].h - b[1].w * b[1].h)[0];
    return hit?.[0];
  }

  function mark(selector: string, by: string, id: string | undefined, attribute: string) {
    for (const el of world.current?.querySelectorAll(`${selector}[${attribute}]`) ?? [])
      el.removeAttribute(attribute);
    if (id)
      world.current
        ?.querySelector(`${selector}[${by}="${CSS.escape(id)}"]`)
        ?.setAttribute(attribute, '');
  }

  // The gesture is over: what it drew of its own is wiped.
  function release(): Gesture | null {
    const g = gesture.current;
    gesture.current = null;
    root.current?.removeAttribute('data-doing');
    mark('.dl-zone', 'data-zone', undefined, 'data-drop');
    mark('.dl-box', 'data-id', undefined, 'data-target');
    for (const el of world.current?.querySelectorAll('[data-carried]') ?? [])
      el.removeAttribute('data-carried');
    over.current?.setAttribute('d', '');
    marquee.current?.setAttribute('width', '0');
    return g;
  }

  // Cut short: what it carried goes back where it was, and nothing of it is kept.
  function giveUp() {
    const g = release();
    if (g?.t === 'drag') paint(g.ids, g.from);
    if (g?.t === 'shape') setDraft(undefined);
  }
  const giveUpNow = useRef(giveUp);
  giveUpNow.current = giveUp;

  // Escape while a box or an arrow is held puts it back, and is nothing else's.
  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => {
      const g = gesture.current;
      if (e.key !== 'Escape' || !g?.moved || (g.t !== 'shape' && g.t !== 'drag')) return;
      e.preventDefault();
      e.stopPropagation();
      giveUpNow.current();
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, []);

  function end(cancelled: boolean, pointer: number) {
    pointers.current.delete(pointer);
    if (cancelled) return giveUp();
    const g = release();
    if (!g) return;
    if (g.t === 'shape' && g.moved) {
      setDraft(undefined);
      const to = g.grip.t === 'end' ? g.grip.end : undefined;
      if (g.over && to) onReconnect?.(g.id, to, g.over);
      else if (g.next) onHand?.(g.id, g.next);
      // Shaped by its line, it is the arrow in hand from then on.
      if (!selection.has(keyOf({ edge: g.id }))) onSelect(new Set([keyOf({ edge: g.id })]));
      return;
    }
    if (!g.moved) {
      // A handle only pressed: the arrow stays chosen.
      if (g.t === 'shape' && !g.tap.key) return;
      const { key, shift } = g.tap;
      if (!key) onSelect(new Set());
      else if (shift) {
        const next = new Set(selection);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        onSelect(next);
      } else onSelect(new Set([key]));
      return;
    }
    if (g.t === 'drag') {
      const [id] = g.ids;
      settled(g.to);
      if (g.over && id) onDropZone(id, g.over, spotOf(g.to, id) as Point);
      else onMove(g.to);
    } else if (g.t === 'connect' && g.over) onConnect(g.from, g.over);
  }

  // ---- what stands out ----
  const focus = useMemo(() => {
    const lit = new Set<string>();
    const near = new Set<string>();
    for (const e of edges) {
      const chosen = selection.has(keyOf({ edge: e.id }));
      const touches =
        selection.has(keyOf({ node: e.from })) || selection.has(keyOf({ node: e.to }));
      if (!chosen && !touches) continue;
      lit.add(e.id);
      near.add(e.from);
      near.add(e.to);
    }
    return { lit, near, on: selection.size > 0 };
  }, [edges, selection]);

  // What both halves of an arrow carry, its lines and its words, so they are styled as one.
  const standing = (e: DrawnEdge) => ({
    className: 'dl-edge',
    'data-id': e.id,
    'data-style': e.style ?? 'sync',
    'data-hue': arrows.get(e.id)?.hue,
    'data-line': arrows.get(e.id)?.line ?? 'solid',
    'data-thick': arrows.get(e.id)?.thick || undefined,
    'data-mark': e.mine.length ? undefined : e.mark,
    'data-mine': e.mine.join(' ') || undefined,
    'data-sel': selection.has(keyOf({ edge: e.id })) || undefined,
    'data-lit': focus.lit.has(e.id) || undefined,
    'data-hover': (hover && (e.from === hover || e.to === hover)) || undefined,
  });
  const changed = useMemo(
    () => [...nodes, ...edges].some((x) => x.mark || x.mine.length),
    [nodes, edges],
  );
  // How many boxes each zone holds, those of the zones inside it too.
  const held = useMemo(() => {
    const parent = new Map(zones.map((z) => [z.id, z.parent]));
    const m = new Map<string, number>();
    for (const n of nodes) {
      if (n.mark === 'removed') continue;
      const seen = new Set<string>();
      for (let z = n.zone; z && !seen.has(z); z = parent.get(z)) {
        seen.add(z);
        m.set(z, (m.get(z) ?? 0) + 1);
      }
    }
    return m;
  }, [nodes, zones]);
  const zoneName = (id: string | undefined) => zones.find((z) => z.id === id)?.label ?? '';
  // An arrow as a screen reader says it: its ends, its words and how it stands.
  const edgeSaid = (e: DrawnEdge) => {
    const name = (id: string) => nodes.find((n) => n.id === id)?.label ?? id;
    return [
      `${name(e.from)}${t('live.card.towards')}${name(e.to)}`,
      e.label,
      e.mark ? t(`live.mark.${e.mark}`) : '',
      mineTag(e),
    ]
      .filter(Boolean)
      .join(', ');
  };
  function drop(grip: Grip) {
    const trace = grip.t === 'turn' && shaping ? standingPath(shaping) : undefined;
    if (grip.t !== 'turn' || !shaping || !trace) return;
    const next = withoutTurn(trace, handed.get(shaping), grip.k);
    if (next) onHand?.(shaping, next);
    else onRefused?.(t('live.hand.needed'));
  }
  function grips() {
    if (!shaping || !onHand) return null;
    const edge = edges.find((x) => x.id === shaping);
    const route = routes.get(shaping);
    const trace = standingPath(shaping);
    if (!edge || !route || !trace) return null;
    const name = (id: string) => nodes.find((n) => n.id === id)?.label ?? id;
    const written = words.get(shaping);
    return (
      <Grips
        route={route}
        trace={trace}
        hand={handed.get(shaping)}
        words={written ? (labels.get(shaping) ?? route.label) : undefined}
        wordsWide={written ? wordsWidth(written) + 4 : 0}
        from={name(edge.from)}
        to={name(edge.to)}
        k={rested}
        onShape={(hand) => onHand(edge.id, hand)}
        onRefused={(text) => onRefused?.(text)}
      />
    );
  }
  // Each ground drawn: its key, its zone, where, and whether its name is written inside.
  const zoneList = [...zoned]
    .sort((a, b) => b[1].w * b[1].h - a[1].w * a[1].h)
    .map(([key, r]) => {
      const ground = scene?.grounds.find((g) => g.key === key);
      return { key, id: ground?.zone ?? key, r, band: ground?.named, plain: !!ground };
    });
  // A sequence is read as it is told: its participants, then each message with the notes and
  // frames where they stand, whatever order the page draws them in.
  const tale = drawn.form === 'sequence' ? scene : undefined;
  const named = (kind: string, id: string) => (tale ? `${uid}${kind}-${id}` : undefined);
  const reading = tale
    ? [
        ...nodes.map((n) => named('n', n.id)),
        ...[
          ...edges.flatMap((e) => {
            const y = routes.get(e.id)?.points[0]?.y;
            return y === undefined ? [] : [{ id: named('e', e.id), y }];
          }),
          ...tale.texts
            .filter((text) => !tale.heads.texts.has(text.key))
            .map((text) => ({ id: named('t', text.key.replace(/\s/g, '_')), y: text.rect.y })),
        ]
          .sort((a, b) => a.y - b.y)
          .map((each) => each.id),
      ].join(' ')
    : undefined;
  const formText = (text: Text) => (
    <FormText key={text.key} text={text} id={named('t', text.key.replace(/\s/g, '_'))} />
  );
  const box = (n: DrawnNode) => {
    const p = spotOf(positions, n.id);
    if (!p) return null;
    const k = keyOf({ node: n.id });
    return (
      <Box
        key={n.id}
        htmlId={named('n', n.id)}
        node={n}
        at={p}
        zoneName={zoneName(n.zone)}
        shape={dressed.get(n.id)?.shape}
        hue={dressed.get(n.id)?.hue}
        icon={dressed.get(n.id)?.icon}
        selected={selection.has(k)}
        near={focus.near.has(n.id)}
        ports={editable && n.mark !== 'removed' && (hover === n.id || selection.has(k))}
        renaming={!!renaming && 'node' in renaming && renaming.node === n.id}
        pins={pins.get(k)}
        onRenamed={(label) => onRenamed({ node: n.id }, label)}
      />
    );
  };
  const held_ = scene?.heads;
  const sticky = !!held_ && (held_.boxes.size > 0 || held_.texts.size > 0);
  const renamingEdge = renaming && 'edge' in renaming ? renaming.edge : undefined;
  const renameRoute = renamingEdge ? routes.get(renamingEdge) : undefined;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the ground is panned with the pointer; keys are the page's
    <div
      ref={root}
      className="dl-view"
      data-level={firstLevel}
      data-changes={changed || undefined}
      data-editable={editable || undefined}
      data-shaping={movable && onHand ? '' : undefined}
      data-handles={shaping ? '' : undefined}
      data-focus={focus.on || undefined}
      data-dim={dimSame || undefined}
      data-form={drawn.form}
      data-narrow={narrow || undefined}
      tabIndex={-1}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={(e) => end(false, e.pointerId)}
      onPointerCancel={(e) => end(true, e.pointerId)}
      onPointerLeave={() => setHover(undefined)}
      onDoubleClick={(e) => {
        const under = document.elementsFromPoint(e.clientX, e.clientY);
        // A handle, not what lies under it: on a turn, a double click takes it out.
        const held = under[0]?.closest('[data-grip], [data-grip-auto]');
        if (held) {
          const name = held.getAttribute('data-grip');
          if (name) drop(gripOf(name));
          return;
        }
        if (!editable) return;
        const t = e.target as Element;
        if (t.closest('.dl-float, .dl-map, input')) return;
        const box = under.find((x) => x.classList.contains('dl-box'));
        const edge = under.find((x) => x.closest('.dl-edge'))?.closest('.dl-edge');
        const id = box?.getAttribute('data-id');
        const edgeId = edge?.getAttribute('data-id');
        if (id) onRename({ node: id });
        else if (edgeId) onRename({ edge: edgeId });
        else onAddBox(toWorld(view.current, local(e)));
      }}
      onFocus={(e) => {
        // The browser scrolls a focused handle into its box on its own: undone.
        if (e.target.closest('.dl-grips')) root.current?.scrollTo(0, 0);
        // A box reached with the keyboard is brought into sight.
        const id = e.target.getAttribute('data-id');
        const r = id ? boxes.get(id) : undefined;
        if (!r || root.current?.hasAttribute('data-doing') || !e.target.matches(':focus-visible'))
          return;
        const v = view.current;
        const i = insetNow.current;
        const x = r.x * v.k + v.x;
        const y = r.y * v.k + v.y;
        if (
          x < i.left ||
          y < i.top ||
          x + r.w * v.k > size.current.w - i.right ||
          y + r.h * v.k > size.current.h - i.bottom
        )
          go(fitView(r, size.current, i, Math.max(MIN_K, v.k)));
        // The browser scrolls a focused element into its box on its own: undone, the camera did it.
        if (root.current) root.current.scrollTo(0, 0);
      }}
    >
      <div ref={world} className="dl-world">
        {reading ? (
          // biome-ignore lint/a11y/useSemanticElements: it draws nothing, it only orders the reading
          <div className="dl-reading" role="group" aria-owns={reading} />
        ) : null}
        <svg className="dl-under" width="1" height="1">
          <title>{t('live.listEdges')}</title>
          {zoneList.map(({ key, id, r, plain }) => (
            <g key={key} className="dl-zone" data-zone={key} data-hue={zoneHues.get(id)}>
              <rect
                x={r.x}
                y={r.y}
                width={r.w}
                height={r.h}
                rx={plain ? Math.min(14, r.w / 2, r.h / 2) : 22}
              />
            </g>
          ))}
          {scene ? <FormShapes scene={scene} /> : null}
          <g className="dl-wires">
            {edges.map((e) => {
              const r = routes.get(e.id);
              if (!r) return null;
              const start = r.points[0] as Point;
              return (
                // biome-ignore lint/a11y/useSemanticElements: an arrow is drawn, and is chosen like a box
                <g
                  key={e.id}
                  id={named('e', e.id)}
                  {...standing(e)}
                  tabIndex={0}
                  role="button"
                  aria-pressed={selection.has(keyOf({ edge: e.id }))}
                  aria-label={edgeSaid(e)}
                >
                  <path className="dl-halo" d={r.d} />
                  <path className="dl-line" d={r.d} />
                  <path
                    className="dl-head"
                    d={r.head}
                    data-solid={r.head.endsWith('Z') || undefined}
                  />
                  <circle className="dl-start" cx={start.x} cy={start.y} r={2.6} />
                  <path className="dl-hit" d={r.d} />
                </g>
              );
            })}
          </g>
          {/* Words and pins are a second pass: an arrow's line never runs over another's words. */}
          <g className="dl-wires">
            {edges.map((e) => {
              const r = routes.get(e.id);
              const edgePins = pins.get(keyOf({ edge: e.id }));
              if (!r || (!e.label && !edgePins)) return null;
              const at = labels.get(e.id) ?? r.label;
              // What a message's several lines reach over its middle.
              const over = r.lines ? (Math.max(1, r.lines.length) - 1) * (r.lineHeight ?? 0) : 0;
              return (
                <g key={`words:${e.id}`} {...standing(e)}>
                  {e.label ? (
                    <text
                      className="dl-label"
                      x={at.x}
                      y={at.y + 4 - over / 2}
                      style={r.anchor ? { textAnchor: r.anchor } : undefined}
                    >
                      {r.lines ? (
                        r.lines.map((line, i) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: lines of one text
                          <tspan key={i} x={at.x} dy={i ? r.lineHeight : 0}>
                            {line}
                          </tspan>
                        ))
                      ) : (
                        <>
                          {signOf(e)}
                          {e.label}
                        </>
                      )}
                    </text>
                  ) : null}
                  {edgePins?.map((p, i) => (
                    <g
                      key={p.key}
                      className="dl-pin-svg"
                      data-kind={p.kind}
                      data-look={p.look}
                      transform={`translate(${at.x + i * 22} ${at.y - 20 - over / 2})`}
                    >
                      <circle r="9.5" />
                      <text y="3.5">{p.text}</text>
                    </g>
                  ))}
                </g>
              );
            })}
          </g>
          {/* Zone names are written over the arrows, so no line strikes one through. */}
          {zoneList.map(({ key, id, r, band, plain }) =>
            plain && !band ? null : (
              <g key={key} className="dl-zone" data-zone={key} data-hue={zoneHues.get(id)}>
                {band ? (
                  <text
                    className="dl-zone-name"
                    data-band
                    x={r.x + r.w / 2}
                    // A group of participants names itself over its heads; a period, mid line.
                    y={r.h > 60 ? r.y + 22 : r.y + r.h / 2 + 5}
                  >
                    <title>{zoneName(id)}</title>
                    {shortened(zoneName(id), r.w)}
                  </text>
                ) : (
                  <text className="dl-zone-name" x={r.x + 20} y={r.y + 30}>
                    {zoneName(id)}
                    <tspan className="dl-zone-count" dx="10">
                      {held.get(id) ?? 0}
                    </tspan>
                  </text>
                )}
              </g>
            ),
          )}
        </svg>
        {captions.title ? (
          <p
            className="dl-heading"
            style={{
              left: captions.title.x,
              top: captions.title.y,
              width: captions.title.w,
              minHeight: captions.title.h,
            }}
          >
            {drawn.title}
          </p>
        ) : null}
        {captions.why ? (
          <p
            className="dl-why"
            style={{
              left: captions.why.x,
              top: captions.why.y,
              width: captions.why.w,
              minHeight: captions.why.h,
            }}
          >
            <span>{t('live.why')}</span>
            {drawn.why}
          </p>
        ) : null}
        {sticky && scene ? (
          <div ref={heads} className="dl-heads">
            <div
              className="dl-heads-ground"
              style={{
                left: scene.bounds.x - 4000,
                width: scene.bounds.w + 8000,
                top: scene.heads.top - 4000,
                height: 4000 + scene.heads.foot - scene.heads.top,
              }}
            />
            {/* A group's name, said again for the eye where its heads stay. */}
            {scene.heads.boxes.size
              ? scene.grounds.map((g) =>
                  g.named ? (
                    <p
                      key={`head:${g.key}`}
                      className="dl-head-zone"
                      data-hue={zoneHues.get(g.zone)}
                      title={zoneName(g.zone)}
                      style={{
                        left: g.rect.x + 4,
                        top: g.rect.y + 6,
                        width: g.rect.w - 8,
                        margin: 0,
                      }}
                      aria-hidden="true"
                    >
                      {zoneName(g.zone)}
                    </p>
                  ) : null,
                )
              : null}
            {scene.texts.map((text) => (scene.heads.texts.has(text.key) ? formText(text) : null))}
            {nodes.map((n) => (scene.heads.boxes.has(n.id) ? box(n) : null))}
          </div>
        ) : null}
        {scene
          ? inReading(scene, nodes).map((item) =>
              'text' in item ? formText(item.text) : box(item.node),
            )
          : nodes.map(box)}
        <svg className="dl-over" width="1" height="1" aria-hidden="true">
          <path ref={over} className="dl-drawing" />
          <rect ref={marquee} className="dl-marquee" width="0" rx="8" />
        </svg>
        {overlay}
        {grips()}
        {renamingEdge && renameRoute ? (
          <input
            className="dl-rename dl-rename-edge"
            style={{ left: renameRoute.label.x, top: renameRoute.label.y }}
            defaultValue={edges.find((e) => e.id === renamingEdge)?.label ?? ''}
            aria-label={t('live.edgeWords')}
            ref={selectOnce}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') onRenamed({ edge: renamingEdge }, e.currentTarget.value);
              if (e.key === 'Escape') onRenamed({ edge: renamingEdge }, undefined);
            }}
            onBlur={(e) => onRenamed({ edge: renamingEdge }, e.currentTarget.value)}
          />
        ) : null}
      </div>
      {map ? (
        <Minimap
          bounds={bounds}
          nodes={nodes}
          dressed={dressed}
          positions={positions}
          zones={zoned}
          lines={
            scene
              ? [...scene.lines, ...[...(scene.routes ?? [])].map(([key, r]) => routeLine(key, r))]
              : undefined
          }
          frameRef={frame}
          onGo={(w) => {
            byHand.current?.();
            const v = view.current;
            go({ k: v.k, x: size.current.w / 2 - w.x * v.k, y: size.current.h / 2 - w.y * v.k });
          }}
        />
      ) : null}
    </div>
  );
}

const boundsOfRoute = (route: Route | undefined): Rect | undefined =>
  route && union(route.points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })));

const routeLine = (key: string, r: Route) => ({
  key,
  from: r.points[0] as Point,
  to: r.points[r.points.length > 2 ? 1 : r.points.length - 1] as Point,
});

// A name in a band, cut with an ellipsis where the band cannot hold it (the whole of it is its
// title, and the card and the list say it).
const shortened = (name: string, wide: number): string => {
  const most = Math.max(4, Math.floor((wide - 14) / 6.8));
  return name.length > most ? `${name.slice(0, most - 1)}…` : name;
};

// How far each box is carried from where it stood.
const movedBy = (from: Positions, to: Positions) => (node: string) => {
  const was = spotOf(from, node);
  const now = spotOf(to, node) ?? was;
  return was && now ? { x: now.x - was.x, y: now.y - was.y } : undefined;
};

// Where the controls floating beside the canvas stand, measured without their entrance motion. The
// list and the card are columns, held clear by the insets.
function coversOf(view: HTMLElement): Rect[] {
  const host = view.parentElement;
  if (!host) return [];
  const out: Rect[] = [];
  for (const el of host.querySelectorAll<HTMLElement>(
    ':scope > .dl-top, :scope > .dl-zoom, :scope > .dl-key, :scope > .dl-panel-pill',
  )) {
    if (!el.offsetWidth) continue;
    let x = 0;
    let y = 0;
    for (let at: HTMLElement | null = el; at && at !== host; at = at.offsetParent as HTMLElement) {
      x += at.offsetLeft;
      y += at.offsetTop;
    }
    out.push({ x, y, w: el.offsetWidth, h: el.offsetHeight });
  }
  return out;
}

function write(world: Element, id: string, r: Route) {
  const edge = `.dl-edge[data-id="${CSS.escape(id)}"]`;
  const all = (part: string) => world.querySelectorAll(`${edge} ${part}`);
  for (const p of all(':is(.dl-line, .dl-halo, .dl-hit)')) p.setAttribute('d', r.d);
  for (const p of all('.dl-head')) p.setAttribute('d', r.head);
  const start = r.points[0] as Point;
  for (const c of all('.dl-start')) {
    c.setAttribute('cx', `${start.x}`);
    c.setAttribute('cy', `${start.y}`);
  }
  for (const t of all('.dl-label')) {
    t.setAttribute('x', `${r.label.x}`);
    t.setAttribute('y', `${r.label.y + 4}`);
  }
}
