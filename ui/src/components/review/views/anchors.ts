import type { Box, Place } from '../../../../../src/core/note-place.ts';
import type { NoteAnchorInput } from '../../../api.ts';
import { type Anchor, momentWord, type Side } from '../notes.ts';
import { mv } from '../words-media.ts';

// The places M6 puts notes on, in one file: the review's anchors (notes.ts) and the server's typed
// place (core/note-place.ts) meet here and nowhere else.

export type TimeAt = {
  seconds: number;
  // None when the recording's frame rate is unknown.
  frame: number | undefined;
  pane: Side;
  box?: Box | undefined;
};

// A moment with no frame number. The review's time anchor cannot say one (its frame is required, and
// «fotograma 0» would be untrue), so until notes.ts takes an optional frame it is an anchor whose
// words are the time alone; what it stands for is kept here, by the anchor itself.
const bare = new WeakMap<Anchor, TimeAt>();

export function timeAnchor({ seconds, frame, pane, box }: TimeAt): Anchor {
  if (frame !== undefined) {
    return { t: 'time', seconds, frame, round: pane, ...(box ? { box } : {}) };
  }
  const time = momentWord(seconds, 0).split(' · ')[0] ?? '';
  const anchor: Anchor = {
    t: 'path',
    path: mv(pane === 'before' ? 'video.moment.before' : 'video.moment', { time }),
  };
  bare.set(anchor, { seconds, frame: undefined, pane, box });
  return anchor;
}

export function readTime(anchor: Anchor): TimeAt | null {
  if (anchor.t === 'time') {
    return { seconds: anchor.seconds, frame: anchor.frame, pane: anchor.round, box: anchor.box };
  }
  return bare.get(anchor) ?? null;
}

function placeFor(anchor: Anchor, rounds: { after: number; before?: number | undefined }): Place {
  const time = readTime(anchor);
  if (time) {
    const round = time.pane === 'before' ? rounds.before : rounds.after;
    return {
      kind: 'time',
      seconds: time.seconds,
      ...(time.frame === undefined ? {} : { frame: time.frame }),
      ...(round ? { round } : {}),
      ...(time.box ? { box: time.box } : {}),
    };
  }
  switch (anchor.t) {
    case 'zone': {
      const { x, y, w, h, page, side } = anchor;
      return {
        kind: 'zone',
        x,
        y,
        ...(w > 0 && h > 0 ? { w, h } : {}),
        ...(page ? { page } : {}),
        ...(side ? { side } : {}),
      };
    }
    case 'lines': {
      const { file, line, end, side, quote } = anchor;
      return {
        kind: 'lines',
        line,
        side,
        quote,
        ...(file ? { file } : {}),
        ...(end ? { end } : {}),
      };
    }
    case 'text':
      return { kind: 'text', block: anchor.block, quote: anchor.quote };
    case 'cell':
      return {
        kind: 'cell',
        row: anchor.row,
        col: anchor.col,
        ...(anchor.value ? { value: anchor.value } : {}),
      };
    case 'path':
      return {
        kind: 'path',
        path: anchor.path,
        ...(anchor.value ? { value: anchor.value } : {}),
      };
    case 'node':
      return { kind: 'node', node: anchor.node };
    default:
      return { kind: 'item' };
  }
}

export function noteInput(
  note: { evidence: number; anchor: Anchor },
  rounds: { after: number; before?: number | undefined },
): NoteAnchorInput & { place: Place } {
  return { evidence: note.evidence, place: placeFor(note.anchor, rounds) };
}
