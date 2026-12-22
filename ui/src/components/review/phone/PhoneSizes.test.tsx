// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import type { ReviewItem } from '../model.ts';
import { PhoneReview } from './PhoneReview.tsx';

// A capture shot at two sizes is one item. The picture tools are tried on their own: here, the size
// drawn is the one the test picks.
const picked = vi.hoisted(() => ({ at: 0 }));
vi.mock('../ItemBody.tsx', () => ({
  ItemBody: ({ item }: { item: ReviewItem }) => (
    <img
      key={picked.at}
      className="vw-img"
      alt=""
      src={`/api/evidence/${item.pairs?.[picked.at]?.after?.id}/file`}
      ref={(img) => {
        if (!img) return;
        Object.defineProperty(img, 'complete', { configurable: true, value: true });
        Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 10 });
      }}
    />
  ),
}));

const shot = (id: number, filename: string): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind: 'image',
  filename,
  contentType: 'image/png',
  size: 10,
  sha256: `sha${id}`,
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});
const files = [shot(1, 'home-escritorio.png'), shot(2, 'home-movil.png')];

let page: Mounted | undefined;
let posted: Record<string, unknown>[] = [];

beforeEach(() => {
  setLanguage('es');
  posted = [];
  picked.at = 0;
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posted.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ items: [] }));
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const root = () => document.querySelector<HTMLElement>('.rvp') as HTMLElement;
const wait = (ms: number) => act(async () => new Promise((ok) => setTimeout(ok, ms)));
const ok = async () => {
  await act(async () => {
    [...root().querySelectorAll('button')].find((b) => b.textContent === 'Está bien')?.click();
  });
  await settle();
};

describe('a capture of several sizes on a phone', () => {
  it('counts only the sizes shown, and says which is left', async () => {
    page = mount(
      <PhoneReview
        open
        onClose={() => undefined}
        files={files}
        roundOf={
          new Map([
            [1, 1],
            [2, 1],
          ])
        }
        at={0}
        canNote
        renderFile={() => null}
      />,
    );
    await settle();
    await wait(900);
    expect(posted).toEqual([{ evidence: 1, seen: true, round: 1 }]);
    expect(root().querySelector('.rvp-tosee')?.textContent).toBe('Falta ver: Móvil');
    await ok();
    // The verdict is of what was looked at.
    expect(posted.slice(1)).toEqual([{ evidence: 1, seen: true, verdict: 'ok', round: 1 }]);
    expect(root().querySelector('.rvp-pill')?.textContent).toContain('queda 1 de 2');
  });
});
