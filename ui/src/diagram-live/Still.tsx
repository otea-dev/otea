// The diagram as a picture on an item's page: the reader's own canvas, layout, boxes and places,
// whole in its frame and with nothing to touch on it. A tap opens it, to move round and zoom.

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
import { boxHeight, boxWidth } from './box-size.ts';
import { type CanvasHandle, captionOf, DiagramCanvas } from './DiagramCanvas.tsx';
import { formScene, slimmed } from './forms/form.ts';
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
  type Looks,
  lookOn,
  NO_LOOKS,
  quietZones,
  wearingPictures,
} from './looks.ts';
import { drawn, type Pictures, pictured } from './model.ts';
import { StoryBar } from './story/StoryBar.tsx';
import { StoryLayer } from './story/StoryLayer.tsx';
import { useStory } from './story/useStory.ts';
import { useLiking } from './style-pref.ts';
import './live.css';
import './looks.css';

const NOWHERE: DiagramLayout = { positions: {}, paths: {} };
const NONE: ReadonlySet<string> = new Set();
const NO_PINS = new Map<string, never[]>();
const EDGE = 14;
// A conversation's drawing: the least it is scaled to, so its smallest words (12.5 in a flow, see
// styles/live.css) read at 12 px, as a form's do in the review.
const WORDS = 12 / 12.5;
// The most of a narrow room's height it takes before only its start shows.
const TALL = 640;
const INSET = { top: EDGE, right: EDGE, bottom: EDGE, left: EDGE };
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
  if (!cover) return children;
  return (
    <div className="dl-still-held" style={style}>
      {children}
      {cover}
    </div>
  );
}

export default function Still({
  item,
  file,
  doc,
  before,
  big,
  picking,
  canvas,
  onZoom = none,
  readable,
  telling: asked,
  from,
  play,
  narrow,
  found,
  cover,
  room,
  wait,
  more,
}: {
  // Not drawn yet: its frame holds the room it will take.
  wait?: boolean | undefined;
  // What says, under a drawing that shows only its start, how to see it all.
  more?: ReactNode;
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
  // The width it has to stand in, where it must stay readable there.
  room?: number | undefined;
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
  // A form's words never smaller than it opens with: where its frame is narrower, only its start
  // shows.
  readable?: boolean;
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
  // The room found too tight for the drawing laid out wide, so it is laid out as on a phone.
  const [tight, setTight] = useState<number>();
  const phone = small || !!narrow || (room !== undefined && tight === room);
  const liking = useLiking();
  const changes = useMemo(() => (before ? compareDiagrams(before, doc) : []), [before, doc]);
  const asSent = usePictures(item, file, doc);
  const pictures = from ?? asSent;
  const view = useMemo(
    () =>
      wearingPictures(
        slimmed(
          pictured(
            drawn(
              doc,
              undefined,
              changes.filter((c) => c.change === 'added'),
              [],
            ),
            pictures,
          ),
          phone,
        ),
        kept?.looks.boxes ?? {},
      ),
    [doc, changes, pictures, phone, kept],
  );
  const scene = useMemo(
    () => formScene(quietZones(view, kept?.looks.style), phone),
    [view, kept, phone],
  );
  const positions = useMemo<Positions>(() => {
    if (!kept) return {};
    if (scene) return scene.positions;
    const places = keptPlaces(kept.layout.positions, view, changes);
    // In a conversation's narrow room the boxes stand one under another.
    const shape =
      item === undefined && phone
        ? ONE_COLUMN / 2
        : arrangementShape(phone, Object.keys(kept.layout.positions).length > 0);
    return arrange(view, places, shape, new Set(Object.keys(places)));
  }, [kept, scene, view, changes, phone, item]);
  const style = kept?.looks.style;
  const made = useMemo(() => madeFor(doc.edges), [doc]);
  const hands = useMemo(
    () => handsDrawn(made, new Map(Object.entries(kept?.layout.paths ?? {})), positions).shapes,
    [made, kept, positions],
  );
  const dressed = useMemo(() => {
    const looks = kept?.looks ?? NO_LOOKS;
    return new Map(
      view.nodes.map((n) => [n.id, dressBox(n, lookOn(looks.boxes, n.id), style, liking)]),
    );
  }, [view, kept, style, liking]);
  const arrows = useMemo(() => {
    const worn = fittingLooks((kept?.looks ?? NO_LOOKS).arrows, made);
    return new Map(view.edges.map((e) => [e.id, dressArrow(e, lookOn(worn, e.id), style)]));
  }, [view, kept, made, style]);
  const zoneHues = useMemo(
    () =>
      new Map<string, Hue>(
        view.zones.flatMap((z) => (z.color && style?.colour !== false ? [[z.id, z.color]] : [])),
      ),
    [view, style],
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
  // The frame takes the drawing's own proportions.
  const all =
    scene?.bounds ??
    union([
      ...view.nodes.flatMap((n) => {
        const p = spotOf(positions, n.id);
        return p ? [{ x: p.x, y: p.y, w: boxWidth(n), h: boxHeight(n) }] : [];
      }),
      ...zoneRects(view.nodes, view.zones, positions).values(),
    ]);
  if (!kept || !all) return <div className="dl-still" data-big={big || undefined} />;
  // A drawing of the conversation is never drawn larger than it is, in the message's width, nor so
  // small that its words cannot be read: what does not fit then shows its start.
  const said = item === undefined;
  const least = scene?.least ?? WORDS;
  const slim = said && phone;
  const why = said ? captionOf(view.why, all, phone, slim) : undefined;
  const bounds = why ? union([all, why]) : all;
  const whole = { w: (bounds ?? all).w, h: (bounds ?? all).h };
  if (!phone && room !== undefined && whole.w * least + EDGE * 2 > room) setTight(room);
  let size: { width: number; height: number } | undefined;
  if (said && !big && room !== undefined) {
    const k = Math.min(1, Math.max(least, (room - EDGE * 2) / whole.w));
    size = { width: whole.w * k + EDGE * 2, height: whole.h * k + EDGE * 2 };
  }
  const clipped =
    !!size && room !== undefined && (size.width > room + 1 || (phone && size.height > TALL));
  const frame: CSSProperties = big
    ? {}
    : (size ?? {
        aspectRatio: `${whole.w + EDGE * 2} / ${whole.h + EDGE * 2}`,
        minWidth: readable && scene ? (whole.w + EDGE * 2) * scene.least : undefined,
        maxWidth: said ? whole.w + EDGE * 2 : undefined,
      });
  // With a player under it the picture is the stage alone, and only the stage is out of reach.
  const player = story.has || (said && !big);
  const shut = !big && !picking;
  const keep = big
    ? undefined
    : // A still picture is not dragged: the press stays with the page, so a click reaches its box.
      (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <div
      className="dl-still dl-root"
      data-big={big || undefined}
      data-flat={big ? undefined : true}
      data-phone={(big && phone) || undefined}
      data-story={story.on || undefined}
      data-player={player || undefined}
      style={player ? undefined : frame}
      inert={shut && !player}
      onPointerDownCapture={player ? undefined : keep}
    >
      <Held cover={cover} style={clipped && phone ? { maxHeight: TALL } : undefined}>
        <div
          className="dl-still-stage"
          style={player ? frame : undefined}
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
              narrow={phone}
              slim={slim}
              floor={big && slim && small ? least : undefined}
              hands={hands}
              stage={stage}
              selection={selection}
              pins={NO_PINS}
              editable={false}
              movable={false}
              dimSame={false}
              renaming={undefined}
              inset={INSET}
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
      {clipped ? more : null}
      {/* In a conversation the player takes its keys only while the focus is in it. */}
      <StoryBar story={story} local={!big} />
    </div>
  );
}
