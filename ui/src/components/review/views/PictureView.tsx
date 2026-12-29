import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { language } from '../../../i18n/i18n.ts';
import { Icon } from '../../../kit/Icon.tsx';
import { reduced } from '../../../motion/reduced.ts';
import type { Evidence } from '../../../types.ts';
import { inPercent } from '../../annotate/spot.ts';
import { useMarkLink } from '../../mark/link.tsx';
import { numberAt } from '../../mark/marks.ts';
import { Camera } from '../../viewer/camera.ts';
import type { Rect } from '../../viewer/camera-math.ts';
import { diffAsync } from '../../viewer/diff.ts';
import { pixelsOf, usePictures } from '../../viewer/pictures.ts';
import { type Layer, type PaneSpec, type Pin, Stage } from '../../viewer/Stage.tsx';
import { type Band, blankIn, type ChangedZone, mergeZones } from '../align-diff.ts';
import { alikeOf } from '../alike.ts';
import { composing, placeAsked, useReview } from '../context.tsx';
import { alikeWords, diffDetail, diffWords } from '../diff-words.ts';
import type { ReviewItem } from '../model.ts';
import { type Anchor, anchorWord } from '../notes.ts';
import { changedPlaces } from '../places.ts';
import { rv } from '../words.ts';
import { mv } from '../words-media.ts';
import { Unreadable } from './CantShow.tsx';

// A capture, or two of them, looked at: the picture tools of the first viewer (the camera, five ways
// to compare, a divider, an opacity, a difference), with a difference that lines the rows up first,
// a tool that marks a point or a zone for a note, and the notes drawn where they are. It is the view
// of a picture, of a diagram drawn to one and of the pages of a PDF: whatever has two pictures.

export type Src = {
  src: string;
  name: string;
  round?: number;
  evidence: Evidence;
  // The page of a PDF this picture is.
  page?: number;
  // Said over it on a card: that it is only a part of the whole.
  said?: string;
};
export type Variant = { key: string; label: string; before?: Src; after?: Src };

export type Mode = 'one' | 'side' | 'slider' | 'overlay' | 'diff';
const MODES: readonly Mode[] = ['one', 'side', 'slider', 'overlay', 'diff'];

type Result = {
  w: number;
  h: number;
  changed: number;
  total: number;
  // In the capture's own pixels.
  zones: ChangedZone[];
  // By rows, for the tint of a difference nothing could bound.
  loose?: ChangedZone[];
  unbounded?: boolean;
  moved?: boolean;
  // Almost nothing of either capture is in the other.
  most?: boolean;
  // Some pixels differ that were judged too small to mark.
  faint?: boolean;
  inserted: Band[];
  removed: Band[];
  // How much of its size the capture was compared at.
  scale: number;
};

// What Space presses on its own when the keyboard is on it: never the view's then.
const pressable = (el: HTMLElement): boolean =>
  !!el.closest?.('button, a[href], summary, [role="button"]');

// Pin ids of the person's marks: below those of the notes, a range for the taps and one for the light.
const HIT = -1000;
const LIT = -2000;

const MAX_PIXELS = 9_000_000;
// The band at the foot of the desk's view where the zoom stands.
const ZOOM_ROOM = 56;

// Run when the page has a moment, so it never holds back the first look at a picture.
function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 1500 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 200);
  return () => window.clearTimeout(id);
}

async function readPixels(src: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no canvas');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

export function PictureView({
  item,
  variants,
  compact = false,
  side: sideNote,
  below,
  start,
  anchorOf,
  anchorRect,
  quiet = false,
  marksOwn = false,
  startAt = 0,
  lead,
  tools,
}: {
  // The view's own ways, first in the desk's strip (a PDF's pages or text).
  lead?: ReactNode;
  // The variant it starts on (the size of the file the review was opened on).
  startAt?: number;
  item: ReviewItem;
  variants: Variant[];
  // The view around it says the size of the change (a diagram, a PDF).
  quiet?: boolean;
  // The picture already marks what changed (a drawn diagram): no zones are laid over it unasked.
  marksOwn?: boolean;
  // What a press with the marking tool is on, when the picture is of something with parts (a node of
  // a diagram), in the picture's pixels; none: a point or a zone.
  anchorOf?: (rect: Rect, side: 'before' | 'after') => Anchor | undefined;
  // Where such an anchor is on the picture, to draw its note.
  anchorRect?: (anchor: Anchor) => Rect | undefined;
  // A card of the phone's column: the picture at the card's width with what changed outlined, and
  // the way into the whole view.
  compact?: boolean;
  // What the view around it adds to the phone's row of tools (the pages of a PDF).
  tools?: ReactNode;
  // Said over the picture: what it is a picture of (a diagram, a page).
  side?: ReactNode;
  below?: ReactNode;
  start?: Mode;
}) {
  const review = useReview();
  const phone = review.phone;
  const camera = useMemo(() => new Camera(), []);
  camera.instant = reduced();
  useEffect(() => () => camera.destroy(), [camera]);
  const root = useRef<HTMLDivElement>(null);
  // What the picture is drawn in, under the desk's strip of tools.
  const room = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const look = useSyncExternalStore(camera.subscribe, camera.snapshot);
  // The phone's sheet of ways to compare.
  const [ways, setWays] = useState(false);

  const [at, setAt] = useState(startAt);
  const variant = variants[Math.min(at, variants.length - 1)] as Variant;
  const { before, after } = variant;
  const both = !!before && !!after;
  const [modePick, setMode] = useState<Mode | null>(start ?? null);
  const changed = !!before && !!after && before.evidence.sha256 !== after.evidence.sha256;
  const auto: Mode = !phone && both && changed ? 'side' : 'one';
  const picked: Mode = both ? (modePick ?? auto) : 'one';
  const [showing, setShowing] = useState<'after' | 'before'>('after');
  const [peek, setPeek] = useState(false);
  const side = both
    ? peek
      ? showing === 'after'
        ? 'before'
        : 'after'
      : showing
    : after
      ? 'after'
      : 'before';
  const [split, setSplit] = useState(50);
  const [mix, setMix] = useState(50);
  const [aligned, setAligned] = useState(true);
  const [marking, setMarking] = useState(false);
  const [tries, setTries] = useState(0);

  // ---- the pictures, decoded before they are shown ----
  const srcs = [before?.src, after?.src].filter((s): s is string => !!s);
  const loaded = usePictures(srcs, tries);
  const key = `${variant.key}|${srcs.join('|')}`;
  const [shown, setShown] = useState<{
    key: string;
    sizes: Record<string, { w: number; h: number }>;
  } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when this variant's pictures are ready
  useEffect(() => {
    if (loaded.state === 'ready') setShown({ key, sizes: loaded.sizes });
  }, [key, loaded.state]);
  const ready = shown?.key === key ? shown : null;
  const dims = (s: Src | undefined) => {
    const d = s ? ready?.sizes[s.src] : undefined;
    return s && d ? { src: s.src, w: d.w, h: d.h } : null;
  };
  const A = dims(after);
  const B = dims(before);
  const k = A && B ? A.w / B.w : 1;
  const Bs = B ? { ...B, w: B.w * k, h: B.h * k } : null;
  const first = A ?? Bs;
  const content = first ? { w: first.w, h: Math.max(A?.h ?? 0, Bs?.h ?? 0) } : { w: 1, h: 1 };
  // Captures of two widths were not taken alike: nothing to work out, nothing to mark and no height
  // to compare. A diagram and the pages of a PDF are drawn at whatever width they need, so only
  // captures are judged.
  const captures = item.kind === 'picture' && changed && !!A && !!B;
  const widths = captures ? alikeOf(B.w, A.w) : undefined;
  // Between two widths the difference would be a plain picture: that way is shut.
  const noDiff = !!widths;
  const mode: Mode = noDiff && picked === 'diff' ? auto : picked;
  const shut = (m: Mode) =>
    noDiff && m === 'diff' ? { disabled: true, title: rv('diff.unlikeWidthWay') } : {};

  // The size of the change, for the rail: how many of the sizes changed, or the capture's size and
  // how much taller or shorter it came (a banner more is 159 px, said at once).
  const changedSizes = variants.filter(
    (v) => v.before && v.after && v.before.evidence.sha256 !== v.after.evidence.sha256,
  ).length;
  const sizeWord = (() => {
    if (variants.length > 1)
      // None changed is no change to tell: the row says it is the same.
      return changedSizes === 0
        ? ''
        : rv(changedSizes === variants.length ? 'group.all' : 'group.changed', {
            changed: changedSizes,
            total: variants.length,
          });
    if (!A) return '';
    const dh = Bs && !widths ? Math.round(A.h - Bs.h) : 0;
    return `${A.w}×${A.h}${dh === 0 ? '' : ` · ${dh > 0 ? '+' : '−'}${Math.abs(dh)} px`}`;
  })();
  // biome-ignore lint/correctness/useExhaustiveDependencies: said when the size is known
  useEffect(() => {
    if (sizeWord && !quiet) review.size(item, sizeWord);
  }, [sizeWord]);

  // ---- the room the tools leave ----
  const [inset, setInset] = useState({ top: 8, right: 0, bottom: 8, left: 0 });
  useLayoutEffect(() => {
    const measure = () => {
      const r = room.current?.getBoundingClientRect();
      const t = top.current?.getBoundingClientRect();
      const f = foot.current?.getBoundingClientRect();
      if (!r) return;
      // The desk's fit leaves the zoom's corner free.
      const least = phone ? 8 : ZOOM_ROOM;
      const next = {
        top: Math.round(t && t.height > 0 ? t.bottom - r.top + 8 : 8),
        right: 0,
        bottom: Math.round(f && f.height > 0 ? Math.max(least, r.bottom - f.top + 8) : least),
        left: 0,
      };
      setInset((was) => (was.top === next.top && was.bottom === next.bottom ? was : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    if (top.current) watch.observe(top.current);
    if (foot.current) watch.observe(foot.current);
    if (room.current) watch.observe(room.current);
    return () => watch.disconnect();
  }, [phone]);

  // ---- the difference ----
  // Between two rounds that differ, the desk and a card of the phone work it out on their own once
  // the pictures stand, to outline what changed with no press.
  const tells = (compact || !phone) && both && changed && !marksOwn;
  const [results, setResults] = useState<Record<string, Result | 'failed'>>({});
  const align = mode !== 'diff' || aligned;
  const diffKey = both ? `${key}|${align ? 'a' : 'p'}` : '';
  const wanting = !widths && (mode === 'diff' || tells) && !!diffKey && !!A && !!Bs;
  const result = diffKey ? results[diffKey] : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: worked out once for each pair and way
  useEffect(() => {
    if (!wanting || results[diffKey] || !A || !Bs) return;
    const token = { cancelled: false };
    // Asked for as a way of looking, it starts at once; on its own, when the page has a moment.
    const work = async () => {
      try {
        const f = Math.min(1, Math.sqrt(MAX_PIXELS / (content.w * content.h)));
        const w = Math.max(1, Math.round(content.w * f));
        if (align) {
          const hb = Math.max(1, Math.round(Bs.h * f));
          const ha = Math.max(1, Math.round(A.h * f));
          const [b, a] = await Promise.all([readPixels(Bs.src, w, hb), readPixels(A.src, w, ha)]);
          await new Promise((done) => setTimeout(done, 0));
          if (token.cancelled) return;
          const d = changedPlaces(b, hb, a, ha, w);
          const back = (r: ChangedZone): ChangedZone => ({
            ...r,
            x: r.x / f,
            y: r.y / f,
            w: r.w / f,
            h: r.h / f,
          });
          const bands = (list: Band[]) => list.map((x) => ({ y: x.y / f, h: x.h / f }));
          setResults((was) => ({
            ...was,
            [diffKey]: {
              w,
              h: ha,
              changed: d.changed,
              total: w * ha,
              zones: d.zones.map(back),
              loose: d.loose.map(back),
              unbounded: d.unbounded,
              moved: d.moved,
              most: d.most,
              faint: d.faint,
              inserted: bands(d.inserted),
              removed: bands(d.removed),
              scale: f,
            },
          }));
        } else {
          const px = await pixelsOf(
            [
              { src: Bs.src, width: Bs.w, height: Bs.h },
              { src: A.src, width: A.w, height: A.h },
            ],
            content,
          );
          const [b, a] = px.data;
          if (!a || !b) return;
          const out = await diffAsync({ a: b, b: a, w: px.w, h: px.h }, token);
          if (!out) return;
          const f2 = px.w / content.w;
          setResults((was) => ({
            ...was,
            [diffKey]: {
              w: px.w,
              h: px.h,
              changed: out.changed,
              total: out.total,
              zones: mergeZones(
                out.zones.map((r) => ({
                  x: r.x / f2,
                  y: r.y / f2,
                  w: r.w / f2,
                  h: r.h / f2,
                  ...(blankIn(a, px.w, r) && !blankIn(b, px.w, r) ? { gone: true as const } : {}),
                })),
              ),
              faint: out.faint,
              inserted: [],
              removed: [],
              scale: f2,
            },
          }));
        }
      } catch {
        if (!token.cancelled) setResults((was) => ({ ...was, [diffKey]: 'failed' }));
      }
    };
    const stop = mode === 'diff' ? void work() : whenIdle(() => void work());
    return () => {
      token.cancelled = true;
      stop?.();
    };
  }, [wanting, diffKey]);
  const done = result && result !== 'failed' ? result : null;
  const unlike = widths ?? (captures ? alikeOf(B.w, A.w, done?.most) : undefined);
  const [zoneAt, setZoneAt] = useState(-1);
  const [outlined, setOutlined] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: back to the first with another pair
  useEffect(() => setZoneAt(-1), [diffKey]);
  const stepZone = useCallback(
    (dir: 1 | -1) => {
      if (!done || unlike || done.zones.length === 0) return;
      const n = (zoneAt + dir + done.zones.length) % done.zones.length;
      setZoneAt(n);
      setOutlined(true);
      const zone = done.zones[n];
      if (zone) camera.show(zone);
    },
    [done, unlike, zoneAt, camera],
  );
  // The outlines over the newer capture. A difference asked for by position, or one that could not
  // be bounded, is tinted only: a line would run through what it shows.
  const loose = mode === 'diff' && !!done && (!aligned || (!!done.unbounded && !done.zones.length));
  const zones =
    (tells || mode === 'diff') && outlined && !unlike
      ? ((loose ? (done?.loose ?? done?.zones) : done?.zones) ?? []).map((rect, i) => ({
          rect,
          on: i === zoneAt,
          tone: rect.gone ? ('gone' as const) : ('new' as const),
          // Looked at as a difference, the place is tinted too, over a picture left as it is.
          wash: mode === 'diff',
          loose,
        }))
      : [];

  // What each colour of the outlines means, only for the ones on screen.
  const legendOf = (tones: ReadonlySet<'new' | 'gone'>): ReactNode =>
    tones.size === 0 ? null : (
      <ul className="vw-legend vw-ui" aria-label={rv('zones.legend')}>
        {tones.has('new') ? <li data-tone="new">{rv('zones.new')}</li> : null}
        {tones.has('gone') ? <li data-tone="gone">{rv('zones.gone')}</li> : null}
      </ul>
    );
  const legend = legendOf(new Set(zones.map((zone) => zone.tone)));

  // ---- notes ----
  const notes = review.notesOf(item);
  const ev = (after ?? before)?.evidence;
  // The person's own marks, where their notes are listed beside the picture (the phone): each number
  // is tapped to reach its note, and the one picked there is lit.
  const link = useMarkLink();
  const seenSide = compact && side === 'before' ? before : (after ?? before);
  const theirs = link ? seenSide?.evidence.marks : undefined;
  const litMark = theirs?.marks.find((m) => m.n === link?.picked?.n);
  const litRef = useRef<HTMLSpanElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each tap, once drawn
  useEffect(() => {
    if (link?.picked?.from !== 'list' || !litMark || !ready) return;
    if (compact) {
      // Never returned: a browser may answer with a promise, and React would call it as a cleanup.
      litRef.current?.scrollIntoView({ block: 'center' });
      return;
    }
    // With room around it, so a point is not shown at the closest zoom.
    const around = 160;
    camera.show({
      x: Math.max(0, litMark.x - around),
      y: Math.max(0, litMark.y - around),
      w: litMark.w + around * 2,
      h: litMark.h + around * 2,
    });
  }, [link?.picked, ready]);
  // Where each number is drawn on their picture, and the place picked, lit under them.
  const numbers = theirs ? theirs.marks.map((m) => ({ ...m, ...numberAt(theirs, m) })) : [];
  const theirPins: Pin[] = [
    ...(litMark
      ? [{ id: LIT - litMark.n, n: 0, bare: 'lit' as const, on: true, rect: litMark }]
      : []),
    ...numbers.map(({ n, x, y, text }) => ({
      id: HIT - n,
      n: 0,
      bare: 'hit' as const,
      rect: { x, y, w: 0, h: 0 },
      label: `${mv('phone.goNote', { n })}: ${text}`,
    })),
  ];
  const pinsFor = (which: 'before' | 'after'): Pin[] => {
    const out: Pin[] = [];
    const page = variant.after?.page ?? variant.before?.page;
    // Where an anchor is on this picture, in its pixels: a zone by its percent, anything else by the
    // view that drew the picture (a node of a diagram).
    const rectOf = (a: Anchor): { rect: Rect; side: 'before' | 'after' } | null => {
      if (a.t === 'zone') {
        if (a.page !== page) return null;
        return {
          side: a.side ?? 'after',
          rect: {
            x: (a.x / 100) * content.w,
            y: (a.y / 100) * content.h,
            w: (a.w / 100) * content.w,
            h: (a.h / 100) * content.h,
          },
        };
      }
      const rect = anchorRect?.(a);
      return rect ? { side: 'after', rect } : null;
    };
    const showsOn = (s: 'before' | 'after') =>
      mode === 'side' ? s : mode === 'one' ? (s === side ? side : null) : 'after';
    notes.forEach((n, i) => {
      const found = rectOf(n.anchor);
      // Only the notes of the files on the screen: another size keeps its own. One written on the
      // earlier picture is drawn on it.
      const here = n.evidence === after?.evidence.id || n.evidence === before?.evidence.id;
      if (found && n.earlier && n.anchor.t === 'zone') found.side = 'before';
      if (!found || !here || showsOn(found.side) !== which) return;
      out.push({ id: n.id, n: i + 1, rect: found.rect, label: n.text });
    });
    // A place cited from the page with no note of this review on it is marked, with no number.
    const cite = review.focus?.anchor;
    if (cite && review.focus?.note === undefined) {
      const found = rectOf(cite);
      if (found && showsOn(found.side) === which)
        out.push({ id: -2, n: 0, on: true, rect: found.rect, label: rv('cited') });
    }
    const d = review.draft;
    if (d && d.item === item.key) {
      const found = rectOf(d.anchor);
      if (found && showsOn(found.side) === which)
        out.push({ id: -1, n: notes.length + 1, on: true, rect: found.rect });
    }
    // A card draws its own (below): the whole view takes theirs with the rest.
    if (!compact && which === 'after') out.unshift(...theirPins);
    return out;
  };

  const mark = ({ rect, pane }: { rect: Rect; pane: number }) => {
    if (!ev) return;
    const p = inPercent(rect, content);
    const page = variant.after?.page ?? variant.before?.page;
    const onBefore = mode === 'side' ? pane === 0 : mode === 'one' && side === 'before';
    const custom = anchorOf?.(rect, onBefore ? 'before' : 'after');
    if (custom) {
      setMarking(false);
      return review.pin(item, ev, custom);
    }
    const anchor: Anchor = {
      t: 'zone',
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
      ...(page ? { page } : {}),
      ...(both && onBefore ? { side: 'before' as const } : {}),
    };
    setMarking(false);
    review.pin(item, ev, anchor);
  };

  // What is drawn on the screen: both pictures when two are laid together, else the one shown.
  // Nothing while they load, or when they could not be opened.
  const drawn = ready && loaded.state === 'ready';
  const together = mode !== 'one';
  const seenAfter = drawn && (together || side === 'after') ? after?.evidence.id : undefined;
  const seenBefore = drawn && (together || side === 'before') ? before?.evidence.id : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per file drawn
  useEffect(() => (seenAfter === undefined ? undefined : review.showing?.(seenAfter)), [seenAfter]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per file drawn
  useEffect(
    () => (seenBefore === undefined ? undefined : review.showing?.(seenBefore)),
    [seenBefore],
  );

  // With the tool on, Enter marks the middle of what is in sight: the keyboard's way to a point.
  const markMiddle = () => {
    const pane = root.current?.querySelector('.vw-pane')?.getBoundingClientRect();
    if (!pane) return;
    const at = camera.pointAt(pane.width / 2, pane.height / 2);
    mark({ rect: { x: at.u, y: at.v, w: 0, h: 0 }, pane: mode === 'side' ? 1 : 0 });
  };
  const middle = useRef(markMiddle);
  middle.current = markMiddle;

  // A note chosen in the list, or cited on the page, brings its place into sight: a zone or a point,
  // or the node of a diagram.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on the place asked for, once drawn
  useEffect(() => {
    const a = placeAsked(review.focus, notes);
    if (!a || !ready) return;
    const rect =
      a.t === 'zone'
        ? {
            x: (a.x / 100) * content.w,
            y: (a.y / 100) * content.h,
            w: (a.w / 100) * content.w,
            h: (a.h / 100) * content.h,
          }
        : anchorRect?.(a);
    if (rect) camera.show({ ...rect, w: Math.max(40, rect.w), h: Math.max(40, rect.h) });
  }, [review.focus, ready]);

  // ---- keys of this view (the review keeps n, p, j, k, o, x) ----
  useEffect(() => {
    if (compact) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, [contenteditable]') || composing()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const used = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      const key = e.key;
      let did = true;
      if (key === '+' || key === '=') camera.step(1);
      else if (key === '-' || key === '_') camera.step(-1);
      else if (key === '0') camera.refit(true);
      else if (key === '1') camera.actualSize();
      else if (key === 'c' || key === 'C') setMarking((m) => !m);
      else if (key === 'Enter' && marking && !t.closest('button, a')) middle.current();
      else if (key === 'm' || key === 'M') {
        // «Diferencia» is the last way: where it is shut, the turn starts again.
        const next = MODES[(MODES.indexOf(mode) + 1) % MODES.length] ?? 'one';
        if (both) setMode(noDiff && next === 'diff' ? 'one' : next);
      } else if (key === ' ' && mode === 'one' && both && !pressable(t)) {
        if (!e.repeat) {
          (window as unknown as { __rvSpace?: number }).__rvSpace = performance.now();
          setPeek(true);
        }
      } else if ((key === 'f' || key === 'F') && (tells || mode === 'diff'))
        stepZone(e.shiftKey ? -1 : 1);
      else if (key === 'v' && variants.length > 1) setAt((x) => (x + 1) % variants.length);
      else did = false;
      if (did) used();
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== ' ' || mode !== 'one' || !both || pressable(e.target as HTMLElement)) return;
      setPeek(false);
      const t0 = (window as unknown as { __rvSpace?: number }).__rvSpace ?? 0;
      if (performance.now() - t0 < 260) setShowing((s) => (s === 'after' ? 'before' : 'after'));
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keyup', onUp, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('keyup', onUp, true);
    };
  }, [compact, camera, both, tells, mode, noDiff, stepZone, variants.length, marking]);

  // ---- the panes ----
  const round = (s: Src | undefined) => (s?.round ? rv('round', { n: s.round }) : '');
  const chip = (s: Src | undefined, role: 'before' | 'after') => (
    <span className="vw-chip vw-ui" data-role={role}>
      <b>{round(s) || (role === 'before' ? rv('before') : rv('now'))}</b>
      {s ? <span>{s.name}</span> : null}
    </span>
  );
  const layer = (
    d: { src: string; w: number; h: number } | null,
    s: Src | undefined,
    extra: Partial<Layer> = {},
  ): Layer[] =>
    d && s
      ? [
          {
            key: `${s.evidence.id}:${s.page ?? 0}:${d.src.slice(-24)}`,
            src: d.src,
            w: d.w,
            h: d.h,
            alt: s.name,
            ...extra,
          },
        ]
      : [];
  const panes: PaneSpec[] = (() => {
    if (!ready) return [{ key: 'one', layers: [] }];
    if (mode === 'side')
      return [
        { key: 'b', layers: layer(Bs, before), pins: pinsFor('before') },
        { key: 'a', layers: layer(A, after), zones, pins: pinsFor('after') },
      ];
    if (mode === 'slider')
      return [
        {
          key: 'one',
          layers: [...layer(A, after), ...layer(Bs, before, { clip: split })],
          zones,
          pins: pinsFor('after'),
        },
      ];
    if (mode === 'overlay')
      return [
        {
          key: 'one',
          layers: [...layer(Bs, before), ...layer(A, after, { opacity: mix / 100 })],
          zones,
          pins: pinsFor('after'),
        },
      ];
    if (mode === 'diff')
      return [{ key: 'one', layers: layer(A, after), zones, pins: pinsFor('after') }];
    const flipped = side === 'before' && !!before;
    return [
      {
        key: 'one',
        layers: [
          ...layer(Bs, before, { opacity: flipped ? 1 : 0 }),
          ...layer(A, after, { opacity: flipped ? 0 : 1, fade: true }),
        ],
        zones: flipped ? [] : zones,
        pins: pinsFor(flipped ? 'before' : 'after'),
      },
    ];
  })();

  const decimal = language() === 'es' ? ',' : '.';

  // What the difference found, said as zones: the pixels are in its tooltip. Never «no changes»
  // while it is not worked out, or when it could not be.
  const found =
    done === null
      ? null
      : {
          changed: done.changed,
          total: done.total,
          zones: done.zones.length,
          inserted: done.inserted.reduce((s, b) => s + b.h, 0),
          removed: done.removed.reduce((s, b) => s + b.h, 0),
          scale: done.scale,
          sameBytes: !changed,
          unbounded: !!done.unbounded,
          moved: !!done.moved,
          faint: !!done.faint,
        };
  const zoneButton = (dir: 1 | -1) => (
    <button
      type="button"
      className="btn quiet icon sm"
      aria-label={rv(dir < 0 ? 'diff.prev' : 'diff.next')}
      title={`${rv(dir < 0 ? 'diff.prev' : 'diff.next')} (${dir < 0 ? '⇧F' : 'F'})`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => stepZone(dir)}
    >
      <Icon name={dir < 0 ? 'left' : 'right'} />
    </button>
  );
  const summary: ReactNode =
    ready && (tells || (mode === 'diff' && both)) ? (
      <div
        className="vw-ui vw-diff"
        role="status"
        data-working={!unlike && !done && result !== 'failed' ? 'true' : undefined}
        data-unlike={unlike ? unlike.why : undefined}
      >
        {unlike ? (
          <span>{alikeWords(unlike)}</span>
        ) : result === 'failed' ? (
          <span>{rv('diff.failed')}</span>
        ) : !found ? (
          <span>{rv('diff.working')}</span>
        ) : (
          <>
            <span title={diffDetail(found, decimal) || undefined}>{diffWords(found)}</span>
            {found.zones > 0 ? (
              <>
                {zoneButton(-1)}
                {zoneButton(1)}
                <button
                  type="button"
                  className="btn quiet sm"
                  aria-label={rv(outlined ? 'zones.hide' : 'zones.show')}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setOutlined(!outlined)}
                >
                  {rv(outlined ? 'zones.hideWord' : 'zones.showWord')}
                </button>
                {phone ? null : legend}
              </>
            ) : null}
          </>
        )}
      </div>
    ) : null;

  const flip: ReactNode =
    ready && mode === 'one' && both ? (
      <fieldset className="vw-ui vw-flip" aria-label={rv('flip')} title={rv('flip.hint')}>
        {(['before', 'after'] as const).map((w) => (
          <button
            key={w}
            type="button"
            aria-pressed={side === w}
            title={(w === 'before' ? before : after)?.name}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => flipTo(w)}
          >
            {round(w === 'before' ? before : after) || (w === 'before' ? rv('before') : rv('now'))}
          </button>
        ))}
      </fieldset>
    ) : null;
  // The row of words that says which side is which, under the tools.
  const labels: ReactNode = (() => {
    if (!ready) return null;
    if (mode === 'side' || mode === 'slider')
      return (
        <div className="rv-subrow" data-mode={mode}>
          {chip(before, 'before')}
          {chip(after, 'after')}
        </div>
      );
    if (mode === 'one' && !both) {
      // A file not of the round with no round of its own is named by none: it is not «Now».
      const named =
        round(after ?? before) || (item.outside ? '' : after ? rv('now') : rv('before'));
      return (
        <div className="rv-subrow">
          <span className="vw-chip vw-ui" data-role={side}>
            {named ? <b>{named}</b> : null}
            <span>{(after ?? before)?.name}</span>
            {item.change === 'new' && !item.outside ? <i>{rv('state.new')}</i> : null}
          </span>
        </div>
      );
    }
    return null;
  })();
  const percentWord = look.fit ? rv('fit') : `${look.percent} %`;
  // A size whose capture was not looked at yet says so on its pill.
  const sizeDot = (v: Variant) =>
    v.after && review.unseen?.(v.after.evidence.id) ? (
      <i className="rv-unseen" role="img" aria-label={rv('unseen')} />
    ) : null;
  const flipTo = (which: 'before' | 'after') => {
    setPeek(false);
    setShowing(which);
  };

  // ---- the card on a phone: a picture to look at, and a way into the whole view ----
  if (compact) {
    const shownSide = side === 'before' ? before : after;
    const size = side === 'before' ? Bs : A;
    const percent = (r: Rect) =>
      size
        ? {
            left: `${(r.x / content.w) * 100}%`,
            top: `${(r.y / size.h) * 100}%`,
            width: `${(r.w / content.w) * 100}%`,
            height: `${(r.h / size.h) * 100}%`,
          }
        : {};
    // Where the earlier picture is shown, the outlines of the new one would lie.
    const changes = side === 'after' && !unlike ? (done?.zones ?? []) : [];
    return (
      <div className="rv-card-pic">
        {both ? (
          <fieldset className="vw-ui vw-flip rv-flip-card" aria-label={rv('flip')}>
            {(['before', 'after'] as const).map((w) => (
              <button key={w} type="button" aria-pressed={side === w} onClick={() => flipTo(w)}>
                {round(w === 'before' ? before : after) ||
                  (w === 'before' ? rv('before') : rv('now'))}
              </button>
            ))}
          </fieldset>
        ) : null}
        {shownSide?.said ? <p className="rv-card-said">{shownSide.said}</p> : null}
        <div className="rv-card-frame">
          {loaded.state === 'failed' ? (
            <p className="rv-wait" data-failed="">
              {rv('failed')}
            </p>
          ) : !ready || !shownSide ? (
            <p className="rv-wait" role="status">
              {rv('opening')}
            </p>
          ) : (
            <button
              type="button"
              className="rv-card-img"
              // A tap on a number goes to its note; anywhere else opens the whole view.
              onClick={(e) => {
                const hit = (e.target as Element).closest('[data-mark]');
                if (hit) link?.pick(Number(hit.getAttribute('data-mark')), 'picture');
                else review.openFull?.(item);
              }}
              aria-label={mv(both ? 'phone.openCompare' : 'phone.open')}
            >
              <img src={shownSide.src} alt={shownSide.name} decoding="async" />
              {litMark ? <span ref={litRef} className="zm-lit" style={percent(litMark)} /> : null}
              {numbers.map(({ n, x, y }) => (
                <span
                  key={n}
                  className="zm-hit"
                  data-mark={n}
                  style={{ left: `${(x / content.w) * 100}%`, top: `${(y / content.h) * 100}%` }}
                />
              ))}
              {tells && outlined && size
                ? changes.map((zone) => (
                    <span
                      key={`${zone.x}:${zone.y}:${zone.w}`}
                      className="vw-zone"
                      data-tone={zone.gone ? 'gone' : 'new'}
                      style={percent(zone)}
                    />
                  ))
                : null}
              {pinsFor(side).map((pin, i, all) => {
                // Numbers on the same place stand side by side, never one over another.
                const before = all
                  .slice(0, i)
                  .filter((p) => p.rect.x === pin.rect.x && p.rect.y === pin.rect.y).length;
                return (
                  <span key={pin.id} className="rv-card-pin" style={percent(pin.rect)}>
                    {pin.n > 0 ? (
                      <b style={before ? { translate: `${before * 110}% 0` } : undefined}>
                        {pin.n}
                      </b>
                    ) : null}
                  </span>
                );
              })}
            </button>
          )}
        </div>
        {tells && outlined && changes.length
          ? legendOf(new Set(changes.map((z) => (z.gone ? 'gone' : 'new'))))
          : null}
        {/* No line to draw, or not all of it outlined: it is said, as on the desk. */}
        {tells && (unlike || (found && (found.zones === 0 || found.unbounded || found.faint))) ? (
          <p className="rv-card-said" role="status">
            {unlike ? alikeWords(unlike) : found ? diffWords(found) : null}
          </p>
        ) : null}
        <div className="rv-card-float">
          {tells && changes.length > 0 ? (
            <button
              type="button"
              className="rv-card-zones"
              aria-pressed={outlined}
              onClick={() => setOutlined(!outlined)}
            >
              <Icon name="eye" />
              {mv('phone.zones')}
            </button>
          ) : null}
          <button type="button" className="rv-card-open" onClick={() => review.openFull?.(item)}>
            {mv(both ? 'phone.openCompare' : 'phone.open')}
          </button>
        </div>
        {variants.length > 1 ? (
          <fieldset className="rv-pills vw-ui" aria-label={rv('sizes')}>
            {variants.map((v, i) => (
              <button key={v.key} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
                {v.label}
                {sizeDot(v)}
              </button>
            ))}
          </fieldset>
        ) : (
          sideNote
        )}
        {below}
      </div>
    );
  }

  const sizePills: ReactNode =
    variants.length > 1 ? (
      <fieldset className="rv-pills vw-ui" aria-label={rv('sizes')}>
        {variants.map((v, i) => (
          <button
            key={v.key}
            type="button"
            aria-pressed={i === at}
            onClick={() => setAt(i)}
            onMouseDown={(e) => e.preventDefault()}
          >
            {v.label}
            {sizeDot(v)}
          </button>
        ))}
      </fieldset>
    ) : (
      sideNote
    );
  const modes: ReactNode = both ? (
    <fieldset className="vw-cluster vw-ui vw-seg" aria-label={rv('mode.label')}>
      {MODES.map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          data-m={m}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMode(m)}
          {...shut(m)}
        >
          {rv(`mode.${m}`)}
        </button>
      ))}
    </fieldset>
  ) : null;
  const diffWay: ReactNode =
    mode === 'diff' && both ? (
      <fieldset className="vw-mini vw-ui" aria-label={rv('diff.way')}>
        <button
          type="button"
          aria-pressed={aligned}
          onClick={() => setAligned(true)}
          title={rv('diff.alignedHint')}
        >
          {rv('diff.aligned')}
        </button>
        <button type="button" aria-pressed={!aligned} onClick={() => setAligned(false)}>
          {rv('diff.pixels')}
        </button>
      </fieldset>
    ) : null;
  const markTool: ReactNode = (
    <button
      type="button"
      className="btn quiet sm vw-ui rv-mark-tool"
      aria-pressed={marking}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setMarking((m) => !m)}
      title={`${rv('mark')} (C)`}
    >
      <Icon name="plus" />
      {rv('mark')}
    </button>
  );
  const opacity: ReactNode =
    mode === 'overlay' && ready ? (
      <label className="vw-ui vw-mix">
        <span>{round(before) || rv('before')}</span>
        <input
          type="range"
          min={0}
          max={100}
          value={mix}
          aria-label={rv('opacity')}
          onChange={(e) => setMix(Number(e.target.value))}
        />
        <span>{round(after) || rv('now')}</span>
      </label>
    ) : null;
  const markHint = marking ? <div className="vw-ui rv-marking">{rv('marking')}</div> : null;

  const view = (
    <div
      ref={root}
      className="vw vw-embed"
      data-phase="in"
      data-phone={phone ? 'true' : undefined}
      data-mode={mode}
      data-compare={both ? 'true' : undefined}
      data-marking={marking ? 'true' : undefined}
      style={{ '--vw-top': `${inset.top}px`, '--vw-bottom': `${inset.bottom}px` } as CSSProperties}
    >
      {/* On the desk the tools are a strip of their own, as over code: nothing lies over the
          picture but the zoom, in a corner the fit leaves free. */}
      {phone ? null : (
        <div className="rv-bar rv-tools">
          <div className="rv-tools-l">
            {lead}
            {modes}
            {sizePills}
            {flip}
          </div>
          <div className="rv-bar-r">
            {opacity}
            {summary}
            {diffWay}
            {markTool}
          </div>
          {labels}
        </div>
      )}
      <div className="vw-room" ref={room}>
        <Stage
          camera={camera}
          panes={panes}
          inset={inset}
          content={content}
          marking={marking}
          onMark={mark}
          onPin={(id) => {
            if (id < HIT && id > LIT) return link?.pick(HIT - id, 'picture');
            // The note's own file: one of an earlier round is read, never written again.
            const n = notes.find((x) => x.id === id);
            const file = n?.evidence === before?.evidence.id ? before?.evidence : ev;
            if (n && file) review.pin(item, file, n.anchor);
          }}
          touchSwipe={false}
          flip={
            phone && mode === 'one' && both
              ? () => flipTo(showing === 'after' ? 'before' : 'after')
              : undefined
          }
          hold={mode === 'one' && both ? setPeek : undefined}
        >
          {mode === 'slider' && ready ? <Divider split={split} onSplit={setSplit} /> : null}
          {loaded.state === 'loading' && !ready ? (
            <div className="vw-wait" role="status">
              <span>{rv('opening')}</span>
            </div>
          ) : null}
          {loaded.state === 'failed' && ev ? (
            <div className="vw-wait vw-ui">
              <Unreadable file={ev.id} name={ev.filename} onRetry={() => setTries((n) => n + 1)} />
            </div>
          ) : null}
          {phone ? opacity : null}
          {/* Over the picture, never in the strip: a row more there would move the picture under
              the pointer. */}
          {markHint}
        </Stage>

        <div className="vw-foot" ref={foot}>
          {phone && !(mode === 'one' && both) ? (
            <>
              {labels}
              {mode === 'diff' ? <div className="rv-subrow">{summary}</div> : null}
            </>
          ) : null}
          {below}
          {phone ? legend : null}
          {phone ? (
            <div className="rvp-tools" data-many={tools ? '' : undefined}>
              {flip}
              {both || variants.length > 1 ? (
                <button
                  type="button"
                  className="btn quiet vw-ui"
                  aria-haspopup="dialog"
                  aria-expanded={ways}
                  onClick={() => setWays((w) => !w)}
                >
                  <Icon name={both ? 'compare' : 'image'} />
                  {both ? <span className="rvp-word">{mv('phone.compare')}</span> : variant.label}
                </button>
              ) : null}
              <button
                type="button"
                className="btn quiet vw-ui rv-mark-tool"
                aria-pressed={marking}
                onClick={() => setMarking((m) => !m)}
              >
                <Icon name="plus" />
                <span className="rvp-word">{rv('mark')}</span>
              </button>
              {tools}
            </div>
          ) : null}
          {phone && ways ? (
            <div className="rvp-ways vw-ui" role="dialog" aria-label={mv('phone.compare')}>
              {variants.length > 1 ? sizePills : null}
              {both ? (
                <fieldset aria-label={rv('mode.label')}>
                  {MODES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="btn quiet"
                      aria-pressed={mode === m}
                      onClick={() => {
                        setMode(m);
                        setWays(false);
                      }}
                      {...shut(m)}
                    >
                      {rv(`mode.${m}`)}
                    </button>
                  ))}
                </fieldset>
              ) : null}
              {mode === 'diff' && both ? (
                <fieldset aria-label={rv('diff.way')}>
                  <button
                    type="button"
                    className="btn quiet"
                    aria-pressed={aligned}
                    onClick={() => setAligned(true)}
                  >
                    {rv('diff.aligned')}
                  </button>
                  <button
                    type="button"
                    className="btn quiet"
                    aria-pressed={!aligned}
                    onClick={() => setAligned(false)}
                  >
                    {rv('diff.pixels')}
                  </button>
                </fieldset>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {!phone ? (
        <fieldset className="vw-zoom vw-ui" aria-label={rv('zoom')}>
          <button
            type="button"
            className="btn quiet icon sm"
            aria-label={rv('zoom.out')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => camera.step(-1)}
          >
            <span aria-hidden="true">−</span>
          </button>
          <button
            type="button"
            className="vw-pct"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (look.fit ? camera.actualSize() : camera.refit(true))}
          >
            {percentWord}
          </button>
          <button
            type="button"
            className="btn quiet icon sm"
            aria-label={rv('zoom.in')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => camera.step(1)}
          >
            <span aria-hidden="true">+</span>
          </button>
          <span className="vw-sep" aria-hidden="true" />
          <button
            type="button"
            className="btn quiet sm vw-one-to-one"
            aria-pressed={look.actual}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => camera.actualSize()}
          >
            1:1
          </button>
        </fieldset>
      ) : null}
    </div>
  );

  return view;
}

// The divider of the slider: dragged by its handle, or with the arrows.
function Divider({ split, onSplit }: { split: number; onSplit: (to: number) => void }) {
  const dragging = useRef(false);
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const pane = (e.currentTarget.parentElement as HTMLElement).querySelector('.vw-pane');
    const r = pane?.getBoundingClientRect();
    if (!r) return;
    onSplit(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)));
  };
  return (
    <div
      className="vw-ui vw-divider"
      style={{ left: `${split}%` }}
      role="slider"
      tabIndex={0}
      aria-label={rv('divider')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(split)}
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => dragging.current && move(e)}
      onPointerUp={() => {
        dragging.current = false;
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 10 : 2;
        if (e.key === 'ArrowLeft') onSplit(Math.max(0, split - step));
        else if (e.key === 'ArrowRight') onSplit(Math.min(100, split + step));
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <span className="vw-grip" aria-hidden="true">
        <Icon name="left" />
        <Icon name="right" />
      </span>
    </div>
  );
}

export { anchorWord };
