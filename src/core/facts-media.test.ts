import { describe, expect, it } from 'vitest';
import { jsonFacts, tableFacts } from './facts-data.ts';
import { gifAnimation, movieFacts, pdfFacts, pictureFacts, pictureFormat } from './facts-media.ts';
import { gifBytes, jpegHeader, mp4Boxes, pdfBytes, pngBytes } from './facts-testing.ts';

// What a file says of itself, read from its own bytes with no tool.
describe('the facts of a picture', () => {
  it('reads a PNG size and its density', () => {
    expect(pictureFacts(pngBytes(390, 844, { dpi: 144 }))).toEqual({
      width: 390,
      height: 844,
      density: { x: 144, y: 144 },
    });
  });

  it('reads a tall PNG whole, and a PNG that says no density says none', () => {
    expect(pictureFacts(pngBytes(300, 4200))).toEqual({ width: 300, height: 4200 });
  });

  it('reads a JPEG from its frame and the density of its JFIF header', () => {
    expect(pictureFacts(jpegHeader(1280, 720, 72))).toEqual({
      width: 1280,
      height: 720,
      density: { x: 72, y: 72 },
    });
    expect(pictureFacts(jpegHeader(640, 480))).toMatchObject({ width: 640, height: 480 });
  });

  // A browser draws a JPEG turned as its EXIF says: the size kept is the one the person sees.
  it.each(['MM', 'II'] as const)('reads a turned JPEG as it is drawn (%s)', (order) => {
    const turned = (orientation: number) => {
      const big = order === 'MM';
      const tiff = Buffer.alloc(26);
      tiff.write(order, 0, 'latin1');
      const u16 = (value: number, at: number) =>
        big ? tiff.writeUInt16BE(value, at) : tiff.writeUInt16LE(value, at);
      const u32 = (value: number, at: number) =>
        big ? tiff.writeUInt32BE(value, at) : tiff.writeUInt32LE(value, at);
      u16(42, 2);
      u32(8, 4);
      u16(1, 8);
      u16(0x0112, 10);
      u16(3, 12);
      u32(1, 14);
      u16(orientation, 18);
      const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
      const head = Buffer.from([0xff, 0xe1, 0, 0]);
      head.writeUInt16BE(body.length + 2, 2);
      const plain = jpegHeader(800, 600);
      return Buffer.concat([plain.subarray(0, 2), head, body, plain.subarray(2)]);
    };
    for (const sideways of [5, 6, 7, 8])
      expect(pictureFacts(turned(sideways))).toMatchObject({ width: 600, height: 800 });
    for (const upright of [1, 2, 3, 4])
      expect(pictureFacts(turned(upright))).toMatchObject({ width: 800, height: 600 });
  });

  it('says what the bytes are, never what the name says, and nothing of bytes that are no picture', () => {
    expect(pictureFormat(pngBytes(2, 2))).toBe('png');
    expect(pictureFormat(Buffer.from('png-before'))).toBeUndefined();
    expect(pictureFacts(Buffer.from('png-before'))).toBeUndefined();
    expect(pictureFacts(pngBytes(8, 8).subarray(0, 20))).toBeUndefined();
  });
});

describe('the facts of a GIF', () => {
  it('counts its frames and how long it plays, without decoding a pixel', () => {
    expect(gifAnimation(gifBytes(5, { size: 6, delay: 20 }))).toEqual({
      width: 6,
      height: 6,
      frames: 5,
      duration: 1,
      loops: 0,
    });
  });

  it('plays a frame with no delay for a tenth of a second, as a browser does', () => {
    expect(gifAnimation(gifBytes(3, { delay: 0 }))?.duration).toBeCloseTo(0.3);
  });
});

describe('the facts of a recording', () => {
  it('reads an MP4 duration, size, frames and rate from its boxes', () => {
    expect(movieFacts(mp4Boxes({ width: 640, height: 360, seconds: 4, frames: 100 }))).toEqual({
      duration: 4,
      width: 640,
      height: 360,
      frames: 100,
      fps: 25,
    });
  });

  it('says nothing of bytes that are no MP4', () => {
    expect(movieFacts(Buffer.from('not a movie at all, really'))).toBeUndefined();
  });
});

describe('the facts of a PDF', () => {
  it('counts its pages and reads the size of the first', () => {
    expect(pdfFacts(pdfBytes(4))).toEqual({ pages: 4, pageSize: { width: 595, height: 842 } });
  });

  it('says nothing of a file that is no PDF', () => {
    expect(pdfFacts(Buffer.from('hello'))).toBeUndefined();
  });
});

describe('the shape of data', () => {
  it('counts the records and columns of a CSV, quotes and line breaks inside fields included', async () => {
    const text = 'sku,name,price\r\na1,"Tea, green",3.5\r\na2,"two\nlines",4\r\na3,short\r\n';
    expect(await tableFacts(text)).toEqual({
      records: 4,
      columns: 3,
      delimiter: ',',
      firstRow: ['sku', 'name', 'price'],
      ragged: 1,
    });
  });

  it('finds the delimiter the first line uses', async () => {
    expect(await tableFacts('a;b;c\n1;2;3\n')).toMatchObject({
      delimiter: ';',
      columns: 3,
      records: 2,
    });
  });

  it('reads the top, the length and the depth of a JSON, of any size', async () => {
    expect(await jsonFacts('{"a":{"b":[1,2,{"c":3}]},"d":"x, y"}')).toEqual({
      type: 'object',
      length: 2,
      depth: 4,
      valid: true,
    });
    expect(await jsonFacts('[]')).toMatchObject({ type: 'array', length: 0, depth: 1 });
    expect(await jsonFacts('[1,2,3')).toMatchObject({ type: 'array', valid: false });
    const big = `[${Array.from({ length: 300_000 }, (_, n) => `{"id":${n}}`).join(',')}]`;
    expect(await jsonFacts(big)).toMatchObject({ type: 'array', length: 300_000, depth: 2 });
  });

  it('says nothing of text that is no JSON', async () => {
    expect(await jsonFacts('hello')).toBeUndefined();
  });
});

// Hostile files: each parser answers in a bounded time and a bounded memory, whatever the bytes are.
describe('hostile input', () => {
  const quick = async <T>(work: () => T | Promise<T>, ms = 2000): Promise<T> => {
    const started = performance.now();
    const result = await work();
    // The room a parser has: far under what a catastrophic one would take (minutes on these sizes),
    // and far over a loaded runner's pauses (a Windows one took 221 ms where 200 was the room).
    expect(performance.now() - started).toBeLessThan(ms);
    return result;
  };

  it('counts a PDF with a megabyte of digits, with no way to make a regular expression crawl', async () => {
    const digits = Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.alloc(1024 * 1024, '7'),
      Buffer.from(' 0 obj'),
    ]);
    expect(await quick(() => pdfFacts(digits))).toBeUndefined();
    const objects = Buffer.from(`%PDF-1.4\n${'1 0 obj '.repeat(60_000)}`);
    expect(await quick(() => pdfFacts(objects))).toBeUndefined();
  });

  it('counts a PDF of thousands of /Type/Pages with no end, and none of /Count', async () => {
    const pages = Buffer.from(`%PDF-1.4\n${'/Type/Pages'.repeat(90_000)}`);
    expect(await quick(() => pdfFacts(pages))).toBeUndefined();
    const types = Buffer.from(`%PDF-1.4\n${'/Type /Page '.repeat(20_000)}`);
    // Its own room: with the walk's usual 150 ms a slow runner may stop it, and then it says no count.
    expect((await quick(() => pdfFacts(types, 10_000)))?.pages).toBe(20_000);
    // A walk the budget stopped has counted part of the file: it says no count, never a short one.
    const endless = Buffer.from(`%PDF-1.4\n${'/Type /Page '.repeat(150_000)}`);
    expect(await quick(() => pdfFacts(endless))).toBeUndefined();
    expect(pdfFacts(types, -1)).toBeUndefined();
  });

  it('reads the pages of a PDF whose tree says its count before its type', () => {
    const text = '%PDF-1.4\n2 0 obj\n<< /Count 7 /Type /Pages /Kids [] >>\nendobj\n';
    expect(pdfFacts(Buffer.from(text))?.pages).toBe(7);
  });

  it('reads the headers of pictures and recordings made of nothing but segments and boxes', async () => {
    // A JPEG of a million empty segments, a GIF of a million empty extensions, an MP4 of a million boxes.
    const jpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      Buffer.from([0xff, 0xe1, 0, 2]).subarray(0, 4),
      Buffer.alloc(0),
    ]);
    const segments = Buffer.concat([
      jpeg.subarray(0, 2),
      ...Array.from({ length: 250_000 }, () => Buffer.from([0xff, 0xe1, 0, 2])),
    ]);
    expect(await quick(() => pictureFacts(segments))).toBeUndefined();
    const gif = Buffer.concat([
      gifBytes(1).subarray(0, 13 + 6),
      ...Array.from({ length: 200_000 }, () => Buffer.from([0x21, 0xfe, 0])),
    ]);
    expect(await quick(() => gifAnimation(gif))).toBeUndefined();
    const box = Buffer.alloc(8);
    box.writeUInt32BE(8, 0);
    box.write('free', 4, 'latin1');
    const ftyp = Buffer.from([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70]);
    const boxes = Buffer.concat([ftyp, ...Array.from({ length: 200_000 }, () => box)]);
    expect(await quick(() => movieFacts(boxes))).toBeUndefined();
  });

  it('walks a table of one field eight megabytes long, and one of a million quotes, in slices', async () => {
    const field = `a,b\n"${'x'.repeat(8 * 1024 * 1024)}",1\n`;
    let turns = 0;
    const counting = setInterval(() => {
      turns += 1;
    }, 1);
    const facts = await tableFacts(field);
    clearInterval(counting);
    expect(facts).toMatchObject({ records: 2, columns: 2 });
    // The loop was given back while it worked, so a timer kept running.
    expect(turns).toBeGreaterThan(0);
    const quotes = await quick(() => tableFacts('"'.repeat(1_000_000)), 500);
    expect(quotes?.records).toBe(1);
    // A first row of a thousand names keeps sixty, each cut short.
    const wide = await tableFacts(
      `${Array.from({ length: 1000 }, (_, n) => `name${n}`.repeat(40)).join(',')}\n`,
    );
    expect(wide?.firstRow).toHaveLength(60);
    expect(wide?.firstRow[0]).toHaveLength(80);
  });

  it('reads a table or a JSON longer than its limit in part, and says so', async () => {
    const long = `a\n${'1\n'.repeat(9 * 1024 * 1024)}`;
    expect(await tableFacts(long)).toMatchObject({ partial: true });
    const array = `[${'1,'.repeat(9 * 1024 * 1024)}1]`;
    expect(await jsonFacts(array)).toMatchObject({ type: 'array', partial: true });
  });

  it('walks a JSON a million levels deep and one of unbalanced closers without keeping a stack', async () => {
    expect(await quick(() => jsonFacts('['.repeat(1_000_000)))).toMatchObject({
      type: 'array',
      depth: 1_000_000,
    });
    expect(await quick(() => jsonFacts(`[${'}'.repeat(1_000_000)}`))).toMatchObject({
      type: 'array',
    });
  });
});
