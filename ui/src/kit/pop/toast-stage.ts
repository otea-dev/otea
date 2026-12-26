import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';

// How a notice is born from the mark's O and goes back into it («Nace de la O», MOTION §3.3).
//
// On the desk the letters «tea» tuck into the O, the O slides to the centre of the bar and its ring
// opens into the capsule that holds the words; leaving is the same path back. Where there is no mark
// to open (the phone, and the desk's narrow case where the notice stands under the bar) a small ring
// comes down from the bar and opens the same way, the mark staying as it is.
//
// The rule that keeps it safe: timers decide what is true, animations only draw it. The mark's rest
// state (`data-away` on the mark: `tea` the letters tucked, `ring` the O handed to the capsule,
// `fade` the crossfade of less motion) is set and cleared by timers and by `destroy`, never by the end
// of an animation, so an animation that is cancelled or never ends leaves nothing stuck: the mark
// comes back, the capsule goes. Every change of mind (a close while it opens, a message while it
// closes) reads where things are now and goes on from there.

export type Place = 'bar' | 'under';
type Phase = 'idle' | 'in' | 'open' | 'out';
type Frame = Keyframe;

const TEA = 400; // the letters tuck into the O
const HAND = 360; // the O is handed to the capsule (desk)
const DROP = 260; // the small ring has come down and starts to open (phone, under the bar)
const GROW = 780; // the ring opens into the capsule
const WORDS = 430; // the words come after the capsule starts to open, one after the other
const STEP = 90;
const WORD_T = 460;
const SHUT = 640; // the capsule closes back into the ring
const SHUT_AFTER = 150; // after the words have started to go
const RESIZE = 560; // the capsule changes size for another message, for «ver más»
const FADE = 160; // less motion: a crossfade

// The mark's O in the font's units (Topbar.tsx): the box is 611 by 640, the ring's centre sits at
// 334.4 down, its outer diameter is 562 and its stroke 150.
const O_W = 611;
const O_H = 640;
const O_CY = 334.4;
const O_D = 562;
const O_STROKE = 150;

const now = () => performance.now();

type Mark = { b: HTMLElement; tea: HTMLElement | null; o: Element | null };

export class Stage {
  phase: Phase = 'idle';
  private mode: Place = 'under';
  private started = false;
  private gen = 0;
  private timers = new Set<number>();
  private settleTimer = 0;
  private logoA: Animation[] = [];
  private capA: Animation[] = [];
  private partA: Animation[] = [];
  private morphA: Animation | undefined;
  private morphAt = 0;
  private morphEnd = 0;
  private size: [number, number] = [0, 0];
  private rest: Frame = {};
  private away = new Set<string>();
  private teaW = 0;
  private since = 0;
  private lead = HAND;
  private swapAt = 0;
  private fix = 0;
  private cbs: Array<() => void> = [];
  private carry: Frame | null = null;
  private gateOff: (() => void) | undefined;

  private node: HTMLElement;

  constructor(node: HTMLElement) {
    this.node = node;
  }

  private get cap(): HTMLElement {
    return this.node.querySelector<HTMLElement>('.tcap') ?? this.node;
  }
  private get tin(): HTMLElement {
    return this.node.querySelector<HTMLElement>('.tin') ?? this.node;
  }

  // ---- plumbing -------------------------------------------------------------------------------

  private at(ms: number, fn: () => void): void {
    const g = this.gen;
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      if (g === this.gen) fn();
    }, ms);
    this.timers.add(id);
  }

  private bump(): void {
    this.gen++;
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
    clearTimeout(this.settleTimer);
    this.cbs = [];
    this.gateOff?.();
    this.gateOff = undefined;
  }

  private play(
    el: Element | null | undefined,
    kf: Keyframe[],
    dur: number,
    curve: 'glide' | 'drift' | 'settle',
    delay: number,
    into: Animation[],
  ): Animation | undefined {
    if (!el || typeof el.animate !== 'function') return undefined;
    try {
      const a = el.animate(kf, { duration: dur, delay, easing: C[curve], fill: 'both' });
      into.push(a);
      return a;
    } catch {
      return undefined;
    }
  }

  private cancel(list: Animation[]): void {
    for (const a of list.splice(0)) {
      try {
        a.cancel();
      } catch {
        // an animation that cannot be cancelled is already gone
      }
    }
  }

  private cancelMorph(): void {
    try {
      this.morphA?.cancel();
    } catch {
      // gone already
    }
    this.morphA = undefined;
  }

  private mark(): Mark | null {
    const b = document.querySelector<HTMLElement>('.topbar .brand');
    return b ? { b, tea: b.querySelector('.brand-tea'), o: b.querySelector('.brand-o') } : null;
  }

  private setAway(token: string, on: boolean): void {
    if (on) this.away.add(token);
    else this.away.delete(token);
    const b = this.mark()?.b;
    if (!b) return;
    if (this.away.size) b.setAttribute('data-away', [...this.away].join(' '));
    else b.removeAttribute('data-away');
  }

  private restoreMark(): void {
    this.cancel(this.logoA);
    this.away.clear();
    this.mark()?.b.removeAttribute('data-away');
  }

  private variable(name: string, fallback: string): string {
    return getComputedStyle(this.node).getPropertyValue(name).trim() || fallback;
  }

  // ---- geometry -------------------------------------------------------------------------------

  // The capsule as the page lays it out on its own (no size animation on it): its content's size
  // plus the border, a pixel wider than the text needs so a fractional width never wraps.
  private natural(): [number, number] {
    this.tin.style.width = '';
    const r = this.tin.getBoundingClientRect();
    return [Math.ceil(r.width) + 3, Math.ceil(r.height) + 2];
  }

  // The words keep their width while the capsule's box changes size under them.
  private pin(w: number): void {
    this.tin.style.width = `${w - 2}px`;
  }

  private full(w: number, h: number): Frame {
    const cs = getComputedStyle(this.cap);
    return {
      width: `${w}px`,
      height: `${h}px`,
      top: '0px',
      borderWidth: '1px',
      borderColor: cs.borderTopColor,
      backgroundColor: cs.backgroundColor,
      borderRadius: cs.borderTopLeftRadius,
      boxShadow: cs.boxShadow,
    };
  }

  private snap(): Frame {
    const cs = getComputedStyle(this.cap);
    return {
      width: cs.width,
      height: cs.height,
      top: cs.top,
      borderWidth: cs.borderTopWidth,
      borderColor: cs.borderTopColor,
      backgroundColor: cs.backgroundColor,
      borderRadius: cs.borderTopLeftRadius,
      boxShadow: cs.boxShadow,
    };
  }

  // The ring: where the O's ring is on the bar (the O stands at the centre once the letters are
  // tucked), or a small one where the notice comes down from.
  private ring(): Frame {
    const o = this.mode === 'bar' ? this.mark()?.o : null;
    const r = o?.getBoundingClientRect();
    const k = r && r.width > 0 ? r.width / O_W : 0;
    const d = k ? O_D * k : 11.3;
    const stroke = k ? O_STROKE * k : 3;
    const top =
      k && r
        ? r.top + (O_CY / O_H) * r.height - d / 2 - this.node.getBoundingClientRect().top
        : 21 - d / 2;
    return {
      width: `${d}px`,
      height: `${d}px`,
      top: `${top}px`,
      borderWidth: `${stroke}px`,
      borderColor: this.variable('--ink', 'currentColor'),
      backgroundColor: this.variable('--ground', 'transparent'),
      borderRadius: '22px',
      boxShadow: '0 0 0 0 transparent',
    };
  }

  private morphing(): boolean {
    return now() < this.morphEnd;
  }

  private morph(from: Frame, to: Frame, dur: number, delay: number): void {
    this.cancelMorph();
    this.morphAt = now() + delay;
    this.morphEnd = now() + delay + dur;
    this.morphA = this.play(this.cap, [from, to], dur, 'glide', delay, []);
  }

  private parts(): HTMLElement[] {
    return [...this.node.querySelectorAll<HTMLElement>('.msgs, .tbtns button:not([hidden])')];
  }

  private wordsIn(first: number, from: string[] = []): void {
    this.parts().forEach((p, i) => {
      this.play(
        p,
        [
          { opacity: from[i] ?? '0', transform: 'translateY(4px)' },
          { opacity: '1', transform: 'none' },
        ],
        WORD_T,
        'drift',
        first + i * STEP,
        this.partA,
      );
    });
  }

  private opened(): void {
    this.phase = 'open';
    const cbs = this.cbs;
    this.cbs = [];
    for (const fn of cbs) fn();
  }

  // After the capsule has finished changing size: the box is the content's own again, and if the
  // content changed meanwhile it goes on to the new size.
  private settleSoon(ms: number): void {
    clearTimeout(this.settleTimer);
    const g = this.gen;
    this.settleTimer = window.setTimeout(() => {
      if (g !== this.gen || this.phase === 'out' || !this.started) return;
      this.cancelMorph();
      const [w, h] = this.natural();
      if (Math.abs(w - this.size[0]) > 2 || Math.abs(h - this.size[1]) > 2) {
        if (this.fix++ < 2) this.retarget();
      } else this.fix = 0;
    }, ms + 30);
  }

  // ---- the gestures ---------------------------------------------------------------------------

  // Run `fn` once the capsule is open (now, if it is): the time a notice stands counts from there.
  whenOpen(fn: () => void): void {
    if (this.phase === 'open') fn();
    else this.cbs = [fn];
  }

  // `gate`, when there is one, is told to call `go` once the place the notice will stand in is
  // settled (a move that changes the page: the page that goes must be gone first); it returns how to
  // stop waiting. Nothing of the notice is seen, or pressed, while it waits.
  open(mode: Place, gate?: (go: () => void) => () => void): void {
    this.bump();
    this.mode = mode;
    this.phase = 'in';
    // Not born yet: the place it waits in is not seen, so it goes to its own at once (pops.css).
    this.node.removeAttribute('data-born');
    this.started = false;
    this.since = now();
    // The words are measured once the fonts are in: a first play never wraps for want of them.
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    const loading = !!fonts && fonts.status === 'loading';
    if (!loading && !gate) {
      this.begin();
      return;
    }
    this.cap.style.visibility = 'hidden';
    const g = this.gen;
    let need = (loading ? 1 : 0) + (gate ? 1 : 0);
    const one = () => {
      if (g !== this.gen || --need > 0) return;
      this.cap.style.visibility = '';
      this.begin();
    };
    if (fonts && loading) {
      let seen = false;
      const run = () => {
        if (seen) return;
        seen = true;
        one();
      };
      void fonts.ready.then(run);
      this.at(700, run);
    }
    if (gate) {
      let once = false;
      this.gateOff = gate(() => {
        if (once) return;
        once = true;
        one();
      });
    }
  }

  private begin(): void {
    this.started = true;
    this.since = now();
    this.fix = 0;
    this.cancel(this.capA);
    this.cancel(this.partA);
    this.cancelMorph();
    const cap = this.cap;
    const [w, h] = this.natural();
    this.size = [w, h];
    this.rest = this.full(w, h);
    // From here a change of place is a move: the place it is born in is drawn first.
    void this.node.offsetTop;
    this.node.setAttribute('data-born', '');

    if (reduced()) {
      this.lead = 0;
      const mk = this.mode === 'bar' ? this.mark() : null;
      if (mk) this.setAway('fade', true);
      this.play(cap, [{ opacity: '0' }, { opacity: '1' }], FADE, 'drift', 0, this.capA);
      this.at(FADE, () => this.opened());
      return;
    }

    this.pin(w);
    const mk = this.mode === 'bar' ? this.mark() : null;
    const from = this.ring();
    if (mk?.tea && mk.o) {
      this.lead = HAND;
      this.teaW = mk.tea.offsetWidth;
      const start = this.carry ?? { width: `${this.teaW}px`, opacity: '1', transform: 'none' };
      this.carry = null;
      const tea = this.play(
        mk.tea,
        [start, { width: '0px', opacity: '0', transform: 'translateX(-9px)' }],
        TEA,
        'glide',
        0,
        this.logoA,
      );
      this.at(TEA, () => {
        this.setAway('tea', true);
        tea?.cancel();
      });
      const o = this.play(mk.o, [{ opacity: '1' }, { opacity: '0' }], 1, 'drift', HAND, this.logoA);
      this.at(HAND + 60, () => {
        this.setAway('ring', true);
        o?.cancel();
      });
      this.play(
        cap,
        [{ visibility: 'hidden' }, { visibility: 'visible' }],
        1,
        'drift',
        HAND,
        this.capA,
      );
    } else {
      this.lead = DROP;
      this.carry = null;
      this.play(
        cap,
        [
          { opacity: '0', transform: 'translateY(-16px)' },
          { opacity: '1', transform: 'none' },
        ],
        300,
        'drift',
        0,
        this.capA,
      );
    }
    this.morph(from, this.rest, GROW, this.lead);
    // Grown, the box goes back to the stylesheet: a kept animation would keep the theme's colours
    // as they were, over a change of theme.
    this.settleSoon(this.lead + GROW);
    this.wordsIn(this.lead + WORDS);
    this.at(this.lead + GROW, () => this.opened());
  }

  // The size of what the capsule holds changed (another message, «ver más», Deshacer coming or
  // going): it goes from where it is to the new size, and the words change inside it.
  retarget(): void {
    if (!this.started || this.phase === 'idle' || this.phase === 'out') return;
    const [w, h] = this.natural();
    const live = this.morphing();
    if (Math.abs(w - this.size[0]) <= 1.5 && Math.abs(h - this.size[1]) <= 1.5) {
      if (live) this.pin(this.size[0]);
      return;
    }
    this.size = [w, h];
    if (reduced()) {
      this.rest = this.full(w, h);
      return;
    }
    const from = live ? this.snap() : this.rest;
    const left = Math.max(0, this.morphAt - now());
    this.cancelMorph();
    this.rest = this.full(w, h);
    this.pin(w);
    this.morph(from, this.rest, RESIZE, left);
    this.settleSoon(left + RESIZE);
  }

  // Something outside changed the size (the window, a font that came late): follow it, but never
  // fight a change that is already running.
  check(): void {
    if (this.phase !== 'open' || this.morphing()) return;
    this.retarget();
  }

  close(done: () => void): void {
    if (this.phase === 'out') return;
    const was = this.phase;
    const elapsed = now() - this.since;
    this.bump();
    this.phase = 'out';
    if (!this.started) {
      this.cap.style.visibility = '';
      this.swapAt = now();
      this.at(0, done);
      return;
    }
    const mk = this.mode === 'bar' ? this.mark() : null;

    if (reduced()) {
      this.cancel(this.partA);
      this.cancel(this.capA);
      this.cancelMorph();
      this.away.clear();
      this.mark()?.b.removeAttribute('data-away');
      this.play(this.cap, [{ opacity: '1' }, { opacity: '0' }], FADE, 'drift', 0, this.capA);
      this.swapAt = now();
      this.at(FADE + 40, done);
      return;
    }

    // Closed before the capsule showed: only the letters are on their way into the O, so they turn
    // back from where they are.
    if (mk?.tea && was === 'in' && elapsed < HAND) {
      const cs = getComputedStyle(mk.tea);
      const from = { width: cs.width, opacity: cs.opacity, transform: cs.transform };
      this.cancel(this.logoA);
      this.cancel(this.capA);
      this.cancel(this.partA);
      this.cancelMorph();
      this.cap.style.visibility = 'hidden';
      this.swapAt = now();
      this.play(
        mk.tea,
        [from, { width: `${this.teaW}px`, opacity: '1', transform: 'none' }],
        280,
        'glide',
        0,
        this.logoA,
      );
      this.at(320, () => {
        this.restoreMark();
        done();
      });
      return;
    }

    const parts = this.parts();
    const op = parts.map((p) => getComputedStyle(p).opacity);
    const from = this.morphing() ? this.snap() : this.rest;
    this.cancel(this.partA);
    this.cancel(this.capA);
    this.cancelMorph();
    const quick = was === 'in' && elapsed < this.lead + 250;
    const delay = quick ? 0 : SHUT_AFTER;
    const dur = quick ? 400 : SHUT;
    parts.forEach((p, i) => {
      this.play(p, [{ opacity: op[i] ?? '1' }, { opacity: '0' }], 260, 'drift', 0, this.partA);
    });
    this.morph(from, this.ring(), dur, delay);
    const swap = delay + dur;
    this.swapAt = now() + swap;
    if (mk?.tea && mk.o) {
      // The letters and the ring are held away until the capsule has closed into the ring.
      this.cancel(this.logoA);
      this.setAway('tea', true);
      this.setAway('ring', true);
      const w = mk.tea.scrollWidth || this.teaW;
      this.play(
        this.cap,
        [{ visibility: 'visible' }, { visibility: 'hidden' }],
        1,
        'drift',
        swap,
        this.capA,
      );
      this.play(mk.o, [{ opacity: '0' }, { opacity: '1' }], 1, 'drift', swap, this.logoA);
      this.play(
        mk.tea,
        [
          { width: '0px', opacity: '0', transform: 'translateX(-9px)' },
          { width: `${w}px`, opacity: '1', transform: 'none' },
        ],
        TEA + 40,
        'glide',
        swap,
        this.logoA,
      );
      this.at(swap + 40, () => {
        this.away.clear();
        this.mark()?.b.removeAttribute('data-away');
      });
      this.at(swap + TEA + 80, () => {
        this.restoreMark();
        done();
      });
    } else {
      this.play(
        this.cap,
        [
          { opacity: '1', transform: 'none' },
          { opacity: '0', transform: 'translateY(-16px)' },
        ],
        280,
        'drift',
        swap,
        this.capA,
      );
      this.at(swap + 320, done);
    }
  }

  // A message came while the notice was closing: it stays, and goes on from where it is.
  revive(mode: Place): void {
    const swapped = now() >= this.swapAt;
    this.mode = mode;
    const mk = mode === 'bar' ? this.mark() : null;
    if (swapped || !this.started || reduced()) {
      // The capsule has already gone (or never showed): the mark takes its way back as far as it
      // has come, and the notice is born again from there.
      if (mk?.tea) {
        const cs = getComputedStyle(mk.tea);
        this.carry = { width: cs.width, opacity: cs.opacity, transform: cs.transform };
      }
      this.bump();
      this.cancel(this.logoA);
      this.cancel(this.capA);
      this.cancel(this.partA);
      this.cancelMorph();
      this.away.clear();
      this.mark()?.b.removeAttribute('data-away');
      this.cap.style.visibility = '';
      this.phase = 'in';
      this.begin();
      return;
    }
    const op = this.parts().map((p) => getComputedStyle(p).opacity);
    const from = this.morphing() ? this.snap() : this.rest;
    this.bump();
    this.cancel(this.partA);
    this.cancel(this.capA);
    this.cancelMorph();
    this.phase = 'in';
    this.since = now();
    this.lead = 0;
    const [w, h] = this.natural();
    this.size = [w, h];
    this.rest = this.full(w, h);
    this.pin(w);
    this.morph(from, this.rest, RESIZE, 0);
    this.settleSoon(RESIZE);
    this.wordsIn(0, op);
    this.at(RESIZE, () => this.opened());
  }

  // The window crossed the phone's width, or the room left the notice under the bar, while it
  // stands: the mark comes back (or goes), where there is a mark to open.
  setMode(mode: Place): void {
    if (mode === this.mode) return;
    this.mode = mode;
    if (this.phase === 'idle' || !this.started) return;
    if (this.phase === 'out') {
      this.restoreMark();
      return;
    }
    if (this.phase === 'in') {
      // Born again in its new place: what waits for it to be open (its time) goes on waiting.
      const waiting = this.cbs;
      this.bump();
      this.cbs = waiting;
      this.cancel(this.logoA);
      this.cancel(this.capA);
      this.cancel(this.partA);
      this.cancelMorph();
      this.away.clear();
      this.mark()?.b.removeAttribute('data-away');
      this.begin();
      return;
    }
    if (mode === 'under') this.restoreMark();
    else if (this.mark()?.tea) {
      this.setAway('tea', true);
      this.setAway('ring', true);
    }
    this.retarget();
  }

  // The surface goes: nothing of it is left on the mark, whatever animation was in flight.
  destroy(): void {
    this.bump();
    this.cancel(this.logoA);
    this.cancel(this.capA);
    this.cancel(this.partA);
    this.cancelMorph();
    this.restoreMark();
    this.cap.style.visibility = '';
    this.tin.style.width = '';
    this.phase = 'idle';
    this.started = false;
  }
}
