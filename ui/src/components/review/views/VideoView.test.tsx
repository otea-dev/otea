// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { type ReviewApi, ReviewContext } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { anchorWord } from '../notes.ts';
import { readTime } from './anchors.ts';
import { VideoView } from './VideoView.tsx';

let page: Mounted | undefined;

const file = (id: number, filename: string, size = 1000): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind: filename.endsWith('.gif') ? 'image' : 'video',
  filename,
  contentType: filename.endsWith('.gif') ? 'image/gif' : 'video/mp4',
  size,
  sha256: `sha${id}`,
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});

const video = (before = true): ReviewItem => ({
  key: 'f2',
  kind: 'video',
  title: 'flow.mp4',
  after: file(2, 'flow.mp4'),
  ...(before ? { before: file(1, 'flow.mp4') } : {}),
  change: before ? 'changed' : 'new',
  round: 2,
  ...(before ? { priorRound: 1 } : {}),
  files: [],
});

// What the server read of the files: the rate of each, when it could.
function facts(fps: number | undefined) {
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          items: [1, 2].map((evidence) => ({
            evidence,
            facts: { state: 'ready', duration: 2, ...(fps ? { fps, frames: fps * 2 } : {}) },
          })),
        }),
        { headers: { 'x-url': url } },
      ),
    ),
  );
}

const pinned: Parameters<ReviewApi['pin']>[] = [];
const api: ReviewApi = {
  phone: false,
  pin: (...args) => void pinned.push(args),
  notesOf: () => [],
  draft: null,
  size: () => undefined,
  renderFile: () => null,
  focus: null,
  showing: () => () => undefined,
};

async function open(item: ReviewItem, over: Partial<ReviewApi> = {}) {
  page = mount(
    <ReviewContext.Provider value={{ ...api, ...over }}>
      <VideoView item={item} />
    </ReviewContext.Provider>,
  );
  await settle();
  await act(async () => {
    for (const element of page?.root.querySelectorAll('video') ?? []) {
      Object.defineProperty(element, 'duration', { configurable: true, value: 2 });
      element.dispatchEvent(new Event('loadedmetadata'));
    }
  });
  await settle();
}

const key = async (name: string) => {
  await act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  });
};
const frameWords = () => page?.root.querySelector('.rv-time i')?.textContent;
const lastAnchor = () => pinned.at(-1)?.[2] as Parameters<ReviewApi['pin']>[2];

beforeEach(() => {
  setLanguage('es');
  pinned.length = 0;
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

describe('a recording in a review', () => {
  it('steps one frame at the rate the server read, and a note says that frame', async () => {
    facts(25);
    await open(video());
    expect(frameWords()).toBe('fotograma 0 / 49');
    await key('ArrowRight');
    await key('ArrowRight');
    expect(frameWords()).toBe('fotograma 2 / 49');
    await key('c');
    expect(readTime(lastAnchor())).toMatchObject({ frame: 2, pane: 'after' });
    expect(pinned.at(-1)?.[1].id).toBe(2);
  });

  it('says no frame number, only the time, when the server could not read the rate', async () => {
    facts(undefined);
    await open(video());
    expect(page?.root.textContent).toContain('no pudo leer los fotogramas por segundo');
    await key('ArrowRight');
    expect(frameWords()).toBeUndefined();
    await key('c');
    expect(anchorWord(lastAnchor())).toBe('00:00,10');
  });

  it('puts a note on the round that is looked at, on that round’s own file', async () => {
    facts(25);
    await open(video(), { phone: true });
    const before = [...(page?.root.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Ronda 1',
    );
    await act(async () => before?.click());
    await key('c');
    expect(readTime(lastAnchor())?.pane).toBe('before');
    expect(pinned.at(-1)?.[1].id).toBe(1);
  });

  it('keeps its tools in the strip above the picture, with Otea’s own speeds', async () => {
    facts(25);
    await open(video());
    const strip = page?.root.querySelector('.rv-tools');
    expect(strip?.textContent).toContain('Lado a lado');
    expect(strip?.textContent).toContain('Anotar este fotograma');
    expect(page?.root.querySelector('select')).toBeNull();
    const named = (text: string) =>
      [...(page?.root.querySelectorAll('button') ?? [])].find((b) => b.textContent === text);
    await act(async () => named('Una')?.click());
    expect(named('Ronda 1')).toBeDefined();
    expect(named('Ronda 2')).toBeDefined();
    expect(named('Antes')).toBeUndefined();
    await act(async () => named('0,5×')?.click());
    expect(named('0,5×')?.getAttribute('aria-pressed')).toBe('true');
    expect(named('1×')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('draws a box in percent of the frame itself, not of the room around it', async () => {
    facts(25);
    await open(video(false));
    const frame = page?.root.querySelector<HTMLElement>('.rv-frame') as HTMLElement;
    frame.getBoundingClientRect = () =>
      ({ left: 100, top: 50, width: 200, height: 100 }) as DOMRect;
    const fire = (type: string, x: number, y: number) =>
      act(async () => {
        frame.dispatchEvent(
          new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1 }),
        );
      });
    await fire('pointerdown', 120, 60);
    await fire('pointermove', 220, 110);
    await fire('pointerup', 220, 110);
    expect(readTime(lastAnchor())?.box).toEqual({ x: 10, y: 10, w: 50, h: 50 });
  });
});

const hidden = async (value: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await settle();
};

// A GIF of `frames` frames of width × height, and a browser that takes it apart.
function gifs(width: number, height: number, frames: number) {
  const low = (n: number) => n & 0xff;
  const bytes = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
  bytes.push(low(width), width >> 8, low(height), height >> 8, 0, 0, 0);
  for (let i = 0; i < frames; i++) bytes.push(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0);
  bytes.push(0x3b);
  const open = { bitmaps: 0 };
  vi.stubGlobal(
    'ImageDecoder',
    class {
      tracks = { ready: Promise.resolve() };
      decode = async () => ({ image: { close: () => undefined } });
      close = () => undefined;
    },
  );
  vi.stubGlobal('createImageBitmap', async () => {
    open.bitmaps++;
    return { width, height, close: () => void open.bitmaps-- };
  });
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(
      url.includes('hand-in')
        ? new Response(JSON.stringify({ items: [] }))
        : new Response(new Uint8Array(bytes)),
    ),
  );
  return open;
}

const gifPair = (): ReviewItem => ({
  ...video(),
  after: file(2, 'spin.gif'),
  before: file(1, 'spin.gif'),
});

describe('what a recording keeps in memory', () => {
  it('lets the videos go while the tab is hidden, and takes them back where they were', async () => {
    facts(25);
    await open(video(false));
    const player = () => page?.root.querySelector('video') as HTMLVideoElement;
    await key('ArrowRight');
    await hidden('hidden');
    expect(player().getAttribute('src')).toBeNull();
    await hidden('visible');
    expect(player().getAttribute('src')).toBe('/api/evidence/2/file');
    expect(frameWords()).toBe('fotograma 1 / 49');
  });

  it('says its content is shown only once the new round’s video has a picture', async () => {
    facts(25);
    const up = new Set<number>();
    await open(video(false), {
      showing: (id) => {
        up.add(id);
        return () => void up.delete(id);
      },
    });
    expect([...up]).toEqual([]);
    await act(async () => {
      page?.root.querySelector('video')?.dispatchEvent(new Event('loadeddata'));
    });
    expect([...up]).toEqual([2]);
    await act(async () => {
      page?.root.querySelector('video')?.dispatchEvent(new Event('error'));
    });
    expect([...up]).toEqual([]);
  });

  it('says an earlier round that would not open beside the new one, never as a failure of it', async () => {
    facts(25);
    const up = new Set<number>();
    await open(video(), {
      showing: (id) => {
        up.add(id);
        return () => void up.delete(id);
      },
    });
    const [before, after] = [...(page?.root.querySelectorAll('video') ?? [])].sort((a, b) =>
      (a.getAttribute('src') ?? '').localeCompare(b.getAttribute('src') ?? ''),
    );
    await act(async () => {
      after?.dispatchEvent(new Event('loadeddata'));
      before?.dispatchEvent(new Event('error'));
    });
    // A card hides its content for an alert: the new one stays in sight, and is what is seen.
    expect(page?.root.querySelector('[role="alert"]')).toBeNull();
    expect(page?.root.querySelector('.rv-vnote[role="status"]')?.textContent).toContain('anterior');
    expect([...up]).toEqual([2]);
  });

  it('closes a GIF’s frames while the tab is hidden, and takes it apart again', async () => {
    const open4 = gifs(4, 2, 3);
    await open({ ...video(false), after: file(2, 'spin.gif') });
    await vi.waitFor(() => expect(open4.bitmaps).toBe(3));
    await hidden('hidden');
    expect(open4.bitmaps).toBe(0);
    await hidden('visible');
    await vi.waitFor(() => expect(open4.bitmaps).toBe(3));
  });

  it('draws no frame it has let go, when the server’s reading lands as the GIF opens', async () => {
    const frames = 3;
    const bytes = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 4, 0, 2, 0, 0, 0, 0];
    for (let i = 0; i < frames; i++) bytes.push(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0);
    bytes.push(0x3b);
    // The last frame of the first opening and the server's reading of the file, both held back.
    let lastFrame: () => void = () => undefined;
    let reading: () => void = () => undefined;
    const read = new Promise<Response>((resolve) => {
      reading = () =>
        resolve(
          new Response(
            JSON.stringify({
              items: [
                { evidence: 2, facts: { state: 'ready', previews: { frames: { made: frames } } } },
              ],
            }),
          ),
        );
    });
    let made = 0;
    let drawn = 0;
    vi.stubGlobal(
      'ImageDecoder',
      class {
        tracks = { ready: Promise.resolve() };
        decode = async () => ({ image: { close: () => undefined } });
        close = () => undefined;
      },
    );
    vi.stubGlobal('createImageBitmap', () => {
      const bitmap = {
        width: 4,
        height: 2,
        closed: false,
        close() {
          bitmap.closed = true;
        },
      };
      if (++made !== frames) return Promise.resolve(bitmap);
      return new Promise((resolve) => {
        lastFrame = () => resolve(bitmap);
      });
    });
    vi.stubGlobal('fetch', (url: string) =>
      url.includes('hand-in') ? read : Promise.resolve(new Response(new Uint8Array(bytes))),
    );
    // As a browser's canvas does: a bitmap that was closed cannot be drawn.
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: (picture: { closed: boolean }) => {
        if (picture.closed) {
          throw new DOMException('The image source is detached', 'InvalidStateError');
        }
        drawn++;
      },
    } as unknown as CanvasRenderingContext2D);

    await open({ ...video(false), after: file(2, 'spin.gif') });
    await vi.waitFor(() => expect(made).toBe(frames));
    // Both arrive before the page is drawn again, as on a busy phone.
    await act(async () => {
      lastFrame();
      reading();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await vi.waitFor(() => expect(drawn).toBeGreaterThan(0));
    expect(page?.root.querySelector('canvas.rv-canvas')).not.toBeNull();
    context.mockRestore();
  });

  it('gives the two GIFs of a comparison one limit between them', async () => {
    // 2000 × 2000 px, seven frames: 107 MB each, over 192 MB together.
    const made = gifs(2000, 2000, 7);
    await open(gifPair());
    await vi.waitFor(() => expect(page?.root.textContent).toContain('Los dos GIF juntos'));
    await vi.waitFor(() => expect(made.bitmaps).toBe(7));
    expect(page?.root.querySelectorAll('img.rv-canvas')).toHaveLength(1);
  });
});

describe('a GIF in a review', () => {
  it('steps the frames the server made where the browser cannot take them apart', async () => {
    // 4 × 2 px, three frames of 0.2, 0.5 and 0.1 s.
    const bytes = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 4, 0, 2, 0, 0, 0, 0];
    for (const delay of [20, 50, 10]) {
      bytes.push(0x21, 0xf9, 4, 0, delay, 0, 0, 0, 0x2c, 0, 0, 0, 0, 4, 0, 2, 0, 0, 2, 1, 0, 0);
    }
    bytes.push(0x3b);
    vi.stubGlobal('ImageDecoder', undefined);
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(
        url.includes('hand-in')
          ? new Response(
              JSON.stringify({
                items: [
                  { evidence: 2, facts: { state: 'ready', previews: { frames: { made: 3 } } } },
                ],
              }),
            )
          : new Response(new Uint8Array(bytes)),
      ),
    );
    await open({ ...video(false), after: file(2, 'spin.gif') });
    const shown = () => page?.root.querySelector('img.rv-canvas')?.getAttribute('src');
    await vi.waitFor(() => expect(shown()).toBe('/api/evidence/2/preview?frame=1'));
    await key('ArrowRight');
    await key('ArrowRight');
    expect(shown()).toBe('/api/evidence/2/preview?frame=3');
    expect(frameWords()).toBe('fotograma 2 / 2');
  });

  it('says a GIF could not be opened, never that it plays, when nothing of it arrives', async () => {
    vi.stubGlobal('fetch', (url: string) =>
      url.includes('hand-in')
        ? Promise.resolve(new Response(JSON.stringify({ items: [] })))
        : Promise.reject(new TypeError('offline')),
    );
    await open({ ...video(false), after: file(2, 'spin.gif') });
    await vi.waitFor(() => expect(page?.root.querySelector('img.rv-canvas')).not.toBeNull());
    await act(async () => {
      page?.root.querySelector('img.rv-canvas')?.dispatchEvent(new Event('error'));
    });
    await settle();
    const said = page?.root.querySelector('[role="alert"]')?.textContent;
    expect(said).toContain('No se pudo abrir');
    expect(said).toContain('spin.gif');
    expect(page?.root.textContent).not.toContain('se reproduce tal cual');
  });

  it('plays as it is, and says so, when its frames would not fit in memory', async () => {
    // 4000 × 3000 px, ten frames: 458 MB decoded.
    const bytes = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0xa0, 0x0f, 0xb8, 0x0b, 0, 0, 0];
    for (let i = 0; i < 10; i++) bytes.push(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0);
    bytes.push(0x3b);
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(
        url.includes('hand-in')
          ? new Response(JSON.stringify({ items: [] }))
          : new Response(new Uint8Array(bytes)),
      ),
    );
    await open({ ...video(false), after: file(2, 'spin.gif') });
    await vi.waitFor(() => expect(page?.root.textContent).toContain('ocuparía 458 MB'));
    expect(page?.root.querySelector('img.rv-canvas')).not.toBeNull();
    expect(page?.root.querySelector('input[type="range"]')).toBeNull();
  });
});
