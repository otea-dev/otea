// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PictureMarks } from '../../../../src/core/marks.ts';
import { drawnUrl } from './drawn.ts';

// The copies with the marks drawn on them are held by the page: those nobody shows any more are
// let go, or a long session of marking keeps every one.

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const marked = (text: string): { filename: string; marks: PictureMarks } => ({
  filename: 'shot.png',
  marks: { w: 1000, h: 500, over: true, marks: [{ n: 1, x: 10, y: 10, w: 0, h: 0, text }] },
});
const drawing = () => new Promise((done) => setTimeout(done, 20));

describe('the drawn copies of a stored picture', () => {
  it('keep the two latest sets of marks and let go of the ones before', async () => {
    vi.stubGlobal('fetch', async () => new Response('png'));
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1000, height: 500, close() {} }));
    const ink = new Proxy({}, { get: () => () => undefined, set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ink as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
      done(new Blob(['drawn'], { type: 'image/png' })),
    );
    let made = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++made}`);
    const gone = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    for (const text of ['first', 'second', 'third']) {
      drawnUrl('/e/1', marked(text));
      await drawing();
    }

    expect(gone.mock.calls).toEqual([['blob:1']]);
    // Two surfaces that hold different sets for a moment do not draw over and over.
    expect(drawnUrl('/e/1', marked('second'))).toBe('blob:2');
    expect(drawnUrl('/e/1', marked('third'))).toBe('blob:3');
    await drawing();
    expect(made).toBe(3);
  });
});
