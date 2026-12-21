import { deflateSync } from 'node:zlib';

// Small files of each kind for the tests of facts and previews, made from bytes: a picture the browser
// and ffmpeg can both decode, a GIF, an MP4's boxes, a PDF, a diff of many files.

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (crcTable[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

// A real PNG of one colour per band of rows (so a resized copy is still a picture of something),
// `dpi` in a pHYs chunk when given.
export function pngBytes(width: number, height: number, options: { dpi?: number } = {}): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.alloc(1 + width * 3);
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const band = Math.floor(y / 40) % 3;
    const line = Buffer.from(row);
    for (let x = 0; x < width; x++) {
      line[1 + x * 3 + band] = 200;
      line[1 + x * 3 + ((band + 1) % 3)] = (x * 255) / Math.max(1, width);
    }
    rows.push(line);
  }
  const parts = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
  ];
  if (options.dpi) {
    const phys = Buffer.alloc(9);
    const perMeter = Math.round(options.dpi / 0.0254);
    phys.writeUInt32BE(perMeter, 0);
    phys.writeUInt32BE(perMeter, 4);
    phys[8] = 1;
    parts.push(chunk('pHYs', phys));
  }
  parts.push(chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

// The start of a JPEG: a JFIF header with its density, and the frame that says the size. Enough to
// read the facts of; it is not a picture to decode.
export function jpegHeader(width: number, height: number, dpi?: number): Buffer {
  const jfif = Buffer.from([
    0xff,
    0xe0,
    0x00,
    0x10,
    0x4a,
    0x46,
    0x49,
    0x46,
    0x00,
    0x01,
    0x01,
    dpi ? 1 : 0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
  jfif.writeUInt16BE(dpi ?? 1, 12);
  jfif.writeUInt16BE(dpi ?? 1, 14);
  const frame = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 0x08, 0, 0, 0, 0, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
  ]);
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), jfif, frame, Buffer.from([0xff, 0xd9])]);
}

// A real GIF of 2 colours, `frames` frames of `size` x `size`, each shown `delay` hundredths of a second.
export function gifBytes(frames: number, options: { size?: number; delay?: number } = {}): Buffer {
  const size = options.size ?? 4;
  const delay = options.delay ?? 10;
  const head = Buffer.from([
    ...Buffer.from('GIF89a'),
    size & 0xff,
    size >> 8,
    size & 0xff,
    size >> 8,
    0x80,
    0,
    0,
    // Colours: black and a green.
    0,
    0,
    0,
    20,
    200,
    90,
    // Loop for ever.
    0x21,
    0xff,
    0x0b,
    ...Buffer.from('NETSCAPE2.0'),
    3,
    1,
    0,
    0,
    0,
  ]);
  const parts: Buffer[] = [head];
  for (let n = 0; n < frames; n++) {
    parts.push(Buffer.from([0x21, 0xf9, 4, 0, delay & 0xff, delay >> 8, 0, 0]));
    parts.push(Buffer.from([0x2c, 0, 0, 0, 0, size & 0xff, size >> 8, size & 0xff, size >> 8, 0]));
    // LZW, minimum size 2: a clear code before every pair of pixels keeps the codes 3 bits wide.
    const pixels = Array.from({ length: size * size }, (_, at) => (at + n) % 2);
    const codes: number[] = [4];
    for (let at = 0; at < pixels.length; at += 2) {
      codes.push(pixels[at] as number);
      if (at + 1 < pixels.length) codes.push(pixels[at + 1] as number);
      codes.push(4);
    }
    codes.push(5);
    let bits = 0;
    let count = 0;
    const data: number[] = [];
    for (const code of codes) {
      bits |= code << count;
      count += 3;
      while (count >= 8) {
        data.push(bits & 0xff);
        bits >>= 8;
        count -= 8;
      }
    }
    if (count > 0) data.push(bits & 0xff);
    parts.push(Buffer.from([2]));
    for (let at = 0; at < data.length; at += 255) {
      const block = data.slice(at, at + 255);
      parts.push(Buffer.from([block.length, ...block]));
    }
    parts.push(Buffer.from([0]));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

function box(type: string, ...children: Buffer[]): Buffer {
  const body = Buffer.concat(children);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
}

const u32 = (...values: number[]) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, at) => {
    out.writeUInt32BE(value, at * 4);
  });
  return out;
};

// The boxes of an MP4 that say what its facts are: `frames` frames over `seconds`, `width` x `height`.
// It has no media data: it is read, never played.
export function mp4Boxes(options: {
  width: number;
  height: number;
  seconds: number;
  frames: number;
}): Buffer {
  const scale = 1000;
  const ticks = Math.round(options.seconds * scale);
  const each = Math.round(ticks / options.frames);
  const mvhd = box('mvhd', u32(0, 0, 0, scale, ticks), Buffer.alloc(80));
  const tkhd = box(
    'tkhd',
    u32(0, 0, 0, 1, 0, ticks),
    Buffer.alloc(52),
    u32(options.width * 65536, options.height * 65536),
  );
  const mdhd = box('mdhd', u32(0, 0, 0, scale, each * options.frames), Buffer.alloc(4));
  const hdlr = box('hdlr', u32(0, 0), Buffer.from('vide'), Buffer.alloc(13));
  const stts = box('stts', u32(0, 1, options.frames, each));
  const minf = box('minf', box('stbl', stts));
  const trak = box('trak', tkhd, box('mdia', mdhd, hdlr, minf));
  return Buffer.concat([
    box('ftyp', Buffer.from('isom'), u32(0), Buffer.from('isom')),
    box('moov', mvhd, trak),
  ]);
}

// A PDF of `pages` pages, with its cross-reference table, so a reader opens it.
export function pdfBytes(pages: number): Buffer {
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, n) => `${3 + n} 0 R`).join(' ');
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let n = 0; n < pages; n++) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>`);
  }
  let text = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, at) => {
    offsets.push(text.length);
    text += `${at + 1} 0 obj\n${body}\nendobj\n`;
  });
  const start = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(text, 'latin1');
}

// A git diff of `count` files, `src/f<n>.ts` each with one changed line, and the files named in `extra`
// (a lockfile, a bundle) with theirs.
export function bigDiff(count: number, extra: readonly string[] = []): string {
  const paths = [...Array.from({ length: count }, (_, n) => `src/f${n + 1}.ts`), ...extra];
  return paths
    .map(
      (path) =>
        `diff --git a/${path} b/${path}\nindex 111..222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,2 @@\n keep\n-old ${path}\n+new ${path}\n`,
    )
    .join('');
}
