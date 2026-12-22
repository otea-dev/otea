import { motionBus } from '../motion/bus.ts';
import { C, clamp, sstep } from '../motion/curves.ts';
import { type Drive, drive, wait } from '../motion/drive.ts';
import { fallingLight, pageHidden, ring } from '../motion/line.ts';
import { reduced } from '../motion/reduced.ts';
import { breathe } from './breathe.ts';
import { type Lane, lanePaths, lerpPinches, X } from './geometry.ts';
import { type Carry, type End, planHandoff } from './handoff-plan.ts';
import {
  type CarryGeom,
  handoffClock,
  LAND,
  type Pose,
  plegarPose,
  progressAt,
} from './handoff-pose.ts';
import { type BlockSnap, type Snap, snap, type Universe } from './handoff-snap.ts';
import { drawLight } from './light.ts';
import { type Look, laneColor, lookColor, lookGlyph } from './looks.ts';

// The handoff (SPEC §5, port of transition() and restyleInPlace(), mock:2072-2266): every data
// change in a list runs through runHandoff. A row that changes lane or section is carried (Plegar:
// it folds into a line of light at its node, travels as a fibre-optic pulse that takes its new
// colour on the way, and unfolds out of a line that grows from the node); the others make room; new blocks enter; gone ones leave; a look change in
// place is restyled. Counts hold and roll at the half (motionBus).

export {
  type BlockSnap,
  type LiteState,
  listParams,
  liteState,
  measureRows,
  type Snap,
  snap,
  type Universe,
  type VirtualSnap,
  virtSink,
} from './handoff-snap.ts';

const NS = 'http://www.w3.org/2000/svg';

function svgEl(html: string): SVGElement {
  const g = document.createElementNS(NS, 'g');
  g.innerHTML = html;
  return g.firstElementChild as SVGElement;
}

// A handoff in flight, per list: a new one takes over from where this one draws its rows.
type Flight = {
  // Where each moving element is drawn now: its offset from its layout top, and whether it is
  // folded (Plegar).
  where(): Map<HTMLElement, { dy: number; folded: boolean }>;
  // Ends it at once: every temporary element goes, every style is reset.
  finish(interrupted: boolean): void;
};

const flights = new WeakMap<HTMLElement, Flight>();

let seq = 0;
let gradSeq = 0;

// A copy of a block that left, laid where it stood: the engine moves and dissolves its own copy, so
// it never depends on how long LaneList keeps the original ghost.
function ghostCopy(el: HTMLElement, top: number, w: number, hidden: HTMLElement[]): HTMLElement {
  const g = el.cloneNode(true) as HTMLElement;
  g.classList.add('ghost');
  g.removeAttribute('data-k');
  g.removeAttribute('tabindex');
  g.setAttribute('aria-hidden', 'true');
  for (const s of g.querySelectorAll('[data-s],[data-leaf],[data-title]')) {
    s.removeAttribute('data-s');
    s.removeAttribute('data-leaf');
    s.removeAttribute('data-title');
  }
  g.style.top = `${top}px`;
  g.style.width = `${w}px`;
  g.style.transform = '';
  el.parentElement?.appendChild(g);
  el.style.visibility = 'hidden';
  hidden.push(el);
  return g;
}

// A snapshot moved to where its elements are drawn now (a handoff it takes over left them there).
function drawnAt(A: Snap, where: ReadonlyMap<HTMLElement, { dy: number }>): Snap {
  if (!where.size) return A;
  const m = new Map<string, BlockSnap>();
  for (const [k, b] of A.m) {
    const dy = where.get(b.el)?.dy ?? 0;
    m.set(k, dy ? { ...b, top: b.top + dy, ...(b.ny !== undefined ? { ny: b.ny + dy } : {}) } : b);
  }
  return { ...A, m };
}

// A look change in place (restart, reassign): the old look gives way, the orbit arrives, the check
// or slash draws, the lane breathes (mock:2255-2266).
function restyleInPlace(
  el: HTMLElement,
  pre: End,
  post: End,
  svg: SVGSVGElement | null,
  list: HTMLElement,
  temps: Element[],
): void {
  const nd = el.querySelector('.nd');
  const own = nd?.querySelector('.lk:not(.tmp)');
  if (!nd || !own || !pre.look) return;
  // The old glyph, dying: marked so a handoff that comes next never takes it for the row's own,
  // and tracked so finishing the flight removes it.
  const other = svgEl(lookGlyph(pre.look));
  other.classList.add('tmp');
  nd.insertBefore(other, own);
  temps.push(other);
  other
    .animate([{ opacity: 1 }, { opacity: 0 }], { duration: 280, easing: C.drift, fill: 'forwards' })
    .finished.then(
      () => other.remove(),
      () => other.remove(),
    );
  own.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: 280,
    delay: 60,
    easing: C.drift,
    fill: 'backwards',
  });
  other.querySelector('.wd')?.animate([{ transform: 'scale(1)' }, { transform: 'scale(0)' }], {
    duration: 360,
    easing: C.settle,
    fill: 'forwards',
  });
  own
    .querySelector('.orb')
    ?.animate([{ strokeDasharray: '0 65.4' }, { strokeDasharray: '13.9 51.5' }], {
      duration: 420,
      delay: 80,
      easing: C.glide,
      fill: 'backwards',
    });
  own.querySelector('.mk')?.animate([{ strokeDashoffset: 14 }, { strokeDashoffset: 0 }], {
    duration: 360,
    delay: 120,
    easing: C.ink,
    fill: 'backwards',
  });
  const lane = post.lane ?? 'ag';
  const [color, reach, k] =
    post.look === 'stuck'
      ? ['var(--warn)', 110, 0.8]
      : lane === 'none'
        ? ['var(--closed)', 90, 1]
        : ['var(--lane)', 150, 1];
  breathe(svg, X[lane], post.ny ?? 0, color, list.offsetHeight, reach, k);
}

type Flying = Carry & {
  g: CarryGeom;
  lift: HTMLElement | null;
  nd: HTMLElement | null;
  oldLk?: SVGElement;
  newLk?: SVGElement;
  mark?: SVGElement | null;
  marked?: boolean;
  cA: string;
  cB: string;
  dest: string;
  pulse: HTMLElement;
  line?: HTMLElement;
  grad?: SVGElement;
  trail?: SVGElement;
  shown?: { y: number; folded: boolean };
};

const mixOf = (cA: string, cB: string, mx: number) =>
  mx <= 0 ? cA : mx >= 1 ? cB : `color-mix(in oklch, ${cA} ${(100 - mx * 100).toFixed(1)}%, ${cB})`;

// A row that was not in your lane and now is, with nowhere in the list to be carried from: it comes
// down its lane (a light falls from the head of the list), its node lights, and only then its words
// are drawn out. The first three come one behind another; the rest with the third.
const LEAD = 3;
const NODE_AT = 260;
const WORDS_AT = 340;
const ARRIVAL = NODE_AT + 100 + 300;

function arrive(
  list: HTMLElement,
  el: HTMLElement,
  lane: Lane,
  y: number,
  i: number,
  temps: Element[],
  anims: Animation[],
): void {
  const x = X[lane];
  const at = 60 * Math.min(i, LEAD - 1);
  if (i < LEAD) {
    const fall = fallingLight(list, x, 4, y, 340, at);
    const open = ring(list, x, y, 30, at + NODE_AT);
    temps.push(fall.el, open.el);
    anims.push(fall.anim, open.anim);
  }
  const node = el.querySelector('.nd');
  if (node)
    anims.push(
      node.animate(
        [
          { opacity: 0, transform: 'scale(0.3)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 360, delay: at + NODE_AT, easing: C.settle, fill: 'backwards' },
      ),
    );
  // Clipped to its node's column until then. The row itself is not: a tap lands at once.
  const words = el.querySelector('.lift');
  if (words)
    anims.push(
      words.animate(
        [
          { clipPath: `inset(-12px calc(100% - ${x + 10}px) -12px -40px)` },
          { clipPath: 'inset(-12px -40px -12px -40px)' },
        ],
        { duration: 300, delay: at + WORDS_AT, easing: C.settle, fill: 'backwards' },
      ),
    );
}

// Runs a data change in a list. LaneList has already committed the new blocks when it calls: A is
// the snapshot it kept from before, apply re-measures (redraws the lanes) and the after snapshot is
// taken here. The first frame (the starting pose) is written before this returns, so the change is
// never painted at its destination first.
export function runHandoff(
  list: HTMLElement,
  A0: Snap,
  apply: () => void,
  opts: {
    arrive?: boolean;
    onHalf?: () => void;
    universe?: Universe;
    // The list says what reaches you (Te toca): its new rows come down their lane.
    arrivals?: boolean;
  } = {},
): Promise<void> {
  const before = flights.get(list);
  const where = before?.where() ?? new Map();
  before?.finish(true);
  const A = drawnAt(A0, where);
  const id = `h${++seq}`;
  motionBus.begin(id);
  apply();
  const B = snap(list, opts.universe);
  const sink = list.dataset.sink === '1';
  const plan = planHandoff(A, B, { sink, arrive: opts.arrive });
  const svg = list.querySelector<SVGSVGElement>(':scope > svg.ink');
  const fx = svg?.querySelector('.fx') ?? null;
  const temps: Element[] = [];
  const hidden: HTMLElement[] = [];
  const anims: Animation[] = [];

  // Blocks that left travel or dissolve as the engine's own copies.
  const carried = plan.carried.map((c) =>
    c.gone ? { ...c, el: ghostCopy(c.el, c.ct, c.pre.w, hidden) } : c,
  );
  const leaves = plan.leaves.map((l) => ghostCopy(l.el, l.top, l.w, hidden));
  temps.push(...carried.filter((c) => c.gone).map((c) => c.el), ...leaves);

  let halfDone = false;
  const half = () => {
    if (halfDone) return;
    halfDone = true;
    motionBus.half(id);
    opts.onHalf?.();
  };

  let resolve: () => void = () => {};
  const done = new Promise<void>((r) => {
    resolve = r;
  });
  let ended = false;
  let flight: Drive | null = null;
  let flying: Flying[] = [];
  let roomsAt = 0;
  // The nodes' light the full move carries (filled below); declared before finish, which puts it
  // back, since the reduced crossfade finishes before the full move is set up.
  const lit: { g: SVGGElement; y: number; dy: number; carried: boolean; at: string | null }[] = [];
  const halos = svg?.querySelector<SVGGElement>('.glow .halos') ?? null;

  const finish = (interrupted: boolean) => {
    if (ended) return;
    ended = true;
    flight?.cancel();
    half();
    for (const a of anims) a.cancel();
    for (const x of temps) x.remove();
    for (const h of hidden) h.style.visibility = '';
    for (const c of flying) {
      c.el.style.zIndex = '';
      c.el.style.transform = '';
      if (c.lift) {
        c.lift.style.opacity = '';
        c.lift.style.clipPath = '';
      }
      if (c.nd) c.nd.style.transform = '';
      if (c.oldLk) c.oldLk.style.opacity = '';
      if (c.newLk) c.newLk.style.opacity = '';
      if (c.mark) {
        for (const a of c.mark.getAnimations()) a.cancel();
        c.mark.style.strokeDashoffset = '';
      }
    }
    for (const r of plan.rooms) r.el.style.transform = '';
    // The light ends where it lies: drawLight caches its markup and would not rewrite it.
    for (const l of lit) {
      l.g.style.opacity = '';
      if (l.at === null) l.g.removeAttribute('transform');
      else l.g.setAttribute('transform', l.at);
    }
    if (flights.get(list) === flight_) flights.delete(list);
    apply();
    if (halos && flying.length) {
      for (const a of halos.getAnimations()) a.cancel();
      if (!interrupted)
        halos.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: C.drift });
    }
    motionBus.end(id);
    resolve();
  };

  const flight_: Flight = {
    where() {
      const m = new Map<HTMLElement, { dy: number; folded: boolean }>();
      for (const c of flying)
        if (!c.gone && c.shown) m.set(c.el, { dy: c.shown.y, folded: c.shown.folded });
      // Rows making room are still short of where they go: a new flight starts them from there.
      for (const r of plan.rooms)
        if (!m.has(r.el)) m.set(r.el, { dy: r.dy * (1 - roomsAt), folded: false });
      return m;
    },
    finish,
  };
  flights.set(list, flight_);

  // What is new in your lane, and not merely shown again (a section unfolded, a filter).
  const arrivals = new Map<HTMLElement, BlockSnap>();
  if (opts.arrivals)
    for (const e of plan.enters) {
      const b = B.m.get(e.k);
      if (b?.row && b.lane === 'you' && A.st[e.k]?.h !== 'you') arrivals.set(e.el, b);
    }
  // A page nobody looks at animates no arrival: the row is simply there.
  const unseen = pageHidden();
  const enters = plan.enters.filter((e) => !(unseen && arrivals.has(e.el)));

  // Reduced: short crossfades in place (mock:2104-2112).
  if (reduced()) {
    const fade = (el: HTMLElement, from: number, to: number, keep = false) =>
      anims.push(
        el.animate([{ opacity: from }, { opacity: to }], {
          duration: 160,
          easing: C.drift,
          ...(keep ? { fill: 'forwards' as const } : {}),
        }),
      );
    for (const c of carried) {
      if (c.post.virtual) fade(c.el, 1, 0, true);
      else fade(c.el, 0.25, 1);
    }
    for (const r of [...plan.rooms, ...plan.restyles]) fade(r.el, 0.25, 1);
    for (const e of enters) {
      fade(e.el, 0, 1);
      // The signal without the way: its node lights where it is.
      const b = arrivals.get(e.el);
      if (b) {
        const lit = ring(list, X[b.lane ?? 'you'], b.ny ?? 0);
        temps.push(lit.el);
        anims.push(lit.anim);
      }
    }
    for (const l of leaves) fade(l, 1, 0, true);
    half();
    wait(180).then(() => finish(false));
    return done;
  }

  const { T, FA, total } = handoffClock(carried.map((c) => c.post.top - c.pre.top));

  // Each carried row: its old look beside the new one, the pulse, the fold line, the trail, the
  // ghost ring where it left its lane, and its title's colour and strike.
  flying = carried.map((c) => {
    c.el.style.zIndex = '3';
    const lift = c.el.querySelector<HTMLElement>('.lift');
    const nd = c.el.querySelector<HTMLElement>('.nd');
    const preLane: Lane = c.pre.lane ?? 'ag';
    const postLane: Lane = c.post.lane ?? 'ag';
    const preLook: Look = c.pre.look ?? 'queued';
    const postLook: Look = c.post.look ?? 'queued';
    const was = where.get(c.el);
    const f: Flying = {
      ...c,
      lift,
      nd,
      g: {
        dy0: c.pre.top - c.ct,
        dy1: c.post.top - c.ct,
        xa: X[preLane],
        xb: X[postLane],
        xc: X[c.cur],
        h: lift?.offsetHeight ?? c.post.h,
        w: c.el.offsetWidth,
        off: c.post.off ?? 19.5,
        ct: c.ct,
        preVirtual: !!c.pre.virtual,
        postVirtual: !!c.post.virtual,
        arrive: !!c.pre.arrive,
        ...(was?.folded ? { folded: true } : {}),
      },
      cA: lookColor(preLane, preLook),
      cB: lookColor(postLane, postLook),
      dest: laneColor(postLane),
      pulse: document.createElement('div'),
    };
    if (nd && preLook !== postLook) {
      const own = nd.querySelector<SVGElement>('.lk:not(.tmp)');
      if (own) {
        const isOld = c.curLook === preLook;
        const other = svgEl(lookGlyph(isOld ? postLook : preLook));
        nd.insertBefore(other, own.nextSibling);
        temps.push(other);
        f.oldLk = isOld ? own : other;
        f.newLk = isOld ? other : own;
        f.oldLk.style.opacity = '1';
        f.newLk.style.opacity = '0';
        f.mark = f.newLk.querySelector<SVGElement>('.mk');
        if (f.mark) f.mark.style.strokeDashoffset = '14';
      }
    }
    f.pulse.className = 'sphere';
    list.appendChild(f.pulse);
    temps.push(f.pulse);
    f.line = document.createElement('div');
    f.line.className = 'fline';
    list.appendChild(f.line);
    temps.push(f.line);
    if (fx) {
      const gid = `trg${++gradSeq}`;
      f.grad = svgEl(
        `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${f.dest}" stop-opacity="0"/><stop offset="1" stop-color="${f.dest}" stop-opacity=".9"/></linearGradient>`,
      );
      f.trail = svgEl(
        `<path fill="none" stroke="url(#${gid})" stroke-width="1.3" stroke-linecap="round"/>`,
      );
      fx.append(f.grad, f.trail);
      temps.push(f.grad, f.trail);
      if (!c.pre.virtual && preLane !== postLane && !was) {
        const ring = svgEl(
          `<circle cx="${f.g.xa}" cy="${c.pre.ny}" r="6" fill="none" stroke="var(--ink)" stroke-width="1.2" style="transform-box:fill-box;transform-origin:center"/>`,
        );
        fx.appendChild(ring);
        temps.push(ring);
        anims.push(
          ring.animate(
            [
              { opacity: 0.45, transform: 'scale(1)' },
              { opacity: 0, transform: 'scale(.5)' },
            ],
            { duration: 560, easing: C.glide, fill: 'forwards' },
          ),
        );
      }
    }
    const tt = c.el.querySelector<HTMLElement>('.tt');
    if (tt && c.pre.color && c.post.color && c.pre.color !== c.post.color) {
      anims.push(
        tt.animate([{ color: c.pre.color }, { color: c.post.color }], {
          duration: 420,
          delay: T * 0.3,
          easing: C.drift,
          fill: 'backwards',
        }),
      );
    }
    if (tt && !!c.pre.dropped !== !!c.post.dropped) {
      anims.push(
        tt.animate(
          c.pre.dropped
            ? [{ backgroundSize: '100% 1px' }, { backgroundSize: '0% 1px' }]
            : [{ backgroundSize: '0% 1px' }, { backgroundSize: '100% 1px' }],
          { duration: 480, delay: T * 0.55, easing: C.ink, fill: 'backwards' },
        ),
      );
    }
    return f;
  });

  for (const r of plan.restyles) restyleInPlace(r.el, r.pre, r.post, svg, list, temps);
  let coming = 0;
  for (const e of enters) {
    const b = arrivals.get(e.el);
    if (b) {
      arrive(list, e.el, b.lane ?? 'you', b.ny ?? 0, coming++, temps, anims);
      continue;
    }
    e.el.animate(
      [
        { opacity: 0, transform: 'translateY(-4px)', filter: 'blur(1px)' },
        { opacity: 1, transform: 'none', filter: 'blur(0px)' },
      ],
      { duration: 380, delay: flying.length ? T * 0.55 : 60, easing: C.glide, fill: 'backwards' },
    );
  }
  // The move lasts until the last of them is written, so another change can take it over.
  const end = Math.max(total, coming ? ARRIVAL + 60 * (Math.min(coming, LEAD) - 1) : 0) + 60;
  for (const l of leaves) {
    l.animate(
      [
        { opacity: 1, filter: 'blur(0px)' },
        { opacity: 0, filter: 'blur(1px)' },
      ],
      { duration: 220, easing: C.drift, fill: 'forwards' },
    );
  }
  if (halos && flying.length) {
    for (const a of halos.getAnimations()) a.cancel();
    halos.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 160,
      easing: C.drift,
      fill: 'forwards',
    });
  }

  const pA = A.ov;
  const pB = B.ov;
  const lines = svg ? [...svg.querySelectorAll<SVGPathElement>('.lines .ln')] : [];
  let breathed = false;

  // The light of agent and stuck nodes lies where the rows land (drawn once), and rides with the
  // rows that make room; a carried row's light comes in as it lands.
  if (svg) {
    drawLight(svg, pB, { keepHalos: true });
    const roomDy = new Map(plan.rooms.map((r) => [r.k, r.dy]));
    const carriedKeys = new Set(carried.map((c) => c.k));
    const ags = [...svg.querySelectorAll<SVGGElement>('.glow .ags > g')];
    const warms = [...svg.querySelectorAll<SVGGElement>('.glow .warms > g')];
    for (const [k, b] of B.m) {
      if (!b.row) continue;
      const g =
        b.look === 'stuck'
          ? warms.shift()
          : b.lane === 'ag' && b.look === 'working' && !pB.atasco
            ? ags.shift()
            : undefined;
      if (g)
        lit.push({
          g,
          y: b.ny ?? 0,
          dy: roomDy.get(k) ?? 0,
          carried: carriedKeys.has(k),
          at: g.getAttribute('transform'),
        });
    }
  }

  const frame = (t: number) => {
    const { p, pr } = progressAt(t, FA, T);
    roomsAt = pr;
    for (const r of plan.rooms) r.el.style.transform = `translateY(${r.dy * (1 - pr)}px)`;
    const H = Math.max(pA.H, pB.H);
    if (svg) {
      svg.setAttribute('height', String(Math.max(1, H)));
      const paths = lanePaths({
        ...pB,
        H,
        lastOpen: pA.lastOpen + (pB.lastOpen - pA.lastOpen) * pr,
        fuseAt: pA.fuseAt + (pB.fuseAt - pA.fuseAt) * pr,
        closed: pr > 0.5 ? pB.closed : pA.closed,
        pinches: lerpPinches(pA.pinches, pB.pinches, pr),
      });
      const [lag, lyou, ltr] = lines;
      lag?.setAttribute('d', paths.ag);
      lyou?.setAttribute('d', paths.you);
      ltr?.setAttribute('d', paths.trunk);
      ltr?.setAttribute('stroke', paths.trunkStroke);
      for (const l of lit) {
        if (l.carried) l.g.style.opacity = sstep(clamp((t - FA - T * LAND) / 240)).toFixed(3);
        else if (l.dy)
          l.g.setAttribute('transform', `translate(16.5 ${(l.y + l.dy * (1 - pr)).toFixed(1)})`);
      }
    }
    for (const c of flying) {
      const f: Pose = plegarPose(t, T, c.g);
      c.shown = { y: f.y, folded: f.lift.opacity === 0 };
      c.el.style.transform = `translateY(${f.y}px)`;
      if (c.lift) {
        const [top, bottom] = f.lift.clip;
        c.lift.style.opacity = String(f.lift.opacity);
        c.lift.style.clipPath = `inset(${top.toFixed(1)}px -40px ${bottom.toFixed(1)}px -40px)`;
      }
      if (c.nd) c.nd.style.transform = `translateX(${f.nodeDx}px)`;
      if (c.oldLk && c.newLk) {
        c.oldLk.style.opacity = String(1 - f.newLook);
        c.newLk.style.opacity = String(f.newLook);
      }
      if (c.mark && !c.marked && f.mark) {
        c.marked = true;
        c.mark.animate([{ strokeDashoffset: 14 }, { strokeDashoffset: 0 }], {
          duration: 360,
          easing: C.ink,
          fill: 'forwards',
        });
      }
      const color = mixOf(c.cA, c.cB, f.mix);
      if (c.line) {
        Object.assign(c.line.style, {
          left: `${f.line.x}px`,
          top: `${f.line.y}px`,
          width: `${f.line.w.toFixed(1)}px`,
          opacity: f.line.o.toFixed(3),
        });
        c.line.style.setProperty('--c', color);
      }
      c.pulse.style.setProperty('--c', color);
      c.pulse.style.transform = `translate(${f.pulse.x}px, ${f.pulse.y}px) scale(${f.pulse.s.toFixed(3)})`;
      c.pulse.style.opacity = f.pulse.o.toFixed(3);
      if (c.trail && c.grad) {
        const dir = Math.sign(c.g.dy1 - c.g.dy0) || 1;
        const y0 = f.ny - dir * f.trail;
        for (const s of c.grad.children) (s as SVGElement).style.stopColor = color;
        c.trail.setAttribute('d', f.trail > 1 ? `M${f.nx} ${y0}L${f.nx} ${f.ny}` : '');
        c.grad.setAttribute('x1', String(f.nx));
        c.grad.setAttribute('x2', String(f.nx));
        c.grad.setAttribute('y1', String(y0));
        c.grad.setAttribute('y2', String(f.ny));
      }
      if (!breathed && f.breath && svg) {
        breathed = true;
        breathe(
          svg,
          c.g.xb,
          c.ct + c.g.off + c.g.dy1,
          c.dest,
          H,
          c.post.lane === 'none' ? 90 : 150,
        );
      }
    }
    if (p > 0.5 || !flying.length) half();
  };

  // The starting pose lands in this same task (drive calls the frame at 0 synchronously).
  flight = drive(end, (_, t) => {
    if (ended) return;
    frame(t);
    if (t >= end) finish(false);
  });
  return done;
}
