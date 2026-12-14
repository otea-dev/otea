// The scene engine: what every scene of the landing shares. A scene is a script of steps (an async
// function) played on a clock the engine owns: it runs only while the scene is on screen and the tab is
// shown (the animations in flight pause with it), it can run fast for tests, and it announces each step
// so the page around it can say where it is. A decision (the moves of the person) waits for a click on
// the real button, and the cursor makes it itself after a while if nobody does.
import { C } from '../../../ui/src/motion/curves.ts';

export class Cancelled extends Error {}

// Where a control stands in the frame's own pixels (the desk's 1280 x 800, or a frame inside it already placed by
// rectOf): read-only, so the page around the scene can answer a press where it happened (scripts/spine.ts).
export type Where = { x: number; y: number; w: number; h: number };

export type SceneEvent =
  | { type: 'step'; step: string; index: number }
  | { type: 'state'; state: SceneState }
  | { type: 'decision'; options: string[]; pick: string; where?: Where }
  | { type: 'decided'; choice: string; by: 'click' | 'cursor'; where?: Where };

export type SceneState = 'ready' | 'playing' | 'paused' | 'done';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Where an element is on this page's screen, also when it lies in a frame of the page (the phone of a scene is
// a page of its own, shown in a frame that the camera moves and scales): each frame it stands in adds its own
// place and scale.
function rectOf(el: Element): DOMRect {
  let r = el.getBoundingClientRect();
  let win = el.ownerDocument.defaultView;
  while (win && win !== window) {
    const frame = win.frameElement;
    if (!frame) break;
    const f = frame.getBoundingClientRect();
    const sx = frame.clientWidth ? f.width / frame.clientWidth : 1;
    const sy = frame.clientHeight ? f.height / frame.clientHeight : 1;
    r = new DOMRect(f.left + r.left * sx, f.top + r.top * sy, r.width * sx, r.height * sy);
    win = win.parent;
  }
  return r;
}

const whereIs = (el: Element): Where => {
  const r = rectOf(el);
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    w: Math.round(r.width),
    h: Math.round(r.height),
  };
};

// The mouse of the film: an arrow that glides to the thing it presses.
class Cursor {
  private el: HTMLElement;
  private x = 0;
  private y = 0;
  private shown = false;
  constructor() {
    this.el = document.createElement('div');
    this.el.className =
      document.documentElement.dataset.touch !== undefined ? 'scene-cursor touch' : 'scene-cursor';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.innerHTML =
      '<svg viewBox="0 0 22 22" width="22" height="22"><path d="M4 2.5 17.5 10.2l-5.9 1.7 3.5 6.2-2.6 1.5-3.5-6.2L4 17.4z"/></svg><i class="ring"></i>';
    this.el.style.opacity = '0';
    document.body.appendChild(this.el);
  }
  private put(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.el.style.transform = `translate(${x}px, ${y}px)`;
  }
  // `from` is where it comes from the first time it shows: near the target, a little off to the side
  async to(target: Element, ms: number, at: [number, number] = [0.5, 0.55]) {
    // The film's pointer is a finger where the thing it presses is on a touch screen: the page is one (a phone's form), or the
    // device drawn is a phone (the third demo's, in a frame of its own), also on a desktop.
    this.el.classList.toggle(
      'touch',
      document.documentElement.dataset.touch !== undefined ||
        target.ownerDocument.documentElement.dataset.touch !== undefined,
    );
    const r = rectOf(target);
    const x = r.left + r.width * at[0];
    const y = r.top + r.height * at[1];
    const from = this.shown ? { x: this.x, y: this.y } : { x: x + 150, y: y + 110 };
    for (const running of this.el.getAnimations()) running.cancel();
    this.put(x, y);
    const a = this.el.animate(
      [
        {
          transform: `translate(${from.x}px, ${from.y}px)`,
          opacity: this.shown ? 1 : 0,
        },
        { transform: `translate(${x}px, ${y}px)`, opacity: 1 },
      ],
      { duration: ms, easing: C.glide, fill: 'forwards' },
    );
    this.shown = true;
    await a.finished.catch(() => undefined);
    this.el.style.opacity = '1';
  }
  press() {
    this.el.classList.remove('press');
    void this.el.offsetWidth;
    this.el.classList.add('press');
  }
  hide() {
    for (const running of this.el.getAnimations()) running.cancel();
    this.el.classList.remove('press');
    this.el.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 260,
      easing: C.drift,
      fill: 'forwards',
    });
    this.el.style.opacity = '0';
    this.shown = false;
  }
}

export class SceneRun {
  readonly scene: string;
  readonly speed: number;
  readonly steps: string[];
  state: SceneState = 'ready';
  private tok = 0;
  private visible = false;
  private held = false; // the visitor paused the scene
  private frozen: Animation[] = [];
  private docs: Document[] = [document];
  private resume: (() => void)[] = [];
  private cursor: Cursor | null = null;
  private watchers = new Set<(state: SceneState) => void>();

  constructor(o: { scene: string; steps: string[]; speed?: number }) {
    this.scene = o.scene;
    this.steps = o.steps;
    this.speed = o.speed && o.speed > 0 ? o.speed : 1;
    document.addEventListener('visibilitychange', () => this.gate());
  }

  private get running() {
    return this.visible && !document.hidden && !this.held;
  }

  // A page the scene plays in besides its own (the phone's frame): what it animates holds with the scene.
  watchDocument(doc: Document) {
    if (!this.docs.includes(doc)) this.docs.push(doc);
  }

  // The scene is on screen or not (the page says so).
  setVisible(on: boolean) {
    this.visible = on;
    this.gate();
  }

  // The visitor stops the scene, or lets it go on (the control of the page around it).
  setHeld(on: boolean) {
    this.held = on;
    this.gate();
  }

  // While the scene is out of view, its tab is hidden or the visitor paused it, nothing moves: the clock waits and the
  // animations in flight hold where they are.
  private gate() {
    if (this.running) {
      for (const a of this.frozen) if (a.playState === 'paused') a.play();
      this.frozen = [];
      const go = this.resume;
      this.resume = [];
      for (const fn of go) fn();
      if (this.state === 'paused') this.set('playing');
    } else if (this.state === 'playing') {
      this.frozen = this.docs
        .flatMap((d) => d.getAnimations())
        .filter((a) => a.playState === 'running');
      for (const a of this.frozen) a.pause();
      this.set('paused');
    }
  }

  private set(state: SceneState) {
    this.state = state;
    document.documentElement.dataset.sceneState = state;
    for (const fn of this.watchers) fn(state);
    this.emit({ type: 'state', state });
  }

  // Calls back at every change of the scene's state (the frame's own parts follow it).
  onState(fn: (state: SceneState) => void) {
    this.watchers.add(fn);
  }

  emit(e: SceneEvent) {
    try {
      window.parent?.postMessage(
        { source: 'otea-scene', scene: this.scene, ...e },
        location.origin,
      );
    } catch {
      // a page that is not embedded has no one to tell
    }
  }

  private check(my: number) {
    if (my !== this.tok) throw new Cancelled();
  }

  // The scene's own clock: scaled by the speed, and held while nothing is on screen.
  async wait(ms: number): Promise<void> {
    const my = this.tok;
    let left = ms / this.speed;
    while (left > 0) {
      this.check(my);
      if (!this.running) {
        await new Promise<void>((r) => this.resume.push(r));
        continue;
      }
      const t0 = performance.now();
      await sleep(Math.min(left, 80));
      left -= performance.now() - t0;
    }
    this.check(my);
  }

  step(name: string) {
    const index = this.steps.indexOf(name);
    if (index < 0) throw new Error(`unknown step ${name}`);
    document.documentElement.dataset.sceneStep = name;
    this.emit({ type: 'step', step: name, index });
  }

  // A moment of the person: they press one of the real controls, or the cursor does after `autoMs`
  // (about 2.5 s). Only the `pick` moves the scene on; pressing the other asks the cursor to show it.
  async decide<K extends string>(o: {
    options: Record<K, () => HTMLElement | null>;
    pick: K;
    autoMs?: number;
  }): Promise<K> {
    const my = this.tok;
    this.cursor ??= new Cursor();
    const cursor = this.cursor;
    const entries = (Object.entries(o.options) as [K, () => HTMLElement | null][])
      .map(([k, get]) => [k, get()] as const)
      .filter((e): e is readonly [K, HTMLElement] => !!e[1]);
    const target = entries.find(([k]) => k === o.pick)?.[1];
    if (!target) throw new Error(`no control for ${o.pick}`);
    this.emit({
      type: 'decision',
      options: entries.map(([k]) => k),
      pick: o.pick,
      where: whereIs(target),
    });
    document.documentElement.dataset.sceneDecision = entries.map(([k]) => k).join(' ');
    const auto = o.autoMs ?? 2500;
    const travel = 800;
    return new Promise<K>((resolve, reject) => {
      let done = false;
      let nudged = false;
      const off: (() => void)[] = [];
      const finish = (k: K, by: 'click' | 'cursor') => {
        if (done) return;
        done = true;
        const where = whereIs(entries.find(([key]) => key === k)?.[1] ?? target);
        for (const f of off) f();
        delete document.documentElement.dataset.sceneDecision;
        cursor.hide();
        document.documentElement.dataset.sceneChoice = k;
        document.documentElement.dataset.sceneBy = by;
        this.emit({ type: 'decided', choice: k, by, where });
        resolve(k);
      };
      for (const [k, el] of entries) {
        const h = (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
          if (k === o.pick) finish(k, 'click');
          else nudged = true;
        };
        el.addEventListener('click', h, true);
        off.push(() => el.removeEventListener('click', h, true));
        // A control that is not a native button (a row of the list, which the tab order reaches) is pressed with
        // Enter or Space, as the app's own row is; the native ones already click on those keys.
        if (!el.matches('button, a[href], input, select, summary')) {
          const press = (e: KeyboardEvent) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            el.click();
          };
          el.addEventListener('keydown', press);
          off.push(() => el.removeEventListener('keydown', press));
        }
      }
      (async () => {
        try {
          let left = Math.max(0, auto - travel);
          while (left > 0 && !nudged && !done) {
            const t = Math.min(left, 120);
            await this.wait(t);
            left -= t;
          }
          if (done) return;
          await cursor.to(target, travel / this.speed);
          this.check(my);
          if (done) return;
          cursor.press();
          await this.wait(260);
          finish(o.pick, 'cursor');
        } catch (e) {
          done = true;
          for (const f of off) f();
          cursor.hide();
          reject(e);
        }
      })();
    });
  }

  // Plays the script from its start; a script cut short by reset() ends quietly.
  async play(script: (run: SceneRun) => Promise<void>): Promise<void> {
    const my = ++this.tok;
    this.set(this.running ? 'playing' : 'paused');
    // the first step waits until the scene is seen
    if (!this.running) await new Promise<void>((r) => this.resume.push(r));
    try {
      this.check(my);
      this.set('playing');
      await script(this);
      this.check(my);
      this.set('done');
    } catch (e) {
      if (!(e instanceof Cancelled)) throw e;
    }
  }

  reset() {
    this.tok++;
    this.cursor?.hide();
    delete document.documentElement.dataset.sceneDecision;
    for (const a of this.frozen) a.cancel();
    this.frozen = [];
    this.set('ready');
  }
}
