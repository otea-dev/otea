// The page's two lanes, each one line from the top of the hero's conversation to where the route ends: down the
// conversation, out under the hero and round into the margin (the bridge), down the margin beside what the page
// says, and, where the route says so, into the trunk. One line each, so there is no seam to see: the same width,
// colour and cap along all of it, and the light is a gradient over the same path.
//
// The bends of the bridge are concentric (a lane inside the other, the same distance all along), and each straight
// run lies on the device's pixel grid at the page's own DPR (the stroke is a whole number of device pixels wide), so
// at 1, 1.5, 2 or 3 the line is as crisp as a hairline can be. Pure: the page's measures come in, two traces go out.
import { Trace } from './trace.ts';

// what a device pixel does to a line: the stroke is `w` device pixels wide, and a run's centre lies on a pixel
// boundary (an even width) or in the middle of a pixel (an odd one)
export type Grid = {
  dpr: number;
  w: number; // the stroke's width in device pixels
  px: number; // one device pixel, in CSS pixels
  ox: number; // the page's own offset (main's corner), so snapping happens in the screen's pixels
  oy: number;
  snapX(v: number): number;
  snapY(v: number): number;
  len(v: number): number; // a length, to whole device pixels
  width: number; // the stroke's width, in CSS pixels
  ink: number; // the width the stroke is painted at: `width` and a hair more (see HAIR)
};

// A stroke of one device pixel or less is a "hairline" to Chrome's software rasteriser (the headless shell, a screen with
// no GPU raster), which draws its straight runs full but its curves a sixth fainter: the bend would look thinner than the
// run at DPR 1 and 1.25. A hair of a hundredth of a device pixel more keeps it out of that path (the run is as crisp:
// the spill is one per cent of the line's ink) and the line is one stroke all along.
const HAIR = 0.02;

export function gridFor(dpr: number, ox = 0, oy = 0): Grid {
  const w = Math.max(1, Math.round(dpr));
  const off = w % 2 ? 0.5 : 0;
  const snap = (o: number) => (v: number) => (Math.round((v + o) * dpr - off) + off) / dpr - o;
  return {
    dpr,
    w,
    px: 1 / dpr,
    ox,
    oy,
    snapX: snap(ox),
    snapY: snap(oy),
    len: (v) => Math.round(v * dpr) / dpr,
    width: w / dpr,
    ink: (w + HAIR) / dpr,
  };
}

export type LaneInput = {
  grid: Grid;
  // the conversation's two lanes: where they run, from where to where
  conv: { xa: number; xb: number; top: number; bottom: number };
  // the height where they leave it (the horizontal runs go below this)
  pass: number;
  // the lanes in the margin
  margin: { xa: number; xb: number };
  // where the route's lanes join the trunk (both begin their bend at `y`), if they do
  fuse?: { y: number; bend: number };
  // stretches where the two lanes stand at other x than the margin's (a picture of an app whose own lanes are there): they
  // bend out over `bend` from y0, run straight to y1 and bend back
  detours?: { y0: number; y1: number; xa: number; xb: number; bend: number }[];
  // where the route ends: the last work still going on (the close of the page goes on from there, scripts/spine/close.ts)
  end: { y: number };
  // a branch of yours: it parts from the trunk with its bend beginning at `y`, runs level to `x` (clear of the text, in the
  // gap above a heading) and turns down it to `end`. Only where the lanes have joined (there is a trunk to part from)
  branch?: { y: number; x: number; end: number };
};

export type Lanes = {
  ag: Trace; // the agents' lane, which goes on as the trunk
  you: Trace; // yours, which joins the trunk where the route says
  br: Trace | null; // yours again, a branch that parts from the trunk (see `LaneInput.branch`)
  xm: number; // the trunk's x
  xa: number;
  xb: number;
  bridgeEnd: number; // the height where the lanes are straight in the margin
  R: number; // the bridge's first radius
};

export function buildLanes(inp: LaneInput): Lanes {
  const g = inp.grid;
  const xa0 = g.snapX(inp.conv.xa);
  const xb0 = g.snapX(inp.conv.xb);
  const xa = g.snapX(inp.margin.xa);
  const xb = g.snapX(inp.margin.xb);
  const xm = g.snapX((xa + xb) / 2);
  // the lanes' distance in the margin (24 on a desktop, 18 and 14 on narrower screens). The conversation's two lanes are
  // 24 apart, so at 24 both bends of the bridge are concentric; on a narrower margin the lanes come together along the
  // first bend (a lane's radius there is R and R + s, from centres 24 - s apart) and the second bend is concentric.
  const s = xb - xa;
  const pass = g.snapY(inp.pass);
  // the first bend's radius: what the room between the conversation's lane and the margin's leaves
  const D = xb0 - xa0;
  const room = Math.min(xa0 - xa - s, xa0 - xa + D - 2 * s);
  const R = Math.max(g.len(6), g.len(Math.min(16, Math.floor((room - 4) / 2))));
  const ha = pass + R;
  const hb = ha + s;
  const yg0 = pass + 2 * R + s;
  const cx1 = xa0 - R; // the first bend's centre, for both lanes (the second lane's radius is R + s)
  const cx2 = xa + R + s; // the second's centre
  const top = inp.conv.top;

  const ag = new Trace(xa0, top)
    .line(xa0, pass)
    .mark('bridge')
    .quarter(cx1, pass, R, 0, 1)
    .mark('run')
    .line(cx2, ha)
    .mark('bend2')
    .quarter(cx2, yg0, R + s, 3, 2)
    .mark('margin');
  const you = new Trace(xb0, top)
    .line(xb0, pass)
    .mark('bridge')
    .quarter(xb0 - (R + s), pass, R + s, 0, 1)
    .mark('run')
    .line(cx2, hb)
    .mark('bend2')
    .quarter(cx2, yg0, R, 3, 2)
    .mark('margin');

  for (const d of inp.detours ?? []) {
    ag.line(xa, d.y0)
      .bend(d.xa, d.y0 + d.bend)
      .line(d.xa, d.y1)
      .bend(xa, d.y1 + d.bend);
    you
      .line(xb, d.y0)
      .bend(d.xb, d.y0 + d.bend)
      .line(d.xb, d.y1)
      .bend(xb, d.y1 + d.bend);
  }
  const fuse = inp.fuse;
  if (fuse) {
    const y1 = fuse.y + fuse.bend;
    ag.line(xa, fuse.y).mark('fuse').bend(xm, y1);
    you.line(xb, fuse.y).mark('fuse').bend(xm, y1);
  }
  // the trunk, which is the agents' lane going on alone
  const e = inp.end;
  const tail = ag.end.x === xm ? xm : xa;
  ag.line(tail, e.y);
  if (!fuse) you.line(xb, e.y);
  // The branch: down the trunk and out of it in the bridge's own bend (a quarter of the first radius, as the hero's lanes
  // leave the conversation), one level run, and the same bend down. One stroke, the lane's own width.
  let br: Trace | null = null;
  const b = inp.branch;
  if (b && fuse) {
    const r = R;
    const y0 = g.snapY(b.y);
    const bx = g.snapX(b.x);
    br = new Trace(xm, y0)
      .mark('start')
      .quarter(xm + r, y0, r, 2, 1)
      .mark('run')
      .line(bx - r, y0 + r)
      .mark('turn')
      .quarter(bx - r, y0 + 2 * r, r, 3, 4)
      .mark('down')
      .line(bx, Math.max(g.snapY(b.end), y0 + 2 * r));
  }
  return { ag, you, br, xm, xa, xb, bridgeEnd: yg0, R };
}
