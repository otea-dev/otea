// What a picture, a recording or a PDF says of itself, read from its own bytes with no tool (the
// facts of a file attached, app/facts.ts): sizes, density, frames, duration, pages. Nothing here
// runs or draws a file; a header is read and a failure says nothing (undefined), never throws.

export type Density = { x: number; y: number };

export type PictureFacts = {
  width: number;
  height: number;
  // Dots per inch, when the file says it.
  density?: Density;
};

const INCH_PER_METER = 0.0254;
const INCH_PER_CM = 2.54;

const isPng = (b: Uint8Array) =>
  b.length > 24 &&
  b[0] === 0x89 &&
  b[1] === 0x50 &&
  b[2] === 0x4e &&
  b[3] === 0x47 &&
  b[4] === 0x0d &&
  b[5] === 0x0a &&
  b[6] === 0x1a &&
  b[7] === 0x0a;

const isJpeg = (b: Uint8Array) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8;

const isGif = (b: Uint8Array) =>
  b.length > 13 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38;

const ascii = (b: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...b.subarray(at, at + length));

const isWebp = (b: Uint8Array) =>
  b.length > 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP';

// The container a picture's bytes are, by its signature and never by its name.
export type PictureFormat = 'png' | 'jpeg' | 'gif' | 'webp';

export function pictureFormat(bytes: Uint8Array): PictureFormat | undefined {
  if (isPng(bytes)) return 'png';
  if (isJpeg(bytes)) return 'jpeg';
  if (isGif(bytes)) return 'gif';
  if (isWebp(bytes)) return 'webp';
  return undefined;
}

const dpi = (x: number, y: number): Density | undefined =>
  x > 0 && y > 0 ? { x: Math.round(x), y: Math.round(y) } : undefined;

function pngFacts(bytes: Buffer): PictureFacts | undefined {
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width === 0 || height === 0) return undefined;
  let density: Density | undefined;
  let turned = false;
  // Chunks: length, type, data, crc. pHYs comes before the first IDAT, and an eXIf that a browser
  // follows too.
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const type = ascii(bytes, at + 4, 4);
    if (type === 'pHYs' && length === 9 && bytes[at + 16] === 1) {
      density = dpi(
        bytes.readUInt32BE(at + 8) * INCH_PER_METER,
        bytes.readUInt32BE(at + 12) * INCH_PER_METER,
      );
    }
    if (type === 'eXIf') turned = sideways(bytes.subarray(at + 8, at + 8 + length));
    if (type === 'IDAT' || type === 'IEND') break;
    at += 12 + length;
  }
  return asSeen(width, height, density, turned);
}

// The size the person sees, and the density along the same sides.
function asSeen(
  width: number,
  height: number,
  density: Density | undefined,
  turned: boolean,
): PictureFacts {
  const size = turned ? { width: height, height: width } : { width, height };
  const dots = density && turned ? { x: density.y, y: density.x } : density;
  return { ...size, ...(dots ? { density: dots } : {}) };
}

// Whether an EXIF block (its TIFF bytes) says the picture is drawn lying on its side: orientations 5
// to 8 of IFD0's tag 0x0112. A browser draws a JPEG or PNG so, with its width and height swapped; a
// WebP it does not turn.
function sideways(tiff: Buffer): boolean {
  if (tiff.length < 8) return false;
  const big = ascii(tiff, 0, 2) === 'MM';
  const u16 = (at: number) => (big ? tiff.readUInt16BE(at) : tiff.readUInt16LE(at));
  const first = big ? tiff.readUInt32BE(4) : tiff.readUInt32LE(4);
  if (first + 2 > tiff.length) return false;
  for (let at = first + 2, n = u16(first); n > 0 && at + 12 <= tiff.length; at += 12, n--)
    if (u16(at) === 0x0112) return u16(at + 8) >= 5 && u16(at + 8) <= 8;
  return false;
}

function jpegFacts(bytes: Buffer): PictureFacts | undefined {
  let density: Density | undefined;
  let turned = false;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) {
      at += 1;
      continue;
    }
    const marker = bytes[at + 1] ?? 0;
    // Fill bytes, and markers with no length.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = bytes.readUInt16BE(at + 2);
    if (marker === 0xe1 && ascii(bytes, at + 4, 4) === 'Exif')
      turned ||= sideways(bytes.subarray(at + 10, at + 2 + length));
    // JFIF: units (1 dots per inch, 2 per cm), then the two densities.
    if (marker === 0xe0 && ascii(bytes, at + 4, 4) === 'JFIF' && length >= 16) {
      const unit = bytes[at + 11];
      const x = bytes.readUInt16BE(at + 12);
      const y = bytes.readUInt16BE(at + 14);
      if (unit === 1) density = dpi(x, y);
      else if (unit === 2) density = dpi(x * INCH_PER_CM, y * INCH_PER_CM);
    }
    const frame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame && at + 9 <= bytes.length) {
      const height = bytes.readUInt16BE(at + 5);
      const width = bytes.readUInt16BE(at + 7);
      if (width === 0 || height === 0) return undefined;
      return asSeen(width, height, density, turned);
    }
    if (marker === 0xda || marker === 0xd9) return undefined;
    at += 2 + length;
  }
  return undefined;
}

function gifFacts(bytes: Buffer): PictureFacts | undefined {
  const width = bytes.readUInt16LE(6);
  const height = bytes.readUInt16LE(8);
  return width === 0 || height === 0 ? undefined : { width, height };
}

function webpFacts(bytes: Buffer): PictureFacts | undefined {
  const chunk = ascii(bytes, 12, 4);
  let width = 0;
  let height = 0;
  if (chunk === 'VP8X') {
    width = 1 + bytes.readUIntLE(24, 3);
    height = 1 + bytes.readUIntLE(27, 3);
  } else if (chunk === 'VP8 ') {
    width = bytes.readUInt16LE(26) & 0x3fff;
    height = bytes.readUInt16LE(28) & 0x3fff;
  } else if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    width = 1 + (bits & 0x3fff);
    height = 1 + ((bits >> 14) & 0x3fff);
  }
  return width === 0 || height === 0 ? undefined : { width, height };
}

// The size and density a picture's header gives; undefined for bytes that are none of the four formats a
// browser draws or whose header does not hold a size.
export function pictureFacts(bytes: Buffer): PictureFacts | undefined {
  try {
    const format = pictureFormat(bytes);
    if (format === 'png') return pngFacts(bytes);
    if (format === 'jpeg') return jpegFacts(bytes);
    if (format === 'gif') return gifFacts(bytes);
    if (format === 'webp') return webpFacts(bytes);
  } catch {
    return undefined;
  }
  return undefined;
}

export type GifFacts = {
  width: number;
  height: number;
  frames: number;
  // Seconds, the way a browser plays it (a delay under 2 hundredths is 10).
  duration: number;
  // 0: for ever.
  loops?: number;
};

// The frames of a GIF, counted by walking its blocks (never decoding a pixel).
export function gifAnimation(bytes: Buffer): GifFacts | undefined {
  if (!isGif(bytes)) return undefined;
  try {
    const picture = gifFacts(bytes);
    if (!picture) return undefined;
    let at = 13;
    const flags = bytes[10] ?? 0;
    if (flags & 0x80) at += 3 * 2 ** ((flags & 7) + 1);
    let frames = 0;
    let centis = 0;
    let delay = 0;
    let loops: number | undefined;
    const skipBlocks = () => {
      while (at < bytes.length) {
        const size = bytes[at] ?? 0;
        at += 1 + size;
        if (size === 0) return;
      }
    };
    const done = (): GifFacts | undefined =>
      frames > 0
        ? {
            ...picture,
            frames,
            duration: centis / 100,
            ...(loops === undefined ? {} : { loops }),
          }
        : undefined;
    while (at < bytes.length) {
      const block = bytes[at];
      if (block === 0x3b) break;
      if (block === 0x21) {
        const label = bytes[at + 1];
        if (label === 0xf9 && bytes[at + 2] === 4) delay = bytes.readUInt16LE(at + 4);
        if (label === 0xff && ascii(bytes, at + 3, 11) === 'NETSCAPE2.0' && bytes[at + 14] === 3) {
          loops = bytes.readUInt16LE(at + 16);
        }
        at += 2;
        skipBlocks();
      } else if (block === 0x2c) {
        const local = bytes[at + 9] ?? 0;
        at += 10;
        if (local & 0x80) at += 3 * 2 ** ((local & 7) + 1);
        at += 1;
        skipBlocks();
        frames += 1;
        centis += delay < 2 ? 10 : delay;
        delay = 0;
      } else {
        return done();
      }
    }
    return done();
  } catch {
    return undefined;
  }
}

export type VideoFacts = {
  width?: number;
  height?: number;
  // Seconds.
  duration: number;
  frames?: number;
  fps?: number;
};

type Box = { type: string; start: number; end: number; body: number };

function* boxes(bytes: Buffer, from: number, to: number): Generator<Box> {
  let at = from;
  while (at + 8 <= to) {
    let size = bytes.readUInt32BE(at);
    const type = ascii(bytes, at + 4, 4);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = Number(bytes.readBigUInt64BE(at + 8));
      body = at + 16;
    } else if (size === 0) size = to - at;
    if (size < body - at || at + size > to) return;
    yield { type, start: at, end: at + size, body };
    at += size;
  }
}

function child(bytes: Buffer, parent: Box, type: string): Box | undefined {
  for (const box of boxes(bytes, parent.body, parent.end)) if (box.type === type) return box;
  return undefined;
}

// The time scale and the length a movie or media header holds.
function timing(bytes: Buffer, header: Box): { scale: number; length: number } | undefined {
  const version = bytes[header.body];
  if (version === 1) {
    if (header.body + 32 > header.end) return undefined;
    return {
      scale: bytes.readUInt32BE(header.body + 20),
      length: Number(bytes.readBigUInt64BE(header.body + 24)),
    };
  }
  if (header.body + 20 > header.end) return undefined;
  return {
    scale: bytes.readUInt32BE(header.body + 12),
    length: bytes.readUInt32BE(header.body + 16),
  };
}

// The duration, size and frames of an MP4 or QuickTime movie, read from its boxes. WebM and the like are
// left to ffprobe.
export function movieFacts(bytes: Buffer): VideoFacts | undefined {
  try {
    if (bytes.length < 16) return undefined;
    const ftyp = ascii(bytes, 4, 4);
    if (ftyp !== 'ftyp' && ftyp !== 'moov' && ftyp !== 'wide' && ftyp !== 'mdat') return undefined;
    let moov: Box | undefined;
    for (const box of boxes(bytes, 0, bytes.length)) {
      if (box.type === 'moov') {
        moov = box;
        break;
      }
    }
    if (!moov) return undefined;
    const header = child(bytes, moov, 'mvhd');
    const movie = header && timing(bytes, header);
    let width: number | undefined;
    let height: number | undefined;
    let frames: number | undefined;
    let videoSeconds: number | undefined;
    for (const trak of boxes(bytes, moov.body, moov.end)) {
      if (trak.type !== 'trak') continue;
      const mdia = child(bytes, trak, 'mdia');
      const handler = mdia && child(bytes, mdia, 'hdlr');
      if (!mdia || !handler || ascii(bytes, handler.body + 8, 4) !== 'vide') continue;
      const tkhd = child(bytes, trak, 'tkhd');
      if (tkhd) {
        const at = tkhd.body + (bytes[tkhd.body] === 1 ? 88 : 76);
        if (at + 8 <= tkhd.end) {
          width = Math.round(bytes.readUInt32BE(at) / 65536);
          height = Math.round(bytes.readUInt32BE(at + 4) / 65536);
        }
      }
      const media = child(bytes, mdia, 'mdhd');
      const clock = media && timing(bytes, media);
      const stbl = child(bytes, mdia, 'minf');
      const table = stbl && child(bytes, stbl, 'stbl');
      const stts = table && child(bytes, table, 'stts');
      if (stts && stts.body + 8 <= stts.end) {
        const entries = bytes.readUInt32BE(stts.body + 4);
        let samples = 0;
        let ticks = 0;
        for (let i = 0; i < entries && stts.body + 8 + (i + 1) * 8 <= stts.end; i++) {
          const count = bytes.readUInt32BE(stts.body + 8 + i * 8);
          samples += count;
          ticks += count * bytes.readUInt32BE(stts.body + 12 + i * 8);
        }
        frames = samples;
        if (clock && clock.scale > 0 && ticks > 0) videoSeconds = ticks / clock.scale;
      } else if (clock && clock.scale > 0) videoSeconds = clock.length / clock.scale;
      break;
    }
    const total = movie && movie.scale > 0 ? movie.length / movie.scale : videoSeconds;
    if (total === undefined || !Number.isFinite(total)) return undefined;
    const seconds = videoSeconds ?? total;
    const fps =
      frames !== undefined && frames > 0 && seconds > 0
        ? Math.round((frames / seconds) * 1000) / 1000
        : undefined;
    return {
      duration: Math.round(total * 1000) / 1000,
      ...(width && height ? { width, height } : {}),
      ...(frames === undefined ? {} : { frames }),
      ...(fps === undefined ? {} : { fps }),
    };
  } catch {
    return undefined;
  }
}

export type PdfFacts = { pages: number; pageSize?: { width: number; height: number } };

// The pages of a PDF, counted from its page objects (the latest copy of each, an update's too), else
// from the page tree's own count. A file that keeps its objects compressed says none: a renderer, when
// there is one, counts them.
export function pdfFacts(bytes: Buffer, budgetMs = PDF_BUDGET_MS): PdfFacts | undefined {
  if (bytes.length < 8 || ascii(bytes, 0, 5) !== '%PDF-') return undefined;
  // A tokenizer, never a regular expression over the file: each `/Type` is looked at through a window of a
  // few hundred bytes, so the work is linear in the file and a hostile one (a long run of digits, a
  // thousand `/Type/Pages` with no end) costs what its size costs, within a byte and a time budget.
  const end = Math.min(bytes.length, PDF_SCAN_BYTES);
  const until = Date.now() + budgetMs;
  const leaves = new Set<string>();
  let firstLeaf = -1;
  let tree = 0;
  let seen = 0;
  // A walk that stopped for its budget has counted only part of the file: it says no count.
  let cut = bytes.length > end;
  for (let at = bytes.indexOf('/Type'); at >= 0 && at < end; at = bytes.indexOf('/Type', at + 5)) {
    seen += 1;
    if (seen > PDF_TYPES || (seen % 256 === 0 && Date.now() > until)) {
      cut = true;
      break;
    }
    let p = skipSpace(bytes, at + 5);
    if (bytes.toString('latin1', p, p + 5) !== '/Page') continue;
    p += 5;
    const next = bytes[p] ?? 0;
    if (next === 0x73 && !isLetter(bytes[p + 1] ?? 0)) {
      // The page tree: its /Count is within the dictionary, before the /Type or after it.
      const window = bytes.subarray(Math.max(0, at - 300), Math.min(bytes.length, at + 600));
      const count = window.indexOf('/Count');
      if (count >= 0) tree = Math.max(tree, numberAt(window, count + 6));
    } else if (!isLetter(next)) {
      leaves.add(objectOf(bytes, at) ?? `@${at}`);
      if (firstLeaf < 0) firstLeaf = at;
    }
  }
  // Never a count of part of the file told as the file's: a renderer, when there is one, counts the pages.
  if (cut) return undefined;
  const pages = leaves.size > 0 ? leaves.size : tree;
  if (pages === 0) return undefined;
  const size = firstLeaf < 0 ? undefined : mediaBox(bytes, firstLeaf);
  return { pages, ...(size ? { pageSize: size } : {}) };
}

// What pdfFacts may spend: the first 16 MB of the file, 100 000 `/Type`, and 150 ms.
const PDF_SCAN_BYTES = 16 * 1024 * 1024;
const PDF_TYPES = 100_000;
export const PDF_BUDGET_MS = 150;

const isLetter = (byte: number) => (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a);
const isSpace = (byte: number) =>
  byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09 || byte === 0x0c || byte === 0;

// The first byte after at most eight blanks.
function skipSpace(bytes: Buffer, from: number): number {
  let at = from;
  while (at < from + 8 && isSpace(bytes[at] ?? 1)) at += 1;
  return at;
}

// The whole number at `from` after blanks, up to nine digits; 0 when there is none.
function numberAt(bytes: Buffer, from: number): number {
  let at = skipSpace(bytes, from);
  let value = 0;
  let digits = 0;
  while (digits < 9 && (bytes[at] ?? 0) >= 0x30 && (bytes[at] ?? 0) <= 0x39) {
    value = value * 10 + ((bytes[at] ?? 0) - 0x30);
    at += 1;
    digits += 1;
  }
  return value;
}

// The `<id> <generation>` of the object a position is in, looked for in the 300 bytes before it.
function objectOf(bytes: Buffer, position: number): string | undefined {
  const from = Math.max(0, position - 300);
  const at = bytes.subarray(from, position).lastIndexOf('obj');
  if (at < 0) return undefined;
  let p = from + at - 1;
  const digitsBack = () => {
    const stop = p;
    while (p > from && stop - p < 12 && (bytes[p] ?? 0) >= 0x30 && (bytes[p] ?? 0) <= 0x39) p -= 1;
    return bytes.toString('latin1', p + 1, stop + 1);
  };
  while (p > from && isSpace(bytes[p] ?? 1)) p -= 1;
  const generation = digitsBack();
  while (p > from && isSpace(bytes[p] ?? 1)) p -= 1;
  const id = digitsBack();
  return id === '' || generation === '' ? undefined : `${id} ${generation}`;
}

// The size of the page whose dictionary starts at `at`, from its /MediaBox in the next 600 bytes.
function mediaBox(bytes: Buffer, at: number): { width: number; height: number } | undefined {
  const window = bytes.subarray(at, Math.min(bytes.length, at + 600));
  const box = window.indexOf('/MediaBox');
  if (box < 0) return undefined;
  const open = window.indexOf('[', box);
  const close = open < 0 ? -1 : window.indexOf(']', open);
  if (close < 0 || close - open > 120) return undefined;
  const numbers = window
    .toString('latin1', open + 1, close)
    .split(/\s+/)
    .filter(Boolean)
    .map(Number);
  const [x0, y0, x1, y1] = numbers;
  if (numbers.length !== 4 || numbers.some((each) => !Number.isFinite(each))) return undefined;
  const width = Math.round(Math.abs((x1 as number) - (x0 as number)) * 100) / 100;
  const height = Math.round(Math.abs((y1 as number) - (y0 as number)) * 100) / 100;
  return width > 0 && height > 0 ? { width, height } : undefined;
}
