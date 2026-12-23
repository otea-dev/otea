// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { alignedDiff, mergeZones } from '../align-diff.ts';
import { type ReviewApi, ReviewContext } from '../context.tsx';
import { diffDetail, diffWords } from '../diff-words.ts';
import type { ReviewItem } from '../model.ts';
import { DiagramView } from './DiagramView.tsx';
import { PictureView } from './PictureView.tsx';

// What a view says of the difference between two rounds is true.

// The view fetches its canvas when first drawn: here before the tests, whose waits count turns of
// the event loop and would otherwise also count how long this machine takes to load it.
beforeAll(() => import('./DiagramLive.tsx'));

let page: Mounted | undefined;
beforeEach(() => setLanguage('es'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const W = 64;
const rows = (values: number[]): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(W * values.length * 4);
  values.forEach((v, y) => {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = (v + (x % 7) * 3) & 255;
      out[i + 3] = 255;
    }
  });
  return out;
};
const base = Array.from({ length: 80 }, (_, i) => 20 + ((i * 11) % 200));

describe('what was removed', () => {
  const gone = (after: number[]) =>
    alignedDiff(rows(base), base.length, rows(after), after.length, W);

  it('counts at the top, at the bottom and when it is thin, each with a zone to go to', () => {
    for (const [after, at] of [
      [base.slice(12), 0],
      [base.slice(0, 68), 68],
      [[...base.slice(0, 40), ...base.slice(43)], 40],
    ] as const) {
      const found = gone([...after]);
      expect(found.removed).toHaveLength(1);
      expect(Math.abs((found.removed[0]?.y ?? -9) - at)).toBeLessThanOrEqual(1);
      expect(found.zones.length).toBeGreaterThan(0);
    }
  });
});

const said = {
  changed: 0,
  total: 1000,
  zones: 0,
  inserted: 0,
  removed: 0,
  scale: 1,
  sameBytes: false,
};

describe('the places that changed', () => {
  const at = (y: number, h: number, gone?: true) => ({
    x: 0,
    y,
    w: 100,
    h,
    ...(gone ? { gone } : {}),
  });

  it('are one when they touch or stand close, and stay apart when far', () => {
    expect(mergeZones([at(100, 20), at(10, 30), at(45, 10)])).toEqual([at(10, 45), at(100, 20)]);
  });

  it('stay apart when joining them would wrap much that did not change', () => {
    const corner = (x: number, y: number) => ({ x, y, w: 10, h: 10 });
    expect(mergeZones([corner(0, 0), corner(20, 20)])).toHaveLength(2);
  });

  it('are said as gone only when nothing came there', () => {
    expect(mergeZones([at(10, 0, true), at(14, 0, true)])).toEqual([at(10, 4, true)]);
    expect(mergeZones([at(10, 0, true), at(12, 20)])).toEqual([at(10, 22)]);
  });
});

describe('the words of the difference', () => {
  it('never says «Sin diferencias» of two files whose bytes differ', () => {
    expect(diffWords(said)).toBe('No encontré diferencias a la vista');
    expect(diffWords({ ...said, sameBytes: true })).toBe('Sin diferencias');
  });

  it('says the zones, keeps the pixels behind them, and that it was compared smaller', () => {
    const found = { ...said, zones: 1, removed: 4, scale: 0.5 };
    expect(diffWords(found)).toContain('1 zona cambió');
    expect(diffWords(found)).toContain('reducida al 50 %');
    expect(diffDetail(found, ',')).toContain('se quitó una franja de 4 px');
  });
});

const file = (id: number, filename: string, kind: Evidence['kind']): Evidence => ({
  id,
  itemId: 'CAM-4',
  role: 'single',
  module: null,
  kind,
  filename,
  contentType: 'text/plain',
  size: 10,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: '2026-12-01T00:00:00Z',
  actor: { kind: 'agent', name: 'kit' },
  channel: 'cli',
});

const api: ReviewApi = {
  phone: false,
  pin: () => undefined,
  notesOf: () => [],
  draft: null,
  size: () => undefined,
  showing: () => () => undefined,
  renderFile: () => null,
  focus: null,
};

const item = (after: Evidence, before: Evidence): ReviewItem => ({
  key: 'k',
  kind: 'diagram',
  title: after.filename,
  after,
  before,
  change: 'changed',
  round: 2,
  priorRound: 1,
  files: [],
});

describe('a diagram whose earlier round cannot be read', () => {
  it('says so, and never that the structure did not change', async () => {
    const after = file(901, 'flujo.mmd', 'diagram');
    const before = file(900, 'flujo.mmd', 'diagram');
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) =>
      String(input).includes('900')
        ? new Response('sequenceDiagram\n  A->>B: hola\n')
        : new Response('flowchart LR\n  a[Uno] --> b[Dos]\n'),
    );
    page = mount(
      <ReviewContext.Provider value={api}>
        <DiagramView item={item(after, before)} />
      </ReviewContext.Provider>,
    );
    // The canvas is loaded when first needed: wait for what it says.
    for (let i = 0; i < 50 && !page.root.textContent?.includes('anterior'); i++) await settle();
    const text = page.root.textContent ?? '';
    expect(text).toContain('Otea no pudo leer el diagrama anterior');
    expect(text).not.toContain('Sin cambios en la estructura');
  });
});

describe('the difference of two captures', () => {
  // A canvas that reads every picture as the same blank page: nothing differs to the eye.
  const blankCanvas = () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          fillRect: () => undefined,
          drawImage: () => undefined,
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
          }),
          createImageData: (w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
          }),
          putImageData: () => undefined,
        }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(20);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(20);
  };
  const said = async (sha: string, id: number) => {
    blankCanvas();
    const after = { ...file(id + 1, 'b.png', 'image'), sha256: sha };
    const before = { ...file(id, 'b.png', 'image'), sha256: 'was' };
    page = mount(
      <ReviewContext.Provider value={api}>
        <PictureView
          item={item(after, before)}
          start="diff"
          variants={[
            {
              key: 'v',
              label: 'b',
              before: { src: `/b${id}`, name: 'b.png', evidence: before },
              after: { src: `/a${id}`, name: 'b.png', evidence: after },
            },
          ]}
        />
      </ReviewContext.Provider>,
    );
    await act(async () => {
      await new Promise((done) => setTimeout(done, 100));
    });
    await settle();
    const text = page.root.querySelector('.vw-diff')?.textContent;
    vi.restoreAllMocks();
    return text;
  };

  it('says «a la vista» when the bytes differ, «Sin diferencias» only when they are the same', async () => {
    expect(await said('now', 930)).toBe('No encontré diferencias a la vista');
    page?.unmount();
    expect(await said('was', 940)).toBe('Sin diferencias');
  });

  // Pixel by pixel too: what stands under the noise level is left out, and said.
  it('says it left differences out, pixel by pixel', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      let drawn = '';
      return {
        fillRect: () => undefined,
        drawImage: (img: HTMLImageElement) => {
          drawn = img.src;
        },
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(drawn.includes('/a') ? 246 : 250),
        }),
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: () => undefined,
      } as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(20);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(20);
    const after = { ...file(933, 'b.png', 'image'), sha256: 'now' };
    const before = { ...file(932, 'b.png', 'image'), sha256: 'was' };
    page = mount(
      <ReviewContext.Provider value={api}>
        <PictureView
          item={item(after, before)}
          start="diff"
          variants={[
            {
              key: 'v',
              label: 'b',
              before: { src: '/b932', name: 'b.png', evidence: before },
              after: { src: '/a933', name: 'b.png', evidence: after },
            },
          ]}
        />
      </ReviewContext.Provider>,
    );
    const worked = async () => {
      await act(async () => {
        await new Promise((done) => setTimeout(done, 100));
      });
      await settle();
    };
    await worked();
    const pixels = [...page.root.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Píxel a píxel',
    );
    expect(pixels).toBeDefined();
    await act(async () => pixels?.click());
    await worked();
    expect(page.root.querySelector('.vw-diff')?.textContent).toBe(
      'Hay diferencias mínimas que no marco',
    );
    vi.restoreAllMocks();
  });
});

describe('two captures that were not taken alike', () => {
  // The width each file says, and what a canvas reads of it: `page` draws the capture of a side.
  const seen = (widths: { b: number; a: number }, page_?: (side: 'b' | 'a') => number[][]) => {
    let drawn: 'b' | 'a' = 'b';
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(function (
      this: HTMLImageElement,
    ) {
      return this.src.includes('/b') ? widths.b : widths.a;
    });
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(200);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          fillRect: () => undefined,
          drawImage: (img: HTMLImageElement) => {
            drawn = img.src.includes('/b') ? 'b' : 'a';
          },
          getImageData: (_x: number, _y: number, w: number, h: number) => {
            const data = new Uint8ClampedArray(w * h * 4).fill(250);
            for (const [x0 = 0, y0 = 0, bw = 0, bh = 0] of page_?.(drawn) ?? [])
              for (let y = y0; y < y0 + bh; y++)
                data.fill(30, (y * w + x0) * 4, (y * w + x0 + bw) * 4);
            return { data };
          },
        }) as unknown as CanvasRenderingContext2D,
    );
  };
  const shown = async (id: number, compact: boolean) => {
    const after = file(id + 1, 'home.png', 'image');
    const before = file(id, 'home.png', 'image');
    page = mount(
      <ReviewContext.Provider value={compact ? { ...api, phone: true } : api}>
        <PictureView
          item={{ ...item(after, before), kind: 'picture' }}
          compact={compact}
          variants={[
            {
              key: 'v',
              label: 'home',
              before: { src: `/b${id}`, name: 'home.png', evidence: before },
              after: { src: `/a${id}`, name: 'home.png', evidence: after },
            },
          ]}
        />
      </ReviewContext.Provider>,
    );
    for (const ms of [100, 1600]) {
      await act(async () => {
        await new Promise((done) => setTimeout(done, ms));
      });
    }
    await settle();
    const root = page.root;
    return {
      text: root.querySelector(compact ? '.rv-card-said' : '.vw-diff')?.textContent,
      zones: root.querySelectorAll('.vw-zone').length,
      modes: root.querySelectorAll('.vw-seg button, .rv-card-open').length,
    };
  };
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['the desk', false, 1010],
    ['a card of the phone', true, 1020],
  ])(
    'of two widths are said so on %s, with no change marked and the ways to compare by eye',
    async (_, compact, id) => {
      seen({ b: 1280, a: 1440 }, (side) =>
        side === 'b' ? [[10, 10, 60, 10]] : [[10, 40, 60, 10]],
      );
      const got = await shown(id, compact);
      // The fact of the widths only: a wider dialog or drawing may be the change itself.
      expect(got.text).toBe('Tienen distinto ancho: antes 1280, ahora 1440. No marco cambios.');
      expect(got.zones).toBe(0);
      expect(got.modes).toBeGreaterThan(0);
    },
  );

  // The difference of two widths would be a plain picture: the way is shut, and says why.
  it('of two widths offer no «Diferencia», with the reason on the button', async () => {
    seen({ b: 1280, a: 1440 });
    await shown(1050, false);
    const way = page?.root.querySelector<HTMLButtonElement>('.vw-seg [data-m="diff"]');
    expect(way?.disabled).toBe(true);
    expect(way?.title).toBe('Con distinto ancho no se calcula la diferencia');
    const side = page?.root.querySelector<HTMLButtonElement>('.vw-seg [data-m="side"]');
    expect(side?.disabled).toBe(false);
  });

  // Set side by side at one width the two heights differ by the widths alone: that is no change.
  it('of two widths are given no difference of height in the rail', async () => {
    seen({ b: 1280, a: 1440 });
    const size = vi.spyOn(api, 'size');
    await shown(1040, false);
    expect(size.mock.lastCall?.[1]).toBe('1440×200');
  });

  it('of one width where almost everything differs say what is known, and mark nothing', async () => {
    seen({ b: 400, a: 400 }, (side) =>
      Array.from({ length: 8 }, (_, i) =>
        side === 'b'
          ? [10 + (i % 2) * 180, 10 + i * 22, 40 + ((i * 7) % 90), 9]
          : [60 + (i % 2) * 180, 10 + i * 22, 40 + ((i * 13) % 90), 11],
      ),
    );
    const got = await shown(1030, false);
    expect(got.text).toBe(
      'Cambió casi todo; puede que se hayan tomado distinto. No marco cambios.',
    );
    expect(got.zones).toBe(0);
  });
});

describe('the size said of a capture at several sizes', () => {
  const sized = async (now: [string, string]) => {
    const said: string[] = [];
    const variants = now.map((sha, i) => {
      const before = { ...file(960 + i * 2, 'd.png', 'image'), sha256: 'was' };
      const after = { ...file(961 + i * 2, 'd.png', 'image'), sha256: sha };
      return {
        key: `v${i}`,
        label: `v${i}`,
        before: { src: `/b${i}`, name: 'd.png', evidence: before },
        after: { src: `/a${i}`, name: 'd.png', evidence: after },
      };
    });
    const first = variants[0];
    if (!first) throw new Error('no size');
    page = mount(
      <ReviewContext.Provider value={{ ...api, size: (_, label) => said.push(label) }}>
        <PictureView item={item(first.after.evidence, first.before.evidence)} variants={variants} />
      </ReviewContext.Provider>,
    );
    await settle();
    return said.at(-1) ?? '';
  };

  it('says how many changed, and says nothing of a change when none did', async () => {
    expect(await sized(['now', 'was'])).toBe('cambió en 1 de 2 tamaños');
    page?.unmount();
    expect(await sized(['was', 'was'])).toBe('');
  });
});

describe('a diagram that marks its own changes', () => {
  it('has no pixel zones laid over it: its list says what changed', async () => {
    let reads = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          fillRect: () => undefined,
          drawImage: () => undefined,
          // The two drawings differ to the eye.
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4).fill(reads++ % 2 ? 0 : 255),
          }),
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: () => undefined,
          measureText: (text: string) => ({ width: text.length * 7 }),
        }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(64);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(64);
    const after = file(991, 'flujo.mmd', 'diagram');
    const before = file(990, 'flujo.mmd', 'diagram');
    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL) =>
        new Response(
          String(input).includes('990')
            ? 'flowchart LR\n  a[Uno] --> b[Dos]\n'
            : 'flowchart LR\n  a[Uno] --> b[Dos] --> c[Tres]\n',
        ),
    );
    page = mount(
      <ReviewContext.Provider value={api}>
        <DiagramView item={item(after, before)} />
      </ReviewContext.Provider>,
    );
    for (const ms of [100, 400, 100]) {
      await act(async () => {
        await new Promise((done) => setTimeout(done, ms));
      });
    }
    await settle();
    expect(page.root.textContent).toContain('Tres');
    expect(page.root.querySelectorAll('.vw-zone')).toHaveLength(0);
    expect(page.root.textContent).not.toMatch(/zonas? cambi/);
    vi.restoreAllMocks();
  });
});

describe('what changed between two captures', () => {
  // A canvas where the newer capture has one black block the older one does not.
  const canvas = (broken = false, inked = '/new') => {
    let drawn = '';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          fillRect: () => undefined,
          drawImage: (img: HTMLImageElement) => {
            drawn = img.src;
          },
          getImageData: (_x: number, _y: number, w: number, h: number) => {
            if (broken) throw new Error('tainted');
            const data = new Uint8ClampedArray(w * h * 4).fill(255);
            if (drawn.includes(inked))
              for (let y = 16; y < 32; y++)
                for (let x = 16; x < 32; x++) data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
            return { data };
          },
          createImageData: (w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
          }),
          putImageData: () => undefined,
        }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(64);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(64);
  };
  const open = async (id: number) => {
    const after = file(id + 1, 'c.png', 'image');
    const before = file(id, 'c.png', 'image');
    page = mount(
      <ReviewContext.Provider value={api}>
        <PictureView
          item={item(after, before)}
          variants={[
            {
              key: 'v',
              label: 'c',
              before: { src: `/old${id}`, name: 'c.png', evidence: before },
              after: { src: `/new${id}`, name: 'c.png', evidence: after },
            },
          ]}
        />
      </ReviewContext.Provider>,
    );
    // The pictures first, then the page's idle moment (effects run as each wait ends).
    for (const ms of [100, 400, 100]) {
      await act(async () => {
        await new Promise((done) => setTimeout(done, ms));
      });
    }
    await settle();
    return page.root;
  };
  const press_ = async (root: ParentNode, name: string) => {
    const found = [...root.querySelectorAll('button')].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name,
    );
    await act(async () => found?.click());
    await settle();
  };

  it('is outlined on the newer one without being asked, in every way of looking, until hidden', async () => {
    canvas();
    const root = await open(950);
    expect(root.textContent).toContain('1 zona cambió');
    expect(root.textContent).toContain('Ocultar');
    for (const way of ['Una', 'Lado a lado', 'Deslizador', 'Capas']) {
      await press_(root, way);
      expect([way, root.querySelectorAll('.vw-zone').length]).toEqual([way, 1]);
    }
    await press_(root, 'Ocultar las zonas');
    expect(root.querySelectorAll('.vw-zone')).toHaveLength(0);
    expect(root.textContent).toContain('1 zona cambió');
    vi.restoreAllMocks();
  });

  it('keeps the newer at full strength, and marks what went apart from what came', async () => {
    for (const [inked, tone, id] of [
      ['/new', 'new', 970],
      ['/old', 'gone', 980],
    ] as const) {
      canvas(false, inked);
      const root = await open(id);
      await press_(root, 'Diferencia');
      expect(root.querySelector('[data-grey], canvas.vw-marks')).toBeNull();
      const zones = [...root.querySelectorAll('.vw-zone')];
      expect(zones.map((z) => z.getAttribute('data-tone'))).toEqual([tone]);
      vi.restoreAllMocks();
      page?.unmount();
    }
    page = undefined;
  });

  it('is said on a card of the phone when no line can be drawn', async () => {
    // Two files whose bytes differ and look alike.
    canvas(false, '/neither');
    const after = file(991, 'c.png', 'image');
    const before = file(990, 'c.png', 'image');
    page = mount(
      <ReviewContext.Provider value={{ ...api, phone: true }}>
        <PictureView
          compact
          item={item(after, before)}
          variants={[
            {
              key: 'v',
              label: 'c',
              before: { src: '/old990', name: 'c.png', evidence: before },
              after: { src: '/new990', name: 'c.png', evidence: after },
            },
          ]}
        />
      </ReviewContext.Provider>,
    );
    for (const ms of [100, 400, 100]) {
      await act(async () => {
        await new Promise((done) => setTimeout(done, ms));
      });
    }
    await settle();
    expect(page.root.querySelectorAll('.vw-zone')).toHaveLength(0);
    expect(page.root.textContent).toContain('No encontré diferencias a la vista');
    vi.restoreAllMocks();
  });

  // A card with outlines says as the desk does what it left unmarked.
  it('is said on a card of the phone beside the outlines, when not all of it is marked', async () => {
    let drawn = '';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          fillRect: () => undefined,
          drawImage: (img: HTMLImageElement) => {
            drawn = img.src;
          },
          // A block both have, one pixel of its corner a hair softer, and a block only the newer has.
          getImageData: (_x: number, _y: number, w: number, h: number) => {
            const data = new Uint8ClampedArray(w * h * 4).fill(255);
            const ink = (x0: number, y0: number, bw: number, bh: number, v: number) => {
              for (let y = y0; y < y0 + bh; y++)
                for (let x = x0; x < x0 + bw; x++)
                  data.fill(v, (y * w + x) * 4, (y * w + x) * 4 + 3);
            };
            ink(40, 44, 16, 12, 0);
            if (drawn.includes('/new')) {
              ink(40, 44, 1, 1, 20);
              ink(16, 8, 16, 16, 0);
            }
            return { data };
          },
          createImageData: (w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
          }),
          putImageData: () => undefined,
        }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(64);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(64);
    const after = file(953, 'c.png', 'image');
    const before = file(952, 'c.png', 'image');
    page = mount(
      <ReviewContext.Provider value={{ ...api, phone: true }}>
        <PictureView
          compact
          item={item(after, before)}
          variants={[
            {
              key: 'v',
              label: 'c',
              before: { src: '/old952', name: 'c.png', evidence: before },
              after: { src: '/new953', name: 'c.png', evidence: after },
            },
          ]}
        />
      </ReviewContext.Provider>,
    );
    for (const ms of [100, 400, 100]) {
      await act(async () => {
        await new Promise((done) => setTimeout(done, ms));
      });
    }
    await settle();
    expect(page.root.querySelectorAll('.vw-zone')).toHaveLength(1);
    expect(page.root.querySelector('.rv-card-said')?.textContent).toBe(
      '1 zona cambió · hay diferencias mínimas sin marcar',
    );
    vi.restoreAllMocks();
  });

  it('says it could not be worked out, and never that nothing changed', async () => {
    canvas(true);
    const root = await open(960);
    expect(root.textContent).toContain('No se pudo calcular qué cambió');
    expect(root.textContent).not.toMatch(/Sin diferencias|Nada visible|No encontré/);
    vi.restoreAllMocks();
  });
});

describe('Space on a focused button', () => {
  it('presses the button: the view does not take the key', async () => {
    const after = file(911, 'a.png', 'image');
    const before = file(910, 'a.png', 'image');
    page = mount(
      <ReviewContext.Provider value={{ ...api, phone: true }}>
        <button type="button">Aprobar</button>
        <PictureView
          item={item(after, before)}
          variants={[
            {
              key: 'v',
              label: 'a',
              before: { src: '/a', name: 'a.png', evidence: before },
              after: { src: '/b', name: 'a.png', evidence: after },
            },
          ]}
        />
      </ReviewContext.Provider>,
    );
    await settle();
    const button = page.root.querySelector('button') as HTMLButtonElement;
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    await act(async () => {
      button.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
  });
});
