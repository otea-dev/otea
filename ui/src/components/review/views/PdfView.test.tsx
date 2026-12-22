// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { type ReviewApi, ReviewContext, useReview } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { PdfView } from './PdfView.tsx';

// Forty pages before and after. Round 2 put a page in as page 3 and rewrote page 7 of round 1.
const BEFORE = Array.from({ length: 40 }, (_, i) => `Page ${i + 1} of the manual`);
const AFTER = [...BEFORE];
AFTER.splice(2, 0, 'A new page');
AFTER[7] = 'Page 7 rewritten';

vi.mock('../../evidence/pdf-engine.ts', () => ({
  openPdf: async (bytes: ArrayBuffer) => {
    const pages = new TextDecoder().decode(bytes) === 'after' ? AFTER : BEFORE;
    return {
      pages: pages.map(() => ({ width: 100, height: 140 })),
      draw: async () => undefined,
      forget: async () => undefined,
      text: async (at: number) => [
        { str: pages[at], hasEOL: true, height: 10, transform: [1, 0, 0, 1, 0, 100] },
      ],
      close: () => undefined,
    };
  },
}));

// The picture tools are tried on their own: here, what they are handed and a press to mark.
vi.mock('./PictureView.tsx', () => ({
  PictureView: ({
    item,
    variants,
  }: {
    item: ReviewItem;
    variants: { before?: { page: number }; after?: { page: number } }[];
  }) => {
    const review = useReview();
    const [variant] = variants;
    return (
      <div data-shown={`${variant?.before?.page ?? '-'}|${variant?.after?.page ?? '-'}`}>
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
};
const live = new Set<string>();
let made = 0;

async function open() {
  page = mount(
    <ReviewContext.Provider value={api}>
      <PdfView item={item} />
    </ReviewContext.Provider>,
  );
  await settle();
  await vi.waitFor(() => expect(page?.root.textContent).toContain('Cambiaron'));
}
const entries = () => [
  ...(page?.root.querySelectorAll<HTMLButtonElement>('.rv-pages button') ?? []),
];
const shown = () => page?.root.querySelector('[data-shown]')?.getAttribute('data-shown');

beforeEach(() => {
  setLanguage('es');
  pinned.length = 0;
  live.clear();
  made = 0;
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
    const all = page?.root.querySelector<HTMLInputElement>('.rv-check input');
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
});
