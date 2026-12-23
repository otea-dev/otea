// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { progressOf } from '../../../../../src/core/hand-in.ts';
import { setLanguage } from '../../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { useReview } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { PhoneReview } from './PhoneReview.tsx';

// A capture shot at two sizes is one item. The picture tools are tried on their own: here, the size
// drawn is the one the test picks.
const picked = vi.hoisted(() => ({ at: 0 }));
vi.mock('../ItemBody.tsx', () => ({
  ItemBody: ({ item }: { item: ReviewItem }) => {
    const { showing } = useReview();
    const id = item.pairs?.[picked.at]?.after?.id ?? item.after.id;
    useEffect(() => showing(id), [showing, id]);
    return <p>{id}</p>;
  },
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
const items = files.map((f) => ({
  evidence: f.id,
  filename: f.filename,
  kind: f.kind,
  module: null,
  role: 'single',
  sha256: f.sha256,
  size: f.size,
  change: 'new' as const,
  changed: true,
  how: 'none',
  delta: { bytes: 0 },
  mark: { seen: false, verdict: null, seenAt: null },
  facts: { state: 'ready' },
}));
const hand = {
  item: 'CAM-3',
  handoff: 'todo:1',
  round: 1,
  rounds: [1],
  items,
  gone: [],
  progress: progressOf(items as never),
};

let page: Mounted | undefined;
let posted: Record<string, unknown>[] = [];

beforeEach(() => {
  setLanguage('es');
  posted = [];
  picked.at = 0;
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posted.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(hand));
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
        at={0}
        canNote
        decide={{}}
        renderFile={() => null}
      />,
    );
    await settle();
    await wait(900);
    expect(posted).toEqual([{ evidence: 1, seen: true, round: 1, handoff: 'todo:1' }]);
    expect(root().querySelector('.rvp-tosee')?.textContent).toBe('Falta ver: Móvil');
    await ok();
    // The verdict is of what was looked at.
    expect(posted.slice(1)).toEqual([
      { evidence: 1, seen: true, verdict: 'ok', knownAt: null, round: 1, handoff: 'todo:1' },
    ]);
    expect(root().querySelector('.rvp-pill')?.textContent).toContain('queda 1 de 2');
  });
});
