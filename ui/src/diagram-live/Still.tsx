// The diagram as a picture on an item's page: the reader's own canvas, layout, boxes and places,
// whole in its frame and with nothing to touch on it. A tap opens it, to move round and zoom.

import {
  type CSSProperties,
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
import { type CanvasHandle, DiagramCanvas } from './DiagramCanvas.tsx';
import { formScene, slimmed } from './forms/form.ts';
import { handsDrawn, madeFor } from './hand.ts';
import {
  arrange,
  arrangementShape,
  keptPlaces,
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
const INSET = { top: EDGE, right: EDGE, bottom: EDGE, left: EDGE };
const none = () => {};

// What the person arranged and chose for this file: the file alone when it cannot be read.
function useKept(item: string, file: string) {
  const [kept, setKept] = useState<{ layout: DiagramLayout; looks: Looks }>();
  useEffect(() => {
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
  return kept;
}

// The pictures the boxes name, asked of the server only for a file that names one.
function usePictures(item: string, file: string, doc: DiagramDoc): Pictures | undefined {
  const named = doc.nodes.some((n) => n.image);
  const [pictures, setPictures] = useState<Pictures>();
  useEffect(() => {
    setPictures(undefined);
    if (!named) return;
    const stop = new AbortController();
    fetchDiagram(item, file, stop.signal).then(
      (read) => !stop.signal.aborted && setPictures(read.pictures),
      () => {},
    );
    return () => stop.abort();
  }, [item, file, named]);
  return pictures;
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
}: {
  item: string;
  file: string;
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
  const phone = usePhone();
  const liking = useLiking();
  const changes = useMemo(() => (before ? compareDiagrams(before, doc) : []), [before, doc]);
  const pictures = usePictures(item, file, doc);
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
    const shape = arrangementShape(phone, Object.keys(kept.layout.positions).length > 0);
    return arrange(view, places, shape, new Set(Object.keys(places)));
  }, [kept, scene, view, changes, phone]);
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
  // The story is played on the opened picture only.
  const story = useStory(big ? doc.story : undefined, view.edges, `${item}/${file}`);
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
  const frame: CSSProperties = big
    ? {}
    : {
        aspectRatio: `${all.w + EDGE * 2} / ${all.h + EDGE * 2}`,
        minWidth: readable && scene ? (all.w + EDGE * 2) * scene.least : undefined,
      };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps a press from the canvas
    <div
      className="dl-still dl-root"
      data-big={big || undefined}
      data-flat={big ? undefined : true}
      data-phone={(big && phone) || undefined}
      data-story={story.on || undefined}
      data-player={story.has || undefined}
      style={frame}
      inert={!big && !picking}
      // A still picture is not dragged: the press stays with the page, so a click reaches its box.
      onPointerDownCapture={big ? undefined : (e) => e.stopPropagation()}
    >
      <div className="dl-still-stage">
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
          hands={hands}
          stage={`${item}/${file}`}
          selection={NONE}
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
      </div>
      <StoryBar story={story} />
    </div>
  );
}
