import type { Anchor, Box, Side } from '../notes.ts';

// A note on a moment of a recording or a GIF, as VideoView says and reads it.

export type TimeAt = {
  seconds: number;
  // None when the recording's frame rate is unknown: no frame is said, never «fotograma 0».
  frame: number | undefined;
  pane: Side;
  box?: Box | undefined;
};

export function timeAnchor({ seconds, frame, pane, box }: TimeAt): Anchor {
  return {
    t: 'time',
    seconds,
    ...(frame === undefined ? {} : { frame }),
    round: pane,
    ...(box ? { box } : {}),
  };
}

export function readTime(anchor: Anchor): TimeAt | null {
  return anchor.t === 'time'
    ? { seconds: anchor.seconds, frame: anchor.frame, pane: anchor.round, box: anchor.box }
    : null;
}
