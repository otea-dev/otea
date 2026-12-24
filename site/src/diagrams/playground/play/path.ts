// A point along an arrow as it is drawn: the arrows are straight runs and rounded elbows (`M`, `L`
// and `Q` only, what the canvas's `rounded` writes), so they are flattened here without the page.

export type Point = { x: number; y: number };
export type Trail = { points: Point[]; at: number[]; length: number };

const CURVE_STEPS = 16;

export function trailOf(d: string): Trail {
  const points: Point[] = [];
  for (const [, command = '', numbers = ''] of d.matchAll(/([MLQ])([^MLQ]+)/g)) {
    const n = numbers
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (command === 'Q') {
      const from = points[points.length - 1] as Point;
      const [cx = 0, cy = 0, x = 0, y = 0] = n;
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
        const u = 1 - t;
        points.push({
          x: u * u * from.x + 2 * u * t * cx + t * t * x,
          y: u * u * from.y + 2 * u * t * cy + t * t * y,
        });
      }
    } else points.push({ x: n[0] ?? 0, y: n[1] ?? 0 });
  }
  const at = [0];
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1] as Point;
    const q = points[i] as Point;
    at.push((at[i - 1] as number) + Math.hypot(q.x - p.x, q.y - p.y));
  }
  return { points, at, length: at[at.length - 1] ?? 0 };
}

export function pointAt(trail: Trail, fraction: number): Point {
  const want = Math.max(0, Math.min(1, fraction)) * trail.length;
  let i = 1;
  while (i < trail.at.length - 1 && (trail.at[i] as number) < want) i++;
  const from = trail.points[i - 1] ?? { x: 0, y: 0 };
  const to = trail.points[i] ?? from;
  const span = (trail.at[i] ?? 0) - (trail.at[i - 1] ?? 0);
  const p = span ? (want - (trail.at[i - 1] as number)) / span : 0;
  return { x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p };
}
