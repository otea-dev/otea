import {
  type Cam,
  centredCam,
  clampCam,
  clampScale,
  fitCam,
  fitOf,
  focusOn,
  type Inset,
  minScale,
  near,
  originOf,
  type Rect,
  room,
  type Size,
  stepScale,
  toggleScale,
  zoomAbout,
} from './camera-math.ts';

// The viewer's camera: where the capture sits in the window, moved by the wheel, the fingers, the
// keys and the buttons. It draws nothing itself: each layer that follows it is told the new origin
// and scale on every frame (no re-render), and the words that say the zoom read `snapshot`.
//
// A zoom eases toward where it was asked to go and keeps the point under the pointer still while it
// does; a drag follows the hand with no easing at all; going to fit, to 100 % or to a change flies
// there, panning and zooming together.

export type Frame = { x: number; y: number; s: number };
export type Look = { percent: number; fit: boolean; actual: boolean; mode: 'contain' | 'width' };

// How long the ease takes to cover 63 % of what is left, in ms: soft, never slow.
const TAU = 78;
const FLY = 150;

type Target = {
  cam: Cam;
  anchor: { x: number; y: number; u: number; v: number } | null;
  tau: number;
};

export class Camera {
  private content: Size = { w: 1, h: 1 };
  private view: Size = { w: 1, h: 1 };
  private inset: Inset = { top: 0, right: 0, bottom: 0, left: 0 };
  private margin = 0;
  private cam: Cam = { u: 0.5, v: 0.5, s: 1 };
  private to: Target | null = null;
  private frame = 0;
  private last = 0;
  private listeners = new Set<(frame: Frame) => void>();
  private watchers = new Set<() => void>();
  private ready = false;
  private looks: Look = { percent: 100, fit: true, actual: false, mode: 'contain' };
  // The person has moved the camera from fit: a resize keeps their place instead of refitting.
  private moved = false;
  instant = false;
  // When a tall capture fits by its width (camera-math.ts). Where the whole is what is looked for
  // (marking a phone's screenshot) it takes a much longer one.
  sliver = 0.5;

  // ---- what the viewer tells it ----
  setContent(content: Size): void {
    if (content.w === this.content.w && content.h === this.content.h && this.ready) return;
    this.content = content;
    this.refit();
  }

  setView(view: Size, inset: Inset, margin = 0): void {
    const same =
      view.w === this.view.w &&
      view.h === this.view.h &&
      inset.top === this.inset.top &&
      inset.bottom === this.inset.bottom &&
      inset.left === this.inset.left &&
      inset.right === this.inset.right;
    this.view = view;
    this.inset = inset;
    this.margin = margin;
    if (same) return;
    if (!this.ready || !this.moved) this.refit();
    else this.jump(this.cam);
  }

  private box(): Rect {
    return room(this.view, this.inset);
  }

  // Back to fit, at once or flying.
  refit(fly = false): void {
    this.moved = false;
    this.ready = true;
    const cam = fitCam(this.content, this.view, this.box(), this.margin, this.sliver);
    if (fly) this.flyTo(cam);
    else this.jump(cam);
  }

  // ---- reading ----
  get scale(): number {
    return this.cam.s;
  }

  get fitScale(): number {
    return fitOf(this.content, this.box(), this.margin, this.sliver).s;
  }

  private get least(): number {
    return minScale(this.content, this.box(), this.margin);
  }

  get current(): Cam {
    return this.cam;
  }

  snapshot = (): Look => this.looks;

  subscribe = (fn: () => void): (() => void) => {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  };

  // A layer that follows the camera: told the frame now and on every change.
  follow(fn: (frame: Frame) => void): () => void {
    this.listeners.add(fn);
    fn(this.frameOf(this.cam));
    return () => this.listeners.delete(fn);
  }

  // Where a point of the capture is on the window now.
  screenOf(u: number, v: number): { x: number; y: number } {
    const o = originOf(this.cam, this.view);
    return { x: o.x + u * this.cam.s, y: o.y + v * this.cam.s };
  }

  pointAt(x: number, y: number): { u: number; v: number } {
    return {
      u: this.cam.u + (x - this.view.w / 2) / this.cam.s,
      v: this.cam.v + (y - this.view.h / 2) / this.cam.s,
    };
  }

  // ---- what the person does ----
  // The hand drags: the capture follows by exactly what it moved.
  panBy(dx: number, dy: number): void {
    this.cancel();
    this.moved = true;
    this.jump({ ...this.cam, u: this.cam.u - dx / this.cam.s, v: this.cam.v - dy / this.cam.s });
  }

  // Two fingers: the capture follows them at once, zoomed by how far they spread and carried by
  // how far their middle moved.
  pinch(factor: number, x: number, y: number, dx: number, dy: number): void {
    this.cancel();
    this.moved = true;
    const scale = clampScale(this.cam.s * factor, this.least);
    const zoomed = zoomAbout(this.cam, this.view, x, y, scale);
    this.jump({ ...zoomed, u: zoomed.u - dx / scale, v: zoomed.v - dy / scale });
  }

  // Whether there is more of the capture than the room shows, along an axis.
  canPan(axis: 'x' | 'y'): boolean {
    const box = this.box();
    return axis === 'x'
      ? this.content.w * this.cam.s > box.w + 1
      : this.content.h * this.cam.s > box.h + 1;
  }

  // A zoom by a factor about a screen point (the wheel).
  zoomBy(factor: number, x: number, y: number): void {
    const from = this.to?.cam ?? this.cam;
    const s = clampScale(from.s * factor, this.least);
    this.zoomTo(s, x, y, TAU);
  }

  // A zoom to a scale about a screen point (a step, a double click).
  zoomTo(s: number, x: number, y: number, tau = FLY): void {
    this.moved = true;
    const scale = clampScale(s, this.least);
    // The point under the pointer stays: worked out from the live camera, so a zoom begun in the
    // middle of another goes on from where the picture is.
    const p = this.pointAt(x, y);
    const cam = zoomAbout(this.cam, this.view, x, y, scale);
    this.start({
      cam: clampCam(cam, this.content, this.view, this.box()),
      anchor: { x, y, ...p },
      tau,
    });
  }

  // «+» and «−»: relative to the zoom now, about the middle of the room.
  step(dir: 1 | -1): void {
    const box = this.box();
    const from = this.to?.cam.s ?? this.cam.s;
    const s = stepScale(from, dir, this.fitScale, this.least);
    this.zoomTo(s, box.x + box.w / 2, box.y + box.h / 2);
  }

  // Double click: fit to 100 % about the pointer, anything else back to fit.
  toggle(x: number, y: number): void {
    const to = toggleScale(this.to?.cam.s ?? this.cam.s, this.fitScale);
    if (near(to, this.fitScale, 0.001)) this.refit(true);
    else this.zoomTo(to, x, y);
  }

  actualSize(): void {
    const box = this.box();
    this.zoomTo(1, box.x + box.w / 2, box.y + box.h / 2);
  }

  // The camera the viewer is at when it is asked to show a rectangle of the capture.
  show(rect: Rect): void {
    this.moved = true;
    const cam = focusOn(rect, this.box());
    const at = clampCam(
      { ...cam, s: Math.max(Math.min(cam.s, 4), this.least) },
      this.content,
      this.view,
      this.box(),
    );
    // Centre it on the room, not the window: the camera looks at the window's middle.
    const middle = { x: this.box().x + this.box().w / 2, y: this.box().y + this.box().h / 2 };
    const c: Cam = {
      s: at.s,
      u: cam.u - (middle.x - this.view.w / 2) / at.s,
      v: cam.v - (middle.y - this.view.h / 2) / at.s,
    };
    this.flyTo(clampCam(c, this.content, this.view, this.box()));
  }

  // A scale at the middle of the room, flying.
  centredAt(s: number): void {
    this.moved = true;
    this.flyTo(centredCam(this.content, this.view, this.box(), clampScale(s, this.least)));
  }

  // ---- motion ----
  private flyTo(cam: Cam): void {
    this.start({ cam: clampCam(cam, this.content, this.view, this.box()), anchor: null, tau: FLY });
  }

  private start(to: Target): void {
    if (this.instant) {
      this.jump(to.cam);
      return;
    }
    this.to = to;
    if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  private cancel(): void {
    this.to = null;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private tick = (now: number): void => {
    this.frame = 0;
    const to = this.to;
    if (!to) return;
    const dt = Math.min(64, now - this.last);
    this.last = now;
    const a = 1 - Math.exp(-dt / to.tau);
    const s = Math.exp(Math.log(this.cam.s) + (Math.log(to.cam.s) - Math.log(this.cam.s)) * a);
    let next: Cam;
    if (to.anchor) {
      const { x, y, u, v } = to.anchor;
      next = { s, u: u - (x - this.view.w / 2) / s, v: v - (y - this.view.h / 2) / s };
    } else {
      next = {
        s,
        u: this.cam.u + (to.cam.u - this.cam.u) * a,
        v: this.cam.v + (to.cam.v - this.cam.v) * a,
      };
    }
    const done =
      Math.abs(Math.log(to.cam.s / s)) < 0.0015 &&
      Math.hypot(to.cam.u - next.u, to.cam.v - next.v) * s < 0.4;
    this.write(done ? to.cam : clampCam(next, this.content, this.view, this.box()));
    if (done) this.to = null;
    else this.frame = requestAnimationFrame(this.tick);
  };

  private jump(cam: Cam): void {
    this.cancel();
    this.write(clampCam(cam, this.content, this.view, this.box()));
  }

  private frameOf(cam: Cam): Frame {
    const o = originOf(cam, this.view);
    return { x: o.x, y: o.y, s: cam.s };
  }

  private write(cam: Cam): void {
    this.cam = cam;
    const frame = this.frameOf(cam);
    for (const fn of this.listeners) fn(frame);
    const fit = this.fitScale;
    const percent = Math.round(cam.s * 100);
    const atFit = near(cam.s, fit, 0.012);
    const actual = !atFit && near(cam.s, 1, 0.006);
    const mode = fitOf(this.content, this.box(), this.margin, this.sliver).mode;
    const l = this.looks;
    if (l.percent !== percent || l.fit !== atFit || l.actual !== actual || l.mode !== mode) {
      this.looks = { percent, fit: atFit, actual, mode };
      for (const fn of this.watchers) fn();
    }
  }

  destroy(): void {
    this.cancel();
    this.listeners.clear();
    this.watchers.clear();
  }
}
