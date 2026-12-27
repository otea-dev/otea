// Where a note is, said once for every kind of content: one validated union by what the file is. The
// person's note on a capture is a zone, on a diff a range of lines, on prose a block and the phrase,
// on a table a cell, on JSON a path, on a recording a time and a frame, on a diagram a node, and on
// anything else the whole item (file). The notes written before it (a bare `line`, `quote`, `node`,
// `seconds`, `x` and `y`) are read as the place they meant, never rewritten (`placeOf`). The agent reads
// every note as «file · place · text», from `noteLine`.

import { quoteAgent } from './quote.ts';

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
  // A box of a diagram: its id (or its label, as pinned on the drawing), and its name when Otea
  // could tell it from the file.
  | { kind: 'node'; node: string; name?: string }
  // The whole file.
  | { kind: 'item' };

export type EdgeStyle = 'sync' | 'async' | 'secret';

// A proposed arrow has no id in the format: a note on one names it by its two ends.
export const proposedArrowId = (arrow: { from: string; to: string }): string =>
  `new:${arrow.from}->${arrow.to}`;

// What the person proposes for a diagram. The names (`name`, `fromName`, `zoneName`...) and what was
// there (`was`, `fromZone`) are Otea's reading of the file when the note was left
// (core/diagram.ts, `placeOnDiagram`); what the person wrote is in `label`, `to` and `nodeKind`.
export type Proposal =
  | {
      op: 'add-edge';
      from: string;
      to: string;
      label?: string;
      style?: EdgeStyle;
      fromName?: string;
      toName?: string;
      // Read from the file: a message of a sequence, whose strokes are said otherwise.
      sequence?: true;
    }
  | {
      op: 'add-node';
      id?: string;
      label: string;
      nodeKind?: string;
      zone?: string;
      zoneName?: string;
    }
  | { op: 'remove'; node?: string; edge?: string; zone?: string; name?: string }
  | {
      op: 'rename';
      node?: string;
      edge?: string;
      zone?: string;
      name?: string;
      to: string;
      was?: string;
    }
  // A box to another zone, or out of all of them (no `zone`).
  | {
      op: 'move-zone';
      node: string;
      zone?: string;
      name?: string;
      zoneName?: string;
      fromZone?: string;
      fromZoneName?: string;
    };

// The places only a diagram has: an arrow, and a change the person proposes. An arrow of a sequence
// is a message: its place among them, and what it says.
export type DiagramPlace =
  | { kind: 'edge'; edge: string; name?: string; message?: number; says?: string }
  | ({ kind: 'proposal' } & Proposal);

// Everything a note can be kept on. `Place` is what a viewer points at (`placeOf`).
export type AnyPlace = Place | DiagramPlace;

export type PlaceKind = AnyPlace['kind'];

// A line quoted, or a node named, as seen: trimmed, and never longer than an agent needs to find it.
export const QUOTE_MAX = 200;
export const NODE_MAX = 120;

// The id of a box, an arrow or a zone of a diagram.
export const ID_LENGTH = 64;
export const DIAGRAM_ID = new RegExp(`^[\\p{L}\\p{N}_.:#>-]{1,${ID_LENGTH}}$`, 'u');

// A box or zone as a sentence names it: its name, which is the agent's, quoted, with the id when the
// name does not say it. With no name, the id.
export const boxNamed = (id: string, name: string | undefined): string =>
  name === undefined
    ? id
    : `${quoteAgent(name)}${name.toLowerCase() === id.toLowerCase() ? '' : ` [${id}]`}`;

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
  'edge',
  'proposal',
  'item',
];

const PROPOSAL_OPS = ['add-edge', 'add-node', 'remove', 'rename', 'move-zone'] as const;

// The fields a proposal keeps, by the longest each may be: ids of the diagram, the person's words,
// and the names Otea read (an arrow's: its two ends and what it says, quoted).
const ID_MAX = 140;
const NAME_MAX = 600;

const kept = (
  raw: Record<string, unknown>,
  keys: readonly string[],
  max: number,
): Record<string, string> =>
  Object.fromEntries(
    keys.flatMap((key) => {
      const value = clip(raw[key], max);
      return value === undefined ? [] : [[key, value]];
    }),
  );

function proposalOf(raw: Record<string, unknown>): { place: DiagramPlace } | { error: string } {
  const bad = (why: string) => ({ error: `a proposal place ${why}` });
  const { op, style } = raw;
  if (!PROPOSAL_OPS.includes(op as (typeof PROPOSAL_OPS)[number]))
    return bad(`has an op: one of ${PROPOSAL_OPS.join(', ')}`);
  const has = (key: string) => clip(raw[key], ID_MAX) !== undefined;
  const targets = ['node', 'edge', 'zone'].filter(has).length;
  if (op === 'add-edge') {
    if (!has('from') || !has('to')) return bad('adds a connection from a node to a node');
    if (style !== undefined && style !== 'sync' && style !== 'async' && style !== 'secret')
      return bad('has a style: sync, async or secret');
  }
  if (op === 'add-node' && !has('label')) return bad('adds a box with a label');
  // A zone given as nothing or as a number is not «no zone»: it would take the box out of its own.
  if ((op === 'add-node' || op === 'move-zone') && raw.zone !== undefined && !has('zone'))
    return bad('names its zone by the zone’s id, or names none');
  const { id } = raw;
  if (
    op === 'add-node' &&
    id !== undefined &&
    !(typeof id === 'string' && DIAGRAM_ID.test(id.trim()))
  )
    return bad(`has an id of 1 to ${ID_LENGTH} letters, digits or _ . : - # >`);
  if ((op === 'remove' || op === 'rename') && targets !== 1)
    return bad(`says what to ${op}: one node, edge or zone`);
  if (op === 'rename' && !has('to')) return bad('renames to a new name');
  if (op === 'move-zone' && !has('node')) return bad('moves a node');
  const keys: Readonly<Record<string, readonly [readonly string[], readonly string[]]>> = {
    'add-edge': [
      ['from', 'to'],
      ['label', 'fromName', 'toName'],
    ],
    'add-node': [
      ['id', 'zone'],
      ['label', 'nodeKind', 'zoneName'],
    ],
    remove: [['node', 'edge', 'zone'], ['name']],
    rename: [
      ['node', 'edge', 'zone'],
      ['name', 'to', 'was'],
    ],
    'move-zone': [
      ['node', 'zone', 'fromZone'],
      ['name', 'zoneName', 'fromZoneName'],
    ],
  };
  const [ids, words] = keys[op as string] ?? [[], []];
  return {
    place: {
      kind: 'proposal',
      op,
      ...kept(raw, ids, ID_MAX),
      ...kept(raw, words, NAME_MAX),
      ...(op === 'add-edge' && style !== undefined ? { style } : {}),
      ...(op === 'add-edge' && raw.sequence === true ? { sequence: true } : {}),
    } as DiagramPlace,
  };
}

// What an input says it is: a place, or why it is none. Everything is checked (the person's page, an
// agent's call and a stored note all pass through here), and what is kept is clipped and rounded.
// What a viewer points at stays what a viewer points at.
export function parsePlace(raw: Place): { place: Place } | { error: string };
export function parsePlace(raw: unknown): { place: AnyPlace } | { error: string };
export function parsePlace(raw: unknown): { place: AnyPlace } | { error: string } {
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
      const name = clip(raw.name, NAME_MAX);
      return node === undefined
        ? bad('needs the node')
        : { place: { kind: 'node', node, ...(name === undefined ? {} : { name }) } };
    }
    case 'edge': {
      const edge = clip(raw.edge, ID_MAX);
      const name = clip(raw.name, NAME_MAX);
      const says = clip(raw.says, NAME_MAX);
      const { message } = raw;
      return edge === undefined
        ? bad('needs the edge')
        : {
            place: {
              kind: 'edge',
              edge,
              ...(name === undefined ? {} : { name }),
              ...(whole(message) && (message as number) > 0 ? { message: message as number } : {}),
              ...(says === undefined ? {} : { says }),
            },
          };
    }
    case 'proposal':
      return proposalOf(raw);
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

export type PlacedAnchor = LegacyFields & { place?: AnyPlace };

// A node as a viewer pins it: by its label when Otea read one.
const pin = (node: string): Place => ({ kind: 'node', node });

// Where a viewer points for a note: the place it was saved with, else the one its old fields mean.
// An arrow and a change proposed on a diagram have no pin of their own yet: the box a proposal is
// about, by its id, else the whole file.
export function placeOf(anchor: PlacedAnchor): Place {
  const { place } = anchor;
  if (place) {
    if (place.kind === 'edge') return { kind: 'item' };
    if (place.kind === 'proposal')
      return 'node' in place && place.node !== undefined ? pin(place.node) : { kind: 'item' };
    return place.kind === 'node' ? pin(place.name ?? place.node) : place;
  }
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
export function legacyOf(place: AnyPlace): LegacyFields {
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
      return { node: place.name ?? place.node };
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

// An arrow’s name comes quoted already (core/diagram.ts): ends and label.
const connection = (edge: string, name: string | undefined) =>
  name === undefined ? `connection ${edge}` : `connection ${name} (id ${edge})`;

// What the person proposes, as one sentence an agent can act on.
function proposalText(change: Proposal): string {
  switch (change.op) {
    case 'add-edge': {
      const label = change.label === undefined ? '' : `, labelled ${said(change.label)}`;
      const style =
        change.style === undefined || change.style === 'sync' ? '' : ` (${change.style})`;
      return `New connection: ${boxNamed(change.from, change.fromName)} → ${boxNamed(change.to, change.toName)}${label}${style}`;
    }
    case 'add-node': {
      const kind = change.nodeKind === undefined ? '' : ` (${change.nodeKind})`;
      const zone =
        change.zone === undefined ? '' : ` in zone ${boxNamed(change.zone, change.zoneName)}`;
      const id =
        change.id === undefined || change.id.toLowerCase() === change.label.toLowerCase()
          ? ''
          : ` [id ${change.id}]`;
      return `New box ${said(change.label)}${kind}${zone}${id}`;
    }
    case 'move-zone': {
      const box = `box ${boxNamed(change.node, change.name)}`;
      const from =
        change.fromZone === undefined ? undefined : boxNamed(change.fromZone, change.fromZoneName);
      if (change.zone === undefined)
        return `Move ${box} out of ${from === undefined ? 'its zone' : `zone ${from}`}`;
      const left = from === undefined ? 'into' : `from zone ${from} to`;
      return `Move ${box} ${left} zone ${boxNamed(change.zone, change.zoneName)}`;
    }
    default: {
      const target =
        change.node !== undefined
          ? `box ${boxNamed(change.node, change.name)}`
          : change.zone !== undefined
            ? `zone ${boxNamed(change.zone, change.name)}`
            : connection(change.edge ?? '', change.name);
      if (change.op === 'remove') return `Remove ${target}`;
      if (change.edge === undefined) return `Rename ${target} to ${said(change.to)}`;
      const was = change.was === undefined ? '' : ` from ${quoteAgent(change.was)}`;
      return `Relabel ${target}${was} to ${said(change.to)}`;
    }
  }
}

// The person's own words in a proposed change: what a box or an arrow is to say, and its kind.
export function proposalWords(place: AnyPlace | undefined): string[] {
  if (place?.kind !== 'proposal') return [];
  const words =
    place.op === 'add-node'
      ? [place.label, place.nodeKind]
      : place.op === 'add-edge'
        ? [place.label]
        : place.op === 'rename'
          ? [place.to]
          : [];
  return words.filter((each): each is string => each !== undefined);
}

// A place of a diagram Otea could name, which says by itself what the note is about; else undefined.
export function diagramSaid(anchor: PlacedAnchor): string | undefined {
  const { place } = anchor;
  if (!place) return undefined;
  if (place.kind === 'edge' || place.kind === 'proposal') return placeText(place);
  return place.kind === 'node' && place.name !== undefined ? placeText(place) : undefined;
}

// The place alone, in the agent's words: «line 12 (new side): "const port = 3000;"», «zone x 20–45%, y
// 30–60.5% (from the top left)». `crop` is the command that cuts a zone out, said beside it.
export function placeText(place: AnyPlace, crop?: string): string {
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
      return place.name === undefined
        ? `node ${said(place.node)}`
        : `box ${boxNamed(place.node, place.name)}`;
    case 'edge':
      return connection(place.edge, place.name);
    case 'proposal':
      return proposalText(place);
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
  let place: AnyPlace = anchor.place ?? placeOf(anchor);
  if (place.kind === 'lines' && place.file === anchor.filename) {
    const { file: _itself, ...rest } = place;
    place = rest;
  }
  return `${anchor.filename}${part} · ${placeText(place, options.crop)}${round}`;
}

// The one line a note is read as: «file · place · text», or just the text when it is on no file. A
// change proposed on a diagram may come with no words: its place says it.
export function noteLine(
  note: { text: string; anchor?: NoteOn | undefined },
  options: { crop?: string } = {},
): string {
  if (!note.anchor) return note.text;
  const where = noteWhere(note.anchor, options);
  return note.text.trim() === '' ? where : `${where} · ${note.text}`;
}
