// The smallest MP4 that holds one H.264 track, for what the browser's own encoder gives: all the
// samples in one run, then the index of them.

export type Sample = { data: Uint8Array; key: boolean };
export type Track = {
  width: number;
  height: number;
  fps: number;
  // The encoder's `decoderConfig.description`: the avcC record.
  avcc: Uint8Array;
  samples: readonly Sample[];
};

const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u16 = (v: number) => [(v >>> 8) & 255, v & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

type Part = number[] | Uint8Array;

function box(type: string, ...parts: Part[]): Uint8Array<ArrayBuffer> {
  const length = 8 + parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(length);
  out.set(u32(length), 0);
  out.set(ascii(type), 4);
  let at = 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
// A box with a version and flags.
const full = (type: string, flags: number, ...parts: Part[]) => box(type, u32(flags), ...parts);

const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

export function mp4({ width, height, fps, avcc, samples }: Track): Uint8Array<ArrayBuffer> {
  const scale = fps * 1000;
  const tick = 1000;
  const duration = samples.length * tick;
  const movie = Math.round((samples.length * 1000) / fps);
  const ftyp = box('ftyp', ascii('isom'), u32(512), ascii('isomiso2avc1mp41'));
  const mdat = box('mdat', ...samples.map((s) => s.data));
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
  const entry = box(
    'avc1',
    [0, 0, 0, 0, 0, 0],
    u16(1),
    new Array(16).fill(0),
    u16(width),
    u16(height),
    u32(0x480000),
    u32(0x480000),
    u32(0),
    u16(1),
    new Array(32).fill(0),
    u16(24),
    u16(0xffff),
    box('avcC', avcc),
  );
  const stbl = box(
    'stbl',
    full('stsd', 0, u32(1), entry),
    full('stts', 0, u32(1), u32(samples.length), u32(tick)),
    full('stss', 0, u32(keys.length), keys.flatMap(u32)),
    full('stsc', 0, u32(1), u32(1), u32(samples.length), u32(1)),
    full(
      'stsz',
      0,
      u32(0),
      u32(samples.length),
      samples.flatMap((s) => u32(s.data.length)),
    ),
    // The one chunk starts after ftyp and the 8 bytes of mdat's head.
    full('stco', 0, u32(1), u32(ftyp.length + 8)),
  );
  const trak = box(
    'trak',
    full(
      'tkhd',
      3,
      u32(0),
      u32(0),
      u32(1),
      u32(0),
      u32(movie),
      u32(0),
      u32(0),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      MATRIX,
      u32(width * 65536),
      u32(height * 65536),
    ),
    box(
      'mdia',
      full('mdhd', 0, u32(0), u32(0), u32(scale), u32(duration), u16(0x55c4), u16(0)),
      full('hdlr', 0, u32(0), ascii('vide'), u32(0), u32(0), u32(0), ascii('video'), [0]),
      box(
        'minf',
        full('vmhd', 1, u16(0), u16(0), u16(0), u16(0)),
        box('dinf', full('dref', 0, u32(1), full('url ', 1))),
        stbl,
      ),
    ),
  );
  const moov = box(
    'moov',
    full(
      'mvhd',
      0,
      u32(0),
      u32(0),
      u32(1000),
      u32(movie),
      u32(0x10000),
      u16(0x100),
      u16(0),
      u32(0),
      u32(0),
      MATRIX,
      new Array(24).fill(0),
      u32(2),
    ),
    trak,
  );
  const out = new Uint8Array(ftyp.length + mdat.length + moov.length);
  out.set(ftyp);
  out.set(mdat, ftyp.length);
  out.set(moov, ftyp.length + mdat.length);
  return out;
}
