// @vitest-environment happy-dom
import { act, type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { ItemReview } from '../../evidence/item-evidence.ts';
import { type ReviewApi, ReviewContext, useReview } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { PdfView } from './PdfView.tsx';

// Forty pages before and after. Round 2 put a page in as page 3 and rewrote page 7 of round 1.
const BEFORE = Array.from({ length: 40 }, (_, i) => `Page ${i + 1} of the manual`);
const AFTER = [...BEFORE];
AFTER.splice(2, 0, 'A new page');
AFTER[7] = 'Page 7 rewritten';

// The documents the engine opens, and what was asked of it. A test may put others in their place.
const docs = vi.hoisted(() => ({
  before: [] as string[],
  after: [] as string[],
  size: { width: 100, height: 140 },
  drawn: [] as { page: number; scale: number }[],
  forgotten: 0,
  // How many of a page's 10 000 pixels are inked, by page of the new round.
  ink: {} as Record<number, number>,
}));

vi.mock('../../evidence/pdf-engine.ts', () => ({
  openPdf: async (bytes: ArrayBuffer) => {
    const pages = new TextDecoder().decode(bytes) === 'after' ? docs.after : docs.before;
    return {
      pages: pages.map(() => ({ ...docs.size })),
      draw: async (page: number, canvas: HTMLCanvasElement, scale: number) => {
        docs.drawn.push({ page, scale });
        canvas.width = 100;
        canvas.height = 100;
        canvas.dataset.ink = String(pages === docs.after ? (docs.ink[page] ?? 0) : 0);
      },
      forget: async () => {
        docs.forgotten++;
      },
      text: async (at: number) => [
        { str: pages[at], hasEOL: true, height: 10, transform: [1, 0, 0, 1, 0, 100] },
      ],
      close: () => undefined,
    };
  },
}));

const hidden = async (value: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await settle();
};

// The picture tools are tried on their own: here, what they are handed and a press to mark.
vi.mock('./PictureView.tsx', () => ({
  PictureView: ({
    item,
    variants,
    lead,
  }: {
    lead?: ReactNode;
    item: ReviewItem;
    variants: { before?: { page: number }; after?: { page: number } }[];
  }) => {
    const review = useReview();
    const [variant] = variants;
    const { showing } = review;
    useEffect(() => showing(item.after.id), [showing, item.after.id]);
    return (
      <div
        data-pages={`${variant?.before?.page ?? '-'}|${variant?.after?.page ?? '-'}`}
        data-round={(variant?.after as { round?: number } | undefined)?.round}
      >
        {lead}
        <button
          type="button"
          data-mark
          onClick={() =>
            review.pin(item, item.after, {
              t: 'zone',
              x: 1,
              y: 2,
              w: 0,
              h: 0,
              page: variant?.after?.page ?? variant?.before?.page ?? 0,
              side: 'before',
            })
          }
        />
      </div>
    );
  },
}));

const file = (id: number): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind: 'file',
  filename: 'manual.pdf',
  contentType: 'application/pdf',
  size: 1000,
  sha256: `sha${id}`,
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});

const item: ReviewItem = {
  key: 'f2',
  kind: 'pdf',
  title: 'manual.pdf',
  after: file(2),
  before: file(1),
  change: 'changed',
  round: 2,
  priorRound: 1,
  files: [],
};

let page: Mounted | undefined;
const pinned: Parameters<ReviewApi['pin']>[] = [];
const api: ReviewApi = {
  phone: false,
  pin: (...args) => void pinned.push(args),
  notesOf: () => [],
  draft: null,
  size: () => undefined,
  renderFile: () => null,
  focus: null,
  showing: (id) => {
    drawnIds.add(id);
    return () => void drawnIds.delete(id);
  },
};
const drawnIds = new Set<number>();
const live = new Set<string>();
let made = 0;

async function open() {
  page = mount(
    <ReviewContext.Provider value={api}>
      <PdfView item={item} />
    </ReviewContext.Provider>,
  );
  await settle();
  // Two documents of hundreds of pages take a while to read, a page at a time.
  await vi.waitFor(() => expect(page?.root.textContent).toContain('Cambiaron'), {
    timeout: 20_000,
  });
}
const entries = () => [
  ...(page?.root.querySelectorAll<HTMLButtonElement>('.rv-pages li button') ?? []),
];
const shown = () => page?.root.querySelector('[data-pages]')?.getAttribute('data-pages');

beforeEach(() => {
  setLanguage('es');
  pinned.length = 0;
  drawnIds.clear();
  live.clear();
  made = 0;
  Object.assign(docs, {
    before: BEFORE,
    after: AFTER,
    size: { width: 100, height: 140 },
    drawn: [],
    forgotten: 0,
    ink: {},
  });
  // What a drawn page's pixels read as: white, with its ink.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    const getImageData = () => {
      const data = new Uint8ClampedArray(this.width * this.height * 4).fill(255);
      data.fill(0, 0, Number(this.dataset.ink ?? 0) * 4);
      return { data };
    };
    return { getImageData } as never;
  });
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(new Response(url.includes('/2/') ? 'after' : 'before')),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => {
    done(new Blob(['x']));
  });
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:${++made}`;
    live.add(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void live.delete(url));
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setLanguage('en');
});

describe('a PDF in a review', () => {
  it('lists the changed pages first, an inserted one as new and not as forty changed', async () => {
    await open();
    expect(entries().map((b) => b.querySelector('span')?.textContent)).toEqual([
      'Página 3',
      'Página 8',
    ]);
    expect(entries()[0]?.textContent).toContain('página nueva');
    expect(entries()[1]?.textContent).toContain('era la página 7');
    // It opens on the first that changed.
    await vi.waitFor(() => expect(shown()).toBe('-|3'));
  });

  it('keeps only the pictures of the pages near the one shown', async () => {
    await open();
    // Every page, by Otea's own control.
    expect(page?.root.querySelector('input[type="checkbox"]')).toBeNull();
    const all = [...(page?.root.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Todas',
    );
    await act(async () => all?.click());
    expect(entries()).toHaveLength(41);
    for (const at of [5, 12, 20, 33, 40]) {
      await act(async () => entries()[at]?.click());
      await settle();
    }
    // Three pages of two pictures at most, whatever was visited.
    await vi.waitFor(() => expect(live.size).toBeLessThanOrEqual(6));
    expect(made).toBeLessThan(40);
    page?.unmount();
    page = undefined;
    expect(live.size).toBe(0);
  });

  it('lists and opens the pages past the comparing limit as not compared', async () => {
    // 230 pages; a page put in at the start, so what answers the last ones compared is beyond them.
    docs.before = Array.from({ length: 230 }, (_, i) => `Page ${i + 1} of the manual`);
    docs.after = ['A new page', ...docs.before];
    await open();
    await vi.waitFor(() => expect(page?.root.textContent).toContain('sin comparar'), {
      timeout: 20_000,
    });
    const rows = entries().map((b) => b.textContent);
    // The new page, then the 31 past the limit; no page is said to be taken out.
    expect(rows).toHaveLength(32);
    expect(rows[0]).toContain('página nueva');
    expect(rows[1]).toBe('Página 201sin comparar');
    expect(rows.at(-1)).toBe('Página 231sin comparar');
    expect(rows.join()).not.toContain('quitado');
    await act(async () => entries().at(-1)?.click());
    await vi.waitFor(() => expect(shown()).toBe('-|231'));
  }, 30_000);

  it('says the file is on the screen only once a page is drawn', async () => {
    await open();
    await vi.waitFor(() => expect(shown()).toBeDefined());
    await vi.waitFor(() => expect([...drawnIds]).toEqual([2]));
    await hidden('hidden');
    expect([...drawnIds]).toEqual([]);
    await hidden('visible');
  });

  it('lets each page go once drawn, and never asks for a canvas past the cap', async () => {
    docs.size = { width: 5000, height: 7000 };
    await open();
    await vi.waitFor(() => expect(shown()).toBeDefined());
    await settle();
    expect(docs.forgotten).toBe(docs.drawn.length);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    for (const { scale } of docs.drawn) {
      expect(5000 * 7000 * (scale * dpr) ** 2).toBeLessThanOrEqual(8_000_001);
    }
  });

  it('gives back the pages’ pictures while the tab is hidden, and draws them again', async () => {
    await open();
    await vi.waitFor(() => expect(live.size).toBeGreaterThan(0));
    await hidden('hidden');
    expect(live.size).toBe(0);
    await hidden('visible');
    await vi.waitFor(() => expect(live.size).toBeGreaterThan(0));
    expect(shown()).toBeDefined();
  });

  it('keeps a page whose drawing barely changed in the list, said as a minimal change', async () => {
    docs.after = [...BEFORE];
    // 5 of 10 000 pixels on page 2 (0.05 %), 500 on page 3; the words are the same.
    docs.ink = { 1: 5, 2: 500 };
    await open();
    const rows = entries().map((b) => b.textContent);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r?.startsWith('Página 2'))).toContain('con cambios mínimos');
    expect(rows.find((r) => r?.startsWith('Página 3'))).not.toContain('mínimos');
  });

  it('says a one-digit change by the words, however little of the page it is', async () => {
    docs.after = BEFORE.map((text, i) => (i === 4 ? 'Page 6 of the manual' : text));
    docs.ink = { 4: 1 };
    await open();
    const rows = entries().map((b) => b.textContent);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('Página 5');
    expect(rows[0]).not.toContain('mínimos');
  });

  it('counts a last page that was dropped as removed', async () => {
    docs.after = BEFORE.slice(0, -1);
    await open();
    expect(entries().map((b) => b.textContent)).toEqual(['Página 40quitado']);
  });

  it('gives a note drawn on the earlier round that round’s page and file', async () => {
    await open();
    await act(async () => entries()[1]?.click());
    await vi.waitFor(() => expect(shown()).toBe('7|8'));
    await act(async () => page?.root.querySelector<HTMLButtonElement>('[data-mark]')?.click());
    expect(pinned.at(-1)?.[1].id).toBe(1);
    expect(pinned.at(-1)?.[2]).toMatchObject({ t: 'zone', page: 7, side: 'before' });
  });

  it('shows the words of a page that changed, marked', async () => {
    await open();
    await act(async () => entries()[1]?.click());
    const redline = [...(page?.root.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Texto con cambios',
    );
    await act(async () => redline?.click());
    expect(page?.root.querySelector('.rv-redline del')?.textContent).toContain('of the manual');
    expect(page?.root.querySelector('.rv-redline ins')?.textContent).toContain('rewritten');
  });

  it('marks only the words that changed and keeps them apart', async () => {
    docs.before = [...BEFORE];
    docs.after = [...BEFORE];
    docs.before[6] = 'Plazo de treinta días para la entrega.';
    docs.after[6] = 'Plazo de sesenta días para la entrega, en mano.';
    await open();
    await act(async () => entries()[0]?.click());
    const redline = [...(page?.root.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Texto con cambios',
    );
    await act(async () => redline?.click());
    const text = page?.root.querySelector('.rv-redline');
    expect(text?.textContent).toContain('treinta sesenta días para la entrega');
    const marked = [...(text?.querySelectorAll('ins, del') ?? [])].map((e) => e.textContent ?? '');
    expect(marked.join('|')).not.toContain('entrega');
  });

  // A file of round 1 opened in the reader of round 3 read «Ronda 3 · acta.pdf».
  it('names a file of an earlier round by its own round, never by the one under review', async () => {
    const roundNamed = async (roundOf: ReadonlyMap<number, number>) => {
      const old: ReviewItem = {
        key: 'f2',
        kind: 'pdf',
        title: 'acta.pdf',
        after: file(2),
        change: 'new',
        round: 3,
        outside: true,
        files: [],
      };
      page = mount(
        <ItemReview.Provider value={{ roundOf }}>
          <ReviewContext.Provider value={api}>
            <PdfView item={old} />
          </ReviewContext.Provider>
        </ItemReview.Provider>,
      );
      await vi.waitFor(() => expect(shown()).toBe('-|1'), { timeout: 20_000 });
      const named = page.root.querySelector('[data-pages]')?.getAttribute('data-round');
      page.unmount();
      page = undefined;
      return named;
    };
    expect(await roundNamed(new Map([[2, 1]]))).toBe('1');
    // Handed in no round (the person's own): none is named.
    expect(await roundNamed(new Map())).toBe('0');
  });
});
