// The clock of a recording, pure: which frame a moment is, where a step lands, and how much memory a
// GIF decoded to its frames would take. A recording's rate is the one Otea read from the file (the
// hand-in's facts); a GIF's frames are timed by its own delays. Where no rate is known there is no
// frame number: the clock moves by a tenth of a second and says only the time.

export type Track = {
  // Seconds.
  duration: number;
  // Frames, when they are known.
  count: number | undefined;
  // The frame shown at a moment (from 0; past the end, the last); none when no rate is known.
  frameAt(seconds: number): number | undefined;
  // A moment inside a frame, its middle, so a player seeking there shows that frame.
  timeOf(frame: number): number;
};

// The step of the clock when the frames are unknown, in seconds.
export const BARE_STEP = 0.1;

const within = (n: number, last: number) => Math.min(Math.max(0, n), last);

export function videoTrack(duration: number, fps: number | undefined, frames?: number): Track {
  if (!fps || fps <= 0) {
    return { duration, count: undefined, frameAt: () => undefined, timeOf: () => 0 };
  }
  const count = frames && frames > 0 ? frames : Math.max(1, Math.round(duration * fps));
  return {
    duration: duration > 0 ? duration : count / fps,
    count,
    // A hair forward: 25 frames at 25 a second is the start of frame 25, not the end of 24.
    frameAt: (seconds) => within(Math.floor(seconds * fps + 1e-3), count - 1),
    timeOf: (frame) => (within(frame, count - 1) + 0.5) / fps,
  };
}

export function gifTrack(delays: readonly number[]): Track {
  const ends: number[] = [];
  let at = 0;
  for (const delay of delays) {
    at += delay;
    ends.push(at);
  }
  const count = ends.length;
  return {
    duration: at,
    count,
    frameAt: (seconds) => {
      const found = ends.findIndex((end) => seconds < end - 1e-6);
      return found < 0 ? Math.max(0, count - 1) : found;
    },
    timeOf: (frame) => {
      const n = within(frame, count - 1);
      return ((n === 0 ? 0 : (ends[n - 1] ?? 0)) + (ends[n] ?? 0)) / 2;
    },
  };
}

// Where `frames` steps from a moment lead.
export function stepTime(track: Track, seconds: number, frames: number): number {
  const at = track.frameAt(seconds);
  if (at === undefined) {
    return within(seconds + frames * BARE_STEP, Math.max(0, track.duration - 0.001));
  }
  return track.timeOf(at + frames);
}

export type GifTiming = { width: number; height: number; delays: number[] };

// The size of a GIF and the delay of each frame, by walking its blocks: not a pixel is decoded, so
// the memory it would take is known before it is taken.
export function gifTiming(bytes: Uint8Array): GifTiming | null {
  if (bytes.length < 13 || bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46) return null;
  const u16 = (at: number) => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
  const table = (packed: number) => (packed & 0x80 ? 3 * (1 << ((packed & 7) + 1)) : 0);
  const skipSubBlocks = (from: number) => {
    let at = from;
    while (at < bytes.length && bytes[at] !== 0) at += (bytes[at] ?? 0) + 1;
    return at + 1;
  };
  const delays: number[] = [];
  let delay = 0;
  let at = 13 + table(bytes[10] ?? 0);
  while (at < bytes.length) {
    const block = bytes[at];
    if (block === 0x21) {
      if (bytes[at + 1] === 0xf9 && bytes[at + 2] === 4) delay = u16(at + 4);
      at = skipSubBlocks(at + 2);
    } else if (block === 0x2c) {
      delays.push((delay < 2 ? 10 : delay) / 100);
      delay = 0;
      // The descriptor, its colour table, the code size, then the pixels.
      at = skipSubBlocks(at + 10 + table(bytes[at + 9] ?? 0) + 1);
    } else break;
  }
  return delays.length ? { width: u16(6), height: u16(8), delays } : null;
}

// The most memory the decoded frames of one GIF may take.
export const GIF_BUDGET = { desk: 192 * 1024 * 1024, phone: 64 * 1024 * 1024 };
// A GIF file larger than this is not even read into the page to be taken apart.
export const GIF_FILE_LIMIT = 40 * 1024 * 1024;

export const gifMemory = (width: number, height: number, frames: number): number =>
  width * height * 4 * frames;

// `held`: what the other GIF of a comparison already takes; the two share one limit.
export function gifPlan(
  gif: { width: number; height: number; frames: number; size: number },
  phone: boolean,
  held = 0,
): 'decode' | 'too-big' {
  if (gif.size > GIF_FILE_LIMIT) return 'too-big';
  const takes = held + gifMemory(gif.width, gif.height, gif.frames);
  return takes > (phone ? GIF_BUDGET.phone : GIF_BUDGET.desk) ? 'too-big' : 'decode';
}
