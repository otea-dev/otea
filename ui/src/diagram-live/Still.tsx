// The diagram as a picture on an item's page, on the phone's card and in the conversation: the
// reader's own canvas, boxes and places, with nothing to touch on it. A tap opens it, to move round
// and zoom. Its size is still-size.ts's; the arrangement is the one that reads in the width it has.

import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { compareDiagrams, type DiagramDoc } from '../../../src/core/diagram.ts';
import type { Hue } from '../../../src/core/diagram-look.ts';
import { type DiagramLayout, fetchDiagram, fetchDiagramLayout, fetchDiagramLooks } from '../api.ts';
import { usePhone } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { boxHeight, boxWidth } from './box-size.ts';
import { captionsOf } from './captions.ts';
import { type CanvasHandle, DiagramCanvas } from './DiagramCanvas.tsx';
import { formBoxes, formScene } from './forms/form.ts';
import { handsDrawn, madeFor } from './hand.ts';
import {
  arrange,
  arrangementShape,
  keptPlaces,
  ONE_COLUMN,
  type Positions,
  spotOf,
  union,
  zoneRects,
} from './layout.ts';
import {
  dressArrow,
  dressBox,
  fittingLooks,
  hueIn,
  type Looks,
  lookOn,
  NO_LOOKS,
  outlineOf,
  quietZones,
  wearingPictures,
} from './looks.ts';
import { type Drawn, drawn, type Pictures, pictured } from './model.ts';
import { routeAll } from './route.ts';
import { EDGE, EDGE_NARROW, leastScale, stillSize, TALL } from './still-size.ts';
import { StoryBar } from './story/StoryBar.tsx';
import { StoryLayer } from './story/StoryLayer.tsx';
import { useStory } from './story/useStory.ts';
import { useLiking } from './style-pref.ts';
import './live.css';
import './looks.css';

const NOWHERE: DiagramLayout = { positions: {}, paths: {} };
const NONE: ReadonlySet<string> = new Set();
const NO_PINS = new Map<string, never[]>();
// A room this narrow is a phone's, whatever the screen.
const NARROW_ROOM = 520;
// Taller than this much of its width, a flow is a chain; opened, one that would be shrunk under
// this scale starts at its full size instead.
const CHAIN = 1.2;
const CHAIN_READS = 0.8;
const none = () => {};

type Kept = { layout: DiagramLayout; looks: Looks };

const AS_SAID: Kept = { layout: NOWHERE, looks: NO_LOOKS };

// What the person arranged and chose for this file: the file alone when it cannot be read. A
// drawing of the conversation has no item and nothing kept: it is as said from its first frame.
function useKept(item: string | undefined, file: string) {
  const [kept, setKept] = useState<Kept>();
  useEffect(() => {
    if (item === undefined) return;
    const stop = new AbortController();
    setKept(undefined);
    Promise.all([
      fetchDiagramLayout(item, file, stop.signal).catch(() => NOWHERE),
      fetchDiagramLooks(item, file, stop.signal).catch(() => NO_LOOKS),
    ]).then(
      ([layout, looks]) => !stop.signal.aborted && setKept({ layout, looks: looks ?? NO_LOOKS }),
    );
    return () => stop.abort();
  }, [item, file]);
  return item === undefined ? AS_SAID : kept;
}

// The pictures the boxes name, asked of the server only for a file that names one.
function usePictures(
  item: string | undefined,
  file: string,
  doc: DiagramDoc,
): Pictures | undefined {
  const named = doc.nodes.some((n) => n.image);
  const [pictures, setPictures] = useState<Pictures>();
  useEffect(() => {
    setPictures(undefined);
    if (!named || item === undefined) return;
    const stop = new AbortController();
    fetchDiagram(item, file, stop.signal).then(
      (read) => !stop.signal.aborted && setPictures(read.pictures),
      () => {},
    );
    return () => stop.abort();
  }, [item, file, named]);
  return pictures;
}

// The width it has to stand in; none where nothing is laid out.
function useRoom() {
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState<number>();
  useEffect(() => {
    if (!element) return;
    const measure = () => setRoom(element.clientWidth || undefined);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [element]);
  return { ref, room };
}

// The picture with what lies over it, out of its reach: a cover inside an inert stage would be inert.
function Held({
  cover,
  style,
  children,
}: {
  cover: ReactNode;
  style: CSSProperties | undefined;
  children: ReactNode;
}) {
  if (!cover && !style) return children;
  return (
    <div className="dl-still-held" style={style}>
      {children}
      {cover}
    </div>
  );
}

// How the boxes may stand: as they are first, then narrower from top to bottom.
type Try = { narrow: boolean; shape: number; kept: boolean; tight?: boolean };

export default function Still({
  item,
  file,
  doc,
  before,
  big,
  picking,
  canvas,
  onZoom = none,
  telling: asked,
  from,
  play,
  narrow,
  found,
  cover,
  tall = TALL,
  wait,
  onMore,
}: {
  // Not drawn yet: its frame holds the room it will take.
  wait?: boolean | undefined;
  // Under a drawing that shows only its start: says so, and opens it whole.
  onMore?: (() => void) | undefined;
  // What lies over the picture and takes its taps (a conversation's way to open it).
  cover?: ReactNode;
  // None for a drawing of the conversation, where `file` only tells it apart from the others.
  item?: string | undefined;
  file: string;
  // Where the pictures its boxes name load from, by name, when there is no item to ask.
  from?: Pictures | undefined;
  // Its story plays here too, on the picture that is not opened.
  play?: boolean | undefined;
  // Its room is a narrow one, on whatever screen: laid out as on a phone.
  narrow?: boolean | undefined;
  // The most height it takes before only its start shows.
  tall?: number | undefined;
  // The box searched for, shown as chosen.
  found?: string | undefined;
  doc: DiagramDoc;
  // The version before, for what this one adds.
  before: DiagramDoc | undefined;
  // Opened: it fills its room, and moves and zooms.
  big?: boolean;
  // A note is being left on the file: its boxes can be clicked.
  picking?: boolean | undefined;
  canvas?: Ref<CanvasHandle>;
  onZoom?: (percent: number) => void;
  // Opened from «this has a story»: the player stands at the first step, waiting.
  telling?: boolean | undefined;
}) {
  const own = useRef<CanvasHandle | null>(null);
  const both = useCallback(
    (handle: CanvasHandle | null) => {
      own.current = handle;
      if (typeof canvas === 'function') canvas(handle);
      else if (canvas) canvas.current = handle;
    },
    [canvas],
  );
  const kept = useKept(item, file);
  const small = usePhone();
  const { ref, room } = useRoom();
  const phone = small || !!narrow;
  const edge = room !== undefined && room < NARROW_ROOM ? EDGE_NARROW : EDGE;
  const liking = useLiking();
  const changes = useMemo(() => (before ? compareDiagrams(before, doc) : []), [before, doc]);
  const comparing = before !== undefined;
  const asSent = usePictures(item, file, doc);
  const pictures = from ?? asSent;
  const base = useMemo(
    () =>
      wearingPictures(
        pictured(
          drawn(
            doc,
            undefined,
            changes.filter((c) => c.change === 'added'),
            [],
          ),
          pictures,
        ),
        kept?.looks.boxes ?? {},
      ),
    [doc, changes, pictures, kept],
  );
  const wires = useMemo(() => madeFor(doc.edges), [doc]);
  // The first arrangement that reads across the room; else the narrowest.
  const laid = useMemo(() => {
    const placed = Object.keys(kept?.layout.positions ?? {}).length > 0;
    const tries: Try[] = [{ narrow: phone, shape: arrangementShape(phone, placed), kept: true }];
    if (base.form) {
      if (!phone) {
        // Three options stay side by side where they read without the rows' names beside them.
        if (base.form === 'compare')
          tries.push({ narrow: false, shape: 0, kept: false, tight: true });
        tries.push({ narrow: true, shape: 0, kept: false });
      }
    } else if (phone || !placed) {
      // What the person placed on the desk stands there; a phone too tight for it gets a column.
      tries.push({ narrow: true, shape: arrangementShape(true, false), kept: false });
      tries.push({ narrow: true, shape: ONE_COLUMN / 2, kept: false });
    }
    let out:
      | {
          view: Drawn;
          scene: ReturnType<typeof formScene>;
          positions: Positions;
          least: number;
          across: number | undefined;
          narrow: boolean;
          whole: { x: number; y: number; w: number; h: number } | undefined;
        }
      | undefined;
    for (const how of tries) {
      const made = formBoxes(base, how.narrow);
      const scene = formScene(
        quietZones(made, kept?.looks.style, comparing),
        how.narrow,
        how.tight,
      );
      const arranged = Object.keys(kept?.layout.positions ?? {}).length > 0;
      // Where nobody arranged it, a box is as tall as all it says: a still picture cuts no words.
      const view =
        scene || arranged
          ? made
          : { ...made, nodes: made.nodes.map((n) => ({ ...n, whole: true })) };
      let positions: Positions = {};
      if (scene) positions = scene.positions;
      else if (kept) {
        const places = how.kept ? keptPlaces(kept.layout.positions, view, changes) : {};
        positions = arrange(view, places, how.shape, new Set(Object.keys(places)));
      }
      const placed = new Map(
        view.nodes.flatMap((n) => {
          const p = spotOf(positions, n.id);
          if (!p) return [];
          const { edge: line, bleed } = outlineOf(n.kind, n.shape);
          const box = { x: p.x, y: p.y, w: boxWidth(n), h: boxHeight(n), edge: line, bleed };
          return [[n.id, box] as const];
        }),
      );
      // An arrow that runs out past the boxes is part of the drawing, as the canvas counts it: one
      // shaped by hand, and where nobody arranged it any that goes round.
      const byHand = handsDrawn(
        wires,
        new Map(Object.entries(kept?.layout.paths ?? {})),
        positions,
      ).shapes;
      const round =
        scene || (arranged && !byHand.size)
          ? []
          : [
              ...routeAll(
                placed,
                view.edges,
                undefined,
                undefined,
                undefined,
                byHand,
                arranged,
              ).values(),
            ].flatMap((r) =>
              r.hand || !arranged
                ? r.points.map((p) => ({ x: p.x - 2, y: p.y - 2, w: 4, h: 4 }))
                : [],
            );
      const drawing =
        scene?.bounds ??
        union([
          ...placed.values(),
          ...zoneRects(view.nodes, view.zones, positions).values(),
          ...round,
        ]);
      const least = leastScale(view);
      const across = room === undefined ? undefined : (room - edge * 2) / least;
      const captions = drawing && captionsOf(view, drawing, how.narrow, across);
      const whole = drawing
        ? union([drawing, ...[captions?.title, captions?.why].filter((r) => r !== undefined)])
        : undefined;
      out = { view, scene, positions, least, across, narrow: how.narrow, whole };
      if (room === undefined || !whole || whole.w * least + edge * 2 <= room + 1) break;
    }
    return out as NonNullable<typeof out>;
  }, [kept, base, phone, room, edge, changes, comparing, wires]);
  const { view, scene, positions, least, whole } = laid;
  const style = kept?.looks.style;
  const hands = useMemo(
    () => handsDrawn(wires, new Map(Object.entries(kept?.layout.paths ?? {})), positions).shapes,
    [wires, kept, positions],
  );
  const dressed = useMemo(() => {
    const looks = kept?.looks ?? NO_LOOKS;
    return new Map(
      view.nodes.map((n) => [
        n.id,
        dressBox(n, lookOn(looks.boxes, n.id), style, liking, comparing),
      ]),
    );
  }, [view, kept, style, liking, comparing]);
  const arrows = useMemo(() => {
    const worn = fittingLooks((kept?.looks ?? NO_LOOKS).arrows, wires);
    return new Map(
      view.edges.map((e) => [e.id, dressArrow(e, lookOn(worn, e.id), style, comparing)]),
    );
  }, [view, kept, wires, style, comparing]);
  const zoneHues = useMemo(
    () =>
      new Map<string, Hue>(
        view.zones.flatMap((z) => {
          const hue = style?.colour === false ? undefined : hueIn(z.color, comparing);
          return hue ? [[z.id, hue]] : [];
        }),
      ),
    [view, style, comparing],
  );
  const stage = `${item ?? 'said'}/${file}`;
  const selection = useMemo(() => (found ? new Set([`n:${found}`]) : NONE), [found]);
  // The story is played on the opened picture, and on one that says it plays where it stands.
  const story = useStory(big || play ? doc.story : undefined, view.edges, stage);
  const ready = !!kept;
  const { open } = story;
  const wanted = useRef(asked);
  useEffect(() => {
    if (!ready || !wanted.current) return;
    wanted.current = false;
    open(false);
  }, [ready, open]);
  if (!kept || !whole)
    return (
      <div className="dl-room" ref={ref}>
        <div className="dl-still" data-big={big || undefined} />
      </div>
    );
  const said = item === undefined;
  const slim = said && phone;
  const size =
    !big && room !== undefined ? stillSize(whole, room, least, { edge, tall }) : undefined;
  const frame: CSSProperties = big
    ? {}
    : size
      ? { width: size.width, height: size.height }
      : {
          aspectRatio: `${whole.w + edge * 2} / ${whole.h + edge * 2}`,
          maxWidth: whole.w + edge * 2,
        };
  // With a player under it the picture is the stage alone, and only the stage is out of reach.
  const player = story.has || (said && !big);
  const shut = !big && !picking;
  // Held or played, the stage takes the drawing's size and keeps it: what holds it shows its start.
  const staged = player || !!cover || !!size?.clipped;
  // A start shown alone takes the whole width, its ground with it: its height keeps its size.
  const framed: CSSProperties = size
    ? {
        ...frame,
        ...(size.clipped && room !== undefined ? { width: Math.max(size.width, room) } : {}),
        flex: 'none',
        margin: '0 auto',
      }
    : frame;
  const keep = big
    ? undefined
    : // A still picture is not dragged: the press stays with the page, so a click reaches its box.
      (e: { stopPropagation: () => void }) => e.stopPropagation();
  const picture = (
    <div
      className="dl-still dl-root"
      data-big={big || undefined}
      data-flat={big ? undefined : true}
      data-phone={(big && phone) || undefined}
      data-story={story.on || undefined}
      data-player={player || undefined}
      style={staged ? undefined : frame}
      inert={shut && !player}
      onPointerDownCapture={player ? undefined : keep}
    >
      <Held
        cover={cover}
        // A box can be clicked wherever it is, while a note is left.
        style={
          size?.clipped ? { maxHeight: tall, ...(picking ? { overflow: 'auto' } : {}) } : undefined
        }
      >
        <div
          className="dl-still-stage"
          style={staged ? framed : undefined}
          inert={shut && player}
          onPointerDownCapture={player ? keep : undefined}
        >
          {wait ? null : (
            <DiagramCanvas
              ref={both}
              onByHand={story.on ? story.pause : undefined}
              overlay={
                story.on ? (
                  <StoryLayer story={story} canvas={own} form={view.form} drawing={positions} />
                ) : undefined
              }
              drawn={view}
              dressed={dressed}
              arrows={arrows}
              zoneHues={zoneHues}
              positions={positions}
              scene={scene}
              narrow={big ? phone : laid.narrow}
              slim={slim}
              across={big ? undefined : laid.across}
              arranged={Object.keys(kept.layout.positions).length > 0}
              // Opened, a long chain nobody arranged is not shrunk into a thin strip: it starts
              // at a size that reads, and goes on below.
              floor={
                big && slim && small
                  ? least
                  : big &&
                      !scene &&
                      !small &&
                      view.edges.length &&
                      whole &&
                      whole.h > whole.w * CHAIN
                    ? Math.min(least, CHAIN_READS)
                    : undefined
              }
              hands={hands}
              stage={stage}
              selection={selection}
              pins={NO_PINS}
              editable={false}
              movable={false}
              dimSame={false}
              renaming={undefined}
              inset={{ top: edge, right: edge, bottom: edge, left: edge }}
              map={false}
              // Enlarged, a form is read from its start at a size that reads, as in the review.
              still={!(big && scene)}
              onSelect={none}
              onMove={none}
              onDropZone={none}
              onConnect={none}
              onRename={none}
              onRenamed={none}
              onAddBox={none}
              onZoom={onZoom}
            />
          )}
        </div>
      </Held>
      {/* In a conversation the player takes its keys only while the focus is in it. */}
      <StoryBar story={story} local={!big} />
    </div>
  );
  if (big) return picture;
  return (
    <div className="dl-room" ref={ref}>
      {picture}
      {size?.clipped && onMore ? (
        <button type="button" className="dl-more t-cap" onClick={onMore}>
          {t('live.diagram.more')}
        </button>
      ) : null}
    </div>
  );
}
