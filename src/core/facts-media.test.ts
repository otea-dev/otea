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
  it('counts the records and columns of a CSV, quotes and line breaks inside fields included', () => {
    const text = 'sku,name,price\r\na1,"Tea, green",3.5\r\na2,"two\nlines",4\r\na3,short\r\n';
    expect(tableFacts(text)).toEqual({
      records: 4,
      columns: 3,
      delimiter: ',',
      firstRow: ['sku', 'name', 'price'],
      ragged: 1,
    });
  });

  it('finds the delimiter the first line uses', () => {
    expect(tableFacts('a;b;c\n1;2;3\n')).toMatchObject({ delimiter: ';', columns: 3, records: 2 });
  });

  it('reads the top, the length and the depth of a JSON, of any size', () => {
    expect(jsonFacts('{"a":{"b":[1,2,{"c":3}]},"d":"x, y"}')).toEqual({
      type: 'object',
      length: 2,
      depth: 4,
      valid: true,
    });
    expect(jsonFacts('[]')).toMatchObject({ type: 'array', length: 0, depth: 1 });
    expect(jsonFacts('[1,2,3')).toMatchObject({ type: 'array', valid: false });
    const big = `[${Array.from({ length: 300_000 }, (_, n) => `{"id":${n}}`).join(',')}]`;
    expect(jsonFacts(big)).toMatchObject({ type: 'array', length: 300_000, depth: 2 });
  });

  it('says nothing of text that is no JSON', () => {
    expect(jsonFacts('hello')).toBeUndefined();
  });
});
