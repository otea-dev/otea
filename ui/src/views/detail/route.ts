import { mainPath, pathStep } from '../../derive/path.ts';
import { type Lane, laneOf } from '../../lanes/geometry.ts';
import type { TypeView } from '../../types.ts';

// The route: the item's main path as the two lanes laid flat (SPEC §10.3, mock:2613-2667). Pure
// geometry; Route.tsx draws it.

// The lanes' heights in the route's 104 px: the agents' above, yours below, the trunk between.
export const RY: Record<Lane, number> = { ag: 32.5, you: 64.5, none: 48.5 };

export type RouteStep = { name: string; lane: Lane };

export type Pt = [number, number];

export type RouteGeom = {
  steps: RouteStep[];
  n: number;
  ci: number;
  xs: number[];
  pts: Pt[];
  node: Pt;
  xh: number;
  W: number;
};

// The type's main path, each step on the lane of whose turn it is.
export function routeSteps(type: TypeView): RouteStep[] {
  const turn = new Map(type.states.map((s) => [s.name, s.turn]));
  return mainPath(type).map((name) => ({ name, lane: laneOf(turn.get(name) ?? 'agent') }));
}

// The step the item's state sits at (an off-path state at the step it belongs to).
export function routeIndex(type: TypeView, state: string, visited: readonly string[]): number {
  return pathStep(type, state, visited);
}

export function routeGeom(steps: RouteStep[], ci: number, nodeLane: Lane, W: number): RouteGeom {
  const n = steps.length;
  const x0 = 44;
  const x1 = W - 31;
  const xs = steps.map((_, i) => (n > 1 ? Math.round(x0 + (i * (x1 - x0)) / (n - 1)) : x0));
  const at = Math.max(0, Math.min(ci, n - 1));
  const pts: Pt[] = [];
  for (let i = 0; i <= at; i++) {
    const lane = i === at ? nodeLane : (steps[i]?.lane ?? 'ag');
    pts.push([xs[i] ?? x0, RY[lane]]);
  }
  return {
    steps,
    n,
    ci: at,
    xs,
    pts,
    node: pts[pts.length - 1] ?? [x0, RY.ag],
    xh: xs[n - 1] ?? x0,
    W,
  };
}

// One stretch of a line from prev to p: flat, a 30 px S-curve between lanes halfway, or the fuse into
// the trunk at the last step.
export function seg(prev: Pt, p: Pt, last: boolean): string {
  if (prev[1] === p[1]) return `H${p[0]}`;
  if (last && p[1] === RY.none)
    return `H${p[0] - 68}C${p[0] - 38} ${prev[1]} ${p[0] - 30} ${p[1]} ${p[0]} ${p[1]}`;
  const m = (prev[0] + p[0]) / 2;
  return `H${m - 30}C${m - 5} ${prev[1]} ${m + 5} ${p[1]} ${m + 30} ${p[1]}H${p[0]}`;
}

export function walkedD(g: RouteGeom): string {
  const [first = [44, RY.ag] as Pt] = g.pts;
  let d = `M${first[0]} ${first[1]}`;
  for (let i = 1; i < g.pts.length; i++)
    d += seg(g.pts[i - 1] as Pt, g.pts[i] as Pt, i === g.n - 1);
  return d;
}

// The future, dashed, from the node to the end; none once the item stands at the end.
export function futureD(g: RouteGeom): string | null {
  if (g.ci >= g.n - 1) return null;
  let d = `M${g.node[0]} ${g.node[1]}`;
  let prev = g.node;
  for (let i = g.ci + 1; i < g.n; i++) {
    const p: Pt = [g.xs[i] ?? 0, RY[g.steps[i]?.lane ?? 'ag']];
    d += seg(prev, p, i === g.n - 1);
    prev = p;
  }
  return d;
}

// A lane laid flat from its name to the trunk.
export const laneD = (xh: number, y: number): string =>
  `M24 ${y}H${xh - 68}C${xh - 38} ${y} ${xh - 30} ${RY.none} ${xh} ${RY.none}`;

export const trunkD = (xh: number, W: number): string => `M${xh} ${RY.none}H${W}`;

// How wide a name under a dip is drawn, at the route's 12.5 px italic serif (sheet.css .dips text):
// the width the names are kept apart by.
export const labelWidth = (label: string): number => label.length * 6.2;

// A round you sent back, at the step it was sent back from.
export type DipSpec = { at: number; label: string };
export type Dip = {
  x: number;
  d: string;
  label?: string;
  // Where the label is written.
  text?: { x: number; anchor: 'start' | 'middle' | 'end' };
};

// Where a step's n loops stand in the room the lane has beside it: the first 50 px off, the next 40
// apart and 28 wide; with more than fit, they close up and narrow, so none leaves the lane.
function loopRoom(n: number, room: number): { first: number; gap: number; half: number } {
  if (50 + (n - 1) * 40 + 14 <= room) return { first: 50, gap: 40, half: 14 };
  const first = Math.max(20, Math.min(50, room - (n - 1) * 32 - 14));
  if (n === 1) return { first, gap: 40, half: Math.min(14, room - first) };
  const half = Math.min(14, (room - first - 3 * (n - 1)) / (2 * n - 1));
  return { first, gap: (room - half - first) / (n - 1), half };
}

// Each round you sent back dips under your lane before its step; a second at the same step sits 40
// px further back (closer where there is no room), and only the first carries the label.
export function dipsOf(g: RouteGeom, dips: readonly DipSpec[]): Dip[] {
  // A step's dips carry one label, in the first one's place: the latest send-back's. In round 3,
  // «ronda 1 · devuelta hoy» stayed under the strip as if it were the news (P5-R2-7).
  const latest = new Map<number, string>();
  // How late each step's latest send-back came, to say which name keeps its place when two touch.
  const lateness = new Map<number, number>();
  const total = new Map<number, number>();
  dips.forEach((dp, i) => {
    latest.set(dp.at, dp.label);
    lateness.set(dp.at, i);
    total.set(dp.at, (total.get(dp.at) ?? 0) + 1);
  });
  const count = new Map<number, number>();
  const out: Dip[] = [];
  const late: number[] = [];
  for (const dp of dips) {
    if (dp.at < 0 || dp.at >= g.n) continue;
    const k = (count.get(dp.at) ?? 0) + 1;
    count.set(dp.at, k);
    // Before its step; the first step has no room before it, so after.
    const step = g.xs[dp.at] ?? 0;
    const { first, gap, half } = loopRoom(
      total.get(dp.at) ?? k,
      dp.at === 0 ? g.W - 31 - step : step - 26,
    );
    const off = first + (k - 1) * gap;
    const x = step + (dp.at === 0 ? off : -off);
    const y = RY.you;
    out.push({
      x,
      d: `M${x - half} ${y}C${x - half} 84 ${x + half} 84 ${x + half} ${y}`,
      ...(k === 1 ? { label: latest.get(dp.at) ?? dp.label } : {}),
    });
    late.push(lateness.get(dp.at) ?? 0);
  }
  return nameApart(out, late, g.W);
}

// Two names that would touch are not both drawn (on a phone, three steps are 126 px apart and a
// name is 130 wide): the newest round keeps its words, an older one is shortened to its first part
// («ronda 1»), and when even that would touch, it goes: its dip stays (D-5cb337).
function nameApart(dips: Dip[], late: readonly number[], W: number): Dip[] {
  const kept: Array<[number, number]> = [];
  // Centred under its dip; where that would pass an edge of the route, it starts or ends there.
  const stand = (x: number, label: string) => {
    const wide = labelWidth(label);
    // 2 px in at the left: the italic's first letter leans past its start.
    if (x - wide / 2 < 2) return { text: { x: 2, anchor: 'start' as const }, a: 2, b: 2 + wide };
    if (x + wide / 2 > W) return { text: { x: W, anchor: 'end' as const }, a: W - wide, b: W };
    return { text: { x, anchor: 'middle' as const }, a: x - wide / 2, b: x + wide / 2 };
  };
  const byLateness = dips.map((_, i) => i).sort((p, q) => (late[q] ?? 0) - (late[p] ?? 0));
  const named = new Map<number, Pick<Dip, 'label' | 'text'>>();
  for (const i of byLateness) {
    const dip = dips[i];
    if (!dip?.label) continue;
    const short = dip.label.split(' · ')[0] ?? dip.label;
    for (const label of [dip.label, short]) {
      const { text, a, b } = stand(dip.x, label);
      if (!kept.every(([from, to]) => a >= to + 4 || b <= from - 4)) continue;
      kept.push([a, b]);
      named.set(i, { label, text });
      break;
    }
  }
  return dips.map(({ label: _label, ...dip }, i) => ({ ...dip, ...named.get(i) }));
}

// A step's review is a stop of its own with no name: with the item standing there, its step's name
// moves to it, so the step the item is on is always said (the phone, where the step's own name gives
// way first).
export function nameCurrent(
  steps: readonly RouteStep[],
  words: readonly string[],
  ci: number,
): string[] {
  const out = [...words];
  if (ci > 0 && out[ci] === '' && steps[ci]?.name === `${steps[ci - 1]?.name}:review`) {
    out[ci] = out[ci - 1] ?? '';
    out[ci - 1] = '';
  }
  return out;
}

// Which step names show over the route: where two would touch, one gives way. The current step
// keeps its name, then the first and the last, then the rest in order. charW is a capital's width.
export function labelsShown(
  xs: readonly number[],
  words: readonly string[],
  ci: number,
  charW: number,
): boolean[] {
  const n = xs.length;
  const last = n - 1;
  const span = (i: number): [number, number] => {
    const w = (words[i] ?? '').length * charW;
    const x = xs[i] ?? 0;
    if (i === 0) return [24, 24 + w];
    if (i === last) return [x - w, x];
    return [x - w / 2, x + w / 2];
  };
  const order = [ci, 0, last, ...xs.map((_, i) => i)].filter(
    (i, k, all) => i >= 0 && i < n && all.indexOf(i) === k,
  );
  const kept: Array<[number, number]> = [];
  const shown = xs.map(() => false);
  for (const i of order) {
    const [a, b] = span(i);
    if (kept.every(([c, d]) => a >= d + 4 || b <= c - 4)) {
      kept.push([a, b]);
      shown[i] = true;
    }
  }
  return shown;
}
