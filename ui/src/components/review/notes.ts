import type { NoteAnchorInput } from '../../api.ts';
import { language } from '../../i18n/i18n.ts';

// The notes of a review, each on the exact place it is about, whatever the kind: the model the
// reader's notes (api.ts `NoteAnchorInput`: a file, a moment, a line, a node, a page, a point or a
// zone in percent) grows into. What the server keeps today is a subset; `toInput` says which part
// of an anchor travels in it now and the rest goes in the text, so a prototype note is never lost.

export type Side = 'before' | 'after';

export type Anchor =
  // The whole file.
  | { t: 'item' }
  // A point or a zone of a picture, a page of a PDF or a diagram, in percent of it; `side` is the
  // round it was drawn on while comparing.
  | { t: 'zone'; x: number; y: number; w: number; h: number; page?: number; side?: Side }
  // A line or a range of lines of code or of a text, on its old or new side; `file` is the file of
  // a diff it is in.
  | { t: 'lines'; file?: string; line: number; end?: number; side: 'old' | 'new'; quote: string }
  // A phrase of a document, in the block it stands in.
  | { t: 'text'; block: number; quote: string }
  // A cell of a table (the row by its key), or a path of a JSON.
  | { t: 'cell'; row: string; col: string; value?: string }
  | { t: 'path'; path: string; value?: string }
  // A moment of a recording or a GIF: the time, the frame it is, the round, and a box on it.
  | { t: 'time'; seconds: number; frame: number; round: 'before' | 'after'; box?: Box }
  // A node of a diagram, by its label.
  | { t: 'node'; node: string };

export type Box = { x: number; y: number; w: number; h: number };

export type ReviewNote = {
  id: number;
  // The item of the review it is on (its key) and the file of it (the evidence id).
  item: string;
  evidence: number;
  anchor: Anchor;
  text: string;
};

const es = () => language() === 'es';

// 63.5 s at 30 fps: «01:03,50 · fotograma 1905».
export function momentWord(seconds: number, frame: number): string {
  const total = Math.max(0, seconds);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  const text = `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
  const shown = es() ? text.replace('.', ',') : text;
  return `${shown} · ${es() ? 'fotograma' : 'frame'} ${frame}`;
}

const pct = (n: number) => `${Math.round(n)} %`;

// Where a note is, in words (the list of notes, the send-back's text).
export function anchorWord(a: Anchor): string {
  const spanish = es();
  switch (a.t) {
    case 'item':
      return spanish ? 'Todo el archivo' : 'The whole file';
    case 'zone': {
      const where =
        a.w > 0 || a.h > 0
          ? `${pct(a.x)}, ${pct(a.y)} · ${pct(a.w)} × ${pct(a.h)}`
          : `${pct(a.x)}, ${pct(a.y)}`;
      const page = a.page ? `${spanish ? 'página' : 'page'} ${a.page} · ` : '';
      const side = a.side
        ? `${a.side === 'before' ? (spanish ? 'antes' : 'before') : spanish ? 'ahora' : 'now'} · `
        : '';
      return `${side}${page}${a.w > 0 || a.h > 0 ? (spanish ? 'zona ' : 'zone ') : spanish ? 'punto ' : 'point '}${where}`;
    }
    case 'lines': {
      const file = a.file ? `${a.file} · ` : '';
      const range = a.end && a.end !== a.line ? `${a.line}–${a.end}` : String(a.line);
      const side = a.side === 'old' ? (spanish ? ' (antes)' : ' (old)') : '';
      return `${file}${a.end && a.end !== a.line ? (spanish ? 'líneas ' : 'lines ') : spanish ? 'línea ' : 'line '}${range}${side}`;
    }
    case 'text':
      return `${spanish ? 'párrafo' : 'paragraph'} ${a.block + 1} · «${a.quote.length > 48 ? `${a.quote.slice(0, 47)}…` : a.quote}»`;
    case 'cell':
      return `${spanish ? 'celda' : 'cell'} ${a.col} · ${spanish ? 'fila' : 'row'} ${a.row}`;
    case 'path':
      return a.path;
    case 'time': {
      const box = a.box ? ` · ${spanish ? 'caja' : 'box'} ${pct(a.box.x)}, ${pct(a.box.y)}` : '';
      const round =
        a.round === 'before' ? (spanish ? 'ronda anterior · ' : 'earlier round · ') : '';
      return `${round}${momentWord(a.seconds, a.frame)}${box}`;
    }
    case 'node':
      return `${spanish ? 'nodo' : 'node'} «${a.node}»`;
  }
}

// The part of an anchor the server's notes take today (`NoteAnchorInput`), and the text the rest
// goes in: nothing an anchor says is dropped on the way.
export function toInput(note: ReviewNote): { text: string; anchor: NoteAnchorInput } {
  const a = note.anchor;
  const base: NoteAnchorInput = { evidence: note.evidence };
  let anchor: NoteAnchorInput = base;
  let carried = false;
  switch (a.t) {
    case 'zone':
      anchor = {
        ...base,
        x: a.x,
        y: a.y,
        ...(a.w > 0 ? { w: a.w, h: a.h } : {}),
        ...(a.page ? { page: a.page } : {}),
      };
      carried = a.side === 'before';
      break;
    case 'lines':
      anchor = { ...base, line: a.line, quote: a.quote };
      carried =
        a.side === 'old' || (a.end !== undefined && a.end !== a.line) || a.file !== undefined;
      break;
    case 'text':
      anchor = { ...base, quote: a.quote };
      break;
    case 'node':
      anchor = { ...base, node: a.node };
      break;
    case 'time':
      anchor = { ...base, seconds: a.seconds };
      carried = true;
      break;
    case 'cell':
    case 'path':
      carried = true;
      break;
    case 'item':
      break;
  }
  const text = carried ? `[${anchorWord(a)}] ${note.text}` : note.text;
  return { text, anchor };
}

let next = 1;
export const newNoteId = (): number => next++;
