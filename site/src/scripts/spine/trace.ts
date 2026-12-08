// A line of the page, as a shape and as a length: built from straight runs, quarter bends and the app's
// cubic bends, it gives the `d` the layer paints and, with no DOM to measure, the place of every length and the
// length of every height (the light's routes, the pen's reach). Pure: nothing here touches the page, so a test
// can build it and walk it.

export type Pt = { x: number; y: number };

const f = (n: number) => +n.toFixed(2);

export class Trace {
  private pts: Pt[];
  private cum: number[] = [0];
  private cmds: string[] = [];
  // where each drawn piece starts, in length (the bridge's end, the fuse's start ...), by the name given to it
  readonly marks = new Map<string, number>();

  constructor(x: number, y: number) {
    this.pts = [{ x, y }];
    this.cmds.push(`M${f(x)} ${f(y)}`);
  }

  get end(): Pt {
    return this.pts.at(-1) as Pt;
  }
  get len(): number {
    return this.cum.at(-1) ?? 0;
  }
  get d(): string {
    return this.cmds.join('');
  }

  private push(p: Pt) {
    const a = this.end;
    this.cum.push(this.len + Math.hypot(p.x - a.x, p.y - a.y));
    this.pts.push(p);
  }

  // a name for the length where the line is now
  mark(name: string): this {
    this.marks.set(name, this.len);
    return this;
  }

  line(x: number, y: number): this {
    const a = this.end;
    if (a.x === x) this.cmds.push(`V${f(y)}`);
    else if (a.y === y) this.cmds.push(`H${f(x)}`);
    else this.cmds.push(`L${f(x)} ${f(y)}`);
    this.push({ x, y });
    return this;
  }

  // a quarter of a circle (centre cx cy, radius r) from the angle a0 to a1, in quarter turns (0 right, 1 down, 2
  // left, 3 up; down is the way the page counts): a turn of +1 is clockwise on the screen
  quarter(cx: number, cy: number, r: number, q0: number, q1: number): this {
    const at = (q: number): Pt => ({
      x: cx + r * Math.cos((q * Math.PI) / 2),
      y: cy + r * Math.sin((q * Math.PI) / 2),
    });
    const n = Math.max(10, Math.ceil(r / 2));
    const e = at(q1);
    this.cmds.push(`A${f(r)} ${f(r)} 0 0 ${q1 > q0 ? 1 : 0} ${f(e.x)} ${f(e.y)}`);
    for (let i = 1; i <= n; i++) this.push(i === n ? e : at(q0 + ((q1 - q0) * i) / n));
    return this;
  }

  // the app's own bend (lanes/geometry bendIn): the same cubic the lanes of a list take into the trunk
  bend(toX: number, toY: number): this {
    const a = this.end;
    const m = (a.y + toY) / 2;
    this.cmds.push(`C${f(a.x)} ${f(m)} ${f(toX)} ${f(m)} ${f(toX)} ${f(toY)}`);
    const n = 40;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      this.push({
        x: u * u * u * a.x + 3 * u * u * t * a.x + 3 * u * t * t * toX + t * t * t * toX,
        y: u * u * u * a.y + 3 * u * u * t * m + 3 * u * t * t * m + t * t * t * toY,
      });
    }
    return this;
  }

  at(s: number): Pt {
    const t = Math.min(Math.max(s, 0), this.len);
    let lo = 1;
    let hi = this.cum.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if ((this.cum[m] ?? 0) < t) lo = m + 1;
      else hi = m;
    }
    const a = this.pts[lo - 1] as Pt;
    const b = this.pts[lo] ?? a;
    const span = (this.cum[lo] ?? 0) - (this.cum[lo - 1] ?? 0) || 1;
    const k = (t - (this.cum[lo - 1] ?? 0)) / span;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  }

  // the length at which the line first reaches a height (the line never goes up)
  sOfY(y: number): number {
    if (y <= (this.pts[0] as Pt).y) return 0;
    let lo = 0;
    let hi = this.pts.length - 1;
    if ((this.pts[hi] as Pt).y < y) return this.len;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if ((this.pts[m] as Pt).y < y) lo = m + 1;
      else hi = m;
    }
    const a = this.pts[lo - 1] as Pt;
    const b = this.pts[lo] as Pt;
    const span = b.y - a.y || 1;
    return (
      (this.cum[lo - 1] ?? 0) + ((y - a.y) / span) * ((this.cum[lo] ?? 0) - (this.cum[lo - 1] ?? 0))
    );
  }

  // a stretch of the line, as a route for a light to take (forward, or backward when s1 < s0)
  between(s0: number, s1: number): { len: number; at(s: number): Pt } {
    return {
      len: Math.abs(s1 - s0),
      at: (s) => this.at(s1 >= s0 ? s0 + s : s0 - s),
    };
  }
}
