// What the pieces of the route share: the words for who holds the work, the kinds of node, the page's elements and
// the one state they all read. Nothing here draws.
import type { Look } from '../../../../ui/src/lanes/looks.ts';
import { clamp, lerp } from '../../../../ui/src/motion/curves.ts';
import type { Lanes } from './lanes.ts';
import type { Pt } from './trace.ts';

export type { Pt };
export type Holder = 'you' | 'assistant' | 'agents' | 'closed';
export type LookK = Look | 'assistant';
export type Where = { x: number; y: number; w: number; h: number };
export type Route = { len: number; at(s: number): Pt };

// A place of the route where the work can stand: a node on one of the lanes (or on the trunk).
export type Node = {
  id: string;
  holder: Holder;
  look: LookK;
  x: number;
  y: number;
  right: number; // where the line of light that unfolds from it ends
  at: number; // the reading line (page y) from which the light comes to it
  glyph: boolean;
  branch?: boolean; // it stands on the branch of yours (the page's right half), not in the margin
  trunk?: boolean; // it stands on the trunk, where the lanes have joined
  driven?: boolean; // a scene's step shows it, not the pen reaching it
  zone?: HoldZone; // it stands in a block that holds: it is drawn in the block's own layer and travels with it
  el?: SVGGElement;
};

// A block that holds (styles/hold.css) and has a part of the route in it (the install's trunk join and node, «when not»'s branch
// and nodes). Its sticky inner carries a small layer of its own (layer.ts, `.hold-lanes`) that draws that part, in the page's
// coordinates as it stands in the flow, so it moves with the text the browser holds: no script sits between them. The lanes
// above and below it are straight, and look the same at any offset.
export type HoldZone = {
  el: HTMLElement; // the sticky inner
  x: number; // where the inner stands in the flow (main's coordinates)
  y: number;
  shift: number; // how far it is from there at the layout (it may be stuck)
  extra: number; // how far it can travel
  cut?: { y0: number; y1: number }; // the stretch of the lanes it draws itself (the trunk's join)
  branch?: boolean; // the branch of yours is drawn in it
  svg?: SVGSVGElement;
  lines?: SVGGElement;
  g?: SVGGElement; // where its nodes go
};

export const NS = 'http://www.w3.org/2000/svg';

// The colour of each holder: you, the assistant, the agents' light (ink in dark, a quiet grey in light: blue is only
// the person), the closed.
export const COLOR: Record<Holder, string> = {
  you: 'var(--you)',
  assistant: 'var(--assistant)',
  agents: 'var(--pulse-ag)',
  closed: 'var(--closed)',
};
export const mixOf = (a: string, b: string, k: number) =>
  k <= 0.001 ? a : k >= 0.999 ? b : `color-mix(in oklch, ${b} ${(k * 100).toFixed(1)}%, ${a})`;
export const mk = <K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

// a poly-line as a route (the message's flight, the light's way from the mark)
export const poly = (pts: Pt[]): Route => {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as Pt;
    const b = pts[i] as Pt;
    cum.push((cum[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const len = cum.at(-1) ?? 0;
  return {
    len,
    at(s) {
      const t = clamp(s, 0, len);
      let i = 1;
      while (i < cum.length - 1 && (cum[i] ?? 0) < t) i++;
      const a = pts[i - 1] as Pt;
      const b = pts[i] as Pt;
      const seg = (cum[i] ?? 0) - (cum[i - 1] ?? 0) || 1;
      const k = (t - (cum[i - 1] ?? 0)) / seg;
      return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k) };
    },
  };
};
export const chain = (rs: Route[]): Route => ({
  len: rs.reduce((n, r) => n + r.len, 0),
  at(s) {
    let rest = Math.max(0, s);
    for (const r of rs) {
      if (rest <= r.len) return r.at(rest);
      rest -= r.len;
    }
    const l = rs.at(-1) as Route;
    return l.at(l.len);
  },
});
export const rev = (r: Route): Route => ({ len: r.len, at: (s) => r.at(r.len - s) });
// the message's flight: a curve that rises out of where it was pressed
export const arc = (a: Pt, b: Pt): Route => {
  const lift = clamp(Math.hypot(b.x - a.x, b.y - a.y) * 0.22, 60, 240);
  const c = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - lift };
  const pts: Pt[] = [];
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const u = 1 - t;
    pts.push({
      x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    });
  }
  return poly(pts);
};

// the page's own elements
export const main = document.querySelector<HTMLElement>('main');
export const spineEl = document.querySelector<HTMLElement>('[data-spine-root]');
export const fxLayer = document.querySelector<HTMLElement>('[data-spine-top]');
// the layer's two drawings: the lines alone (the pen repaints them), and what stands on them (nodes, light)
export const linesSvg = spineEl?.querySelector<SVGSVGElement>('svg.spine-lines') ?? null;
export const svg = spineEl?.querySelector<SVGSVGElement>('svg.spine-things') ?? null;
export const introEl = document.getElementById('stage');

// The route as it is laid out now (route.ts builds it, the others read it).
export type Layout = {
  lanes: Lanes;
  holds: HoldZone[]; // the held blocks that draw a part of the route themselves
  branch: Node[]; // the nodes that stand on the branch of yours (lanes.br), when there is one: no light goes to them
  anchors: Node[]; // in the order the work meets them: the mark, then the page's nodes
  byId: Map<string, Node>;
  mainH: number; // the height the lanes' layer can span (the page, down to the foot)
  mainW: number;
  yg0: number; // the height where the lanes are straight in the margin
  yEnd: number;
  xa: number;
  xb: number;
  xm: number;
  fused: boolean; // the lanes join the trunk (they do not under 600: they stay two to the close)
  wide: boolean;
  orb: { x: number; y: number; r: number } | null;
  conv: { xa: number; xb: number; top: number; bottom: number };
  heroRoute: Route | null;
  grid: import('./lanes.ts').Grid;
  scenes: Map<string, SceneLay>;
};

// a scene's stage and the nodes that stand with it (or none, where the scene has no part in the route)
export type SceneLay = {
  id: string;
  world: HTMLElement;
  box: { x: number; y: number; w: number; h: number; r: number; b: number };
  beside: boolean;
  held: boolean; // the stage holds under the bar: its words and stage stand while the page goes on
  stops: Node[]; // the places the work stands in the scene, in the order its steps reach them
};
