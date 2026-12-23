// The shapes a person may give a box. All share the one box of 216 by 64 the layout knows: a shape
// that needs more room bleeds past it, within the gap between two rows, and says by how much so
// arrows pass around it. Each says where its outline is on every side, so an arrow ends on it.

import type { BoxShape } from '../../../src/core/diagram-look.ts';

export type Side = 'l' | 'r' | 't' | 'b';

// Where an arrow meets a side, `off` from its middle: how far inside the box the outline is
// (negative: outside it), and the offset moved where the side ends before it.
export type EdgeFn = (side: Side, off: number) => { off: number; in: number };

export type Outline = {
  outline: string;
  // A face of the shape, a tone darker: the lid of a drum, the fold of a note.
  face?: string;
  detail?: string;
  edge?: EdgeFn;
  // How far the outline passes the box, above and below, and at its sides.
  bleed?: { x: number; y: number };
};

const W = 216;
const H = 64;
const CX = W / 2;
const CY = H / 2;
const level = (side: Side) => side === 't' || side === 'b';
const within = (v: number, most: number) => Math.max(-most, Math.min(most, v));

export const sheetOf = (r: number) =>
  `M${r} 0H${W - r}Q${W} 0 ${W} ${r}V${H - r}Q${W} ${H} ${W - r} ${H}H${r}Q0 ${H} 0 ${H - r}V${r}Q0 0 ${r} 0Z`;

const PILL = 'M32 0H184A32 32 0 0 1 184 64H32A32 32 0 0 1 32 0Z';
const roundEnd = (off: number) => CY - Math.sqrt(Math.max(0, CY * CY - off * off));

// The diamond and the oval are wider and taller than the box, so their words have room.
const DIAMOND = { a: 116, b: 44 };
const OVAL = { a: 116, b: 38 };

// The document's torn foot, one wave, sampled so that where it is can be asked.
const wave = (x: number) => 59 + 5.5 * Math.sin((2 * Math.PI * x) / W);
const DOCUMENT = `M0 6Q0 0 6 0H210Q216 0 216 6V${wave(W)}${Array.from({ length: 18 }, (_, i) => {
  const x = W - (i + 1) * 12;
  return `L${x} ${Math.round(wave(x) * 10) / 10}`;
}).join('')}Z`;

export const SHAPE_OUTLINES: Record<BoxShape, Outline> = {
  rect: { outline: sheetOf(2) },
  rounded: { outline: sheetOf(13) },
  pill: {
    outline: PILL,
    edge: (side, off) => ({
      off,
      in: level(side) ? roundEnd(Math.max(0, Math.abs(off) - (CX - CY))) : roundEnd(off),
    }),
  },
  diamond: {
    outline: `M${CX} ${CY - DIAMOND.b}L${CX + DIAMOND.a} ${CY}L${CX} ${CY + DIAMOND.b}L${CX - DIAMOND.a} ${CY}Z`,
    bleed: { x: DIAMOND.a - CX, y: DIAMOND.b - CY },
    // Arrows keep near the four points, where the eye expects them.
    edge: (side, off) => {
      if (level(side)) {
        const at = within(off, 36);
        return { off: at, in: CY - DIAMOND.b * (1 - Math.abs(at) / DIAMOND.a) };
      }
      const at = within(off, 9);
      return { off: at, in: CX - DIAMOND.a * (1 - Math.abs(at) / DIAMOND.b) };
    },
  },
  ellipse: {
    outline: `M${CX - OVAL.a} ${CY}a${OVAL.a} ${OVAL.b} 0 1 0 ${2 * OVAL.a} 0a${OVAL.a} ${OVAL.b} 0 1 0 ${-2 * OVAL.a} 0Z`,
    bleed: { x: OVAL.a - CX, y: OVAL.b - CY },
    edge: (side, off) => {
      const [along, across, half] = level(side) ? [OVAL.a, OVAL.b, CY] : [OVAL.b, OVAL.a, CX];
      const at = within(off, along * 0.8);
      return { off: at, in: half - across * Math.sqrt(1 - (at / along) ** 2) };
    },
  },
  hexagon: {
    outline: 'M16 0H200L216 32L200 64H16L0 32Z',
    edge: (side, off) => ({
      off,
      in: level(side) ? Math.max(0, Math.abs(off) - 92) * 2 : (16 * Math.abs(off)) / CY,
    }),
  },
  // A cylinder whose lid is shallow, so two lines of words stand under it.
  drum: {
    outline: 'M0 7C0 3.1 48.4 0 108 0S216 3.1 216 7V57C216 60.9 167.6 64 108 64S0 60.9 0 57Z',
    face: 'M0 7C0 3.1 48.4 0 108 0S216 3.1 216 7S167.6 14 108 14S0 10.9 0 7Z',
    edge: (side, off) => ({
      off,
      in: level(side) ? 7 * (1 - Math.sqrt(1 - (off / CX) ** 2)) : 0,
    }),
  },
  queue: {
    outline: 'M11 0H203C210 0 216 14 216 32S210 64 203 64H11C5 64 0 50 0 32S5 0 11 0Z',
    face: 'M203 0C210 0 216 14 216 32S210 64 203 64C196 64 190 50 190 32S196 0 203 0Z',
    edge: (side, off) => ({ off, in: level(side) ? 0 : 11 * (off / CY) ** 2 }),
  },
  document: {
    outline: DOCUMENT,
    edge: (side, off) => ({ off, in: side === 'b' ? H - wave(CX + off) : 0 }),
  },
  note: {
    outline: 'M0 0H196L216 20V64H0Z',
    face: 'M196 0V20H216Z',
    edge: (side, off) => ({
      off,
      in: side === 't' ? Math.max(0, off - 88) : side === 'r' ? Math.max(0, 20 - (CY + off)) : 0,
    }),
  },
};
