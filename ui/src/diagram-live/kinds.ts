// The kinds of box Otea knows, in one list: what an agent may write in `kind` to get a shape, an
// icon and a colour of its own. The format takes any word; one that is not here is drawn as a plain
// box that says the word.

import type { Hue, IconName } from '../../../src/core/diagram-look.ts';
import { t } from '../i18n/i18n.ts';
import { BOX } from './box-size.ts';
import { type EdgeFn, type Outline, SHAPE_OUTLINES, sheetOf } from './shapes.ts';

export { BOX };

export type Kind = Outline & {
  // The colour of its family, none for a plain one: who starts, what runs on its own, what keeps,
  // and the two set apart.
  hue?: Hue;
  icon: IconName;
};

const HALF = { x: BOX.w / 2, y: BOX.h / 2 };
const level = (side: string) => side === 't' || side === 'b';
// The depth of a half circle of radius 32 at this height.
const round = (off: number) => HALF.y - Math.sqrt(Math.max(0, HALF.y * HALF.y - off * off));
// Along the top or bottom, beyond the straight run that ends `flat` from the middle.
const beyond = (off: number, flat: number) => Math.max(0, Math.abs(off) - flat);

export const KINDS = {
  client: { hue: 'amber', icon: 'window', ...SHAPE_OUTLINES.pill },
  person: {
    hue: 'amber',
    icon: 'person',
    outline: 'M32 0H208Q216 0 216 8V56Q216 64 208 64H32A32 32 0 0 1 32 0Z',
    face: 'M28 13a19 19 0 1 1 0 38 19 19 0 0 1 0-38Z',
    edge: ((side, off) => ({
      off,
      in: side === 'l' ? round(off) : level(side) && off < -76 ? round(-76 - off) : 0,
    })) as EdgeFn,
  },
  phone: {
    hue: 'amber',
    icon: 'phone',
    outline: sheetOf(18),
    detail: 'M15 5H201Q211 5 211 15V49Q211 59 201 59H15Q5 59 5 49V15Q5 5 15 5Z',
  },
  service: {
    icon: 'service',
    outline: sheetOf(13),
  },
  worker: { hue: 'plum', icon: 'sync', ...SHAPE_OUTLINES.hexagon },
  schedule: {
    hue: 'plum',
    icon: 'calendar',
    outline: sheetOf(8),
    face: 'M0 11V8Q0 0 8 0H208Q216 0 216 8V11Z',
    detail: 'M60 -3V5 M156 -3V5',
  },
  store: { hue: 'teal', icon: 'database', ...SHAPE_OUTLINES.drum },
  queue: { hue: 'teal', icon: 'queue', ...SHAPE_OUTLINES.queue },
  files: {
    hue: 'teal',
    icon: 'folder',
    outline: 'M0 8Q0 0 8 0H78Q83 0 86 4L90 9H208Q216 9 216 17V56Q216 64 208 64H8Q0 64 0 56Z',
    edge: ((side, off) => ({ off, in: side === 't' && off > -20 ? 9 : 0 })) as EdgeFn,
  },
  external: {
    icon: 'external',
    outline: sheetOf(13),
  },
  ai: {
    hue: 'violet',
    icon: 'chip',
    outline: 'M19 0H197L216 19V45L197 64H19L0 45V19Z',
    edge: ((side, off) => ({
      off,
      in: level(side) ? beyond(off, 89) : beyond(off, 13),
    })) as EdgeFn,
  },
  security: {
    hue: 'copper',
    icon: 'lock',
    outline: 'M0 8Q0 0 8 0H208Q216 0 216 8V47L108 64L0 47Z',
    edge: ((side, off) =>
      level(side)
        ? { off, in: side === 'b' ? 17 * (Math.abs(off) / 108) : 0 }
        : { off: Math.min(off, 12), in: 0 }) as EdgeFn,
  },
} satisfies Record<string, Kind>;

const OTHER: Kind = {
  icon: 'box',
  outline: sheetOf(3),
};

type KindName = keyof typeof KINDS;

const known = (kind: string | undefined): kind is KindName => !!kind && Object.hasOwn(KINDS, kind);

export const kindOf = (kind: string | undefined): Kind => (known(kind) ? KINDS[kind] : OTHER);

// Whether a drawing is of a program's parts, where a dashed arrow is a call that does not wait. In any
// other (a recipe, a procedure) a dash is only a dash.
export const ofSystem = (nodes: readonly { kind?: string | undefined }[]): boolean =>
  nodes.some(({ kind }) => known(kind) && kind !== 'person');

// A box may say no kind, and one not listed says its own word. The generic kind (`other`, or none)
// says nothing: a word on every box that tells nothing.
export const kindWord = (kind?: string): string => {
  if (known(kind)) return t(`live.kind.${kind}`);
  return kind && !GENERIC.has(kind.toLowerCase()) ? kind : '';
};
const GENERIC = new Set(['other', 'otro']);
