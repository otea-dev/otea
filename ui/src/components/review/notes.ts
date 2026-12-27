import type { ItemNote } from '../../../../src/core/board/notes.ts';
import { type AnyPlace, type Proposal, placeOf } from '../../../../src/core/note-place.ts';
import type { NoteAnchorInput } from '../../api.ts';
import { language } from '../../i18n/i18n.ts';
import type { ReaderPick } from '../evidence/reader-pick.ts';
import { noteSaid, proposalSay } from './diagram-say.ts';

// Where a note of the review is, as the views say it (`Anchor`) and as it is kept (the typed `Place`
// of core/note-place.ts, the one every surface and the agent read). The two hold the same kinds; an
// anchor names the two compared sides where a place names rounds.

export type Side = 'before' | 'after';

export type Box = { x: number; y: number; w: number; h: number };

export type Anchor =
  // The whole file.
  | { t: 'item' }
  // A point (no size) or a zone of a picture, a page of a PDF or a diagram, in percent of it; `side`
  // is the picture it was drawn on while comparing.
  | { t: 'zone'; x: number; y: number; w: number; h: number; page?: number; side?: Side }
  // A line or a range of lines of code or of a text, on its old or new side; `file` is the file of
  // a diff it is in.
  | { t: 'lines'; file?: string; line: number; end?: number; side: 'old' | 'new'; quote: string }
  // A phrase of a document, in the block it stands in; `removed` when the round took it out.
  | { t: 'text'; block: number; quote: string; removed?: true }
  // A cell of a table (the row by its key), or a path of a JSON.
  | { t: 'cell'; row: string; col: string; value?: string }
  | { t: 'path'; path: string; value?: string }
  // A moment of a recording or a GIF: the time, the frame it is (none when the recording's rate is
  // unknown), the side, and a box on it.
  | { t: 'time'; seconds: number; frame?: number; round: Side; box?: Box }
  // A node of a diagram, by its id or (pinned on the still drawing) its label; an arrow; and a
  // change the person proposes, which says itself and may come with no words.
  | { t: 'node'; node: string; name?: string }
  | { t: 'edge'; edge: string; name?: string; message?: number; says?: string }
  | { t: 'proposal'; proposal: Proposal };

export type ReviewNote = {
  // The number of the note on the item.
  id: number;
  // The item of the review it is on (its key; none when it is on no file) and the file of it.
  item?: string;
  evidence?: number;
  anchor: Anchor;
  text: string;
  // Still to go with this review: it can be changed or taken back.
  pending: boolean;
  // Written on an earlier version of the item's file: its `evidence` is that file.
  earlier?: true;
  // The round of the item it was written in.
  round?: number;
};

export type Rounds = { round: number; priorRound?: number };

export function placeFrom(a: Anchor, rounds: Rounds): AnyPlace {
  switch (a.t) {
    case 'item':
      return { kind: 'item' };
    case 'zone':
      return {
        kind: 'zone',
        x: a.x,
        y: a.y,
        ...(a.w > 0 && a.h > 0 ? { w: a.w, h: a.h } : {}),
        ...(a.page ? { page: a.page } : {}),
        ...(a.side ? { side: a.side } : {}),
      };
    case 'lines':
      return {
        kind: 'lines',
        ...(a.file === undefined ? {} : { file: a.file }),
        line: a.line,
        ...(a.end === undefined ? {} : { end: a.end }),
        side: a.side,
        quote: a.quote,
      };
    case 'text':
      return {
        kind: 'text',
        block: a.block,
        quote: a.quote,
        ...(a.removed ? { removed: true as const } : {}),
      };
    case 'cell':
      return {
        kind: 'cell',
        row: a.row,
        col: a.col,
        ...(a.value === undefined ? {} : { value: a.value }),
      };
    case 'path':
      return { kind: 'path', path: a.path, ...(a.value === undefined ? {} : { value: a.value }) };
    case 'time': {
      const round = a.round === 'before' ? rounds.priorRound : rounds.round;
      return {
        kind: 'time',
        seconds: a.seconds,
        ...(a.frame === undefined ? {} : { frame: a.frame }),
        ...(round ? { round } : {}),
        ...(a.box ? { box: a.box } : {}),
      };
    }
    case 'node':
      return { kind: 'node', node: a.node };
    case 'edge':
      return { kind: 'edge', edge: a.edge };
    case 'proposal':
      return { kind: 'proposal', ...a.proposal };
  }
}

export function anchorFrom(place: AnyPlace, rounds: Rounds): Anchor {
  switch (place.kind) {
    case 'edge':
      return {
        t: 'edge',
        edge: place.edge,
        ...(place.name ? { name: place.name } : {}),
        ...(place.message ? { message: place.message } : {}),
        ...(place.says ? { says: place.says } : {}),
      };
    case 'proposal': {
      const { kind: _, ...proposal } = place;
      return { t: 'proposal', proposal };
    }
    case 'item':
      return { t: 'item' };
    case 'zone':
      return {
        t: 'zone',
        x: place.x,
        y: place.y,
        w: place.w ?? 0,
        h: place.h ?? 0,
        ...(place.page === undefined ? {} : { page: place.page }),
        ...(place.side === undefined ? {} : { side: place.side }),
      };
    case 'lines':
      return {
        t: 'lines',
        ...(place.file === undefined ? {} : { file: place.file }),
        line: place.line,
        ...(place.end === undefined ? {} : { end: place.end }),
        side: place.side,
        quote: place.quote,
      };
    case 'text':
      return {
        t: 'text',
        block: Number(place.block ?? 0) || 0,
        quote: place.quote,
        ...(place.removed ? { removed: true as const } : {}),
      };
    case 'cell':
      return {
        t: 'cell',
        row: String(place.row),
        col: String(place.col),
        ...(place.value === undefined ? {} : { value: place.value }),
      };
    case 'path':
      return {
        t: 'path',
        path: place.path,
        ...(place.value === undefined ? {} : { value: place.value }),
      };
    case 'time':
      return {
        t: 'time',
        seconds: place.seconds,
        ...(place.frame === undefined ? {} : { frame: place.frame }),
        round: place.round !== undefined && place.round === rounds.priorRound ? 'before' : 'after',
        ...(place.box ? { box: place.box } : {}),
      };
    case 'node':
      return { t: 'node', node: place.node, ...(place.name ? { name: place.name } : {}) };
  }
}

// What the server takes of a note on this anchor of a file: the typed place, and the round it was
// drawn on when it was the earlier picture.
export function noteAnchor(evidence: number, anchor: Anchor, rounds: Rounds): NoteAnchorInput {
  const earlier =
    (anchor.t === 'zone' && anchor.side === 'before') ||
    (anchor.t === 'time' && anchor.round === 'before');
  return {
    evidence,
    place: placeFrom(anchor, rounds),
    ...(earlier && rounds.priorRound ? { round: rounds.priorRound } : {}),
  };
}

// The place a note's cite or a proof chip on the page names, for the review to open on it.
export function anchorOfPick(pick: ReaderPick, rounds: Rounds): Anchor {
  const { cited, phrase: _phrase, ...legacy } = pick;
  return anchorFrom(cited ?? placeOf(legacy), rounds);
}

// The place a note was kept with: an arrow and a proposed change keep their own, which `placeOf`
// (what a viewer pins) has no pin for.
const keptPlace = (anchor: NonNullable<ItemNote['anchor']>): AnyPlace =>
  anchor.place?.kind === 'edge' || anchor.place?.kind === 'proposal'
    ? anchor.place
    : placeOf(anchor);

// A note kept on the item, as the review draws it.
export function noteFrom(
  note: ItemNote,
  item: (evidence: number) => { key: string; rounds: Rounds } | undefined,
  pending: boolean,
): ReviewNote {
  const evidence = note.anchor?.evidence;
  const on = evidence === undefined ? undefined : item(evidence);
  return {
    id: note.note,
    ...(on ? { item: on.key } : {}),
    ...(evidence === undefined ? {} : { evidence }),
    anchor: note.anchor
      ? anchorFrom(keptPlace(note.anchor), on?.rounds ?? { round: 0 })
      : { t: 'item' },
    text: noteSaid(note.text, note.anchor?.place),
    pending,
    round: note.round,
  };
}

const es = () => language() === 'es';

// 63.5 s at 30 fps: «01:03,50 · fotograma 1905»; with no known frame, the time alone.
export function momentWord(seconds: number, frame?: number): string {
  const total = Math.max(0, seconds);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  const text = `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
  const shown = es() ? text.replace('.', ',') : text;
  return frame === undefined ? shown : `${shown} · ${es() ? 'fotograma' : 'frame'} ${frame}`;
}

// Where a note is, in words (the list of notes).
export function anchorWord(a: Anchor): string {
  const spanish = es();
  switch (a.t) {
    case 'item':
      return spanish ? 'Todo el archivo' : 'The whole file';
    case 'zone': {
      // The mark itself says where, on the picture; agents read the exact place in the CLI.
      const zone = a.w > 0 || a.h > 0;
      const page = a.page ? `${spanish ? 'página' : 'page'} ${a.page} · ` : '';
      const side = a.side
        ? `${a.side === 'before' ? (spanish ? 'antes' : 'before') : spanish ? 'ahora' : 'now'} · `
        : '';
      const what = zone
        ? spanish
          ? 'zona marcada'
          : 'marked area'
        : spanish
          ? 'punto marcado'
          : 'marked point';
      return `${side}${page}${what}`;
    }
    case 'lines': {
      const file = a.file ? `${a.file} · ` : '';
      const many = !!a.end && a.end !== a.line;
      const range = many ? `${a.line}–${a.end}` : String(a.line);
      const side = a.side === 'old' ? (spanish ? ' (antes)' : ' (old)') : '';
      return `${file}${many ? (spanish ? 'líneas ' : 'lines ') : spanish ? 'línea ' : 'line '}${range}${side}`;
    }
    case 'text': {
      const paragraph = spanish
        ? a.removed
          ? 'párrafo quitado'
          : 'párrafo'
        : a.removed
          ? 'removed paragraph'
          : 'paragraph';
      return `${paragraph} ${a.block + 1} · «${a.quote.length > 48 ? `${a.quote.slice(0, 47)}…` : a.quote}»`;
    }
    case 'cell':
      return `${spanish ? 'celda' : 'cell'} ${a.col} · ${spanish ? 'fila' : 'row'} ${a.row}`;
    case 'path':
      return a.path;
    case 'time': {
      const box = a.box ? ` · ${spanish ? 'zona marcada' : 'marked area'}` : '';
      const round =
        a.round === 'before' ? (spanish ? 'ronda anterior · ' : 'earlier round · ') : '';
      return `${round}${momentWord(a.seconds, a.frame)}${box}`;
    }
    case 'node':
      return `${spanish ? 'caja' : 'box'} «${a.name ?? a.node}»`;
    case 'edge': {
      // A message of a sequence is named by what it says, or else by its place among them.
      if (a.message !== undefined)
        return `${spanish ? 'mensaje' : 'message'} ${a.says ? `«${a.says}»` : a.message}`;
      return `${spanish ? 'conexión' : 'connection'} ${a.name ?? a.edge}`;
    }
    case 'proposal':
      return proposalSay(a.proposal);
  }
}
