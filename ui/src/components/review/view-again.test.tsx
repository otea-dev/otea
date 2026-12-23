// @vitest-environment happy-dom
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type HandInItem, NO_MARK, progressOf } from '../../../../src/core/hand-in.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  press,
  settle,
  stubServer,
  typeInto,
} from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { PAGE_VERSION } from '../../version.ts';

// A view whose code did not load, and a view that fails on a page the server has moved on from.
const file = (id: number, kind: Evidence['kind'], filename: string): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind,
  filename,
  contentType: filename.endsWith('.pdf') ? 'application/pdf' : 'text/plain',
  size: 10,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: '2026-12-01T00:00:00Z',
  actor: { kind: 'agent', name: 'kit' },
  channel: 'cli',
});
// The PDF view is a lazy one; a log is drawn by what the surface gives (`renderFile`).
const pdf = [file(901, 'file', 'plan.pdf')];
const log = [file(902, 'log', 'run.log')];

// What Otea read of the hand-in: without it the review says it could not, with a Retry of its own.
const hand = (files: readonly Evidence[]) => {
  const items = files.map(
    (f): HandInItem => ({
      evidence: f.id,
      filename: f.filename,
      kind: f.kind,
      module: null,
      role: 'single',
      sha256: f.sha256,
      size: f.size,
      change: 'new',
      changed: true,
      how: 'none',
      delta: { bytes: 0 },
      mark: NO_MARK,
      facts: {} as HandInItem['facts'],
    }),
  );
  return {
    item: 'CAM-3',
    round: 1,
    handoff: 'todo:1',
    rounds: [1],
    items,
    gone: [],
    progress: progressOf(items),
  };
};

const DrawnPdf = () => <p className="drawn">the pdf drawn</p>;

function Broken(): React.ReactNode {
  useEffect(() => {
    throw new Error('the view broke');
  });
  return null;
}

let server = PAGE_VERSION;
let page: Mounted | undefined;
beforeEach(() => {
  server = PAGE_VERSION;
  // React says what a boundary caught: expected here.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock('./views/PdfView.tsx');
  localStorage.clear();
  document.body.innerHTML = '';
  setLanguage('en');
});

const settled = async () => {
  for (let i = 0; i < 10; i++) await settle();
};

// The review, loaded anew for each case: what a lazy view kept of one is not in the next.
// `missing` is how many times the PDF view's code does not load.
async function open(
  where: 'desk' | 'phone',
  files: readonly Evidence[],
  missing = 0,
): Promise<void> {
  stubServer((path) => {
    if (path.endsWith('/api/version')) return { version: server, platform: 'win32' };
    return path.endsWith('/hand-in') ? hand(files) : undefined;
  });
  vi.resetModules();
  let left = missing;
  vi.doMock('./views/PdfView.tsx', () => {
    if (left > 0) {
      left--;
      throw new TypeError('Failed to fetch dynamically imported module');
    }
    return { PdfView: DrawnPdf };
  });
  const { setLanguage: speak } = await import('../../i18n/i18n.ts');
  speak('es');
  const props = {
    open: true,
    onClose: () => {},
    at: 0,
    note: { onSend: async () => true },
    renderFile: () => <Broken />,
  };
  if (where === 'desk') {
    const { Review } = await import('./Review.tsx');
    page = mount(<Review {...props} evidence={[...files]} onAt={() => {}} />);
  } else {
    const { PhoneReview } = await import('./phone/PhoneReview.tsx');
    page = mount(<PhoneReview {...props} files={[...files]} canNote />);
  }
  await settled();
}

const body = () => document.body;
const drawn = () => body().querySelector('.drawn')?.textContent;
const failed = () => body().querySelector('[data-view-failed]')?.textContent;

describe('a view whose code did not load', () => {
  it.each(['desk', 'phone'] as const)('is loaded again when asked, on the %s', async (where) => {
    await open(where, pdf, 1);
    expect(failed()).toContain('no pudo mostrar plan.pdf');
    await press(buttonNamed(body(), 'Reintentar'));
    await settled();
    expect(drawn()).toBe('the pdf drawn');
    expect(failed()).toBeUndefined();
    expect(body().querySelector('.rvp-unshown')).toBeNull();
  });
});

describe('a view that fails on a page the server has moved on from', () => {
  it.each(['desk', 'phone'] as const)(
    'on the %s, offers the reload instead, and never loses what is typed',
    async (where) => {
      server = '999.0.0';
      const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
      await open(where, log);
      expect(body().textContent).toContain('Otea se actualizó desde que se abrió esta página.');
      expect(buttonNamed(body(), 'Reintentar')).toBeUndefined();

      // Words the device does not keep: the page stays.
      const field = body().appendChild(document.createElement('textarea'));
      await typeInto(field, 'a medias');
      await press(buttonNamed(body(), 'Recargar'));
      expect(reload).not.toHaveBeenCalled();
      expect(body().textContent).toContain('al recargar se perdería');
      expect(field.value).toBe('a medias');

      await typeInto(field, '');
      await press(buttonNamed(body(), 'Recargar'));
      expect(reload).toHaveBeenCalledTimes(1);
    },
  );
});
