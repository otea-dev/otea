/* What the home and «Diagramas» share: the product's four curves and its cord, and the pictures that
   follow the theme (scripts/theme.ts changes it and says so with «otea:theme»; the head of the page has
   already set it). Import it before the page's own script.

   window.Otea:
     theme()            'light' | 'dark'
     reduced            MediaQueryList of prefers-reduced-motion
     F.settle|glide|drift|ink (t 0..1)        the curves as functions (CSS: var(--o-settle) and the rest)
     P, Cord, ease, sweepDelay                ui/src/views/hablar/sides-cord.ts, ported with its numbers
     Tie                a string between two points, on the cord's spring
     pictures(scope)    point every <source data-dark> at the current theme (call after adding pictures) */
import { pictures } from './pictures.js';

(() => {
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  // ── a plain page: the header takes its ground once something is under it ──────────────────────────
  const plain = () => {
    pictures();
    const head = document.querySelector('.site-head');
    if (!head || document.body.hasAttribute('data-own-header')) return;
    const look = () => head.classList.toggle('solid', scrollY > 8);
    addEventListener('scroll', look, { passive: true });
    look();
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', plain);
  else plain();

  // ── the four curves (ui/src/motion/curves.ts) ───────────────────────────────────────────────────
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  function springFn(K, v) {
    const f = (t) => 1 - (1 + (1 - v) * K * t) * Math.exp(-K * t);
    const e = f(1);
    return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : f(t) / e);
  }
  function inkFn() {
    const N = 1200;
    const cum = [0];
    let prev = 0.55;
    for (let i = 1; i <= N; i++) {
      const t = i / N;
      const v =
        t < 0.14
          ? 0.55 + 0.45 * Math.sin(((t / 0.14) * Math.PI) / 2)
          : t < 0.54
            ? 1
            : (1 - (t - 0.54) / 0.46) ** 2;
      cum.push(cum[i - 1] + (v + prev) / 2);
      prev = v;
    }
    return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : cum[Math.round(t * N)] / cum[N]);
  }
  const F = {
    settle: springFn(8, 0),
    glide: springFn(7, 0.5),
    drift: springFn(5, 0.35),
    ink: inkFn(),
  };

  // ── the cord (ui/src/views/hablar/sides-cord.ts): every height a small spring, started in sweep ──
  const P = {
    delay: 250,
    curve: 1.6,
    ramp: 380,
    omega: 16,
    zeta: 0.7,
    step: 14,
    reach: 0.8,
    morph: 1.5,
    pull: 36,
  };
  const smooth = (x) => {
    const k = clamp(x);
    return k * k * (3 - 2 * k);
  };
  const ease = (x) => {
    const k = clamp(x);
    return k * k * k * (k * (6 * k - 15) + 10);
  };
  const sweepDelay = (down) => P.delay * clamp(down, 0, 1.05) ** P.curve;

  class Cord {
    constructor(a0, a1, q0) {
      const K = Math.max(2, Math.ceil((a1 - a0) / P.step) + 1);
      this.axis = new Float32Array(K);
      for (let k = 0; k < K; k++) this.axis[k] = a0 + ((a1 - a0) * k) / (K - 1);
      this.q = new Float32Array(K).fill(q0);
      this.v = new Float32Array(K);
      this.r0 = new Float32Array(K).fill(q0);
      this.r1 = new Float32Array(K).fill(q0);
      this.t0 = new Float64Array(K);
      this.T = 0;
    }
    get length() {
      return this.axis.length;
    }
    commanded(k) {
      return lerp(this.r0[k], this.r1[k], ease((this.T - this.t0[k]) / P.ramp));
    }
    aim(goal, delay) {
      for (let k = 0; k < this.length; k++) {
        this.r0[k] = this.commanded(k);
        this.r1[k] = goal;
        this.t0[k] = this.T + delay(this.axis[k]);
      }
    }
    step(ms) {
      const dt = 0.004;
      let left = ms / 1000;
      while (left > 1e-9) {
        const h = Math.min(dt, left);
        this.T += h * 1000;
        for (let k = 0; k < this.length; k++) {
          const a =
            P.omega * P.omega * (this.commanded(k) - this.q[k]) - 2 * P.zeta * P.omega * this.v[k];
          this.v[k] += a * h;
          this.q[k] += this.v[k] * h;
        }
        left -= h;
      }
    }
    settled() {
      for (let k = 0; k < this.length; k++) {
        if (this.T < this.t0[k] + P.ramp + 40) return false;
        if (Math.abs(this.q[k] - this.r1[k]) > 0.0012 || Math.abs(this.v[k]) > 0.03) return false;
      }
      return true;
    }
    qAt(a) {
      const K = this.length;
      if (a <= this.axis[0]) return this.q[0];
      if (a >= this.axis[K - 1]) return this.q[K - 1];
      const x = ((a - this.axis[0]) / (this.axis[K - 1] - this.axis[0])) * (K - 1);
      const k = Math.floor(x);
      return lerp(this.q[k], this.q[k + 1], x - k);
    }
  }

  // ── a string between two points, on the same spring: its ends are held, its body follows ────────
  class Tie {
    constructor(path, n = 20) {
      this.path = path;
      this.n = n;
      this.x = new Float64Array(n);
      this.y = new Float64Array(n);
      this.vx = new Float64Array(n);
      this.vy = new Float64Array(n);
      this.ends = null;
      this.sag = 0;
    }
    target(k) {
      const [ax, ay, bx, by] = this.ends;
      const t = k / (this.n - 1);
      return [lerp(ax, bx, t), lerp(ay, by, t) + this.sag * 4 * t * (1 - t)];
    }
    // returns true if the string has somewhere to go
    hold(ax, ay, bx, by, sag = 0, snap = false) {
      const first = !this.ends;
      this.ends = [ax, ay, bx, by];
      this.sag = sag;
      if (first || snap) {
        for (let k = 0; k < this.n; k++) {
          [this.x[k], this.y[k]] = this.target(k);
          this.vx[k] = this.vy[k] = 0;
        }
        this.draw();
        return false;
      }
      return true;
    }
    pluck(px, py, force = 340) {
      const [ax, ay, bx, by] = this.ends;
      const len = Math.hypot(bx - ax, by - ay) || 1;
      let nx = -(by - ay) / len;
      let ny = (bx - ax) / len;
      // away from the side the pointer came to
      const mid = Math.floor(this.n / 2);
      if ((px - this.x[mid]) * nx + (py - this.y[mid]) * ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      for (let k = 1; k < this.n - 1; k++) {
        const g = Math.exp(-(((this.x[k] - px) ** 2 + (this.y[k] - py) ** 2) / 70 ** 2));
        this.vx[k] += nx * force * g;
        this.vy[k] += ny * force * g;
      }
    }
    near(px, py) {
      let best = 1e9;
      for (let k = 0; k < this.n; k++)
        best = Math.min(best, Math.hypot(this.x[k] - px, this.y[k] - py));
      return best;
    }
    step(ms) {
      const n = this.n;
      let left = Math.min(ms, 50) / 1000;
      while (left > 1e-9) {
        const h = Math.min(0.004, left);
        for (let k = 1; k < n - 1; k++) {
          const [tx, ty] = this.target(k);
          // the middle of a string answers a little later than what is tied
          const w = P.omega * (1 - 0.35 * Math.sin((Math.PI * k) / (n - 1)));
          this.vx[k] += (w * w * (tx - this.x[k]) - 2 * P.zeta * w * this.vx[k]) * h;
          this.vy[k] += (w * w * (ty - this.y[k]) - 2 * P.zeta * w * this.vy[k]) * h;
          this.x[k] += this.vx[k] * h;
          this.y[k] += this.vy[k] * h;
        }
        left -= h;
      }
      [this.x[0], this.y[0]] = [this.ends[0], this.ends[1]];
      [this.x[n - 1], this.y[n - 1]] = [this.ends[2], this.ends[3]];
      let moving = false;
      for (let k = 1; k < n - 1 && !moving; k++) {
        const [tx, ty] = this.target(k);
        moving =
          Math.abs(tx - this.x[k]) > 0.3 ||
          Math.abs(ty - this.y[k]) > 0.3 ||
          Math.hypot(this.vx[k], this.vy[k]) > 4;
      }
      this.draw();
      return moving;
    }
    draw() {
      const { x, y, n } = this;
      let d = `M${x[0].toFixed(1)} ${y[0].toFixed(1)}`;
      for (let k = 1; k < n - 1; k++)
        d += `Q${x[k].toFixed(1)} ${y[k].toFixed(1)} ${((x[k] + x[k + 1]) / 2).toFixed(1)} ${((y[k] + y[k + 1]) / 2).toFixed(1)}`;
      this.path.setAttribute('d', `${d}L${x[n - 1].toFixed(1)} ${y[n - 1].toFixed(1)}`);
    }
  }

  window.Otea = {
    theme: () => root.dataset.theme,
    reduced,
    F,
    clamp,
    lerp,
    smooth,
    P,
    Cord,
    ease,
    sweepDelay,
    Tie,
    pictures,
  };
})();
