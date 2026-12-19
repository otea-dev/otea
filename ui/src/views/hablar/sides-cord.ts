// The lane that is dragged across, as a cord: each height of it is a small spring that starts a little
// after the one above (the sweep), so the lane is a bow and not a ruler. Pure numbers, no DOM: the
// movement of Hablar's lanes (sides-motion.ts) reads it. These are the numbers the owner approved in
// the prototype; they are not to be tuned here.

export const P = {
  delay: 250, // the bottom of the screen starts this long after the top (ms)
  curve: 1.6, // >1: the top is almost together, the foot trails
  ramp: 380, // the commanded movement of one height (ms)
  omega: 16, // the spring that follows it: 2 % past its place, settled in about 650 ms
  zeta: 0.7,
  step: 14, // spacing of the heights of the cord (px)
  reach: 0.8, // how far past the screen (in screens) the cord is drawn and the rows animate
  morph: 1.5, // a unit whose box differs by more than this is two clones, crossfaded (px)
  pull: 36, // a bubble that moves less than this to the right is not pulled: it is squeezed (px)
} as const;

export const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (x: number): number => {
  const k = clamp(x);
  return k * k * (3 - 2 * k);
};
// The commanded movement of one height: a quintic ease.
export const ease = (x: number): number => {
  const k = clamp(x);
  return k * k * k * (k * (6 * k - 15) + 10);
};

// How long after the top of the screen a height starts: 0 at the top, `delay` at the foot, bowed.
export function sweepDelay(down: number): number {
  return P.delay * clamp(down, 0, 1.05) ** P.curve;
}

export class Cord {
  readonly axis: Float32Array;
  readonly q: Float32Array;
  readonly v: Float32Array;
  readonly r0: Float32Array; // where the commanded movement started
  readonly r1: Float32Array; // where it goes
  readonly t0: Float64Array; // when it starts (simulated ms)
  T = 0; // simulated time, ms

  // `a0`..`a1`: the heights it is drawn over (px), `q0`: where every height stands now (0 or 1).
  constructor(a0: number, a1: number, q0: number) {
    const K = Math.max(2, Math.ceil((a1 - a0) / P.step) + 1);
    this.axis = new Float32Array(K);
    for (let k = 0; k < K; k++) this.axis[k] = a0 + ((a1 - a0) * k) / (K - 1);
    this.q = new Float32Array(K).fill(q0);
    this.v = new Float32Array(K);
    this.r0 = new Float32Array(K).fill(q0);
    this.r1 = new Float32Array(K).fill(q0);
    this.t0 = new Float64Array(K);
  }

  get length(): number {
    return this.axis.length;
  }

  // The commanded place of a height now.
  commanded(k: number): number {
    return lerp(this.r0[k] ?? 0, this.r1[k] ?? 0, ease((this.T - (this.t0[k] ?? 0)) / P.ramp));
  }

  // Aims every height at `goal` (0 or 1) from where its command is now; `delay(y)` says how long after
  // the top each height starts. Turning round half way is this again with the other goal: the springs
  // are the same, so nothing jumps.
  aim(goal: number, delay: (y: number) => number): void {
    for (let k = 0; k < this.length; k++) {
      this.r0[k] = this.commanded(k);
      this.r1[k] = goal;
      this.t0[k] = this.T + delay(this.axis[k] ?? 0);
    }
  }

  step(ms: number): void {
    const dt = 0.004;
    let left = ms / 1000;
    while (left > 1e-9) {
      const h = Math.min(dt, left);
      this.T += h * 1000;
      for (let k = 0; k < this.length; k++) {
        const r = this.commanded(k);
        const q = this.q[k] ?? 0;
        const v = this.v[k] ?? 0;
        const a = P.omega * P.omega * (r - q) - 2 * P.zeta * P.omega * v;
        const nv = v + a * h;
        this.v[k] = nv;
        this.q[k] = q + nv * h;
      }
      left -= h;
    }
  }

  settled(): boolean {
    for (let k = 0; k < this.length; k++) {
      if (this.T < (this.t0[k] ?? 0) + P.ramp + 40) return false;
      if (Math.abs((this.q[k] ?? 0) - (this.r1[k] ?? 0)) > 0.0012) return false;
      if (Math.abs(this.v[k] ?? 0) > 0.03) return false;
    }
    return true;
  }

  // Where the lane stands (0 together, 1 apart) at a height, between the samples.
  qAt(a: number): number {
    const K = this.length;
    const first = this.axis[0] ?? 0;
    const last = this.axis[K - 1] ?? 0;
    if (a <= first) return this.q[0] ?? 0;
    if (a >= last) return this.q[K - 1] ?? 0;
    const x = ((a - first) / (last - first)) * (K - 1);
    const k = Math.floor(x);
    return lerp(this.q[k] ?? 0, this.q[k + 1] ?? 0, x - k);
  }
}
