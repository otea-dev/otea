// What the pieces of the route share: the words for who holds the work, the kinds of node, the page's elements and
// the one state they all read. Nothing here draws.
import type { Look } from '../../../../ui/src/lanes/looks.ts';
import type { Lanes } from './lanes.ts';
import type { Pt } from './trace.ts';

export type { Pt };
export type Holder = 'you' | 'assistant' | 'agents' | 'closed';
export type LookK = Look | 'assistant';
export type Where = { x: number; y: number; w: number; h: number };

// A node of the route: a mark on one of the lanes (or on the trunk or the loop) beside the text it stands for.
export type Node = {
  id: string;
  holder: Holder;
  look: LookK;
  x: number;
  y: number;
  branch?: boolean; // it stands on the loop that leaves the trunk (the page's right half), not in the margin
  zone?: HoldZone; // it stands in a block that holds: it is drawn in the block's own layer and travels with it
  // a demo's node has a face for each way the demo's work can look (scene-looks.ts): `scene` says whose, `face` which
  scene?: string;
  face?: number;
  reached?: boolean; // the pen has been here: the node is in, and stays
  el?: SVGGElement;
};

// A block that holds (styles/hold.css) and has a part of the route in it (the demos' nodes, the install's, the lanes' join into
// the trunk and the loop of «when not»). Its sticky inner carries a small layer of its own (layer.ts, `.hold-lanes`) that draws that part, in the page's
// coordinates as it stands in the flow, so it moves with the text the browser holds: no script sits between them. The lanes
// above and below it are straight, and look the same at any offset.
export type HoldZone = {
  el: HTMLElement; // the sticky inner
  x: number; // where the inner stands in the flow (main's coordinates)
  y: number;
  shift: number; // how far it is from there at the layout (it may be stuck)
  extra: number; // how far it can travel
  cut?: { y0: number; y1: number }; // the stretch of the lanes it draws itself (the trunk's join)
  branch?: boolean; // the loop of the trunk is drawn in it
  svg?: SVGSVGElement;
  lines?: SVGGElement; // where the part of the lanes it draws goes (clipped to the join's stretch)
  loop?: SVGGElement; // where the loop goes
  g?: SVGGElement; // where its nodes go
};

export const NS = 'http://www.w3.org/2000/svg';

// The colour of each holder: you, the assistant, the agents (ink in dark, a quiet grey in light: blue is only the person), the
// closed.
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

// the page's own elements
export const main = document.querySelector<HTMLElement>('main');
export const spineEl = document.querySelector<HTMLElement>('[data-spine-root]');
export const fxLayer = document.querySelector<HTMLElement>('[data-spine-top]');
// the layer's two drawings: the lines alone (the pen repaints them), and what stands on them (nodes)
export const linesSvg = spineEl?.querySelector<SVGSVGElement>('svg.spine-lines') ?? null;
export const svg = spineEl?.querySelector<SVGSVGElement>('svg.spine-things') ?? null;
export const introEl = document.getElementById('stage');

// The route as it is laid out now (route.ts builds it, the others read it).
export type Layout = {
  lanes: Lanes;
  holds: HoldZone[]; // the held blocks that draw a part of the route themselves
  nodes: Node[]; // every node of the route, the loop's too, in the order of the page
  scenes: Map<string, Node[]>; // a demo's node, in each of its faces
  mainH: number; // the height the lanes' layer can span (the page, down to the foot)
  mainW: number;
  yg0: number; // the height where the lanes are straight in the margin
  yEnd: number; // where the route ends: the last work that waits for you
  xa: number;
  xb: number;
  xm: number;
  fused: boolean; // the lanes join the trunk (they do not under 600: they stay two to the close)
  wide: boolean;
  conv: { xa: number; xb: number; top: number; bottom: number };
  col: { l: number; r: number }; // the edges of the page's content (where the words stand): the lanes keep their distance to the left one
  grid: import('./lanes.ts').Grid;
};
