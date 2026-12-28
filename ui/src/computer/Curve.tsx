import type { MeterReading } from '../../../src/app/meter.ts';
import { type CurvePart, curveOf, type Resource, WIDTH } from './model.ts';

// One resource over the last 10 minutes: the agents' from the ground, the rest stacked over it, and
// a dashed line at what agents may reach. Where nothing was measured the curve is broken. Drawn for
// the eye: the figures above say it in words.

const line = (points: CurvePart['points'], of: 'total' | 'agents') =>
  points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${100 - (p[of] ?? 0)}`).join('');

// The band between two heights along the part.
const band = (points: CurvePart['points'], top: 'total' | 'agents', low: 'agents' | null) => {
  const back = [...points]
    .reverse()
    .map((p) => `L${p.x} ${100 - (low ? (p[low] ?? 0) : 0)}`)
    .join('');
  return `${line(points, top)}${back}Z`;
};

export function Curve({
  series,
  resource,
  from,
  to,
  most,
}: {
  series: readonly MeterReading[];
  resource: Resource;
  from: number;
  to: number;
  // What agents may reach, in percent; none for the card.
  most?: number | undefined;
}) {
  const parts = curveOf(series, resource, from, to);
  // Never read and with no line to draw: no empty box.
  if (parts.length === 0 && most === undefined) return null;
  return (
    <svg
      className="pc-curve"
      viewBox={`0 0 ${WIDTH} 100`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <path className="pc-floor" d={`M0 100H${WIDTH}`} />
      {parts.map((part) => {
        const split = part.points[0]?.agents !== null;
        return (
          <g key={part.points[0]?.x}>
            <path
              className="pc-area-rest"
              d={band(part.points, 'total', split ? 'agents' : null)}
            />
            <path className="pc-line-total" d={line(part.points, 'total')} />
            {split ? (
              <>
                <path className="pc-area-agents" d={band(part.points, 'agents', null)} />
                <path className="pc-line-agents" d={line(part.points, 'agents')} />
              </>
            ) : null}
          </g>
        );
      })}
      {most === undefined ? null : <path className="pc-limit" d={`M0 ${100 - most}H${WIDTH}`} />}
    </svg>
  );
}
