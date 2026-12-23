// Where a note is, said once for every kind of content: one validated union by what the file is. The
// person's note on a capture is a zone, on a diff a range of lines, on prose a block and the phrase,
// on a table a cell, on JSON a path, on a recording a time and a frame, on a diagram a node, and on
// anything else the whole item (file). The notes written before it (a bare `line`, `quote`, `node`,
// `seconds`, `x` and `y`) are read as the place they meant, never rewritten (`placeOf`). The agent reads
// every note as «file · place · text», from `noteLine`.

export type Box = { x: number; y: number; w: number; h: number };

export type Place =
  // A point (no w, h) or a zone of an image or a page of a PDF, in percent of it from its top left
  // corner; `side` is the round it was drawn on while two are compared.
  | {
      kind: 'zone';
      x: number;
      y: number;
      w?: number;
      h?: number;
      page?: number;
      side?: 'before' | 'after';
    }
  // One line or a range of a diff or a text, on its old or new side, with the line as seen.
  | { kind: 'lines'; file?: string; line: number; end?: number; side: 'old' | 'new'; quote: string }
  // A block of a document (its place in the document, from 0) and the phrase, or the whole block;
  // `removed` when it is a paragraph that round took out, which the document no longer holds.
  | { kind: 'text'; block?: number | string; quote: string; whole?: true; removed?: true }
  | { kind: 'cell'; row: string | number; col: string | number; value?: string }
  | { kind: 'path'; path: string; value?: string }
  // A moment of a recording or a GIF, and the frame, and a box drawn on it (round: the one it is of).
  | { kind: 'time'; seconds: number; frame?: number; round?: number; box?: Box }
  | { kind: 'node'; node: string }
  // The whole file.
  | { kind: 'item' };

export type PlaceKind = Place['kind'];

// A line quoted, or a node named, as seen: trimmed, and never longer than an agent needs to find it.
export const QUOTE_MAX = 200;
export const NODE_MAX = 120;

const tenth = (n: number) => Math.round(n * 10) / 10;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const num = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const whole = (value: unknown): value is number => Number.isInteger(value);
const clip = (text: unknown, max: number): string | undefined => {
  if (typeof text !== 'string') return undefined;
  const trimmed = text.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
};
const inside = (n: unknown): n is number => num(n) && n >= 0 && n <= 100;

// A point or zone inside the image: x and y between 0 and 100; a zone has both w and h, positive, and
// stays inside. To a tenth of a percent.
function spotOf(
  raw: Record<string, unknown>,
): { x: number; y: number; w?: number; h?: number } | undefined {
  const { x, y, w, h } = raw;
  if (!inside(x) || !inside(y)) return undefined;
  if (w === undefined && h === undefined) return { x: tenth(x), y: tenth(y) };
  if (!inside(w) || !inside(h) || w <= 0 || h <= 0 || x + w > 100.05 || y + h > 100.05)
    return undefined;
  return { x: tenth(x), y: tenth(y), w: tenth(w), h: tenth(h) };
}

function boxOf(raw: unknown): Box | undefined {
  if (!isObject(raw)) return undefined;
  const spot = spotOf(raw);
  return spot && spot.w !== undefined && spot.h !== undefined
    ? { x: spot.x, y: spot.y, w: spot.w, h: spot.h }
    : undefined;
}

export const PLACE_KINDS: readonly PlaceKind[] = [
  'zone',
  'lines',
  'text',
  'cell',
  'path',
  'time',
  'node',
  'item',
];

// What an input says it is: a place, or why it is none. Everything is checked (the person's page, an
// agent's call and a stored note all pass through here), and what is kept is clipped and rounded.
export function parsePlace(raw: unknown): { place: Place } | { error: string } {
  if (!isObject(raw) || typeof raw.kind !== 'string')
    return { error: `a place has a kind: one of ${PLACE_KINDS.join(', ')}` };
  const bad = (why: string) => ({ error: `a ${raw.kind} place ${why}` });
  switch (raw.kind) {
    case 'zone': {
      const spot = spotOf(raw);
      if (!spot)
        return bad(
          'needs x and y between 0 and 100, and a zone a width and a height that keep it inside',
        );
      if (raw.page !== undefined && !(whole(raw.page) && (raw.page as number) > 0))
        return bad('has a page from 1');
      if (raw.side !== undefined && raw.side !== 'before' && raw.side !== 'after')
        return bad('has a side: before or after');
      return {
        place: {
          kind: 'zone',
          ...spot,
          ...(raw.page === undefined ? {} : { page: raw.page as number }),
          ...(raw.side === undefined ? {} : { side: raw.side }),
        },
      };
    }
    case 'lines': {
      const { line, end } = raw;
      if (!whole(line) || (line as number) < 1) return bad('needs a line from 1');
      if (end !== undefined && !(whole(end) && (end as number) >= (line as number)))
        return bad('ends on or after its first line');
      if (raw.side !== 'old' && raw.side !== 'new') return bad('has a side: old or new');
      const file = clip(raw.file, 300);
      return {
        place: {
          kind: 'lines',
          ...(file === undefined ? {} : { file }),
          line: line as number,
          ...(end === undefined || end === line ? {} : { end: end as number }),
          side: raw.side,
          quote: clip(raw.quote, QUOTE_MAX) ?? '',
        },
      };
    }
    case 'text': {
      const quote = clip(raw.quote, QUOTE_MAX);
      if (quote === undefined) return bad('needs the quote');
      const { block } = raw;
      if (block !== undefined && !(whole(block) && (block as number) >= 0) && !clip(block, 120))
        return bad('has a block: its place in the document');
      return {
        place: {
          kind: 'text',
          ...(block === undefined
            ? {}
            : { block: typeof block === 'number' ? block : (clip(block, 120) as string) }),
          quote,
          ...(raw.whole === true ? { whole: true as const } : {}),
          ...(raw.removed === true ? { removed: true as const } : {}),
        },
      };
    }
    case 'cell': {
      const key = (v: unknown) => (num(v) ? v : clip(v, 120));
      const row = key(raw.row);
      const col = key(raw.col);
      if (row === undefined || col === undefined) return bad('needs a row and a column');
      const value = clip(raw.value, QUOTE_MAX);
      return { place: { kind: 'cell', row, col, ...(value === undefined ? {} : { value }) } };
    }
    case 'path': {
      const path = clip(raw.path, 300);
      if (path === undefined) return bad('needs the path');
      const value = clip(raw.value, QUOTE_MAX);
      return { place: { kind: 'path', path, ...(value === undefined ? {} : { value }) } };
    }
    case 'time': {
      if (!num(raw.seconds) || raw.seconds < 0) return bad('needs the seconds, from 0');
      if (raw.frame !== undefined && !(whole(raw.frame) && (raw.frame as number) >= 0))
        return bad('has a frame from 0');
      if (raw.round !== undefined && !(whole(raw.round) && (raw.round as number) > 0))
        return bad('has a round from 1');
      const box = raw.box === undefined ? undefined : boxOf(raw.box);
      if (raw.box !== undefined && !box) return bad('has a box inside the picture');
      return {
        place: {
          kind: 'time',
          seconds: raw.seconds,
          ...(raw.frame === undefined ? {} : { frame: raw.frame as number }),
          ...(raw.round === undefined ? {} : { round: raw.round as number }),
          ...(box ? { box } : {}),
        },
      };
    }
    case 'node': {
      const node = clip(raw.node, NODE_MAX);
      return node === undefined ? bad('needs the node') : { place: { kind: 'node', node } };
    }
    case 'item':
      return { place: { kind: 'item' } };
    default:
      return { error: `a place has a kind: one of ${PLACE_KINDS.join(', ')}` };
  }
}

// What an anchor holds of the places before the union: `seconds`, `line`, `quote`, `node`, `page`, and a
// point or zone. Enough to read the place a note written then meant.
export type LegacyFields = {
  seconds?: number;
  line?: number;
  quote?: string;
  whole?: true;
  node?: string;
  page?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
};

export type PlacedAnchor = LegacyFields & { place?: Place };

// The place of a note's anchor: the typed one it was saved with, else the one its old fields mean.
export function placeOf(anchor: PlacedAnchor): Place {
  if (anchor.place) return anchor.place;
  const { seconds, line, quote, node, page, x, y, w, h } = anchor;
  if (seconds !== undefined) {
    const box =
      x !== undefined && y !== undefined && w !== undefined && h !== undefined
        ? { x, y, w, h }
        : undefined;
    return { kind: 'time', seconds, ...(box ? { box } : {}) };
  }
  if (line !== undefined) return { kind: 'lines', line, side: 'new', quote: quote ?? '' };
  if (node !== undefined) return { kind: 'node', node };
  if (x !== undefined && y !== undefined) {
    return {
      kind: 'zone',
      x,
      y,
      ...(w === undefined || h === undefined ? {} : { w, h }),
      ...(page === undefined ? {} : { page }),
    };
  }
  if (quote !== undefined) {
    return { kind: 'text', quote, ...(anchor.whole === true ? { whole: true as const } : {}) };
  }
  return { kind: 'item' };
}

// The old fields a place implies, so what reads them (otea crop, today's desk) keeps working.
export function legacyOf(place: Place): LegacyFields {
  switch (place.kind) {
    case 'zone':
      return {
        x: place.x,
        y: place.y,
        ...(place.w === undefined || place.h === undefined ? {} : { w: place.w, h: place.h }),
        ...(place.page === undefined ? {} : { page: place.page }),
      };
    case 'lines':
      return { line: place.line, ...(place.quote === '' ? {} : { quote: place.quote }) };
    case 'text':
      return { quote: place.quote, ...(place.whole ? { whole: true as const } : {}) };
    case 'time':
      return {
        seconds: place.seconds,
        ...(place.box ? { x: place.box.x, y: place.box.y, w: place.box.w, h: place.box.h } : {}),
      };
    case 'node':
      return { node: place.node };
    default:
      return {};
  }
}

// A moment in a recording as m:ss, "1:02", with its tenth of a second when it has one, "1:02.4": in a
// clip of a few seconds, whole seconds would say little.
export function moment(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const whole = Math.floor(tenths / 10);
  const tenth = tenths % 10 ? `.${tenths % 10}` : '';
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}${tenth}`;
}

const pct = (n: number) => `${Math.round(n * 10) / 10}`;
const said = (text: string) => `"${text}"`;

// The place alone, in the agent's words: «line 12 (new side): "const port = 3000;"», «zone x 20–45%, y
// 30–60.5% (from the top left)». `crop` is the command that cuts a zone out, said beside it.
export function placeText(place: Place, crop?: string): string {
  switch (place.kind) {
    case 'zone': {
      const page = place.page === undefined ? '' : `page ${place.page}, `;
      const side = place.side === undefined ? '' : `, drawn on the ${place.side} picture`;
      if (place.w === undefined || place.h === undefined)
        return `${page}point x ${pct(place.x)}%, y ${pct(place.y)}% (from the top left${side})`;
      const cut = crop && place.page === undefined ? `; ${crop} cuts it out` : '';
      return `${page}zone x ${pct(place.x)}–${pct(place.x + place.w)}%, y ${pct(place.y)}–${pct(place.y + place.h)}% (from the top left${side}${cut})`;
    }
    case 'lines': {
      const lines =
        place.end === undefined ? `line ${place.line}` : `lines ${place.line}–${place.end}`;
      const side = place.side === 'old' ? ' (old side)' : '';
      // The file of a diff the line is in: a diff holds many, each with a line 25 of its own.
      const file = place.file === undefined ? '' : `${place.file}, `;
      return `${file}${lines}${side}${place.quote === '' ? '' : `: ${said(place.quote)}`}`;
    }
    case 'text': {
      // Kept from 0; said from 1, as the review says «paragraph 5».
      const at = typeof place.block === 'number' ? place.block + 1 : place.block;
      const block = at === undefined ? '' : `block ${at}, `;
      const what = place.removed
        ? 'in a paragraph that was removed:'
        : place.whole
          ? 'the whole paragraph'
          : 'the phrase';
      return `${block}${what} ${said(place.quote)}`;
    }
    case 'cell': {
      const value = place.value === undefined ? '' : ` (${said(place.value)})`;
      return `cell row ${place.row}, column ${place.col}${value}`;
    }
    case 'path':
      return `path ${place.path}${place.value === undefined ? '' : ` (${said(place.value)})`}`;
    case 'time': {
      const frame = place.frame === undefined ? '' : `, frame ${place.frame}`;
      const round = place.round === undefined ? '' : ` of round ${place.round}`;
      const box = place.box
        ? `, box x ${pct(place.box.x)}–${pct(place.box.x + place.box.w)}%, y ${pct(place.box.y)}–${pct(place.box.y + place.box.h)}%`
        : '';
      return `${moment(place.seconds)}${frame}${round}${box}`;
    }
    case 'node':
      return `node ${said(place.node)}`;
    case 'item':
      return 'the whole file';
  }
}

export type NoteOn = PlacedAnchor & {
  filename: string;
  partName?: string;
  // The round the note was drawn on while two were compared.
  round?: number;
};

// «file · place» of a note's anchor: the file (with its part's name), and where in it; the round it
// was drawn on, when it says one.
export function noteWhere(anchor: NoteOn, options: { crop?: string } = {}): string {
  const part = anchor.partName ? ` (${anchor.partName})` : '';
  const round = anchor.round === undefined ? '' : `, drawn on round ${anchor.round}`;
  // A source file handed in whole is its own file: it is not named a second time.
  let place = placeOf(anchor);
  if (place.kind === 'lines' && place.file === anchor.filename) {
    const { file: _itself, ...rest } = place;
    place = rest;
  }
  return `${anchor.filename}${part} · ${placeText(place, options.crop)}${round}`;
}

// The one line a note is read as: «file · place · text», or just the text when it is on no file.
export function noteLine(
  note: { text: string; anchor?: NoteOn | undefined },
  options: { crop?: string } = {},
): string {
  return note.anchor ? `${noteWhere(note.anchor, options)} · ${note.text}` : note.text;
}
