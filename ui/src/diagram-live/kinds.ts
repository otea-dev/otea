// The kinds of box Otea knows, in one list: what an agent may write in `kind` to get a shape, an
// icon and a colour of its own. The format takes any word; one that is not here is drawn as a plain
// box that says the word.

export const BOX = { w: 216, h: 64 };

export type Side = 'l' | 'r' | 't' | 'b';

// What a colour says of a box, never alone: who starts, what runs on its own, what keeps, and the
// two set apart. Green, red and Otea's blue are not here: they mean new, removed and yours.
export type Family = 'start' | 'runs' | 'keeps' | 'model' | 'guard' | 'plain';

export type Kind = {
  word: string;
  family: Family;
  // The icon, on a 16 by 16 grid, drawn as strokes.
  glyph: string;
  // The silhouette in a 216 by 64 box.
  outline: string;
  // A face of the shape, a tone darker: the lid of a drum, the band of a calendar.
  face?: string;
  // Lines inside the silhouette.
  detail?: string;
  // Where an arrow meets this side, `off` from its middle: how far inside the box the outline is,
  // and the offset moved where the side ends before it.
  edge?: (side: Side, off: number) => { off: number; in: number };
};

const HALF = { x: BOX.w / 2, y: BOX.h / 2 };
const flush = (_side: Side, off: number) => ({ off, in: 0 });
const level = (side: Side) => side === 't' || side === 'b';
// The depth of a half circle of radius 32 at this height.
const round = (off: number) => HALF.y - Math.sqrt(Math.max(0, HALF.y * HALF.y - off * off));
// Along the top or bottom, beyond the straight run that ends `flat` from the middle.
const beyond = (off: number, flat: number) => Math.max(0, Math.abs(off) - flat);

const sheet = (r: number) =>
  `M${r} 0H${216 - r}Q216 0 216 ${r}V${64 - r}Q216 64 ${216 - r} 64H${r}Q0 64 0 ${64 - r}V${r}Q0 0 ${r} 0Z`;

const PILL = 'M32 0H184A32 32 0 0 1 184 64H32A32 32 0 0 1 32 0Z';

export const KINDS: Record<string, Kind> = {
  client: {
    word: 'Cliente',
    family: 'start',
    glyph: 'M2.25 3.25h11.5v9.5H2.25Z M2.25 6h11.5 M4.25 4.6h.01 M6 4.6h.01',
    outline: PILL,
    edge: (side, off) => ({
      off,
      in: level(side) ? round(beyond(off, HALF.x - HALF.y)) : round(off),
    }),
  },
  person: {
    word: 'Persona',
    family: 'start',
    glyph:
      'M8 2.25a2.75 2.75 0 1 1 0 5.5 2.75 2.75 0 0 1 0-5.5Z M2.75 13.75c.5-2.8 2.6-4.25 5.25-4.25s4.75 1.45 5.25 4.25',
    outline: 'M32 0H208Q216 0 216 8V56Q216 64 208 64H32A32 32 0 0 1 32 0Z',
    face: 'M28 13a19 19 0 1 1 0 38 19 19 0 0 1 0-38Z',
    edge: (side, off) => ({
      off,
      in: side === 'l' ? round(off) : level(side) && off < -76 ? round(-76 - off) : 0,
    }),
  },
  phone: {
    word: 'App móvil',
    family: 'start',
    glyph: 'M4.25 1.75h7.5v12.5h-7.5Z M7 12.25h2',
    outline: sheet(18),
    detail: 'M15 5H201Q211 5 211 15V49Q211 59 201 59H15Q5 59 5 49V15Q5 5 15 5Z',
  },
  service: {
    word: 'Servicio',
    family: 'plain',
    glyph: 'M8 2 13.25 5v6L8 14 2.75 11V5Z M8 6.25a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5Z',
    outline: sheet(13),
  },
  worker: {
    word: 'Proceso',
    family: 'runs',
    glyph:
      'M13.25 8a5.25 5.25 0 1 1-1.7-3.85 M12 1.9v2.5h-2.5 M8 6.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z',
    outline: 'M16 0H200L216 32L200 64H16L0 32Z',
    edge: (side, off) => ({
      off,
      in: level(side) ? beyond(off, 92) * 2 : (16 * Math.abs(off)) / 32,
    }),
  },
  schedule: {
    word: 'Tarea programada',
    family: 'runs',
    glyph: 'M2.5 3.5h11v10h-11Z M2.5 6.5h11 M5.5 1.75v3 M10.5 1.75v3',
    outline: sheet(8),
    face: 'M0 11V8Q0 0 8 0H208Q216 0 216 8V11Z',
    detail: 'M60 -3V5 M156 -3V5',
  },
  store: {
    word: 'Datos',
    family: 'keeps',
    glyph:
      'M3 4c0-1.1 2.25-2 5-2s5 .9 5 2-2.25 2-5 2-5-.9-5-2Z M3 4v8c0 1.1 2.25 2 5 2s5-.9 5-2V4 M3 8c0 1.1 2.25 2 5 2s5-.9 5-2',
    outline: 'M0 9Q108 -9 216 9V55Q108 73 0 55Z',
    face: 'M0 9Q108 -9 216 9Q108 27 0 9Z',
    edge: (side, off) => ({ off, in: level(side) ? 9 * (off / 108) ** 2 : 0 }),
  },
  queue: {
    word: 'Cola',
    family: 'keeps',
    glyph: 'M2.5 4v8 M5.75 4v8 M9 4v8 M11.5 8h3 M12.9 6.2 14.7 8l-1.8 1.8',
    outline: 'M11 0H203C210 0 216 14 216 32S210 64 203 64H11C5 64 0 50 0 32S5 0 11 0Z',
    face: 'M203 0C210 0 216 14 216 32S210 64 203 64C196 64 190 50 190 32S196 0 203 0Z',
    edge: (side, off) => ({
      off,
      in: level(side) ? 0 : 11 * (off / HALF.y) ** 2,
    }),
  },
  files: {
    word: 'Archivos',
    family: 'keeps',
    glyph: 'M1.75 4V3h4.5l1.5 1.75h6.5v8.25H1.75Z',
    outline: 'M0 8Q0 0 8 0H78Q83 0 86 4L90 9H208Q216 9 216 17V56Q216 64 208 64H8Q0 64 0 56Z',
    edge: (side, off) => ({ off, in: side === 't' && off > -20 ? 9 : 0 }),
  },
  external: {
    word: 'Externo',
    family: 'plain',
    glyph: 'M9.25 2.75h4v4 M13 3 7.5 8.5 M11.25 9.5v3.75H2.75v-8.5H6.5',
    outline: sheet(13),
  },
  ai: {
    word: 'IA',
    family: 'model',
    glyph:
      'M4.5 4.5h7v7h-7Z M6.5 1.75V4.5 M9.5 1.75V4.5 M6.5 11.5v2.75 M9.5 11.5v2.75 M1.75 6.5H4.5 M1.75 9.5H4.5 M11.5 6.5h2.75 M11.5 9.5h2.75',
    outline: 'M19 0H197L216 19V45L197 64H19L0 45V19Z',
    edge: (side, off) => ({
      off,
      in: level(side) ? beyond(off, 89) : beyond(off, 13),
    }),
  },
  security: {
    word: 'Seguridad',
    family: 'guard',
    glyph: 'M3.5 7h9v6.75h-9Z M5.25 7V5a2.75 2.75 0 0 1 5.5 0v2 M8 9.75v1.5',
    outline: 'M0 8Q0 0 8 0H208Q216 0 216 8V47L108 64L0 47Z',
    edge: (side, off) =>
      level(side)
        ? { off, in: side === 'b' ? 17 * (Math.abs(off) / 108) : 0 }
        : { off: Math.min(off, 12), in: 0 },
  },
};

const OTHER: Kind = {
  word: 'Otro',
  family: 'plain',
  glyph: 'M3 3h10v10H3Z',
  outline: sheet(3),
};

export const KIND_LIST = Object.keys(KINDS);

export const kindOf = (kind: string | undefined): Kind => (kind && KINDS[kind]) || OTHER;

// A box may say no kind, and one not listed says its own word.
export const kindWord = (kind?: string): string =>
  kind ? (KINDS[kind]?.word ?? kind) : OTHER.word;

export const edgeAt = (kind: string | undefined, side: Side, off: number) =>
  (kindOf(kind).edge ?? flush)(side, off);
