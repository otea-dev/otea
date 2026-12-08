// A scene that plays a story the route follows (the handoff, the phone): the work stands at one node of the scene at a
// time, and as the scene announces its steps the light goes to the node that step says, as Plegar, one node at a
// time. When the person presses a control in the scene (`decided`), the press crosses to the lane the work is on.
import { breathe } from '../../../../ui/src/lanes/breathe.ts';
import {
  type CarryGeom,
  FOLD,
  LAND,
  plegarPose,
  UNFOLD,
} from '../../../../ui/src/lanes/handoff-pose.ts';
import { clamp } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { lightAt, lightKey, lightsOff } from './layer.ts';
import { COLOR, type Node, svg, type Where } from './model.ts';
import { org } from './route.ts';
import { sceneSpec } from './scene-stops.ts';
import { flight } from './talk.ts';
import {
  finish,
  type Gesture,
  here,
  hideRider,
  hop,
  main1,
  paintRider,
  rest,
  run,
  S,
} from './work.ts';

// a desk opens from its line when its top has come this far up the screen: with a third of the screen's height of it in sight,
// so the unfold is seen as it happens at the pace a page is read, not finished before the desk is in view
const OPEN_AT = 0.64;
// the line a held desk unfolds from, under the stage's top edge (what a desk beside its node has: the node 28 px below the top)
const HELD_LINE = 28;

export class Follow {
  want = 0;
  vis = 0;
  busy: Gesture | null = null;
  inScene = false;
  held = false; // the scene's own pause (see talk-state.ts)
  readonly el: HTMLElement | null;
  private readonly steps: Record<string, number>;
  // The desk of a demo that has one stands folded, a line, until it comes into the screen, and opens from the line of light that
  // grows out of the lane's node (Plegar's unfold, 460 ms), the first time only. It is never folded where it can be seen.
  private opened = true;
  private opening: Gesture | null = null;
  constructor(readonly id: string) {
    this.el = document.getElementById(id);
    this.steps = sceneSpec(id)?.steps ?? {};
  }
  private get stageEl(): HTMLElement | null {
    return this.el?.querySelector<HTMLElement>('[data-stage]') ?? null;
  }
  // the stage as a clip: k = 1 is the line at the node's height, 0 is the whole
  fold(k: number) {
    const stage = this.stageEl;
    const sc = S.lay?.scenes.get(this.id);
    const first = this.first;
    if (!stage || !sc || !first) return;
    if (k <= 0.0005) {
      stage.style.clipPath = '';
      return;
    }
    // (a desk beside its node unfolds from the node's own height; one that holds stands under the bar and unfolds from a line at
    // the lane, a little below its top edge: the line is the stage's, wherever the page has got to)
    const off = sc.held ? HELD_LINE : first.y - sc.box.y;
    const h = sc.held ? stage.offsetHeight : sc.box.h;
    const r = Number.parseFloat(getComputedStyle(stage).borderTopLeftRadius) || 0;
    stage.style.clipPath = `inset(${(off * k).toFixed(1)}px 0 ${((h - off) * k).toFixed(1)}px 0 round ${r}px)`;
  }
  // where the stage's top is on the screen, for a desk that holds (the stage, not the block: the words stand above it)
  private top(): number {
    const sc = S.lay?.scenes.get(this.id);
    if (!sc) return Number.POSITIVE_INFINITY;
    return sc.held && this.stageEl
      ? this.stageEl.getBoundingClientRect().top
      : sc.box.y + org.y - scrollY;
  }
  // after a layout: a desk still below the screen waits folded; one in sight is never folded
  initFold() {
    const sc = S.lay?.scenes.get(this.id);
    if (!(sc?.beside || sc?.held) || reduced() || this.el?.dataset.kind !== 'desk') {
      this.opened = true;
      this.fold(0);
      return;
    }
    if (this.opened && this.top() > innerHeight * OPEN_AT + 80 && !this.opening)
      this.opened = false;
    if (this.opened) this.fold(0);
    else this.fold(1);
  }
  // it comes into the screen: the desk opens from its line
  open() {
    const sc = S.lay?.scenes.get(this.id);
    const first = this.first;
    if (this.opened || !sc || !first) return;
    this.opened = true;
    if (reduced() || !this.stageEl?.style.clipPath) {
      this.fold(0);
      return;
    }
    const lineY = sc.held
      ? (this.stageEl as HTMLElement).getBoundingClientRect().top + scrollY - org.y + HELD_LINE
      : first.y;
    const g: CarryGeom = {
      dy0: 0,
      dy1: 0,
      xa: first.x,
      xb: first.x,
      xc: first.x,
      h: 2,
      w: sc.box.r + 16,
      off: 1,
      ct: lineY - 1,
      preVirtual: false,
      postVirtual: false,
      arrive: true,
      folded: true,
    };
    // t counted from where the unfold begins in plegarPose (FOLD + LAND * T, with T = 1)
    this.opening = run(
      UNFOLD + 120,
      (t) => {
        const p = plegarPose(FOLD + LAND + t, 1, g);
        this.fold(clamp(p.lift.clip[0], 0, 1));
        paintRider(main1, p, { x: p.nx, y: p.ny }, 0, COLOR.agents);
      },
      () => {
        hideRider(main1);
        this.fold(0);
        this.opening = null;
      },
    );
  }
  // whether the page's reader has brought it near enough to open
  near() {
    return !!S.lay?.scenes.get(this.id) && this.top() < innerHeight * OPEN_AT;
  }
  get stops(): Node[] {
    return S.lay?.scenes.get(this.id)?.stops ?? [];
  }
  get first(): Node | undefined {
    return this.stops[0];
  }
  // the page at a stop, at once
  snap(v: number) {
    const st = this.stops;
    if (!st.length || reduced()) return;
    this.vis = v;
    lightsOff();
    st.forEach((n, i) => {
      if (i > 0) n.el?.toggleAttribute('data-on', i <= v);
    });
    const n = st[v] as Node;
    lightAt(lightKey(n), n);
    S.cur = n;
  }
  reconcile() {
    const st = this.stops;
    if (!st.length || !this.inScene || this.busy) return;
    if (this.vis === this.want) return;
    if (this.vis > this.want) {
      this.snap(this.want);
      return;
    }
    const next = this.vis + 1;
    const a = st[this.vis] as Node;
    const b = st[next] as Node;
    b.el?.setAttribute('data-on', '');
    this.busy = hop(a, b, {
      scene: true,
      light: lightKey(b),
      done: () => {
        this.busy = null;
        this.vis = next;
        this.reconcile();
      },
    });
  }
  enter() {
    const first = this.first;
    if (!first) return;
    this.inScene = true;
    // (a held desk's scene is entered while its stage is still below the screen, under the band of its words: it opens when the
    // reader brings the stage into sight, which the scroll sees)
    if (this.near()) this.open();
    S.sceneHeld = this.held;
    const from = here();
    lightsOff();
    if (reduced() || !from) {
      this.snap(this.want);
      return;
    }
    if (this.want === 0) {
      this.busy = hop(from, first, {
        light: lightKey(first),
        done: () => {
          this.busy = null;
          this.vis = 0;
          this.reconcile();
        },
      });
    } else this.snap(this.want);
  }
  leave() {
    const first = this.first;
    this.inScene = false;
    finish(this.busy);
    this.busy = null;
    for (const [i, n] of this.stops.entries()) if (i > 0) n.el?.removeAttribute('data-on');
    if (first) rest(first);
    this.vis = 0;
  }
  message(d: { type?: string; step?: string; state?: string; where?: Where }) {
    if (d.type === 'step' && d.step !== undefined) {
      const v = this.steps[d.step];
      if (v !== undefined) {
        this.want = v;
        this.reconcile();
      }
    } else if (d.type === 'state') {
      this.held = d.state === 'paused';
      if (this.inScene) S.sceneHeld = this.held;
      if (d.state === 'ready') {
        this.want = 0;
        finish(this.busy);
        this.busy = null;
        if (this.inScene) this.snap(0);
      }
    } else if (d.type === 'decision' && this.inScene) {
      // a decision waits for you: the lane you hold takes a breath at the node the work stands at
      const at = this.stops[this.vis];
      if (at && at.holder === 'you' && !reduced() && svg)
        breathe(svg, at.x, at.y, COLOR.you, S.lay?.mainH ?? 4000, 90);
    } else if (d.type === 'decided' && d.where && d.where.w > 0 && this.inScene && this.el) {
      // the press is yours: it crosses to the node of your lane the work stands at
      const at = this.stops[this.vis];
      if (at && at.holder === 'you') flight(d.where, this.el, at, this, () => this.reconcile());
    }
  }
}
