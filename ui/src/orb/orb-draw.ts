import type { Blend } from './orb-state.ts';

// Otea's mark, alive: a ring turning in real 3D (strands drawn back to front with depth), an orb that
// passes in front of and behind them, star dust with depth and bokeh, and every ~14 s the strands
// gather into one thin ring, the orb sets into its cut top-right and a sweep of light crosses it:
// Otea's logo. A faithful port of the owner's approved reference (asistente-vivo.html, `draw`): the
// shapes, the numbers and the order are the reference's; only the colours come from the theme tokens
// and the sizes are named.

export type Rgb = [number, number, number];

// The colours a mark is drawn with, from the theme's tokens: v (the assistant's violet), b (the
// blue of the person, the orb's when a message waits and in the logo), core (the light), grey (what
// is left when the assistant is away).
export type Palette = { v: Rgb; b: Rgb; core: Rgb; grey: Rgb; light: boolean };

// A mark on a canvas: its size in CSS pixels, whether it is small (fewer layers, a fixed base
// thickness, a bigger orb) and the dust it keeps between frames.
export type Mark = {
  ctx: CanvasRenderingContext2D;
  size: number;
  small: boolean;
  // No light of its own, only the ring and the orb: in the floating button, whose edge is the light.
  bare?: boolean;
  dust?: Dust[];
  // The ring's accumulated turn and the clock it was last advanced at (see `ringSpin`).
  spin?: number;
  spinAt?: number;
};

type Dust = { r: number; a: number; h: number; tw: number; sz: number; c: number };
type Point3 = [number, number, number, number];

const TAU = Math.PI * 2;

const rgba = (c: readonly number[], a: number) =>
  `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`;
const mix = (a: readonly number[], b: readonly number[], t: number): Rgb => [
  Math.round((a[0] ?? 0) + ((b[0] ?? 0) - (a[0] ?? 0)) * t),
  Math.round((a[1] ?? 0) + ((b[1] ?? 0) - (a[1] ?? 0)) * t),
  Math.round((a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * t),
];
const smoother = (x: number) => {
  const v = Math.max(0, Math.min(1, x));
  return v * v * v * (v * (v * 6 - 15) + 10);
};

// ~14.2 s: free 8 s, gather 2.4 s, hold 1.6 s, release 2.2 s.
export function logoFactor(real: number): number {
  const ph = real % 14.2;
  if (ph < 8) return 0;
  if (ph < 10.4) return smoother((ph - 8) / 2.4);
  if (ph < 12) return 1;
  return 1 - smoother((ph - 12) / 2.2);
}

// The light that crosses the ring once it forms (-1 while there is none).
export function sweepOf(real: number): number {
  const ph = real % 14.2;
  return ph > 9.9 && ph < 11.9 ? (ph - 9.9) / 2 : -1;
}

// Rotates a point about x, then y, then z.
export function rot(
  p: readonly [number, number, number],
  ax: number,
  ay: number,
  az: number,
): [number, number, number] {
  let [x, y, z] = p;
  let c = Math.cos(ax);
  let s = Math.sin(ax);
  [y, z] = [y * c - z * s, y * s + z * c];
  c = Math.cos(ay);
  s = Math.sin(ay);
  [x, z] = [x * c + z * s, -x * s + z * c];
  c = Math.cos(az);
  s = Math.sin(az);
  [x, y] = [x * c - y * s, x * s + y * c];
  return [x, y, z];
}

// The size a mark counts as small below: fewer layers, a fixed base thickness, a bigger orb. Under
// 30 px there is one strand.
export const SMALL_BELOW = 60;
export const ONE_STRAND_BELOW = 30;

// The still frame of a state (reduced motion): the time and the clock the reference's `still` draws at.
export const STILL = { t: 4.2, real: 10.9 } as const;

// The ring's turn about its axis, per mark: one turn is 23 s of the loop's clock, accumulated frame
// by frame at the rate the logo leaves free (1 - LG), so it slows to a stop as the logo forms and
// never swings the clock's whole history into a gather. A gap between frames (a hidden tab) counts
// as one frame, the loop's own clamp.
export function ringSpin(mark: Mark, t: number, LG: number): number {
  const dt = mark.spinAt === undefined ? 0 : Math.min(0.05, Math.max(0, t - mark.spinAt));
  mark.spin = (mark.spin ?? 0) + (dt * TAU * (1 - LG)) / 23;
  mark.spinAt = t;
  return mark.spin;
}

export function drawMark(mark: Mark, t: number, real: number, cur: Blend, P: Palette): void {
  const { ctx, size: s, small } = mark;
  const life = cur.life;
  const V = mix(P.grey, P.v, life);
  const B = mix(P.grey, P.b, life);
  const light = P.light;
  const LG = life < 0.05 ? 1 : Math.max(logoFactor(real), 1 - life);
  const SW = life < 0.05 ? -1 : sweepOf(real);
  const add: GlobalCompositeOperation = light ? 'source-over' : 'lighter';
  ctx.clearRect(0, 0, s, s);
  ctx.save();
  ctx.translate(s / 2, s / 2);
  const R = s * 0.27;
  const F = R * 6; // the perspective's focal length
  const proj = ([x, y, z]: readonly [number, number, number]): Point3 => {
    const k = F / (F - z);
    return [x * k, y * k, z, k];
  };
  const br = 0.5 + 0.5 * Math.sin((t * TAU) / 6.3);

  // 1 aura: two soft layers, the outer one slower
  ctx.globalCompositeOperation = add;
  const aura = mark.bare
    ? []
    : ([
        [2.2, 0.16, 6.3],
        [1.3, 0.2, 4.1],
      ] as const);
  for (const [rk, a, per] of aura) {
    const b2 = 0.5 + 0.5 * Math.sin((t * TAU) / per);
    // it ends inside the canvas: past the edge it would be cut in a straight line, a faint square
    const reach = Math.min(R * rk * (1 + 0.06 * b2), s / 2);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, reach);
    g.addColorStop(0, rgba(V, (a + 0.08 * b2) * cur.glow));
    g.addColorStop(0.55, rgba(mix(V, B, 0.5), a * 0.45 * cur.glow));
    g.addColorStop(1, rgba(B, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, reach, 0, TAU);
    ctx.fill();
  }

  // 2 star dust in depth: a slow galaxy tilted toward you; the near ones bigger and soft (bokeh)
  const dustItems: [Dust, Point3][] = [];
  if (!small) {
    mark.dust ??= Array.from({ length: 90 }, (_, i) => ({
      r: 0.2 + ((i * 0.6180339) % 1) ** 0.75 * 1.7,
      a: i * 2.39996,
      h: (((i * 37) % 17) / 17 - 0.5) * 0.35,
      tw: 1.9 + ((i * 7) % 13) / 3,
      sz: 0.45 + ((i * 3) % 7) / 8,
      c: i % 4,
    }));
    for (const d of mark.dust) {
      const ang = d.a + (t * 0.42) / Math.sqrt(d.r);
      const p = rot(
        [Math.cos(ang) * d.r * R, d.h * R, Math.sin(ang) * d.r * R],
        -1.05,
        0,
        -0.35 + 0.1 * Math.sin(t * 0.05),
      );
      dustItems.push([d, proj(p)]);
    }
  }
  const drawDust = (front: boolean) => {
    for (const [d, [x, y, z, k]] of dustItems) {
      if (z > 0 !== front) continue;
      const tw = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin((real * TAU) / d.tw + d.a)) ** 2.5;
      const al = tw * cur.orbit * (1 - 0.55 * LG) * (z > 0 ? 1 : 0.55);
      const col = d.c === 0 ? P.core : d.c === 1 ? V : d.c === 2 ? B : mix(V, B, 0.5);
      const rr = Math.max(0.45, s * 0.004 * d.sz * k * k);
      if (k > 1.12 && !light) {
        // bokeh: a soft disc for the nearest few
        const g = ctx.createRadialGradient(x, y, 0, x, y, rr * 4);
        g.addColorStop(0, rgba(col, al * 0.35));
        g.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, rr * 4, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = rgba(col, al * (light ? 0.75 : 0.95));
      ctx.beginPath();
      ctx.arc(x, y, rr, 0, TAU);
      ctx.fill();
    }
  };

  // 3 the strands: one ring turning in 3D, each strand a touch out of phase (the coil, it goes and
  // comes back)
  const n = s < ONE_STRAND_BELOW ? 1 : small ? 2 : 5;
  const twist = (1 - LG) * (0.6 + 0.4 * cur.ring);
  const segN = small ? 48 : 120;
  type Strand = { i: number; pts: Point3[]; at: (f: number) => Point3; az: number };
  const strands: Strand[] = [];
  const spin = ringSpin(mark, t, LG);
  for (let i = 0; i < n; i++) {
    const ph = i * 0.5;
    const ax =
      twist * (1.05 * Math.sin((t * TAU) / 6.1 + ph) + 0.25 * Math.sin((t * TAU) / 9.7 + ph * 1.7));
    const ay = twist * (0.7 * Math.sin((t * TAU) / 8.3 + ph * 1.3));
    const az = spin + i * 0.06 * twist;
    const at = (f: number) => proj(rot([Math.cos(f) * R, Math.sin(f) * R, 0], ax, ay, az));
    const pts: Point3[] = [];
    for (let j = 0; j <= segN; j++) pts.push(at((j / segN) * TAU));
    strands.push({ i, pts, at, az });
  }

  // 4 the orb: wanders inside, climbs to the ring and rides it; sets into the logo's cut top-right
  const wanderR = R * (0.2 + 0.45 * (0.5 + 0.5 * Math.sin((t * TAU) / 11.3)));
  const wa = (t * TAU) / 7.7 + 0.6 * Math.sin((t * TAU) / 5.1);
  let o: [number, number, number] = [
    Math.cos(wa) * wanderR,
    Math.sin(wa) * wanderR,
    R * 0.25 * Math.sin((t * TAU) / 6.7),
  ];
  const ride = smoother(0.5 + 0.5 * Math.sin((t * TAU) / 9.1));
  const raA = (t * TAU) / 4.3;
  const first = strands[0];
  const rs = first?.pts[Math.round(((((raA % TAU) + TAU) % TAU) / TAU) * segN)];
  const towards = (target: readonly number[], k: number) => {
    o = [
      o[0] + ((target[0] ?? 0) - o[0]) * k,
      o[1] + ((target[1] ?? 0) - o[1]) * k,
      o[2] + ((target[2] ?? 0) - o[2]) * k,
    ];
  };
  if (rs) towards([rs[0], rs[1], rs[2]], ride * 0.92);
  if (cur.act > 0.01) {
    const q = first?.pts[Math.round(((((((t * TAU) / 1.6) % TAU) + TAU) % TAU) / TAU) * segN)];
    if (q) towards([q[0], q[1], q[2]], cur.act);
  }
  const la = -Math.PI / 4;
  towards([Math.cos(la) * R, Math.sin(la) * R, 0], LG);
  const [ox, oy, oz, ok] = proj(o);

  const drawStrands = (front: boolean) => {
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    const step = TAU / segN;
    const K = small ? 6 : 4;
    const gapHalf = LG * 0.37; // the logo's cut, as an angle on the ring, centred where the orb sets
    for (const { i, at, az } of strands) {
      const f0 = i / Math.max(1, n - 1);
      const base = mix(mix(V, P.core, light || small ? 0 : 0.1), B, f0 * 0.55);
      // the angles to draw: the whole ring, minus the gap, with its two ends exactly on the gap's edges
      const angs: number[] = [];
      if (gapHalf > 0.004) {
        const g = (((la - az) % TAU) + TAU) % TAU;
        const start = g + gapHalf;
        const len = TAU - 2 * gapHalf;
        const m2 = Math.max(2, Math.ceil(len / step));
        for (let q = 0; q <= m2; q++) angs.push(start + (len * q) / m2);
      } else {
        for (let q = 0; q <= segN; q++) angs.push(q * step);
      }
      const boostAt = (ang: number) => {
        if (i !== 0 || small) return 0;
        const g = (((ang / TAU) % 1) + 1) % 1;
        const run = (((-t / 7.3) % 1) + 1) % 1;
        let d = Math.abs(g - run);
        d = Math.min(d, 1 - d);
        let bo = Math.max(0, 1 - d / 0.1) ** 2 * 0.8 * cur.ring * (1 - 0.4 * LG);
        if (SW >= 0) {
          const sp = (0.875 + SW) % 1;
          let d2 = Math.abs(g - sp);
          d2 = Math.min(d2, 1 - d2);
          bo = Math.max(bo, Math.max(0, 1 - d2 / 0.13) ** 2 * Math.sin(SW * Math.PI));
        }
        return bo;
      };
      const P3 = angs.map(at);
      for (let j = 0; j < P3.length - 1; j += K) {
        const run = P3.slice(j, Math.min(P3.length - 1, j + K) + 1);
        const z = run.reduce((acc, q) => acc + q[2], 0) / run.length;
        if (z >= 0 !== front) continue;
        const depth = 0.5 + (0.5 * z) / R;
        const al = (i === 0 ? 0.92 : 0.46 - f0 * 0.2) * (0.3 + 0.7 * depth) * (0.45 + 0.55 * life);
        // a fixed base keeps small sizes crisp
        const w =
          (i === 0 ? s * (0.011 + 0.006 * LG) + 1.2 : s * 0.005 + 0.55) * (0.7 + 0.5 * depth);
        const path = () => {
          const first = run[0];
          if (!first) return;
          ctx.beginPath();
          ctx.moveTo(first[0], first[1]);
          for (let q = 1; q < run.length; q++) {
            const pt = run[q];
            if (pt) ctx.lineTo(pt[0], pt[1]);
          }
        };
        if (!light && !small && i === 0) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = rgba(mix(V, P.core, 0.2), al * 0.1 * (1 - 0.6 * LG));
          ctx.lineWidth = w * 3;
          path();
          ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = rgba(base, al);
        ctx.lineWidth = w;
        path();
        ctx.stroke();
        const bo = boostAt((angs[Math.min(angs.length - 1, j + (K >> 1))] ?? 0) - az);
        if (bo > 0.02) {
          ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
          ctx.strokeStyle = rgba(P.core, bo * (light ? 0.6 : 0.55) * Math.min(1, al * 1.4));
          ctx.lineWidth = w * 1.05;
          path();
          ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
        }
      }
    }
  };

  const drawOrb = () => {
    if (life <= 0.02) {
      ctx.strokeStyle = rgba(P.grey, 0.8);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(ox, oy, R * 0.19, 0, TAU);
      ctx.stroke();
      return;
    }
    const DC = mix(V, P.b, Math.max(cur.msg, LG * 0.9));
    const flick =
      0.84 +
      0.08 * Math.sin(real * 6.3) +
      0.05 * Math.sin(real * 10.9 + 1) +
      0.04 * Math.sin(real * 2.1);
    // a bigger orb when small, so it still reads
    const or = R * (0.19 + 0.025 * br) * ok * (s < SMALL_BELOW ? 1.45 : 1);
    if (!mark.bare) {
      ctx.globalCompositeOperation = add; // halo: it draws in as the orb nears the canvas's edge
      const reach = Math.min(or * 4.2, s / 2 - Math.max(Math.abs(ox), Math.abs(oy)));
      const g1 = ctx.createRadialGradient(ox, oy, or * 0.4, ox, oy, reach);
      g1.addColorStop(0, rgba(DC, 0.42 * flick * (0.6 + 0.4 * cur.glow)));
      g1.addColorStop(0.4, rgba(DC, 0.12 * flick));
      g1.addColorStop(1, rgba(DC, 0));
      ctx.fillStyle = g1;
      ctx.beginPath();
      ctx.arc(ox, oy, reach, 0, TAU);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over'; // body: a glassy sphere lit from the top-left
    const g2 = ctx.createRadialGradient(ox - or * 0.35, oy - or * 0.4, or * 0.05, ox, oy, or);
    g2.addColorStop(0, rgba(P.core, 1));
    g2.addColorStop(0.35, rgba(mix(DC, P.core, 0.45), 1));
    g2.addColorStop(0.85, rgba(DC, 1));
    g2.addColorStop(1, rgba(mix(DC, [20, 16, 60], 0.35), 1));
    ctx.fillStyle = g2;
    ctx.beginPath();
    ctx.arc(ox, oy, or, 0, TAU);
    ctx.fill();
    if (!small) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(ox, oy, or, 0, TAU);
      ctx.clip(); // inner light turning slowly inside the glass
      const ia = (real * TAU) / 5.3;
      const ix = ox + Math.cos(ia) * or * 0.45;
      const iy = oy + Math.sin(ia) * or * 0.3;
      const g3 = ctx.createRadialGradient(ix, iy, 0, ix, iy, or * 0.7);
      g3.addColorStop(0, rgba(P.core, 0.35 * flick));
      g3.addColorStop(1, rgba(P.core, 0));
      ctx.globalCompositeOperation = add;
      ctx.fillStyle = g3;
      ctx.fillRect(ox - or, oy - or, or * 2, or * 2);
      ctx.restore();
      ctx.strokeStyle = rgba(P.core, 0.35); // rim light
      ctx.lineWidth = Math.max(0.6, or * 0.06);
      ctx.beginPath();
      ctx.arc(ox, oy, or * 0.93, Math.PI * 0.95, Math.PI * 1.55);
      ctx.stroke();
      const wk = Math.max(0, Math.sin((real * TAU) / 3.7)) ** 14; // a glint, now and then
      if (wk > 0.02) {
        ctx.globalCompositeOperation = add;
        const gx = ox - or * 0.38;
        const gy = oy - or * 0.42;
        const gl = or * 1.25 * wk;
        const gg = ctx.createLinearGradient(gx - gl, gy, gx + gl, gy);
        gg.addColorStop(0, rgba(P.core, 0));
        gg.addColorStop(0.5, rgba(P.core, wk));
        gg.addColorStop(1, rgba(P.core, 0));
        ctx.strokeStyle = gg;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(gx - gl, gy);
        ctx.lineTo(gx + gl, gy);
        ctx.stroke();
        const gv = ctx.createLinearGradient(gx, gy - gl, gx, gy + gl);
        gv.addColorStop(0, rgba(P.core, 0));
        gv.addColorStop(0.5, rgba(P.core, wk));
        gv.addColorStop(1, rgba(P.core, 0));
        ctx.strokeStyle = gv;
        ctx.beginPath();
        ctx.moveTo(gx, gy - gl);
        ctx.lineTo(gx, gy + gl);
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  };

  // back to front: far dust, back of the ring, (orb if behind), front of the ring, (orb if in
  // front), near dust
  ctx.globalCompositeOperation = add;
  drawDust(false);
  drawStrands(false);
  if (oz < 0) drawOrb();
  drawStrands(true);
  if (oz >= 0) drawOrb();
  ctx.globalCompositeOperation = add;
  drawDust(true);
  ctx.restore();
}
