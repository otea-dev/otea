// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import type { ItemView } from '../../types.ts';
import { pageBehind, useItemView } from './DetailHost.tsx';

// t01 F2: CAM-12 came back to the person's review, the list said so, and the page of the same item
// kept saying «Approved, waits for CAM-9» with no Approve button: its read of the change had failed
// (the connection flapped) and nothing read it again. While the list is further on than the page,
// the page reads the item again until it lands.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

type Listed = Pick<ItemView, 'state' | 'updatedAt'>;
const view = (state: string, updatedAt: string) =>
  ({ id: 'CAM-12', state, updatedAt, events: [] }) as unknown as ItemView;

let listOf: (next: Listed) => void = () => undefined;
function Probe() {
  const [list, setList] = useState<{ version: number; listed?: Listed }>({ version: 1 });
  listOf = (next) => setList((was) => ({ version: was.version + 1, listed: next }));
  const item = useItemView('CAM-12', list.version, false, list.listed);
  return <p>{item?.state ?? 'nothing'}</p>;
}

describe('the page of an item the list has further on', () => {
  it('knows when the list is ahead of it', () => {
    const kept = { state: 'integrar', updatedAt: '2026-12-06T02:35:00.000Z' };
    expect(pageBehind(kept, { state: 'review', updatedAt: '2026-12-06T02:36:50.000Z' })).toBe(true);
    expect(pageBehind(kept, { ...kept })).toBe(false);
    expect(pageBehind(undefined, kept)).toBe(false);
  });

  it('reads the item again after a read that failed, until it is the one the list has', async () => {
    const reads: Array<() => Response> = [
      () => Response.json(view('integrar', '2026-12-06T02:35:00.000Z')),
      () => {
        throw new TypeError('network');
      },
      () => Response.json(view('review', '2026-12-06T02:36:50.000Z')),
    ];
    let n = 0;
    vi.stubGlobal('fetch', async () => reads[Math.min(n++, reads.length - 1)]?.());
    page = mount(<Probe />);
    await settle();
    expect(page.root.textContent).toBe('integrar');

    // The list moves on; the read of the change fails.
    await act(async () => listOf({ state: 'review', updatedAt: '2026-12-06T02:36:50.000Z' }));
    await settle();
    expect(page.root.textContent).toBe('integrar');

    await vi.waitFor(() => expect(page?.root.textContent).toBe('review'), { timeout: 4000 });
  });
});
