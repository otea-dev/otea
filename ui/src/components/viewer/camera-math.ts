// The picture viewer's geometry, with no DOM: where a capture sits in the window, how it fits, how a
// zoom keeps the point under the pointer still, and where the steps of «+» and «−» land. A camera is
// the content point at the middle of the view (`u`, `v`, in the capture's own pixels) and the scale
// `s` (screen px per capture px); everything else is worked out from it.

export type Size = { w: number; h: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Cam = { u: number; v: number; s: number };
// The room a capture may use: the window, less what the bars and the strip lie over.
export type Inset = { top: number; right: number; bottom: number; left: number };

// «100 %» is one capture pixel to one CSS pixel; the most it zooms is eight times that.
export const MAX_ZOOM = 8;
// One press of «+» or «−», relative to where the zoom is.
export const STEP = 1.25;
// A step that comes this close to fit or to 100 % lands on it.
const MAGNET = 0.06;

export const room = (view: Size, inset: Inset): Rect => ({
  x: inset.left,
  y: inset.top,
  w: Math.max(1, view.w - inset.left - inset.right),
  h: Math.max(1, view.h - inset.top - inset.bottom),
});

export type Fit = { s: number; mode: 'contain' | 'width' };

// The scale that shows the whole capture, or, for a capture so tall it would be a sliver (a full
// page), the one that fills the width and leaves the rest to scroll. `margin` is air around it;
// `sliver` is how much narrower than the room the whole capture must come to be taken for one.
export function fitOf(content: Size, box: Rect, margin = 0, sliver = 0.5): Fit {
  const w = Math.max(1, box.w - margin * 2);
  const h = Math.max(1, box.h - margin * 2);
  const contain = Math.min(w / content.w, h / content.h);
  const width = w / content.w;
  // A picture smaller than the room stands at its own size: enlarged, it only looks blurred.
  if (contain >= 1) return { s: 1, mode: 'contain' };
  return contain < width * sliver
    ? { s: Math.min(width, 1), mode: 'width' }
    : { s: contain, mode: 'contain' };
}

// The least a capture zooms out to: the whole of it in the window, even when fit is the width.
export function minScale(content: Size, box: Rect, margin = 0): number {
  const w = Math.max(1, box.w - margin * 2);
  const h = Math.max(1, box.h - margin * 2);
  return Math.min(w / content.w, h / content.h, 1) * 0.98;
}

// A camera at fit: the capture centred in the room; a width fit starts at the top of the capture.
export function fitCam(content: Size, view: Size, box: Rect, margin = 0, sliver = 0.5): Cam {
  const fit = fitOf(content, box, margin, sliver);
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  return {
    s: fit.s,
    u: content.w / 2 - (middle.x - view.w / 2) / fit.s,
    v:
      fit.mode === 'width'
        ? (view.h / 2 - box.y - margin) / fit.s
        : content.h / 2 - (middle.y - view.h / 2) / fit.s,
  };
}

// The same, at a scale of the person's choosing (100 %, a zoom): the capture's middle in the room's.
export function centredCam(content: Size, view: Size, box: Rect, s: number): Cam {
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  return {
    s,
    u: content.w / 2 - (middle.x - view.w / 2) / s,
    v: content.h / 2 - (middle.y - view.h / 2) / s,
  };
}

// Where the capture's origin lands on screen.
export function originOf(cam: Cam, view: Size): { x: number; y: number } {
  return { x: view.w / 2 - cam.u * cam.s, y: view.h / 2 - cam.v * cam.s };
}

// The capture point under a screen point.
export function pointAt(cam: Cam, view: Size, x: number, y: number): { u: number; v: number } {
  return { u: cam.u + (x - view.w / 2) / cam.s, v: cam.v + (y - view.h / 2) / cam.s };
}

// The camera kept where the capture covers the room (a capture smaller than the room sits in its
// middle, a larger one never shows past its own edge inside the room).
export function clampCam(cam: Cam, content: Size, view: Size, box: Rect): Cam {
  const s = cam.s;
  const axis = (c: number, size: number, from: number, length: number, total: number) => {
    const centre = total / 2; // the camera looks at the middle of the window
    if (size * s <= length) return size / 2 + (centre - (from + length / 2)) / s;
    const low = (centre - from) / s; // the capture's start at the room's start
    const high = size - (from + length - centre) / s; // its end at the room's end
    return Math.min(high, Math.max(low, c));
  };
  return {
    s,
    u: axis(cam.u, content.w, box.x, box.w, view.w),
    v: axis(cam.v, content.h, box.y, box.h, view.h),
  };
}

// The camera after zooming to `to` about a screen point, which stays where it is.
export function zoomAbout(cam: Cam, view: Size, x: number, y: number, to: number): Cam {
  const p = pointAt(cam, view, x, y);
  return { s: to, u: p.u - (x - view.w / 2) / to, v: p.v - (y - view.h / 2) / to };
}

export const clampScale = (s: number, least: number): number =>
  Math.min(MAX_ZOOM, Math.max(least, s));

// The scale one press of «+» (1) or «−» (-1) leads to, relative to the current one, landing on fit
// or on 100 % when the step comes close to them or goes across them.
export function stepScale(s: number, dir: 1 | -1, fit: number, least: number): number {
  const next = clampScale(s * STEP ** dir, least);
  for (const stop of [fit, 1]) {
    const crosses = (s - stop) * (next - stop) < 0;
    const near = Math.abs(next / stop - 1) < MAGNET;
    const leaving = Math.abs(s / stop - 1) < MAGNET / 2;
    if ((crosses || near) && !leaving) return clampScale(stop, least);
  }
  return next;
}

// What a double click goes to: from fit (or less) to 100 %, or to twice its size where fit is
// already 100 %; from anything else back to fit.
export function toggleScale(s: number, fit: number): number {
  return s <= fit * 1.04 ? (fit > 0.96 ? 2 : 1) : fit;
}

// What a turn of the wheel does to the scale. A pinch on a trackpad comes as a wheel with ctrl held
// and small steps; a mouse wheel comes in notches of about 100.
export function wheelFactor(deltaY: number, deltaMode: number, pinch: boolean): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-px * (pinch ? 0.01 : 0.0016));
}

// A wheel that is a notch of a mouse (zoom) rather than a trackpad's two-finger scroll (pan).
export function isNotch(event: {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
}): boolean {
  if (event.ctrlKey) return true;
  if (event.deltaMode !== 0) return true;
  return event.deltaX === 0 && Math.abs(event.deltaY) >= 50 && Number.isInteger(event.deltaY);
}

// The camera that brings a rectangle of the capture into the room, with air around it, never zoomed
// in past 100 % unless the rectangle is smaller than a sixth of the room.
export function focusOn(rect: Rect, box: Rect, air = 0.16): Cam {
  const s = Math.min(MAX_ZOOM, box.w / (rect.w * (1 + air * 2)), box.h / (rect.h * (1 + air * 2)));
  return { u: rect.x + rect.w / 2, v: rect.y + rect.h / 2, s: Math.max(0.02, s) };
}

// Zoom in words: «Ajustar» is said by the viewer; everything else is a whole percent.
export const percent = (s: number): number => Math.round(s * 100);

// Whether two scales are the same to the eye.
export const near = (a: number, b: number, by = 0.02): boolean => Math.abs(a / b - 1) < by;
