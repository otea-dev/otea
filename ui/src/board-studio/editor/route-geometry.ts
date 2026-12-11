import { backWaysOf, waysOf } from '../../../../src/core/board/engine.ts';
import {
  type BoardDefinition,
  type Doer,
  guardedBranch,
  type Step,
} from '../../../../src/core/board/model.ts';
import type { Lane } from '../../lanes/geometry.ts';
import type { Look } from '../../lanes/looks.ts';

// Where the editor draws a board: its steps laid flat on the two lanes (agents above, you below),
// fusing into Hecho on the right; and, under 760 px, the same stops as rows on the vertical lanes.
// Pure numbers, so the drawing and its tests agree (mock 60-route.js: geom, seg, pointsOf).

export const RY = { ag: 46, you: 86, mid: 66 } as const;

// A review: a visit to the reviewer's lane (or a mark on the same lane) after the step's stop.
export type ReviewSpot = { x: number; y: number; same: boolean; you: boolean };

export type Stop =
  | { key: 'form'; kind: 'form'; x: number; y: number; rv: null }
  | {
      key: string;
      kind: 'step';
      x: number;
      y: number;
      step: Step;
      index: number;
      rv: ReviewSpot | null;
    }
  | { key: 'done'; kind: 'done'; x: number; y: number; rv: null };

export type Geom = { stops: Stop[]; xd: number; col: number; x0: number; W: number };

export const laneY = (who: Doer | 'you' | 'agent') => (who === 'you' ? RY.you : RY.ag);

export function geom(def: BoardDefinition, W: number, { x0 = 64, pad = 34 } = {}): Geom {
  const n = def.steps.length;
  const xd = W - pad;
  const col = (xd - x0) / (n + 1);
  const stops: Stop[] = [{ key: 'form', kind: 'form', x: x0, y: RY.mid, rv: null }];
  def.steps.forEach((step, index) => {
    const x = Math.round(x0 + col * (index + 1));
    const y = laneY(step.doer);
    let rv: ReviewSpot | null = null;
    if (step.reviewer !== 'none') {
      const ry = laneY(step.reviewer === 'you' ? 'you' : 'agent');
      rv = { x: Math.round(x + col * 0.42), y: ry, same: ry === y, you: step.reviewer === 'you' };
    }
    stops.push({ key: step.id, kind: 'step', x, y, step, index, rv });
  });
  stops.push({ key: 'done', kind: 'done', x: xd, y: RY.mid, rv: null });
  return { stops, xd, col, x0, W };
}

type Pt = readonly [number, number];

// A run from one point to the next: straight on a lane, an S-bend across lanes.
export function seg(prev: Pt, p: Pt): string {
  if (Math.abs(prev[1] - p[1]) < 0.5) return `H${p[0]}`;
  const dx = p[0] - prev[0];
  const m = (prev[0] + p[0]) / 2;
  const w = Math.min(30, dx / 2 - 2);
  return `H${m - w}C${m - w / 4} ${prev[1]} ${m + w / 4} ${p[1]} ${m + w} ${p[1]}H${p[0]}`;
}

export function pathOf(pts: readonly Pt[]): string {
  const [first, ...rest] = pts;
  if (!first) return '';
  let d = `M${first[0]} ${first[1]}`;
  let prev = first;
  for (const p of rest) {
    d += seg(prev, p);
    prev = p;
  }
  return d;
}

// Every point an item passes: each stop, and the visit to the other lane when it is reviewed there.
export function pointsOf(g: Geom): Pt[] {
  const pts: Pt[] = [];
  for (const st of g.stops) {
    pts.push([st.x, st.y]);
    if (st.rv && !st.rv.same) pts.push([st.rv.x, st.rv.y]);
  }
  return pts;
}

// The lanes themselves: each runs to the right and bends into the trunk at Hecho.
export function lanePaths(g: Geom): { ag: string; you: string; trunk: string } {
  const { xd } = g;
  const lane = (y: number) =>
    `M24 ${y}H${xd - 68}C${xd - 38} ${y} ${xd - 30} ${RY.mid} ${xd} ${RY.mid}`;
  return { ag: lane(RY.ag), you: lane(RY.you), trunk: `M${xd} ${RY.mid}H${g.W}` };
}

// The head of an arc: two short arms back from the tip, along the way the arc was going when it
// arrived (from its last control point to its end), so a head always points where the arc lands.
export function headOf(tip: Pt, control: Pt, len = 8, spread = 0.5): string {
  const a = Math.atan2(tip[1] - control[1], tip[0] - control[0]);
  const arm = (s: number) => {
    const r = (v: number) => Math.round(v * 100) / 100;
    return `${r(tip[0] - len * Math.cos(a + s))} ${r(tip[1] - len * Math.sin(a + s))}`;
  };
  return `M${arm(spread)}L${tip[0]} ${tip[1]}L${arm(-spread)}`;
}

// Where an arc starts: a small dot, so the start reads as a start and the head as the only end.
export const START_R = 1.5;

// Every dashed arc has the same ends: it leaves its start on a short straight run (`LEAVE`) and
// enters its target on one (`ENTER`), both straight up (or down, under your lane), the head sitting on
// that run; the curve between turns at `rise` beyond both runs, so a low arc has the same room to
// turn as a high one and never arrives at a shallow angle. `gap` keeps the tip off the node.
const LEAVE = 9;
const ENTER = 10;
const GAP = 8;
const TURN = 9;
const MIN_RISE = 24;
// Two arcs landing on one node land this far apart, so their heads do not meet.
export const LAND_STEP = 12;

type Ends = { d: string; head: string; start: { x: number; y: number }; top: number };

export function arcBetween(
  from: { x: number; y: number },
  to: { x: number; y: number },
  dir: 1 | -1,
  rise = 0,
  landDx = 0,
): Ends {
  const sy = from.y + dir * 7;
  const s1 = sy + dir * LEAVE;
  const ex = to.x + landDx;
  const ey = to.y + dir * GAP;
  const e1 = ey + dir * ENTER;
  // A longer arc rises higher than a shorter one it passes over, so they nest and do not lie on one line.
  const nest = Math.round(Math.min(4, Math.abs(ex - from.x) / 160));
  const turn = (dir < 0 ? Math.min(s1, e1) : Math.max(s1, e1)) + dir * (TURN + rise + nest);
  // A low arc rises at least this far past its lane, so it has room to turn into its run.
  const top =
    dir < 0 ? Math.min(turn, RY.ag - MIN_RISE - nest) : Math.max(turn, RY.you + MIN_RISE + nest);
  return {
    d: `M${from.x} ${sy}L${from.x} ${s1}C${from.x} ${top} ${ex} ${top} ${ex} ${e1}L${ex} ${ey}`,
    head: headOf([ex, ey], [ex, e1]),
    start: { x: from.x, y: sy },
    top,
  };
}

// Where an arc lands across its node: every arc that lands on one node (the skip, the ways back,
// the other ways) takes its own place, centred on the node when it is the only one.
function landing(
  def: BoardDefinition,
  g: Geom,
): (kind: string, from: string, to: string) => number {
  const order: [string, string, string][] = [];
  const [first, second] = def.steps;
  const c = g.stops[2];
  if (first?.skipWhenReady && second && c) order.push(['skip', 'form', c.key]);
  for (const st of g.stops) {
    if (st.kind !== 'step') continue;
    for (const to of backWaysOf(def, st.key)) order.push(['back', st.key, to]);
    for (const to of waysOf(def, st.key).slice(1)) order.push(['way', st.key, to]);
  }
  return (kind, from, to) => {
    const same = order.filter((o) => o[2] === to);
    const i = same.findIndex((o) => o[0] === kind && o[1] === from);
    return (i - (same.length - 1) / 2) * LAND_STEP;
  };
}

// The other ways out of each step: dashed arcs over the agents' lane, from the step (or its review
// on the other lane) to the stop it lands on, each with a small "o".
export type Arc = {
  from: string;
  to: string;
  d: string;
  head: string;
  start: { x: number; y: number };
  label: { x: number; y: number };
};

export function wayArcs(def: BoardDefinition, g: Geom): Arc[] {
  const out: Arc[] = [];
  const land = landing(def, g);
  for (const st of g.stops) {
    if (st.kind !== 'step') continue;
    const from = st.rv && !st.rv.same ? st.rv : st;
    waysOf(def, st.key)
      .slice(1)
      .forEach((target, k) => {
        const to = g.stops.find((s) => s.key === target);
        if (!to) return;
        const e = arcBetween(from, to, -1, k * 7, land('way', st.key, target));
        out.push({
          from: st.key,
          to: target,
          d: e.d,
          head: e.head,
          start: e.start,
          label: { x: (from.x + to.x) / 2, y: e.top + 4 },
        });
      });
  }
  return out;
}

// The selected step's send-back: a dashed loop under your lane from its review back to the step it
// lands on. Only for a review by you.
export function backLoop(
  g: Geom,
  stepId: string,
): { d: string; label: { x: number; y: number; right: number } } | null {
  const st = g.stops.find((s) => s.key === stepId);
  if (st?.kind !== 'step' || !st.rv?.you) return null;
  const back = st.step.back === 'same' ? st : (g.stops.find((s) => s.key === st.step.back) ?? st);
  const fx = st.rv.x;
  const bx = back.x;
  const yb = RY.you + 26;
  const mid = bx + (fx - bx) * 0.5;
  const land = back.y + (back.y === RY.you ? 0 : 6);
  return {
    d: `M${fx} ${RY.you}C${fx} ${yb} ${mid + 10} ${yb} ${mid} ${yb}S${bx} ${yb} ${bx} ${land}`,
    label: { x: (fx + bx) / 2, y: yb + 15, right: Math.max(fx, bx) },
  };
}

// Where a `+` sits between two stops: on the middle line, halfway from the stop (or its review on
// the other lane) to the next. `at` is the index a new step takes.
export function plusSpots(g: Geom): { at: number; x: number; y: number }[] {
  return g.stops.slice(0, -1).map((st, i) => {
    const next = g.stops[i + 1] as Stop;
    const fromX = st.rv && !st.rv.same ? st.rv.x : st.x;
    return { at: i, x: (fromX + next.x) / 2, y: RY.mid };
  });
}

// Where a stop's label sits: centred on it, but the first starts at it and the last ends at it.
export function labelSpot(g: Geom, i: number): { x: number; pos: 'first' | 'last' | 'mid' } {
  const st = g.stops[i] as Stop;
  if (i === 0) return { x: st.x - 14, pos: 'first' };
  if (i === g.stops.length - 1) return { x: st.x + 6, pos: 'last' };
  return { x: st.x, pos: 'mid' };
}

// The vertical route: one row per stop, on the lane of whoever does it, Hecho on the trunk.
export type VRow = { key: string; lane: Lane; look: Look };

export function vrouteRows(def: BoardDefinition): VRow[] {
  return [
    { key: 'form', lane: 'ag', look: 'waiting' },
    ...def.steps.map(
      (s): VRow =>
        s.doer === 'you'
          ? { key: s.id, lane: 'you', look: 'yours' }
          : { key: s.id, lane: 'ag', look: 'queued' },
    ),
    { key: 'done', lane: 'none', look: 'done' },
  ];
}

// ---- the marks of ways back, the skip on creation, waits and the protected branch ----

// A way back ("o regresarlo a…"): a dashed loop on the doer's lane, from the step back to the
// earlier one, with a small arrowhead where it lands. Below your lane, above the agents'. `you`:
// on your lane; the doer's word ("si lo devuelves" / "si lo regresa") follows the step's doer.
export type BackArc = {
  from: string;
  to: string;
  you: boolean;
  doerYou: boolean;
  d: string;
  head: string;
  start: { x: number; y: number };
  label: { x: number; y: number };
};

export function backArcs(def: BoardDefinition, g: Geom): BackArc[] {
  const out: BackArc[] = [];
  const land = landing(def, g);
  for (const st of g.stops) {
    if (st.kind !== 'step') continue;
    backWaysOf(def, st.key).forEach((target, k) => {
      const t = g.stops.find((s) => s.key === target);
      if (!t) return;
      const you = st.y === RY.you;
      const e = arcBetween(
        { x: st.x - 3, y: st.y },
        t,
        you ? 1 : -1,
        k * 8,
        land('back', st.key, target),
      );
      out.push({
        from: st.key,
        to: target,
        you,
        doerYou: st.step.doer === 'you',
        d: e.d,
        head: e.head,
        start: e.start,
        label: { x: (st.x + t.x) / 2, y: you ? e.top + 13 : e.top - 4 },
      });
    });
  }
  return out;
}

// The skip on creation: a short dashed bypass above the agents' lane, from the start dot past the
// first step to the second, with an arrowhead, clear of every way back.
export function skipBypass(
  def: BoardDefinition,
  g: Geom,
): {
  d: string;
  head: string;
  start: { x: number; y: number };
  label: { x: number; y: number };
} | null {
  const [first, second] = def.steps;
  const [a, b, c] = g.stops;
  if (!first?.skipWhenReady || !second || !a || !b || !c) return null;
  const e = arcBetween(
    { x: a.x + 4, y: a.y + 1 },
    c,
    -1,
    0,
    landing(def, g)('skip', 'form', c.key),
  );
  return { d: e.d, head: e.head, start: e.start, label: { x: b.x, y: e.top - 5 } };
}

// A step that waits for something: a small hourglass under its node (over it on your lane).
export function waitMarks(g: Geom): { key: string; x: number; y: number }[] {
  return g.stops.flatMap((st) =>
    st.kind === 'step' && st.step.waits.length
      ? [{ key: st.key, x: st.x, y: st.y === RY.you ? st.y - 20 : st.y + 20 }]
      : [],
  );
}

// A protected branch: a branch glyph by each step it is pushed in, and by Hecho (merged there).
export function branchMarks(
  def: BoardDefinition,
  g: Geom,
): { key: string; x: number; y: number }[] {
  const branch = guardedBranch(def);
  if (!branch) return [];
  const out = g.stops.flatMap((st) =>
    st.kind === 'step' && branch.guard.push.includes(st.key)
      ? [{ key: st.key, x: st.x + 13, y: st.y === RY.you ? st.y - 13 : st.y + 14 }]
      : [],
  );
  out.push({ key: 'done', x: g.xd + 12, y: RY.mid - 13 });
  return out;
}
