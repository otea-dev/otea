// The one renderer of the lanes. Two paths (the agents' lane, which goes on as the trunk, and yours), each drawn once
// as a single stroke from the top of the hero's conversation to the end of the route, in one width, colour, opacity
// and cap; the pen is the dash that says how far each has been drawn; the nodes and the light stand on them.
//
// The layer is a window, not the page: a viewport-sized-and-a-half stretch of the page that follows the reader (it is
// laid again only when the reader nears its edge), so what is painted is what can be seen and a long page costs no
// more than a short one. The window scrolls with the page (it is an ordinary box in it), so nothing lags behind the
// text it stands beside.
import { lightMarkup } from '../../../../ui/src/lanes/light.ts';
import { lookGlyph } from '../../../../ui/src/lanes/looks.ts';
import { clamp, lerp } from '../../../../ui/src/motion/curves.ts';
import {
  type HoldZone,
  type Layout,
  type LookK,
  linesSvg,
  mk,
  type Node,
  type Pt,
  spineEl,
  svg,
} from './model.ts';
import { org } from './route.ts';

const root = spineEl as HTMLElement;
const things = svg as SVGSVGElement;
const lines = linesSvg as SVGSVGElement;
const g = (cls: string) => root.querySelector<SVGGElement>(`.${cls}`) as SVGGElement;
export const gLines = g('sp-lines');
export const gNodes = g('sp-nodes');
export const gLit = g('sp-lit');

const AHEAD = 1000; // how much of the road ahead is drawn past the pen
const FADE = 760; // and how far past the pen's tip it takes to fade out (the gradients in components/Spine.astro)
const fadeAg = document.getElementById('sp-ahead-ag');
const fadeYou = document.getElementById('sp-ahead-you');

export let paths: {
  ag: SVGPathElement;
  you: SVGPathElement;
  tkAg: SVGPathElement;
  tkYou: SVGPathElement;
  br: SVGPathElement | null;
} | null = null;
let lens = { ag: 0, you: 0, br: 0 };

// ── the window ──────────────────────────────────────────────────────────────────────────────────────
let win: { y: number; h: number; w: number } | null = null;
export function fit(lay: Layout, force = false) {
  const vh = innerHeight;
  const top = scrollY - org.y;
  const w = lay.mainW;
  // the window holds the screen and a little more each way; it is laid again only when the screen nears its edge (at the
  // top and the foot of the page the window ends where the page does, and the edge is not near)
  if (
    !force &&
    win &&
    win.w === w &&
    Math.max(0, top - 0.2 * vh) >= win.y &&
    Math.min(lay.mainH, top + 1.2 * vh) <= win.y + win.h
  )
    return;
  // The window's corner lies on a whole device pixel AND a whole CSS pixel of the page (every 2 CSS px at DPR 1.5, every 4 at
  // 1.25): the browser rounds an svg's corner to a CSS pixel and then to a device one, and a corner it has to move puts the
  // lanes (snapped to the screen's pixels, counted from main's corner: the grid) half a device pixel off it, lying across two
  // rows or two columns, soft where a run that is not moved is crisp. Main's own corner is rarely on such a pixel (57 px
  // high: 85.5 device pixels at DPR 1.5), so the window is placed on the page's whole pixels, not on main's, and the view
  // box keeps what is drawn in main's own coordinates. Its size is whole in the same way, so the view box is not stretched.
  const q = wholeStep(window.devicePixelRatio || 1);
  const x = Math.ceil((org.x - 1e-6) / q) * q - org.x;
  const y =
    Math.max(Math.ceil((org.y - 1e-6) / q) * q, Math.round((org.y + top - vh * 0.9) / q) * q) -
    org.y;
  const b = Math.min(lay.mainH, top + vh * 1.9);
  const h = Math.max(q, Math.ceil((b - y) / q) * q);
  const ww = Math.ceil(w / q) * q;
  win = { y, h, w };
  root.style.left = `${x}px`;
  root.style.top = `${y}px`;
  root.style.width = x ? `calc(100% - ${x}px)` : '';
  root.style.height = `${h}px`;
  for (const s of [lines, things]) {
    s.setAttribute('width', String(ww));
    s.setAttribute('height', String(h));
    s.setAttribute('viewBox', `${x} ${y} ${ww} ${h}`);
  }
}
// the least whole number of CSS pixels that is a whole number of device pixels (2 at DPR 1.5, 4 at 1.25, 1 at 1, 2 and 3)
function wholeStep(dpr: number) {
  for (let q = 1; q <= 20; q++) if (Math.abs(dpr * q - Math.round(dpr * q)) < 1e-6) return q;
  return 1;
}
export const unfit = () => {
  win = null;
};

// ── the lines ────────────────────────────────────────────────────────────────────────────────────────
// A block that holds draws its own part of the route in a small layer inside its sticky inner (`.hold-lanes`): the nodes that stand
// in it, the branch, and the lanes' join into the trunk. It is laid in the page's coordinates as the block stands in the flow
// (the group is moved by the inner's own corner), so the browser carries it with the text and nothing here runs on scroll.
// The lanes above and below are straight, so they are drawn twice, by the page and by the block, in one place and one stroke:
// the page's lane stops where the join begins (`cut`) and starts again below the longest the join can travel, and the block's
// own reaches a whole way further each side, so wherever the block has got to they meet and there is no gap and no second line.
const NS_CUT = 'sp-cut';
let twins: [SVGPathElement, SVGPathElement][] = [];
function holdLayer(z: HoldZone, i: number) {
  const s = mk('svg', { class: 'hold-lanes', 'aria-hidden': 'true', width: '1', height: '1' });
  const defs = mk('defs');
  const root = mk('g', { transform: `translate(${-z.x} ${-z.y})` });
  z.lines = mk('g');
  z.g = mk('g', { class: 'sp-nodes' });
  root.append(z.lines, z.g);
  s.append(defs, root);
  if (z.cut) {
    const { y0, y1 } = z.cut;
    const big = 1e5;
    const own = mk('clipPath', { id: `${NS_CUT}-h${i}` });
    own.append(
      mk('rect', {
        x: String(-big),
        y: String(y0 - z.extra),
        width: String(2 * big),
        height: String(y1 - y0 + 2 * z.extra),
      }),
    );
    defs.append(own);
    z.lines.setAttribute('clip-path', `url(#${NS_CUT}-h${i})`);
  }
  z.svg = s;
  z.el.append(s);
}

export function drawLines(lay: Layout) {
  for (const e of document.querySelectorAll('.hold-lanes')) e.remove();
  for (const e of lines.querySelectorAll(`.${NS_CUT}`)) e.remove();
  for (const e of [gLines, gCarry]) e.removeAttribute('clip-path');
  twins = [];
  gLines.replaceChildren();
  gNodes.replaceChildren();
  for (const [i, z] of lay.holds.entries()) holdLayer(z, i);
  const w = lay.grid.ink.toFixed(3);
  const mkp = (d: string, cls: string) => {
    const p = mk('path', { d, fill: 'none', class: cls });
    p.style.strokeWidth = `${w}px`;
    return p;
  };
  // (the road ahead is the lane's own colour, and fades with the distance from the pen's tip: see `paint`)
  const tkAg = mkp(lay.lanes.ag.d, 'tk tag');
  const tkYou = mkp(lay.lanes.you.d, 'tk tyou');
  const ag = mkp(lay.lanes.ag.d, 'ln lag');
  const you = mkp(lay.lanes.you.d, 'ln lyou');
  gLines.append(tkAg, tkYou, ag, you);
  // the join, where a block that holds draws it: the page's lanes are cut out of its stretch (a stretch as long as the join, and as
  // far again as the block can travel), and the block's layer has the same lanes, whole, to draw there
  const cutZ = lay.holds.find((z) => z.cut);
  if (cutZ?.cut && cutZ.lines) {
    const { y0, y1 } = cutZ.cut;
    const big = 1e5;
    const clip = mk('clipPath', { id: `${NS_CUT}-main`, class: NS_CUT });
    const rect = (y: number, h: number) =>
      mk('rect', { x: String(-big), y: String(y), width: String(2 * big), height: String(h) });
    clip.append(rect(-big, y0 + big), rect(y1 + cutZ.extra, 2 * big));
    (lines.querySelector('defs') as SVGDefsElement).append(clip);
    gLines.setAttribute('clip-path', `url(#${NS_CUT}-main)`);
    gCarry.setAttribute('clip-path', `url(#${NS_CUT}-main)`);
    for (const src of [tkAg, tkYou, ag, you]) {
      const copy = src.cloneNode() as SVGPathElement;
      cutZ.lines.append(copy);
      twins.push([src, copy]);
    }
  }
  // the branch of yours: the same stroke as the lane (one class, one width), drawn by the same pen
  const br = lay.lanes.br ? mkp(lay.lanes.br.d, 'br') : null;
  if (br) {
    br.style.visibility = 'hidden';
    (lay.holds.find((z) => z.branch)?.lines ?? gLines).append(br);
  }
  paths = { ag, you, tkAg, tkYou, br };
  lens = { ag: lay.lanes.ag.len, you: lay.lanes.you.len, br: lay.lanes.br?.len ?? 0 };
}

// How much of the branch is drawn: from a little before its bend comes into sight, to the end of its bend into the column
// as the pen comes (the level run is long, so it is drawn over the pen's way and not in one step), then down the column with
// the pen. A length of the branch.
const BRANCH_LEAD = 220;
function branchS(lay: Layout, pen: Pen) {
  const br = lay.lanes.br;
  if (!br || pen.bridge < 1) return 0;
  const sA = br.marks.get('down') ?? 0;
  const y0 = br.at(0).y - BRANCH_LEAD;
  const yA = br.at(sA).y;
  return pen.margin <= yA
    ? sA * clamp((pen.margin - y0) / (yA - y0), 0, 1)
    : Math.max(sA, br.sOfY(pen.margin));
}

// How far each lane is drawn, as a length of it. The conversation's lines are drawn as the intro says its turns
// (`reach`, a height in the conversation); then the bridge is drawn (`bridge`, 0 to 1, from the foot of the
// conversation to where the lanes are straight in the margin); then the margin as far as the reader has come
// (`margin`, a height). One pen for the three, so the line never has two parts.
export type Pen = { reach: number; bridge: number; margin: number };
export function paint(lay: Layout, pen: Pen) {
  if (!paths) return;
  const one = (t: Layout['lanes']['ag'], len: number, ink: SVGPathElement, tk: SVGPathElement) => {
    const sEnd = t.sOfY(lay.conv.bottom);
    const sMargin = t.marks.get('margin') ?? sEnd;
    const s =
      pen.bridge <= 0
        ? t.sOfY(Math.min(pen.reach, lay.conv.bottom))
        : pen.bridge < 1
          ? lerp(sEnd, sMargin, pen.bridge)
          : Math.max(sMargin, t.sOfY(pen.margin));
    ink.style.visibility = s > 0.5 ? 'visible' : 'hidden';
    ink.style.strokeDasharray = `${s.toFixed(1)} ${(len + 20).toFixed(1)}`;
    // the road ahead: a hairline from the pen's tip, a little way on
    const ahead = pen.bridge >= 1 || pen.reach >= lay.conv.bottom - 1;
    tk.style.visibility = ahead ? 'visible' : 'hidden';
    tk.style.strokeDasharray = `${AHEAD} ${(len + AHEAD).toFixed(1)}`;
    tk.style.strokeDashoffset = `${(-s).toFixed(1)}`;
    return t.at(s).y;
  };
  const tipAg = one(lay.lanes.ag, lens.ag, paths.ag, paths.tkAg);
  const tipYou = one(lay.lanes.you, lens.you, paths.you, paths.tkYou);
  for (const [src, copy] of twins) {
    copy.style.visibility = src.style.visibility;
    copy.style.strokeDasharray = src.style.strokeDasharray;
    copy.style.strokeDashoffset = src.style.strokeDashoffset;
  }
  if (paths.br) {
    const s = branchS(lay, pen);
    paths.br.style.visibility = s > 0.5 ? 'visible' : 'hidden';
    paths.br.style.strokeDasharray = `${s.toFixed(1)} ${(lens.br + 20).toFixed(1)}`;
  }
  // From the pen's tip on, each lane fades out over FADE px, never in a step: one colour and one brightness all the way
  for (const [g, tip] of [
    [fadeAg, tipAg],
    [fadeYou, tipYou],
  ] as const) {
    g?.setAttribute('y1', tip.toFixed(1));
    g?.setAttribute('y2', (tip + FADE).toFixed(1));
  }
}

// ── the nodes ────────────────────────────────────────────────────────────────────────────────────────
const glyph = (look: LookK) =>
  look === 'assistant'
    ? lookGlyph('working').replaceAll('var(--ink)', 'var(--assistant)')
    : lookGlyph(look);
export function drawNodes(nodes: Node[]) {
  for (const n of nodes) {
    if (!n.glyph) continue;
    const grp = mk('g', { transform: `translate(${n.x} ${n.y})` });
    const inner = mk('g', { class: 'sn', 'data-node': n.id });
    if (n.branch) inner.setAttribute('data-branch', '');
    // a task is made as «queued» and becomes «working» when an agent takes it: both looks are there, one shows
    inner.innerHTML =
      n.look === 'queued'
        ? `<g class="lk-a">${glyph('queued')}</g><g class="lk-b">${glyph('working')}</g>`
        : glyph(n.look);
    grp.append(inner);
    (n.zone?.g ?? gNodes).append(grp);
    n.el = inner;
  }
}

// a node resolves when the pen reaches it (the nodes a scene's steps show are theirs, not the pen's)
export function showNodes(lay: Layout, pen: Pen) {
  const head = pen.bridge >= 1 ? pen.margin : Number.NEGATIVE_INFINITY;
  for (const n of lay.anchors)
    if (n.el && !n.driven) n.el.toggleAttribute('data-on', head >= n.y - 4);
  // (the branch's nodes resolve as the branch's own pen reaches them)
  const br = lay.lanes.br;
  if (br) {
    const s = branchS(lay, pen);
    for (const n of lay.branch) n.el?.toggleAttribute('data-on', s >= br.sOfY(n.y) - 4);
  }
}

// ── the light: one for each holder, placed by transform, shown by opacity ───────────────────────────
const remap = (s: string) =>
  s.replaceAll('url(#gB)', 'url(#sp-gB)').replaceAll('url(#gL)', 'url(#sp-gL)');
const lm = lightMarkup({
  H: 1,
  W: 58,
  lastOpen: 1,
  fuseAt: 1,
  closed: false,
  y0: 0,
  y1: 0,
  ys: [0],
  ws: [],
  as: [0],
  atasco: false,
  pinches: [],
});
// The light the app draws on a node, and round it a ring. Over the lane itself the work is carried by the lane (see
// `carries`): a longer, brighter stretch of the same line. They are what says where the work is; the lanes are quiet
// everywhere else.
const ring = (col: string) =>
  `<circle r="15.5" fill="none" stroke="${col}" stroke-width="1.3" opacity=".6"/>`;
const youLight = `<g class="glow"><g class="halos">${remap(lm.halos).replace('translate(40.5 ', 'translate(0 ')}</g></g><g>${ring('var(--you)')}</g>`;
const agLight = `<g class="glow"><g class="ags">${remap(lm.ags).replace('translate(16.5 ', 'translate(0 ')}</g></g><g>${ring('var(--lane-lit)')}</g>`;
const asLight = `<g class="glow"><g class="ags">${remap(lm.ags)
  .replace('translate(16.5 ', 'translate(0 ')
  .replaceAll('url(#sp-gL)', 'url(#sp-gS)')
  .replaceAll('var(--lane-lit)', 'var(--assistant)')}</g></g><g>${ring('var(--assistant)')}</g>`;

// The lane carrying the work: the lane's own path stroked once more, a little wider, with a gradient (in the page's
// own coordinates, bright at the node, clear 130 px either way). It is the same line, so on a bend it follows the bend,
// and the light has no seam of its own to show. One for each holder (and one for each of the stage's three tasks).
const CARRY: Record<string, { lane: 'ag' | 'you'; mid: string; end: string }> = {
  you: { lane: 'you', mid: 'color-mix(in oklch, var(--you) 55%, white)', end: 'var(--you)' },
  agents: { lane: 'ag', mid: 'var(--lane-lit)', end: 'var(--lane-lit)' },
  assistant: { lane: 'ag', mid: 'var(--assistant)', end: 'var(--assistant)' },
  'task-1': { lane: 'ag', mid: 'var(--lane-lit)', end: 'var(--lane-lit)' },
  'task-2': { lane: 'ag', mid: 'var(--lane-lit)', end: 'var(--lane-lit)' },
  'task-3': { lane: 'ag', mid: 'var(--lane-lit)', end: 'var(--lane-lit)' },
};
const carries = new Map<string, { el: SVGPathElement; grad: SVGLinearGradientElement }>();
const gCarry = g('sp-carries');
export function drawCarries(lay: Layout) {
  gCarry.replaceChildren();
  carries.clear();
  const defs = things.querySelector('defs') as SVGDefsElement;
  for (const old of defs.querySelectorAll('.sp-cg')) old.remove();
  // two device pixels wider than the lane, so it is as crisp as the lane is
  const width = ((lay.grid.w + 2) / lay.grid.dpr).toFixed(3);
  for (const [key, c] of Object.entries(CARRY)) {
    const grad = mk('linearGradient', {
      id: `sp-cg-${key}`,
      class: 'sp-cg',
      gradientUnits: 'userSpaceOnUse',
      x1: '0',
      y1: '0',
      x2: '0',
      y2: '1',
    });
    grad.innerHTML = `<stop offset="0" style="stop-color:${c.end};stop-opacity:0"/><stop offset=".5" style="stop-color:${c.mid};stop-opacity:1"/><stop offset="1" style="stop-color:${c.end};stop-opacity:0"/>`;
    defs.append(grad);
    const el = mk('path', {
      d: (c.lane === 'ag' ? lay.lanes.ag : lay.lanes.you).d,
      fill: 'none',
      stroke: `url(#sp-cg-${key})`,
    });
    el.style.strokeWidth = `${width}px`;
    gCarry.append(el);
    carries.set(key, { el, grad });
  }
}
export const lights = new Map<string, SVGGElement>();
for (const [key, markup] of [
  ['you', youLight],
  [
    'orb',
    `<g class="glow"><circle r="9" fill="var(--assistant)" opacity=".55" style="filter:blur(4px)"/><circle r="3.2" fill="var(--assistant)"/></g>`,
  ],
  ['assistant', asLight],
  ['agents', agLight],
  ['task-1', agLight],
  ['task-2', agLight],
  ['task-3', agLight],
] as const) {
  const grp = mk('g', { class: 'sp-light' });
  grp.innerHTML = markup;
  gLit.append(grp);
  lights.set(key, grp);
}
export const lightAt = (key: string, p: Pt | null) => {
  const grp = lights.get(key);
  const c = carries.get(key);
  if (c) {
    if (p) {
      c.grad.setAttribute('y1', String(p.y - 130));
      c.grad.setAttribute('y2', String(p.y + 130));
      c.el.dataset.on = '';
    } else delete c.el.dataset.on;
  }
  if (!grp) return;
  if (p) {
    grp.style.transform = `translate(${p.x}px, ${p.y}px)`;
    grp.dataset.on = '';
  } else delete grp.dataset.on;
};
// the hero's mark has its own small light; the lane's long stretch is for the work on the lanes. The trunk has none.
export const lightKey = (n: Node) => (n.id === 'hero' ? 'orb' : n.holder);
export const lightsOff = (except = '') => {
  for (const k of ['you', 'assistant', 'agents', 'orb']) if (k !== except) lightAt(k, null);
};
