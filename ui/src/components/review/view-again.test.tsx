// @vitest-environment happy-dom
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const code = vi.hoisted(() => ({ missing: 0 }));
vi.mock('./views/PdfView.tsx', () => {
  if (code.missing > 0) {
    code.missing--;
    throw new TypeError('Failed to fetch dynamically imported module');
  }
  return { PdfView: () => <p className="drawn">the pdf drawn</p> };
});

const file = (id: number, filename: string): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind: 'file',
  filename,
  contentType: 'application/pdf',
  size: 10,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: '2026-12-01T00:00:00Z',
  actor: { kind: 'agent', name: 'kit' },
  channel: 'cli',
});
const files = [file(901, 'plan.pdf')];

function Broken(): React.ReactNode {
  useEffect(() => {
    throw new Error('the view broke');
  });
  return null;
}

let server = PAGE_VERSION;
let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  server = PAGE_VERSION;
  code.missing = 0;
  stubServer((path) =>
    path.endsWith('/api/version') ? { version: server, platform: 'win32' } : undefined,
  );
  // React says what a boundary caught: expected here.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
  localStorage.clear();
  document.body.innerHTML = '';
  setLanguage('en');
});

const settled = async () => {
  for (let i = 0; i < 10; i++) await settle();
};

// The review, loaded anew for each case: what a lazy view kept of one is not in the next.
async function open(where: 'desk' | 'phone', renderFile?: () => React.ReactNode): Promise<void> {
  vi.resetModules();
  const { setLanguage: speak } = await import('../../i18n/i18n.ts');
  speak('es');
  const props = { open: true, onClose: () => {}, at: 0, note: { onSend: async () => true } };
  if (where === 'desk') {
    const { Review } = await import('./Review.tsx');
    page = mount(
      <Review
        {...props}
        evidence={files}
        onAt={() => {}}
        {...(renderFile ? { renderFile } : {})}
      />,
    );
  } else {
    const { PhoneReview } = await import('./phone/PhoneReview.tsx');
    page = mount(
      <PhoneReview {...props} files={files} canNote {...(renderFile ? { renderFile } : {})} />,
    );
  }
  await settled();
}

const body = () => document.body;
const drawn = () => body().querySelector('.drawn')?.textContent;

describe('a view whose code did not load', () => {
  it('is loaded again when asked, on the desk', async () => {
    code.missing = 1;
    await open('desk');
    expect(body().querySelector('.rv-cant')?.textContent).toContain('no pudo mostrar plan.pdf');
    await press(buttonNamed(body(), 'Reintentar'));
    await settled();
    expect(drawn()).toBe('the pdf drawn');
  });

  it('is loaded again when asked, on the phone', async () => {
    code.missing = 1;
    await open('phone');
    expect(body().querySelector('.rvp-unshown[data-why="failed"]')).not.toBeNull();
    await press(buttonNamed(body(), 'Reintentar'));
    await settled();
    expect(drawn()).toBe('the pdf drawn');
    expect(body().querySelector('.rvp-unshown')).toBeNull();
  });
});

describe('a view that fails on a page the server has moved on from', () => {
  it.each(['desk', 'phone'] as const)(
    'on the %s, offers the reload instead, and never loses what is typed',
    async (where) => {
      server = '999.0.0';
      const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
      await open(where, () => <Broken />);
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
