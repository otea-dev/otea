// @vitest-environment happy-dom
// happy-dom draws nothing, so the canvas is a stand-in that keeps what was painted on it and weighs an
// encoding by its size and quality.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REPORT_LIMITS } from '../../../src/core/reports.ts';
import { preparePictures } from './pictures.ts';

type Painted = { fills: [string, number, number, number, number][]; drawn: unknown[] };
type Encoded = {
  type: string;
  quality: number;
  side: number;
  canvas: Painted;
  bytes: number;
  blob: Blob;
};

let encoded: Encoded[];
let webp: boolean;
let weight: number;
let source: { width: number; height: number };

beforeEach(() => {
  encoded = [];
  webp = true;
  weight = 0.02;
  source = { width: 3200, height: 1600 };
  const canvases = new WeakMap<HTMLCanvasElement, Painted>();
  const painted = (canvas: HTMLCanvasElement) => {
    const found = canvases.get(canvas) ?? { fills: [], drawn: [] };
    canvases.set(canvas, found);
    return found;
  };
  // A bitmap remembers what it was made of, so what was sent can be followed back.
  vi.stubGlobal('createImageBitmap', async (from: Blob) => ({ ...source, from, close() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    const ink = painted(this);
    const context: Record<string, unknown> = {
      drawImage: (from: unknown) => ink.drawn.push(from),
      fillRect(x: number, y: number, w: number, h: number) {
        ink.fills.push([String(context.fillStyle), x, y, w, h]);
      },
    };
    for (const name of ['strokeRect', 'beginPath', 'arc', 'fill', 'stroke', 'fillText'])
      context[name] = () => {};
    return context as never;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done,
    type = 'image/png',
    quality = 1,
  ) {
    const made = type === 'image/webp' && !webp ? 'image/png' : type;
    const bytes = Math.round(this.width * this.height * weight * Number(quality));
    const blob = new Blob([new Uint8Array(bytes)], { type: made });
    encoded.push({
      type: made,
      quality: Number(quality),
      side: Math.max(this.width, this.height),
      canvas: painted(this),
      bytes,
      blob,
    });
    done(blob);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const file = () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
const size = (data: string) => atob(data).length;

describe('preparePictures', () => {
  it('draws every picture again, smaller until all of them fit together', async () => {
    weight = 0.5;
    const made = await preparePictures([{ file: file() }, { file: file() }, { file: file() }]);

    expect(made).toHaveLength(3);
    const total = made.reduce((sum, each) => sum + size(each.data), 0);
    expect(total).toBeLessThanOrEqual(REPORT_LIMITS.allPicturesBytes);
    expect(total).toBeGreaterThan(0);
    expect(Math.max(...encoded.map((each) => each.side))).toBe(1600);
    // What went is what a canvas encoded, never the file's own bytes with its EXIF.
    for (const each of made) expect(encoded.map((one) => one.bytes)).toContain(size(each.data));
  });

  it('paints a cover into the pixels that leave, over every edge of it', async () => {
    const [made] = await preparePictures([
      { file: file(), covers: [{ x: 10.01, y: 20, w: 25, h: 10 }] },
    ]);

    const sent = encoded.find((each) => each.bytes === size(made?.data ?? ''));
    // What the sent canvas was drawn from is an encoding of the canvas the cover was painted on,
    // never the person's file.
    const from = (sent?.canvas.drawn[0] as { from?: Blob } | undefined)?.from;
    const covered = encoded.find((each) => each.blob === from)?.canvas;
    expect(covered?.fills).toContainEqual(['#000', 160, 160, 401, 80]);
    expect(sent?.canvas.drawn).toHaveLength(1);
    expect(sent?.type).toBe('image/webp');
  });

  it('numbers the notes across the pictures, and sends a JPEG where no WebP can be made', async () => {
    webp = false;
    const marking = (...texts: string[]) =>
      texts.map((text, id) => ({ id, spot: { x: 1, y: 1, w: 0, h: 0 }, text }));
    const made = await preparePictures([
      { file: file(), marks: marking('This button', '  ') },
      { file: file(), marks: marking('And this') },
    ]);

    expect(made.map((each) => each.marks)).toEqual([
      [{ number: 1, text: 'This button' }],
      [{ number: 3, text: 'And this' }],
    ]);
    expect(encoded.at(-1)?.type).toBe('image/jpeg');
    expect(encoded.at(-1)?.canvas.fills.at(-1)?.[0]).toBe('#fff');
  });
});
