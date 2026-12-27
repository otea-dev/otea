// A diagram of three boxes drawn as a liking would draw it: the same outlines, colours and icons,
// so that a choice is made by looking.

import { ICON_SET } from './icons.ts';
import { type BoxLook, dressBox, type Liking, outlineOf } from './looks.ts';
import './looks.css';

const BOXES = [
  { id: 'a', kind: 'client', x: 0, y: 44, w: 104 },
  { id: 'b', kind: 'worker', x: 152, y: 4, w: 120 },
  { id: 'c', kind: 'store', x: 152, y: 84, w: 120 },
] as const;

// What each drawing shows: the agent's is a mix, with one box that stands out; in colour and sober
// are every box's.
const PLAIN: BoxLook = { color: 'none' };
const WORN: Record<Liking, Partial<Record<(typeof BOXES)[number]['id'], BoxLook>>> = {
  agent: { a: { ...PLAIN, icon: 'none' }, c: { ...PLAIN, icon: 'none' } },
  colour: {},
  sober: { a: PLAIN, b: PLAIN, c: PLAIN },
};

export function MiniDiagram({ liking }: { liking: Liking }) {
  return (
    <svg className="dl-mini-diagram" viewBox="-6 -8 340 144" aria-hidden="true">
      <path className="dl-mini-wire" d="M112 66H126Q134 66 134 58V36Q134 28 142 28H146" />
      <path className="dl-mini-wire" d="M112 66H126Q134 66 134 74V100Q134 108 142 108H146" />
      <path className="dl-mini-wire" d="M141 23.5 147 28 141 32.5 M141 103.5 147 108 141 112.5" />
      {BOXES.map(({ id, kind, x, y }) => {
        const dressed = dressBox({ kind }, WORN[liking][id], undefined);
        const drawing = outlineOf(kind, dressed.shape);
        return (
          <g
            key={id}
            className="dl-mini-box"
            data-hue={dressed.hue}
            transform={`translate(${x} ${y}) scale(${kind === 'client' ? 0.52 : 0.8} 0.75)`}
          >
            <path d={drawing.outline} />
            {drawing.face ? <path className="dl-mini-face" d={drawing.face} /> : null}
          </g>
        );
      })}
      {BOXES.map(({ id, kind, x, y, w }) => {
        const dressed = dressBox({ kind }, WORN[liking][id], undefined);
        const from = x + (dressed.icon ? 14 : 16);
        return (
          <g key={id} className="dl-mini-words" data-hue={dressed.hue}>
            {dressed.icon ? (
              <path
                className="dl-mini-icon"
                d={ICON_SET[dressed.icon].d}
                transform={`translate(${from} ${y + 16}) scale(1.05)`}
              />
            ) : null}
            <rect
              x={x + (dressed.icon ? 38 : 18)}
              y={y + 18}
              width={w * 0.44}
              height="4.5"
              rx="2"
            />
            <rect x={x + (dressed.icon ? 38 : 18)} y={y + 28} width={w * 0.3} height="4.5" rx="2" />
          </g>
        );
      })}
    </svg>
  );
}
