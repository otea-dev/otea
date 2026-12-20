import { reduced } from '../../motion/reduced.ts';
import { Cord, clamp, lerp, P, smooth, sweepDelay } from './sides-cord.ts';
import type { Look } from './sides-look.ts';

// The switch of the lanes: one press drags the person's lane from the left (both lanes together) to
// the right edge, or back. The lane is a cord pulled from the top: each height of it is a small spring
// that starts a little after the one above (the sweep, `Cord`), and the messages are not on a timer of
// their own: a bubble of yours is a function of where the lane is at its height, so the lane passes
// over it and, at the far edge, takes it along; coming back the lane pushes it until it touches the
// left and goes on alone. The assistant's side follows softly, the light travels with the lane, the
// names «as» and «tú» and the title follow.
//
// How it is drawn: the rows near what is in sight (the only ones that can be seen move) are kept as two
// sets of still pictures (clones), one in each look, laid out and measured where they stand. While it
// moves only `translate`, `scale` and `opacity` are written, never a layout property, so no text wraps
// again in the middle. A unit whose box differs between the looks (a bubble that wraps in another way)
// is the two clones, one over the other, crossfaded under one shell that changes size.
//
// The real thread is not touched while it moves: it keeps its look, laid out once, and is laid out in
// the new one only when the move has ended, so a thread of hundreds of messages costs what the screen
// costs when the press is made and pays its one layout when nothing is moving any more. It stays alive
// under the pictures (what is typed, the focus, an open menu): its rows near the screen are only made
// transparent and deaf to the pointer. Anything that would make the pictures lie (a message that
// arrives, the assistant that starts or stops thinking, the window resized, a theme that changes) ends
// the movement at once, in the look it was going to.

export type Stage = {
  hb: HTMLElement;
  main: HTMLElement;
  chat: HTMLElement;
  flow: HTMLElement;
};

export type Motion = {
  // Moves the lanes to a look: animated, or at once with a short fade (less motion, or nothing to move).
  go(to: Look): void;
  // True while the pictures stand over the thread.
  running(): boolean;
  // Ends it where it is going (what the thread shows is the real one at once).
  finish(): void;
  // The page is leaving: everything it put in the page goes, and nothing is said.
  stop(): void;
};

type Box = { l: number; t: number; w: number; h: number };

const rect = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { l: r.left, t: r.top, w: r.width, h: r.height };
};

type Kind = 'node' | 'anode' | 'abody' | 'who' | 'dots' | 'bubble' | 'misc';

type Unit = {
  kind: Kind;
  ea: HTMLElement; // the picture of it with the lanes together
  eb: HTMLElement; // and apart
  A: Box;
  B: Box;
  relA: number;
  relB: number;
  D: number; // how far right it goes
  morph: boolean;
  shell: HTMLElement | null;
};

type Line = {
  A: Box;
  B: Box;
  ca: number; // the row's middle with the lanes together
  cy: number; // the height of its main bubble (the lane holds the row there)
  units: Unit[];
  qv: number;
  qb: number;
  vt: number; // where the row's top is now
};

// What around the thread follows the lane: the page's title and strip, the names over the lanes.
type Follow = {
  el: HTMLElement;
  A: Box; // together
  B: Box; // apart
  // `head`: the page's own (follows the lane at the top of the thread's view); `names`: over the lanes.
  key: 'head' | 'names';
  by: HTMLElement | null; // the switch, which stays where it is whatever its head does
  grows: boolean; // a box as wide as the room between the lanes, which is not the same in both looks
};

const FOLLOW: { sel: string; key: Follow['key'] }[] = [
  { sel: ':scope > .hb-top > .head > *', key: 'head' },
  { sel: ':scope > .hb-top > .hb-te', key: 'head' },
  { sel: ':scope > .hb-top > .hb-away', key: 'head' },
  { sel: ':scope > .hb-top > .hb-nosec', key: 'head' },
  { sel: ':scope > .hb-top > .phonenote', key: 'head' },
  { sel: ':scope > .hb-top > .hb-head .ag', key: 'names' },
  { sel: ':scope > .hb-top > .hb-head .you', key: 'names' },
  { sel: ':scope > .hb-chat > .tm-head', key: 'head' },
  { sel: ':scope > .hb-chat > .hb-flow > .hb-earlier', key: 'head' },
];

const linesOf = (root: Element): HTMLElement[] =>
  [...root.children].filter((c): c is HTMLElement => c instanceof HTMLElement);

// The rows of a thread: its children but the drawing of the lanes.
const rowsOf = (lanes: Element): HTMLElement[] =>
  linesOf(lanes).filter((c) => c.tagName.toLowerCase() !== 'svg');

const stripIds = (el: HTMLElement): HTMLElement => {
  el.removeAttribute('id');
  for (const inner of el.querySelectorAll('[id]')) inner.removeAttribute('id');
  return el;
};

function unitsOf(row: HTMLElement): { el: HTMLElement; kind: Kind }[] {
  const r = row.querySelector<HTMLElement>('.hb-row');
  if (!r) return [{ el: row, kind: 'misc' }];
  const you = r.classList.contains('you');
  const out: { el: HTMLElement; kind: Kind }[] = [];
  const nd = r.querySelector<HTMLElement>(':scope > .nd');
  const body = r.querySelector<HTMLElement>(':scope > .hb-body');
  if (nd) out.push({ el: nd, kind: you ? 'node' : 'anode' });
  if (!body) return out;
  if (!you) {
    out.push({ el: body, kind: 'abody' });
    return out;
  }
  for (const c of body.children) {
    if (!(c instanceof HTMLElement)) continue;
    if (c.classList.contains('hb-who')) {
      for (const w of c.children)
        if (w instanceof HTMLElement)
          out.push({ el: w, kind: w.classList.contains('tm-dots') ? 'dots' : 'who' });
    } else out.push({ el: c, kind: 'bubble' });
  }
  return out;
}

// What the engine is running: a pair of looks and the cord between them.
type Run = {
  layer: HTMLElement;
  world: HTMLElement;
  cord: Cord;
  svg: SVGSVGElement;
  lines: Line[];
  real: HTMLElement[]; // the real rows made transparent
  follow: Follow[];
  look: Look; // the look the page's own parts (title, strip) are laid out in
  finalLook: Look;
  origin: { l: number; t: number };
  vh: number;
  viewTop0: number;
  scroll0: number;
  laneX: Record<Look, number>;
  lanesPos: Box;
  dX: number;
  H: number;
  youLight: string;
  agLight: string;
  // The picture's index of the person's last message of the whole thread, -1 when it is not drawn.
  youRow: number;
};

const SVG = 'http://www.w3.org/2000/svg';

export function createMotion(stage: () => Stage | null, done: (look: Look) => void): Motion {
  let run: Run | null = null;
  let raf = 0;
  let last = 0;
  let watch: (() => void) | null = null;

  const lanesOf = (s: Stage) => s.flow.querySelector<HTMLElement>(':scope > .hb-lanes');
  const liveLook = (lanes: HTMLElement): Look =>
    lanes.dataset.sides === 'apart' ? 'apart' : 'together';
  const setLook = (s: Stage, lanes: HTMLElement, look: Look) => {
    s.hb.dataset.sides = look;
    lanes.dataset.sides = look;
  };

  // ---- one look to the other, made at once, the line being read staying where it is: the lane's own
  // light and lines are the thread's (React draws them from the nodes it measures, whenever the
  // thread's size changes) ----
  const place = (s: Stage, lanes: HTMLElement, to: Look, fade: boolean) => {
    const kids = rowsOf(lanes);
    const chatR = rect(s.chat);
    const sP = s.chat.scrollTop;
    const max0 = s.chat.scrollHeight - s.chat.clientHeight;
    const line = chatR.t + chatR.h * 0.4;
    const at = kids.findIndex((k) => {
      const r = rect(k);
      return r.t + r.h > line;
    });
    const aEl = kids[at < 0 ? kids.length - 1 : at];
    const before = aEl ? rect(aEl) : null;
    const f = before ? clamp((line - before.t) / Math.max(1, before.h)) : 0;
    setLook(s, lanes, to);
    let sT = sP;
    const after = aEl ? rect(aEl) : null;
    if (before && after) sT = sP + (after.t + f * after.h - line);
    const max = s.chat.scrollHeight - s.chat.clientHeight;
    if (sP < 2) sT = 0;
    if (sP >= max0 - 2 && max0 > 2) sT = max;
    s.chat.scrollTop = clamp(sT, 0, Math.max(0, max));
    if (fade && typeof s.chat.animate === 'function')
      s.chat.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
  };

  // ---- a run ----
  function begin(s: Stage, lanes: HTMLElement, to: Look): Run | null {
    const from = liveLook(lanes);
    const chatR = rect(s.chat);
    const vh = chatR.h;
    const kids = rowsOf(lanes);
    if (vh < 1 || kids.length === 0) return null;
    const sP = s.chat.scrollTop;
    const max0 = s.chat.scrollHeight - s.chat.clientHeight;
    const atTop = sP < 2;
    const atEnd = sP >= max0 - 2 && max0 > 2;
    const line = chatR.t + chatR.h * 0.4; // the line being read stays where it is

    // The rows that can be seen move: those within reach of the screen (and the one on the reading
    // line). Only their rects are read here, one pass.
    const M = vh * P.reach;
    const rectsP = kids.map(rect);
    let ai = rectsP.findIndex((r) => r.t + r.h > line);
    if (ai < 0) ai = kids.length - 1;
    let lo = ai;
    let hi = ai;
    for (const [i, r] of rectsP.entries()) {
      const mid = r.t + r.h / 2;
      if (mid >= chatR.t - M && mid <= chatR.t + chatR.h + M) {
        lo = Math.min(lo, i);
        hi = Math.max(hi, i);
      }
    }
    if (atTop) lo = 0;
    if (atEnd) hi = kids.length - 1;
    const near = kids.slice(lo, hi + 1);
    const aRow = rectsP[ai];
    const firstP = rectsP[lo];
    const lastP = rectsP[hi];
    if (!aRow || !firstP || !lastP) return null;
    const f = clamp((line - aRow.t) / Math.max(1, aRow.h));
    const lanesP = rect(lanes);
    const flowP = rect(s.flow);
    const mainR = rect(s.main);
    const laneNow = lanes.querySelector(':scope > svg.ink .ln.lyou');
    const laneXNow = laneNow ? rect(laneNow).l : null;
    const followP = FOLLOW.flatMap(({ sel, key }) =>
      [...s.main.querySelectorAll<HTMLElement>(sel)].map((el) => ({ el, key, now: rect(el) })),
    );
    // A still picture of each look's rows: the same words, laid out by each look's own CSS.
    // cloneNode keeps neither what is typed (a textarea, a field) nor the scroll of a box: both are copied.
    const pairs: [HTMLElement, HTMLElement][] = [];
    const copy = () =>
      near.map((row) => {
        const c = stripIds(row.cloneNode(true) as HTMLElement);
        const [o, k] = [
          [row, ...row.querySelectorAll<HTMLElement>('*')],
          [c, ...c.querySelectorAll<HTMLElement>('*')],
        ];
        for (const [i, a] of o.entries()) {
          const b = k[i];
          if (!b) continue;
          if (a instanceof HTMLTextAreaElement && b instanceof HTMLTextAreaElement)
            b.value = a.value;
          else if (a instanceof HTMLInputElement && b instanceof HTMLInputElement) {
            b.value = a.value;
            b.checked = a.checked;
          } else if (a instanceof HTMLSelectElement && b instanceof HTMLSelectElement)
            b.selectedIndex = a.selectedIndex;
          if (a.scrollTop || a.scrollLeft) pairs.push([a, b]);
        }
        return c;
      });

    // The layer: over the thread's box, as wide as the page; its «world» follows the thread's scroll.
    // Its origin is the top of the thread where it stands now.
    const origin = { l: mainR.l, t: flowP.t };
    const layer = document.createElement('div');
    layer.className = 'sd-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.inert = true;
    layer.style.top = `${chatR.t - mainR.t}px`;
    layer.style.height = `${chatR.h}px`;
    const world = document.createElement('div');
    world.className = 'sd-world';
    world.style.translate = `0 ${flowP.t - chatR.t}px`;
    layer.appendChild(world);
    // The pair is always the same way round: A is the lanes together, B the lanes apart, whichever way
    // it goes; the cord's place says how far from one to the other (0 to 1).
    const ghostOf = (look: Look) => {
      const g = document.createElement('div');
      g.className = 'sd-ghost';
      g.style.left = `${lanesP.l - mainR.l}px`;
      g.style.top = `${firstP.t - flowP.t}px`;
      g.style.width = `${lanesP.w}px`;
      const inner = document.createElement('div');
      inner.className = lanes.className;
      inner.dataset.sides = look;
      inner.append(...copy());
      g.appendChild(inner);
      return g;
    };
    const gA = ghostOf('together');
    const gB = ghostOf('apart');
    world.append(gA, gB);
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'sd-cord');
    svg.innerHTML =
      '<path class="lag" fill="none" stroke="var(--lane)" stroke-width="1"/>' +
      '<g class="glow"><g class="secs"></g><g class="halos"></g></g>' +
      '<path class="lyou" fill="none" stroke="var(--you)" stroke-width="1" stroke-linejoin="round"/>';
    world.appendChild(svg);
    s.main.appendChild(layer);
    for (const [a, b] of pairs) {
      b.scrollTop = a.scrollTop;
      b.scrollLeft = a.scrollLeft;
    }

    // The page's own parts (title, strip, names) take the new look at once: it costs the page's head,
    // not the thread (the thread's rows answer to the thread's own look). They are measured in both.
    s.hb.dataset.sides = to;
    const followT = new Map(followP.map(({ el }) => [el, rect(el)]));

    // The look that is not the thread's is laid out in its ghost, which stands so that the line being
    // read (or the top, or the end of the thread) is where it is now: the move changes nothing of what
    // is read.
    const other = from === 'together' ? gB : gA;
    const otherRows = linesOf(other.firstElementChild ?? other);
    const firstO = otherRows[0];
    const lastO = otherRows[otherRows.length - 1];
    const lineO = otherRows[ai - lo];
    if (!firstO || !lastO || !lineO) {
      layer.remove();
      s.hb.dataset.sides = from;
      return null;
    }
    const [rFirst, rLast, rLine] = [rect(firstO), rect(lastO), rect(lineO)];
    const shift = atEnd
      ? lastP.t + lastP.h - (rLast.t + rLast.h)
      : atTop
        ? firstP.t - rFirst.t
        : line - (rLine.t + f * rLine.h);
    other.style.top = `${Number.parseFloat(other.style.top) + shift}px`;

    const toF = (r: Box): Box => ({ l: r.l - origin.l, t: r.t - origin.t, w: r.w, h: r.h });
    const [rowsA, rowsB] = [
      linesOf(gA.firstElementChild ?? gA),
      linesOf(gB.firstElementChild ?? gB),
    ];
    // the real rows that are drawn by pictures, and the real lines, wait under them
    for (const row of near) {
      row.style.opacity = '0';
      row.style.pointerEvents = 'none';
    }
    lanes.dataset.run = '';
    s.chat.dataset.sidesRun = '';

    const laneX: Record<Look, number> = {
      together: (from === 'together' ? (laneXNow ?? lanesP.l + 40.5) : lanesP.l + 40.5) - origin.l,
      apart:
        (from === 'apart' ? (laneXNow ?? lanesP.l + lanesP.w - 16.5) : lanesP.l + lanesP.w - 16.5) -
        origin.l,
    };
    const follow: Follow[] = followP.flatMap(({ el, key, now }) => {
      const other = followT.get(el);
      if (!other) return [];
      return [
        {
          el,
          key,
          A: from === 'together' ? now : other,
          B: from === 'together' ? other : now,
          by: el.querySelector<HTMLElement>(':scope > .sd-switch'),
          grows: el.matches('.hb-te, .hb-away, .hb-nosec, .phonenote'),
        },
      ];
    });
    const lightOf = (sel: string) => lanes.querySelector(`:scope > svg.ink ${sel} .gl`)?.innerHTML;
    const lines: Line[] = [];
    // `rowsA[i]` and `rowsB[i]` are the same row, one in each look
    for (const [i, a] of rowsA.entries()) {
      const b = rowsB[i];
      if (!b) break;
      const ra = toF(rect(a));
      const rb = toF(rect(b));
      const ua = unitsOf(a);
      const ub = unitsOf(b);
      const units: Unit[] = [];
      for (const [j, x] of ua.entries()) {
        const y = ub[j];
        if (!y) break;
        const A = toF(rect(x.el));
        const B = toF(rect(y.el));
        const unit: Unit = {
          kind: x.kind,
          ea: x.el,
          eb: y.el,
          A,
          B,
          relA: A.t - ra.t,
          relB: B.t - rb.t,
          D: B.l + B.w - (A.l + A.w),
          morph: Math.abs(A.w - B.w) > P.morph || Math.abs(A.h - B.h) > P.morph,
          shell: null,
        };
        // A bubble that is another size in the other look: its box is one shell that changes size, and
        // its words are the two clones, each as it was laid out, cut by the shell and crossfaded: no
        // text is ever squeezed.
        if (unit.kind === 'bubble' && unit.morph) unit.shell = makeShell(y.el, B, world);
        units.push(unit);
      }
      const main = units.find((u) => u.kind === 'bubble');
      lines.push({
        A: ra,
        B: rb,
        ca: ra.t + ra.h / 2,
        cy: main ? ra.t + main.relA + main.A.h / 2 : ra.t + ra.h / 2,
        units,
        qv: from === 'apart' ? 1 : 0,
        qb: from === 'apart' ? 1 : 0,
        vt: ra.t,
      });
    }
    const viewTopF = chatR.t - origin.t;
    const cord = new Cord(viewTopF - M, viewTopF + vh + M, from === 'apart' ? 1 : 0);
    const lastB = lines.at(-1);
    const r: Run = {
      layer,
      world,
      cord,
      svg,
      lines,
      real: near,
      follow,
      look: to,
      finalLook: to,
      origin,
      vh,
      viewTop0: viewTopF,
      scroll0: sP,
      laneX,
      lanesPos: toF(lanesP),
      dX: laneX.apart - laneX.together,
      H: Math.max(lanesP.t + lanesP.h - origin.t, (lastB?.B.t ?? 0) + (lastB?.B.h ?? 0) + 14, 1),
      youLight: lightOf('.halos') ?? '',
      agLight: lightOf('.secs') ?? '',
      youRow: (() => {
        const at = kids.findLastIndex((k) => k.querySelector('.hb-row.you > .nd'));
        return at >= lo && at <= hi ? at - lo : -1;
      })(),
    };
    run = r;
    prepare(r);
    aim(s, to);
    return r;
  }

  function makeShell(el: HTMLElement, B: Box, world: HTMLElement): HTMLElement | null {
    const cs = getComputedStyle(el);
    const bw = Number.parseFloat(cs.borderTopWidth) || 0;
    const clear = cs.backgroundColor === 'rgba(0, 0, 0, 0)' || cs.backgroundColor === 'transparent';
    if (clear && !bw) return null;
    const shell = document.createElement('div');
    shell.className = 'sd-shell';
    Object.assign(shell.style, {
      left: `${B.l}px`,
      top: `${B.t}px`,
      width: `${B.w}px`,
      height: `${B.h}px`,
      background: cs.backgroundColor,
      border: `${cs.borderTopWidth} solid ${cs.borderTopColor}`,
      borderTopLeftRadius: cs.borderTopLeftRadius,
      borderTopRightRadius: cs.borderTopRightRadius,
      borderBottomRightRadius: cs.borderBottomRightRadius,
      borderBottomLeftRadius: cs.borderBottomLeftRadius,
    });
    world.appendChild(shell);
    return shell;
  }

  // Every unit's picture is hidden until it is shown: the ones that move are made visible and ready.
  function prepare(r: Run) {
    for (const row of r.lines) {
      for (const u of row.units) {
        for (const el of [u.ea, u.eb]) {
          // body, then the cord, then the node
          if (u.kind === 'node' || u.kind === 'anode') el.style.zIndex = '3';
          else {
            el.style.position = 'relative';
            el.style.zIndex = '1';
          }
          el.style.visibility = 'hidden';
          el.style.transformOrigin = '0 0';
        }
        if (u.shell) {
          u.shell.style.visibility = 'visible';
          u.shell.style.willChange = 'transform';
          u.shell.style.transformOrigin = '0 0';
          for (const el of [u.ea, u.eb]) {
            el.style.background = 'transparent';
            el.style.borderColor = 'transparent';
            el.style.boxShadow = 'none';
          }
        }
        u.eb.style.visibility = 'visible';
        u.eb.style.willChange = 'transform, opacity';
        if (u.morph) {
          u.ea.style.visibility = 'visible';
          u.ea.style.willChange = 'transform, opacity';
        }
      }
    }
  }

  // The map from a point of the first look to where it is now (rows slide, gaps stretch).
  function visY(r: Run, a: number): number {
    const rows = r.lines;
    const first = rows[0];
    if (!first) return a;
    let lo = 0;
    let hi = rows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((rows[mid]?.A.t ?? 0) <= a) lo = mid;
      else hi = mid - 1;
    }
    const row = rows[lo] ?? first;
    if (a < row.A.t) return a + (row.vt - row.A.t);
    if (a <= row.A.t + row.A.h) return row.vt + (a - row.A.t);
    const next = rows[lo + 1];
    const end = row.vt + row.A.h;
    if (!next) return end + (a - (row.A.t + row.A.h));
    const gap = next.A.t - (row.A.t + row.A.h);
    const w = gap > 0 ? (a - (row.A.t + row.A.h)) / gap : 0;
    return lerp(end, next.vt, w);
  }

  const viewTop = (r: Run, s: Stage) => r.viewTop0 + (s.chat.scrollTop - r.scroll0);

  function syncRows(r: Run) {
    for (const row of r.lines) {
      row.qv = r.cord.qAt(row.ca);
      row.qb = r.cord.qAt(row.cy);
      row.vt = lerp(row.A.t, row.B.t, clamp(row.qv));
    }
  }

  // The commanded movement of each height starts when the one above has gone a little way: the sweep.
  function aim(s: Stage, target: Look) {
    const r = run;
    if (!r) return;
    syncRows(r); // the rows' present places (the sweep follows the screen as it is now)
    const top = viewTop(r, s);
    r.cord.aim(target === 'apart' ? 1 : 0, (y) => sweepDelay((visY(r, y) - top) / r.vh));
    r.finalLook = target;
  }

  // ---- drawing one frame ----
  function render(r: Run, s: Stage) {
    // the thread may have been scrolled: the world goes with it
    const flowTop = s.flow.getBoundingClientRect().top;
    const chatTop = s.chat.getBoundingClientRect().top;
    r.world.style.translate = `0 ${flowTop - chatTop}px`;
    const fade = Math.min(22, (s.chat.scrollTop / 24) * 22);
    r.layer.style.maskImage =
      fade > 0.5 ? `linear-gradient(to bottom, transparent 0, #000 ${fade}px)` : '';
    syncRows(r);
    const { dX, cord } = r;
    const x0 = r.laneX.together;
    const top = viewTop(r, s);
    const topQ = cord.qAt(top);
    for (const row of r.lines) {
      const sv = clamp(row.qv);
      for (const u of row.units) {
        if (u.kind === 'node') {
          // on the lane: its x is the cord's at its own height
          const a = row.A.t + u.relA + u.A.h / 2;
          const cx = x0 + cord.qAt(a) * dX;
          const T = row.vt + lerp(u.relA, u.relB, sv);
          u.eb.style.translate = `${cx - u.B.w / 2 - u.B.l}px ${T - u.B.t}px`;
          continue;
        }
        let k = sv;
        if (u.kind === 'bubble' || u.kind === 'who' || u.kind === 'dots') {
          const q = row.qb; // the lane at the bubble's own height holds the whole row
          if (u.D > Math.max(P.pull, 0.1 * dX)) k = clamp(1 - ((1 - q) * dX) / u.D, 0, 1.2);
          else k = smooth((q - 0.3) / 0.7);
        }
        const L = lerp(u.A.l, u.B.l, k);
        const W = lerp(u.A.w, u.B.w, clamp(k));
        const Hh = lerp(u.A.h, u.B.h, clamp(k));
        const T = row.vt + lerp(u.relA, u.relB, sv);
        if (!u.morph) {
          u.eb.style.translate = `${L - u.B.l}px ${T - u.B.t}px`;
        } else if (u.shell) {
          // the box changes size; the words stay as laid out, cut by it, and trade places quickly
          const c = smooth((clamp(k) - 0.42) / 0.16);
          u.shell.style.translate = `${L - u.B.l}px ${T - u.B.t}px`;
          u.shell.style.scale = `${W / u.B.w} ${Hh / u.B.h}`;
          const cut = (box: Box) =>
            `inset(0 ${Math.max(0, box.w - W)}px ${Math.max(0, box.h - Hh)}px 0)`;
          u.eb.style.translate = `${L - u.B.l}px ${T - u.B.t}px`;
          u.eb.style.clipPath = cut(u.B);
          u.eb.style.opacity = String(c);
          u.ea.style.translate = `${L - u.A.l}px ${T - u.A.t}px`;
          u.ea.style.clipPath = cut(u.A);
          u.ea.style.opacity = String(1 - c);
        } else {
          // a body: both clones as laid out (never scaled: the letters stay crisp), one over the other
          const c = smooth((clamp(k) - 0.38) / 0.24);
          u.eb.style.translate = `${L - u.B.l}px ${T - u.B.t}px`;
          u.eb.style.opacity = String(c);
          u.ea.style.translate = `${L - u.A.l}px ${T - u.A.t}px`;
          u.ea.style.opacity = String(1 - c);
        }
      }
    }
    drawCord(r);
    // the title, the strip and the names over the lanes follow
    for (const f of r.follow) {
      const nat = r.look === 'apart' ? f.B : f.A;
      const q = f.key === 'head' ? cord.qAt(top + r.vh * 0.2) : topQ;
      const x = lerp(f.A.l, f.B.l, clamp(q)) - nat.l;
      f.el.style.translate = `${x}px 0`;
      // a box over the thread is narrower between two lanes: its right edge goes with the lane too
      if (f.grows) f.el.style.width = `${lerp(f.A.w, f.B.w, clamp(q))}px`;
      // the switch rides on its head: it stays over the lane, whatever its head does
      if (f.by) f.by.style.translate = `${-x}px 0`;
    }
  }

  function drawCord(r: Run) {
    const { cord, dX } = r;
    const x0 = r.laneX.together;
    let d = '';
    for (let k = 0; k < cord.length; k++) {
      const x = x0 + (cord.q[k] ?? 0) * dX;
      const y = visY(r, cord.axis[k] ?? 0);
      if (k === 0) d += `M${x.toFixed(2)} 0L${x.toFixed(2)} ${y.toFixed(2)}`;
      else d += `L${x.toFixed(2)} ${y.toFixed(2)}`;
      if (k === cord.length - 1) d += `L${x.toFixed(2)} ${r.H}`;
    }
    const you = r.svg.querySelector('.lyou');
    you?.setAttribute('d', d);
    // the assistant's lane stays: it only takes the column's shift on a wide screen
    const agx = r.lanesPos.l + 16.5;
    r.svg.querySelector('.lag')?.setAttribute('d', `M${agx.toFixed(2)} 0V${r.H}`);
    // the lights: yours on the cord, the assistant's on its lane
    // (only on the person's last message of the thread: when that one is not among the pictures, none)
    const lastYou = r.youRow >= 0 ? r.lines[r.youRow] : undefined;
    const halos = r.svg.querySelector('.halos');
    const node = lastYou?.units.find((u) => u.kind === 'node');
    if (lastYou && node && halos && r.youLight) {
      const a = lastYou.A.t + node.relA + node.A.h / 2;
      const y = lastYou.vt + lerp(node.relA, node.relB, clamp(lastYou.qv)) + node.A.h / 2;
      const x = x0 + cord.qAt(a) * dX;
      const a2 = a + 12;
      const slope =
        (x0 + cord.qAt(a2) * dX - (x0 + cord.qAt(a - 12) * dX)) /
        Math.max(1, visY(r, a2) - visY(r, a - 12));
      const deg = (-Math.atan(slope) * 180) / Math.PI;
      let g = halos.firstElementChild;
      if (!g) {
        halos.innerHTML = `<g class="gl">${r.youLight}</g>`;
        g = halos.firstElementChild;
      }
      g?.setAttribute(
        'transform',
        `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${deg.toFixed(2)})`,
      );
    }
    const secs = r.svg.querySelector('.secs');
    const busy = r.lines.find((row) =>
      row.units.some((u) => u.kind === 'anode' && u.ea.matches('.assistant[data-busy]')),
    );
    const an = busy?.units.find((u) => u.kind === 'anode');
    if (busy && an && secs && r.agLight) {
      const y = busy.vt + lerp(an.relA, an.relB, clamp(busy.qv)) + an.A.h / 2;
      let g = secs.firstElementChild;
      if (!g) {
        secs.innerHTML = `<g class="gl">${r.agLight}</g>`;
        g = secs.firstElementChild;
      }
      g?.setAttribute('transform', `translate(${agx.toFixed(2)} ${y.toFixed(2)})`);
    }
  }

  // ---- the clock ----
  function loop(now: number) {
    raf = 0;
    const s = stage();
    if (!run) return;
    if (!s) {
      // the thread is gone (a topic opened, the conversation loading): the run ends, nothing stays
      finish();
      return;
    }
    const dt = Math.min(48, now - last);
    last = now;
    run.cord.step(dt);
    render(run, s);
    if (run.cord.settled()) finish();
    else raf = requestAnimationFrame(loop);
  }

  // What the pictures cannot follow ends the movement at once, in the look it was going to: a row that
  // arrives or goes, the window's size, the theme.
  function guard(s: Stage, lanes: HTMLElement) {
    const stops: (() => void)[] = [];
    const end = () => finish();
    // a row that arrives or goes, or changes inside (its words, a state it shows), or what is typed in it
    const rows = new MutationObserver(end);
    rows.observe(lanes, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'hidden', 'open', 'data-busy'],
    });
    stops.push(() => rows.disconnect());
    lanes.addEventListener('input', end);
    lanes.addEventListener('change', end);
    stops.push(() => {
      lanes.removeEventListener('input', end);
      lanes.removeEventListener('change', end);
    });
    const theme = new MutationObserver(end);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    stops.push(() => theme.disconnect());
    if (typeof ResizeObserver !== 'undefined') {
      let first = true;
      let size = '';
      const box = new ResizeObserver(() => {
        const now = `${s.chat.clientWidth}x${s.chat.clientHeight}`;
        if (first) {
          first = false;
          size = now;
          return;
        }
        if (now !== size) end();
      });
      box.observe(s.chat);
      stops.push(() => box.disconnect());
    }
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
    dark?.addEventListener('change', end);
    stops.push(() => dark?.removeEventListener('change', end));
    watch = () => {
      for (const stop of stops) stop();
    };
  }

  function clear(r: Run, s: Stage | null) {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    watch?.();
    watch = null;
    for (const row of r.real) {
      row.style.opacity = '';
      row.style.pointerEvents = '';
    }
    r.layer.remove();
    for (const f of r.follow) {
      f.el.style.translate = '';
      if (f.grows) f.el.style.width = '';
      if (f.by) f.by.style.translate = '';
    }
    const lanes = s ? lanesOf(s) : null;
    lanes?.removeAttribute('data-run');
    s?.chat.removeAttribute('data-sides-run');
  }

  function finish() {
    const r = run;
    if (!r) return;
    run = null;
    const s = stage();
    if (!s) {
      clear(r, null);
      return;
    }
    // The real thread is laid out now in the look the move ends in, the line being read where it is
    // (the person's own scroll since the press is kept): its one layout, with nothing moving.
    clear(r, s);
    const lanes = lanesOf(s);
    if (lanes) place(s, lanes, r.finalLook, false);
    else s.hb.dataset.sides = r.finalLook;
    done(r.finalLook);
  }

  function go(to: Look) {
    const s = stage();
    if (!s) return;
    const lanes = lanesOf(s);
    if (!lanes) {
      s.hb.dataset.sides = to;
      done(to);
      return;
    }
    if (run) {
      // turned round from where it is: the same springs, a new aim
      if (to === run.finalLook) return;
      if (reduced()) {
        run.finalLook = to;
        finish();
        return;
      }
      aim(s, to);
      return;
    }
    if (liveLook(lanes) === to) {
      done(to);
      return;
    }
    const started = reduced() || document.hidden ? null : begin(s, lanes, to);
    if (!started) {
      // less motion, or nothing to move: at once, the thread fading in over a short moment
      place(s, lanes, to, true);
      done(to);
      return;
    }
    guard(s, lanes);
    render(started, s);
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }

  return {
    go,
    running: () => run !== null,
    finish,
    stop() {
      const r = run;
      run = null;
      if (!r) return;
      const s = stage();
      clear(r, s);
      const lanes = s ? lanesOf(s) : null;
      if (s && lanes) s.hb.dataset.sides = liveLook(lanes);
    },
  };
}
