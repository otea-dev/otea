import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Camera } from './camera.ts';
import type { Rect } from './camera-math.ts';
import { isNotch, wheelFactor } from './camera-math.ts';

// The stage: one or two panes of the same size that show the capture through one camera. Each pane
// holds layers (a picture, the marks of a difference), every layer drawn in the capture's own pixels
// inside a «world» that the camera moves and scales by transform alone, so a wheel turn or a drag
// costs the compositor a matrix and never lays the page out again. The hands live here too: the
// wheel and the pinch of a trackpad zoom about the pointer, a mouse drags, fingers pan and pinch,
// a double tap goes to 100 % and back, a swipe changes capture, a hold looks at the other round.

export type Layer = {
  key: string;
  // A picture, or the marks of a difference (RGBA the size of `marks`).
  src?: string;
  marks?: { data: Uint8ClampedArray; w: number; h: number };
  alt: string;
  // The size it is drawn at, in the capture's pixels.
  w: number;
  h: number;
  opacity?: number;
  grey?: boolean;
  // The part of the pane, from its left, this layer shows, in percent: a slider's before side.
  clip?: number;
  // A picture that fades in when it arrives (a new capture), never before it is decoded.
  fade?: boolean;
};

export type Zone = { rect: Rect; on: boolean };

// A note on the picture, in the picture's pixels: a point (w = h = 0) or a zone, numbered as listed.
export type Pin = { id: number; rect: Rect; n: number; on?: boolean };

export type PaneSpec = {
  key: string;
  layers: Layer[];
  zones?: Zone[];
  tag?: ReactNode;
  pins?: Pin[];
};

// What a press with the marking tool drew: a point or a zone, in the picture's pixels, and the pane.
export type Marked = { rect: Rect; pane: number };

type Props = {
  camera: Camera;
  panes: PaneSpec[];
  // With the tool on, a press marks a point and a drag a zone, where it would have panned.
  marking?: boolean;
  onMark?: ((marked: Marked) => void) | undefined;
  // A press on a pin.
  onPin?: ((id: number) => void) | undefined;
  inset: { top: number; right: number; bottom: number; left: number };
  content: { w: number; h: number };
  // What the hands hand back to the viewer.
  swipe?: ((dir: 1 | -1) => void) | undefined;
  flip?: (() => void) | undefined;
  hold?: ((on: boolean) => void) | undefined;
  tap?: (() => void) | undefined;
  // Whether a quick drag across a capture that fits changes capture (the phone) or only pans.
  touchSwipe: boolean;
  children?: ReactNode;
  className?: string;
};

type Pointer = { id: number; x: number; y: number };

const TAP_MS = 320;
const TAP_SLOP = 24;

function MarksCanvas({ marks }: { marks: NonNullable<Layer['marks']> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: drawn when the marks are
  useLayoutEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const image = new ImageData(new Uint8ClampedArray(marks.data), marks.w, marks.h);
    ctx.putImageData(image, 0, 0);
  }, [marks.data]);
  return (
    <canvas
      ref={ref}
      width={marks.w}
      height={marks.h}
      className="vw-marks"
      style={{ width: '100%', height: '100%' }}
    />
  );
}

export function Stage({
  camera,
  panes,
  marking = false,
  onMark,
  onPin,
  inset,
  content,
  swipe,
  flip,
  hold,
  tap,
  touchSwipe,
  children,
  className,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<{ pane: number; rect: Rect } | null>(null);

  // The camera knows the window the pane gives it, and what the bars lie over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the inset or the panes change
  useLayoutEffect(() => {
    const pane = first.current;
    if (!pane) return;
    const measure = () => {
      const r = pane.getBoundingClientRect();
      camera.setView({ w: r.width, h: r.height }, inset);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(pane);
    return () => watch.disconnect();
  }, [camera, inset.top, inset.bottom, inset.left, inset.right, panes.length]);

  const { w: contentW, h: contentH } = content;
  useLayoutEffect(
    () => camera.setContent({ w: contentW, h: contentH }),
    [camera, contentW, contentH],
  );

  // Every world follows the camera, and a world that is new is told where it is at once.
  const layersKey = panes.map((p) => p.layers.map((l) => l.key).join()).join('|');
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again when the layers change
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    return camera.follow((frame) => {
      const worlds = el.querySelectorAll<HTMLElement>('.vw-world');
      const px = frame.s >= 3 ? '1' : '0';
      for (const world of worlds) {
        world.style.transform = `translate3d(${frame.x}px, ${frame.y}px, 0) scale(${frame.s})`;
        world.style.setProperty('--inv', String(1 / frame.s));
        if (world.dataset.px !== px) world.dataset.px = px;
      }
      // The ground's dots drift with the capture, a little behind it.
      el.style.setProperty('--px', `${frame.x * 0.35}px`);
      el.style.setProperty('--py', `${frame.y * 0.35}px`);
    });
  }, [camera, layersKey]);

  // ---- the hands ----
  const hands = useRef({ swipe, flip, hold, tap, touchSwipe, marking, onMark });
  hands.current = { swipe, flip, hold, tap, touchSwipe, marking, onMark };

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const pointers = new Map<number, Pointer>();
    let pane: HTMLElement | null = null;
    let origin = { x: 0, y: 0 };
    let down = { x: 0, y: 0, t: 0 };
    let moved = false;
    let held = false;
    let holdTimer = 0;
    let lastTap = { t: 0, x: 0, y: 0 };
    let tapTimer = 0;
    let pinch: { d: number; x: number; y: number } | null = null;
    let swiping: 'x' | 'y' | null = null;
    let swept = { x: 0, y: 0 };
    let kind: string = 'mouse';
    let marked: { u: number; v: number; pane: number } | null = null;
    const rectOf = (m: { u: number; v: number }, x: number, y: number): Rect => {
      const p = camera.pointAt(x, y);
      return {
        x: Math.min(m.u, p.u),
        y: Math.min(m.v, p.v),
        w: Math.abs(p.u - m.u),
        h: Math.abs(p.v - m.v),
      };
    };

    const local = (clientX: number, clientY: number) => ({
      x: clientX - origin.x,
      y: clientY - origin.y,
    });
    const paneOf = (target: EventTarget | null) =>
      (target instanceof Element ? target.closest<HTMLElement>('.vw-pane') : null) ??
      el.querySelector<HTMLElement>('.vw-pane');
    const measure = (target: EventTarget | null) => {
      pane = paneOf(target);
      const r = pane?.getBoundingClientRect();
      origin = { x: r?.left ?? 0, y: r?.top ?? 0 };
    };

    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element | null)?.closest('.vw-ui')) return;
      e.preventDefault();
      measure(e.target);
      const at = local(e.clientX, e.clientY);
      if (isNotch(e)) camera.zoomBy(wheelFactor(e.deltaY, e.deltaMode, e.ctrlKey), at.x, at.y);
      else camera.panBy(-e.deltaX, -e.deltaY);
    };

    const stopHold = () => {
      window.clearTimeout(holdTimer);
      if (held) hands.current.hold?.(false);
      held = false;
    };

    const onDown = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest('.vw-ui')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      kind = e.pointerType;
      if (pointers.size === 0 && hands.current.marking) {
        measure(e.target);
        const at = local(e.clientX, e.clientY);
        const p = camera.pointAt(at.x, at.y);
        marked = { u: p.u, v: p.v, pane: Number(pane?.dataset.pane ?? 0) };
        down = { x: e.clientX, y: e.clientY, t: performance.now() };
        pointers.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY });
        return;
      }
      if (marked) {
        marked = null;
        setDraft(null);
      }
      if (pointers.size === 0) {
        measure(e.target);
        moved = false;
        swiping = null;
        swept = { x: 0, y: 0 };
        down = { x: e.clientX, y: e.clientY, t: performance.now() };
        if (hands.current.hold && e.pointerType !== 'mouse') {
          holdTimer = window.setTimeout(() => {
            if (!moved && pointers.size === 1) {
              held = true;
              hands.current.hold?.(true);
            }
          }, 420);
        }
      }
      pointers.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        stopHold();
        const [a, b] = [...pointers.values()];
        if (a && b)
          pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        moved = true;
      }
      el.dataset.grab = 'true';
    };

    const onMove = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      if (marked) {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) {
          const at = local(e.clientX, e.clientY);
          setDraft({ pane: marked.pane, rect: rectOf(marked, at.x, at.y) });
        }
        return;
      }
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()];
        if (!a || !b) return;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const at = local(mid.x, mid.y);
        camera.pinch(pinch.d > 0 ? d / pinch.d : 1, at.x, at.y, mid.x - pinch.x, mid.y - pinch.y);
        pinch = { d, x: mid.x, y: mid.y };
        return;
      }
      if (pointers.size !== 1) return;
      if (!moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) {
        moved = true;
        window.clearTimeout(holdTimer);
        // A finger that drags across a capture that fits it goes to the next one.
        const across = Math.abs(e.clientX - down.x) > Math.abs(e.clientY - down.y);
        if (hands.current.touchSwipe && kind === 'touch') {
          if (across && !camera.canPan('x')) swiping = 'x';
          else if (!across && !camera.canPan('y') && !camera.canPan('x')) swiping = 'y';
        }
      }
      if (!moved) return;
      if (swiping) {
        swept = { x: swept.x + dx, y: swept.y + dy };
        return;
      }
      camera.panBy(dx, dy);
    };

    const onUp = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (marked) {
        const start = marked;
        marked = null;
        setDraft(null);
        if (e.type === 'pointercancel') return;
        const at = local(e.clientX, e.clientY);
        const far = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4;
        const rect = far ? rectOf(start, at.x, at.y) : { x: start.u, y: start.v, w: 0, h: 0 };
        hands.current.onMark?.({ rect, pane: start.pane });
        return;
      }
      if (pointers.size < 2) pinch = null;
      if (pointers.size > 0) {
        // One finger is left: it drags from where it is.
        moved = true;
        return;
      }
      delete el.dataset.grab;
      const wasHeld = held;
      stopHold();
      if (wasHeld) return;
      const dt = performance.now() - down.t;
      if (swiping === 'x' && (Math.abs(swept.x) > 56 || Math.abs(swept.x) / Math.max(dt, 1) > 0.45))
        hands.current.swipe?.(swept.x < 0 ? 1 : -1);
      else if (swiping === 'y' && Math.abs(swept.y) > 64) hands.current.flip?.();
      if (moved || e.type === 'pointercancel') return;
      // A tap. Two close together are a double tap: 100 % or back to fit.
      const now = performance.now();
      const at = local(e.clientX, e.clientY);
      if (
        now - lastTap.t < TAP_MS &&
        Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < TAP_SLOP
      ) {
        window.clearTimeout(tapTimer);
        lastTap = { t: 0, x: 0, y: 0 };
        camera.toggle(at.x, at.y);
        return;
      }
      lastTap = { t: now, x: e.clientX, y: e.clientY };
      if (kind === 'touch' && hands.current.tap)
        tapTimer = window.setTimeout(() => hands.current.tap?.(), TAP_MS);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      window.clearTimeout(holdTimer);
      window.clearTimeout(tapTimer);
    };
  }, [camera]);

  const columns = panes.length > 1 ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)';
  return (
    <div
      ref={root}
      className={['vw-stage', className].filter(Boolean).join(' ')}
      data-marking={marking ? 'true' : undefined}
      style={{ gridTemplateColumns: columns } as CSSProperties}
    >
      {panes.map((pane, i) => (
        <div key={pane.key} ref={i === 0 ? first : undefined} className="vw-pane" data-pane={i}>
          {pane.layers.map((layer) => (
            <div
              key={layer.key}
              className="vw-layer"
              style={{
                opacity: layer.opacity ?? 1,
                clipPath:
                  layer.clip === undefined ? undefined : `inset(0 ${100 - layer.clip}% 0 0)`,
              }}
            >
              <div
                className="vw-world"
                style={{ width: layer.w, height: layer.h }}
                data-grey={layer.grey ? 'true' : undefined}
                data-fade={layer.fade ? 'true' : undefined}
              >
                {layer.marks ? (
                  <MarksCanvas marks={layer.marks} />
                ) : (
                  <img
                    className="vw-img"
                    src={layer.src}
                    alt={layer.alt}
                    width={layer.w}
                    height={layer.h}
                    draggable={false}
                    decoding="async"
                  />
                )}
                {pane.zones && layer.marks
                  ? pane.zones.map((zone) => (
                      <i
                        key={`${zone.rect.x}:${zone.rect.y}`}
                        className="vw-zone"
                        data-on={zone.on ? 'true' : undefined}
                        style={{
                          left: zone.rect.x,
                          top: zone.rect.y,
                          width: zone.rect.w,
                          height: zone.rect.h,
                        }}
                      />
                    ))
                  : null}
              </div>
            </div>
          ))}
          <div className="vw-layer">
            <div className="vw-world vw-pinworld" style={{ width: content.w, height: content.h }}>
              {(pane.pins ?? []).map((pin) => (
                <button
                  type="button"
                  key={pin.id}
                  className="vw-pin vw-ui"
                  data-zone={pin.rect.w > 0 || pin.rect.h > 0 ? 'true' : undefined}
                  data-on={pin.on ? 'true' : undefined}
                  style={{
                    left: pin.rect.x,
                    top: pin.rect.y,
                    width: pin.rect.w,
                    height: pin.rect.h,
                  }}
                  aria-label={`${pin.n}`}
                  onClick={() => onPin?.(pin.id)}
                >
                  <i>{pin.n}</i>
                </button>
              ))}
              {draft && draft.pane === i ? (
                <i
                  className="vw-draft"
                  style={{
                    left: draft.rect.x,
                    top: draft.rect.y,
                    width: draft.rect.w,
                    height: draft.rect.h,
                  }}
                />
              ) : null}
            </div>
          </div>
          {pane.tag}
        </div>
      ))}
      {children}
    </div>
  );
}
