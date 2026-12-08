// The assistant's marks on a captured screen (the rail's, Talk's title, the phone's tab): canvases that the page's
// one orb loop draws, as in the app. The loop only knows a hidden tab, so the scene lends its marks to it only
// while it plays: off screen, paused or done, the marks stay out of the loop (nothing asks for a frame) and hold
// their last one.
import { type Mark, SMALL_BELOW } from '../../../ui/src/orb/orb-draw.ts';
import { orbLoop } from '../../../ui/src/orb/orb-loop.ts';
import type { OrbState } from '../../../ui/src/orb/orb-state.ts';

export class OrbMarks {
  private joined: (() => void)[] = [];
  private list: Mark[] = [];
  private live = false;
  private painted = false;

  // Takes the marks of a captured screen: every canvas of an `.orb` in `root`.
  find(root: ParentNode) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.release();
    this.list = [];
    this.painted = false;
    for (const el of root.querySelectorAll<HTMLCanvasElement>('.orb canvas')) {
      const size = parseFloat(el.style.width) || el.width;
      const ctx = el.getContext('2d');
      if (!ctx) continue;
      el.width = Math.round(size * dpr);
      el.height = Math.round(size * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.list.push({ ctx, size, small: size < SMALL_BELOW });
    }
    this.settle();
  }

  // The scene says whether it plays: the marks join the loop for it, and leave it when it stops.
  setLive(on: boolean) {
    this.live = on;
    this.settle();
  }

  // The state the marks show (the app reads it from what the desk knows; a scene says it from what the screen
  // it plays tells).
  state(state: OrbState) {
    orbLoop().setState(state);
  }

  private settle() {
    if (this.live) {
      if (!this.joined.length) this.joined = this.list.map((m) => orbLoop().add(m));
      return;
    }
    this.release();
    if (this.painted) return;
    // a mark that never played still shows one frame of itself
    this.painted = true;
    for (const m of this.list) orbLoop().add(m)();
  }

  private release() {
    for (const off of this.joined) off();
    this.joined = [];
  }

  dispose() {
    this.release();
    this.list = [];
  }
}
