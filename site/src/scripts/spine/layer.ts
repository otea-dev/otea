// The one renderer of the lanes. Paths (the agents' lane, which goes on as the trunk; yours, which joins it and opens from it
// again; the loop the trunk makes), each drawn once as a single stroke from the top of the hero's conversation to the end of
// the route, in one width, colour, opacity and cap; the pen is the dash that says how far each has been drawn; the nodes stand
// on them, each coming in when the line has reached it.
//
// The layer is a window, not the page: a viewport-sized-and-a-half stretch of the page that follows the reader (it is
// laid again only when the reader nears its edge), so what is painted is what can be seen and a long page costs no
// more than a short one. The window scrolls with the page (it is an ordinary box in it), so nothing lags behind the
// text it stands beside.
import { lookGlyph } from '../../../../ui/src/lanes/looks.ts';
import { clamp, lerp } from '../../../../ui/src/motion/curves.ts';
import {
  COLOR,
  type HoldZone,
  type Layout,
  type LookK,
  linesSvg,
  mk,
  type Node,
  spineEl,
} from './model.ts';
import { org } from './route.ts';

const root = spineEl as HTMLElement;
const lines = linesSvg as SVGSVGElement;
const things = root.querySelector('svg.spine-things') as SVGSVGElement;
const g = (cls: string) => root.querySelector<SVGGElement>(`.${cls}`) as SVGGElement;
export const gLines = g('sp-lines');
export const gNodes = g('sp-nodes');

const AHEAD = 1000; // how much of the road ahead is drawn past the pen
const FADE = 760; // and how far past the pen's tip it takes to fade out (the gradients in components/Spine.astro)
const fades = {
  ag: document.getElementById('sp-ahead-ag'),
  you: document.getElementById('sp-ahead-you'),
  you2: document.getElementById('sp-ahead-you2'),
};

type Lane = { ink: SVGPathElement; tk: SVGPathElement };
export let paths: {
  ag: Lane;
  you: Lane;
  you2: Lane | null;
  br: SVGPathElement | null;
} | null = null;
let lens = { ag: 0, you: 0, you2: 0, br: 0 };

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
// in it, the loop, and the lanes' join into the trunk. It is laid in the page's coordinates as the block stands in the flow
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
  z.loop = mk('g');
  z.g = mk('g', { class: 'sp-nodes' });
  root.append(z.lines, z.loop, z.g);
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
  gLines.removeAttribute('clip-path');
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
  const lane = (d: string, k: 'ag' | 'you' | 'you2'): Lane => ({
    tk: mkp(d, `tk t${k}`),
    ink: mkp(d, `ln l${k}`),
  });
  const ag = lane(lay.lanes.ag.d, 'ag');
  const you = lane(lay.lanes.you.d, 'you');
  const you2 = lay.lanes.you2 ? lane(lay.lanes.you2.d, 'you2') : null;
  for (const l of [ag, you, you2]) if (l) gLines.append(l.tk, l.ink);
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
    for (const src of [ag.tk, you.tk, ag.ink, you.ink]) {
      const copy = src.cloneNode() as SVGPathElement;
      cutZ.lines.append(copy);
      twins.push([src, copy]);
    }
  }
  // the loop of the trunk: the same stroke as the lanes (one class, one width), drawn by the same pen, in grey
  const br = lay.lanes.br ? mkp(lay.lanes.br.d, 'br') : null;
  if (br) {
    br.style.visibility = 'hidden';
    (lay.holds.find((z) => z.branch)?.loop ?? gLines).append(br);
  }
  paths = { ag, you, you2, br };
  lens = {
    ag: lay.lanes.ag.len,
    you: lay.lanes.you.len,
    you2: lay.lanes.you2?.len ?? 0,
    br: lay.lanes.br?.len ?? 0,
  };
}

// How far a block that holds has got from where it stands in the flow (a sticky block that has stuck is lower than its flow place
// by the scroll it has taken): what is drawn in the block's layer stands that much lower than the page's own coordinates say.
const shiftNow = (z: HoldZone) => z.el.getBoundingClientRect().top + scrollY - org.y - z.y;

// How much of the loop is drawn, as a length of it. It leaves the trunk when the pen reaches its first bend: its first bend and
// its long level run are drawn over the next RUN of the pen's way (the run is longer than that, so it is drawn faster than the
// pen goes), then it goes down the column with the pen, and at the foot the same again the other way, back into the trunk. It
// is the pen's way along a line that is longer than the page it covers, in reading order, and never ahead of the pen.
const RUN = 120;

export { loopS as loopDrawn };

function loopS(lay: Layout, pen: Pen) {
  const br = lay.lanes.br;
  if (!br || pen.bridge < 1) return 0;
  const z = lay.holds.find((h) => h.branch);
  const m = pen.margin - (z ? shiftNow(z) : 0);
  const sA = br.marks.get('down') ?? 0;
  const sF = br.marks.get('foot') ?? 0;
  const u = m - br.at(0).y;
  if (u <= RUN) return sA * clamp(u / RUN);
  if (u <= RUN + (sF - sA)) return sA + (u - RUN);
  return sF + (br.len - sF) * clamp((u - RUN - (sF - sA)) / RUN);
}

// How far each lane is drawn, as a length of it. The conversation's lines are drawn as the intro says its turns
// (`reach`, a height in the conversation); then the bridge is drawn (`bridge`, 0 to 1, from the foot of the
// conversation to where the lanes are straight in the margin); then the margin as far as the reader has come
// (`margin`, a height). One pen for the three, so the line never has two parts.
export type Pen = { reach: number; bridge: number; margin: number; painted?: number };
export function paint(lay: Layout, pen: Pen) {
  if (!paths) return;
  pen.painted = pen.margin;
  const one = (t: Layout['lanes']['ag'], len: number, l: Lane, late = false) => {
    const sEnd = t.sOfY(lay.conv.bottom);
    const sMargin = t.marks.get('margin') ?? sEnd;
    const s = late
      ? pen.bridge >= 1
        ? t.sOfY(pen.margin)
        : 0
      : pen.bridge <= 0
        ? t.sOfY(Math.min(pen.reach, lay.conv.bottom))
        : pen.bridge < 1
          ? lerp(sEnd, sMargin, pen.bridge)
          : Math.max(sMargin, t.sOfY(pen.margin));
    l.ink.style.visibility = s > 0.5 ? 'visible' : 'hidden';
    l.ink.style.strokeDasharray = `${s.toFixed(1)} ${(len + 20).toFixed(1)}`;
    // the road ahead: a hairline from the pen's tip, a little way on (a lane that has not begun has none)
    // (it comes in with the pen's leaving the conversation, as far as the pen has gone past its foot: never all at once)
    const past = clamp((s - (sEnd - 40)) / 160);
    const ahead = s > 0.5 && past > 0;
    l.tk.style.visibility = ahead ? 'visible' : 'hidden';
    l.tk.style.opacity = (past * past * (3 - 2 * past)).toFixed(3);
    l.tk.style.strokeDasharray = `${AHEAD} ${(len + AHEAD).toFixed(1)}`;
    l.tk.style.strokeDashoffset = `${(-s).toFixed(1)}`;
    return t.at(s).y;
  };
  const tipAg = one(lay.lanes.ag, lens.ag, paths.ag);
  const tipYou = one(lay.lanes.you, lens.you, paths.you);
  const tipYou2 =
    paths.you2 && lay.lanes.you2 ? one(lay.lanes.you2, lens.you2, paths.you2, true) : 0;
  for (const [src, copy] of twins) {
    copy.style.visibility = src.style.visibility;
    copy.style.strokeDasharray = src.style.strokeDasharray;
    copy.style.strokeDashoffset = src.style.strokeDashoffset;
  }
  if (paths.br) {
    const s = loopS(lay, pen);
    paths.br.style.visibility = s > 0.5 ? 'visible' : 'hidden';
    paths.br.style.strokeDasharray = `${s.toFixed(1)} ${(lens.br + 20).toFixed(1)}`;
  }
  // From the pen's tip on, each lane fades out over FADE px, never in a step: one colour and one brightness all the way
  for (const [f, tip] of [
    [fades.ag, tipAg],
    [fades.you, tipYou],
    [fades.you2, tipYou2],
  ] as const) {
    f?.setAttribute('y1', tip.toFixed(1));
    f?.setAttribute('y2', (tip + FADE).toFixed(1));
  }
}

// ── the nodes ────────────────────────────────────────────────────────────────────────────────────────
const glyph = (look: LookK) =>
  look === 'assistant'
    ? lookGlyph('working').replaceAll('var(--ink)', 'var(--assistant)')
    : lookGlyph(look);
export function drawNodes(lay: Layout) {
  for (const n of lay.nodes) {
    const grp = mk('g', { transform: `translate(${n.x} ${n.y})` });
    const inner = mk('g', { class: 'sn', 'data-node': n.id });
    if (n.face !== undefined) inner.setAttribute('data-face', String(n.face));
    if (n.branch) inner.setAttribute('data-branch', '');
    inner.style.setProperty('--halo', COLOR[n.holder]);
    // (the halo is the node's one breath, as it comes in: it is drawn under the node, which stands on the ground)
    inner.innerHTML = `<circle class="halo" r="8"/>${glyph(n.look)}`;
    grp.append(inner);
    (n.zone?.g ?? gNodes).append(grp);
    n.el = inner;
  }
}

// which face each demo's node shows now (scene-looks.ts)
const faces = new Map<string, number>();
export const setFace = (scene: string, face: number) => faces.set(scene, face);

// A node comes in when the pen's line reaches it, and stays: the pen only ever goes on, and a node that is in is never taken
// away by the reader going back. A node of a block that holds is where the block has it now, so the pen reaches it where the
// reader sees it. A demo's node shows the face its demo says, and the others wait.
// (`now`: the nodes the pen has already passed when the page is laid out are simply there)
export function showNodes(lay: Layout, pen: Pen, now = false) {
  const head = pen.bridge >= 1 ? pen.margin : Number.NEGATIVE_INFINITY;
  const loop = lay.lanes.br;
  const sLoop = loop ? loopS(lay, pen) : 0;
  const shifts = new Map<HoldZone, number>();
  for (const n of lay.nodes) {
    if (!n.el) continue;
    let reached: boolean;
    if (n.branch && loop) reached = sLoop >= loop.sOfY(n.y) - 4;
    else {
      let sh = 0;
      if (n.zone) {
        if (!shifts.has(n.zone)) shifts.set(n.zone, shiftNow(n.zone));
        sh = shifts.get(n.zone) as number;
      }
      reached = head >= n.y + sh - 4;
    }
    if (reached) n.reached = true;
    const on = !!n.reached && (n.scene === undefined || (faces.get(n.scene) ?? 0) === n.face);
    if (on === n.el.hasAttribute('data-on')) continue;
    if (on && now) {
      n.el.setAttribute('data-now', '');
      requestAnimationFrame(() => requestAnimationFrame(() => n.el?.removeAttribute('data-now')));
    }
    n.el.toggleAttribute('data-on', on);
  }
}
