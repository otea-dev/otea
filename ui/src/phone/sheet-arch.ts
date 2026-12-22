import { cordWay } from '../motion/line.ts';

// A sheet's top edge is a cord as it comes up: the middle leads and the sides arrive after, so it
// rises arched and levels out. The whole way is worked out once, as keyframes: nothing runs per
// frame, and the finger or a close can take it at any point.

const SIDES_LAG = 150;
const BELOW = 40;
// The height the arch was approved on: a taller sheet arches no deeper than that one.
const ARCH_ON = 210;

// `from`: the scale it starts at, for a sheet that grows out of the button that opened it.
export function archOpen(width: number, height: number, from = 1): { kf: Keyframe[]; ms: number } {
  const middle = (q: readonly number[]) => Math.min(1, q[Math.floor(q.length / 2)] ?? 1);
  const grown = (p: number) => (from === 1 ? '' : ` scale(${+(from + (1 - from) * p).toFixed(3)})`);
  const half = width / 2 || 1;
  const lag = SIDES_LAG * Math.min(1, ARCH_ON / (height || ARCH_ON));
  const way = cordWay(0, width, (x) => lag * (Math.abs(x - half) / half) ** 1.4, 16);
  const n1 = (v: number) => +v.toFixed(1);
  const kf: Keyframe[] = way.frames.map((q) => {
    // Never past its place: a sheet standing on the screen's foot would lift off it.
    const edge = q.map((v) => Math.max(0, (1 - v) * (height + 2)));
    const lead = Math.min(...edge);
    const points = edge.map((y, k) => `${n1(way.axis[k] ?? 0)}px ${n1(y - lead)}px`);
    return {
      transform: `translateY(${n1(lead)}px)${grown(middle(q))}`,
      clipPath: `polygon(${points.join(', ')}, ${n1(width)}px ${n1(height + BELOW)}px, 0px ${n1(height + BELOW)}px)`,
    };
  });
  kf[kf.length - 1] = { transform: `translateY(0px)${grown(1)}`, clipPath: 'none' };
  return { kf, ms: way.ms };
}
