// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ItemNote } from '../../../../src/core/board/notes.ts';
import { progressOf } from '../../../../src/core/hand-in.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { DeskReader } from '../evidence/DeskReader.tsx';
import type { ReaderNote } from '../evidence/EvidenceViewer.tsx';
import type { ReviewApi } from './context.tsx';
import { PhoneReview } from './phone/PhoneReview.tsx';
import { forgetDraftsForTests } from './unsent.ts';

// What the review gives a diagram's view: what can be asked for on it, and taken back.

const given = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock('./views/DiagramView.tsx', async () => {
  const { useReview } = await import('./context.tsx');
  return {
    DiagramView: () => {
      given.api = useReview();
      return <i />;
    },
  };
});

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  given.api = undefined;
  forgetDraftsForTests();
  vi.unstubAllGlobals();
});

const drawing = {
  id: 11,
  itemId: 'CAM-9',
  role: 'single',
  module: null,
  kind: 'diagram',
  filename: 'orders.diagram.json',
  contentType: 'text/plain',
  size: 10,
  sha256: 'd',
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
} as Evidence;

const handIn = () => {
  const items = [
    {
      evidence: 11,
      filename: drawing.filename,
      kind: 'diagram',
      module: null,
      role: 'single',
      sha256: 'd',
      size: 10,
      change: 'new',
      changed: true,
      how: 'none',
      delta: { bytes: 0 },
      mark: { seenAt: null, seen: false, verdict: null },
      facts: { state: 'ready' },
    },
  ];
  return {
    item: 'CAM-9',
    handoff: 'todo:1',
    round: 1,
    rounds: [1],
    items,
    gone: [],
    progress: progressOf(items as never),
  };
};

async function open(note: Partial<ReaderNote> & { offline?: boolean }) {
  vi.stubGlobal('fetch', async () => Response.json(handIn()));
  const { offline, ...reader } = note;
  page = mount(
    <PhoneReview
      open
      onClose={() => undefined}
      files={[drawing]}
      at={0}
      canNote
      project="p1"
      offline={offline}
      renderFile={() => null}
      note={{ onSend: async () => true, ...reader }}
    />,
  );
  for (let i = 0; i < 40 && !given.api; i++) await settle();
  return given.api as ReviewApi;
}

async function openDesk(note: Partial<ReaderNote>) {
  vi.stubGlobal('fetch', async () => Response.json(handIn()));
  page = mount(
    <DeskReader
      open
      onClose={() => undefined}
      evidence={[drawing]}
      at={0}
      onAt={() => undefined}
      note={{ onSend: async () => true, ...note }}
    />,
  );
  for (let i = 0; i < 40 && !given.api; i++) await settle();
  return given.api as ReviewApi;
}

describe('a diagram on the desk', () => {
  it('is proposed on, changed and taken back through the notes of the round', async () => {
    const onChange = vi.fn(async () => true);
    const api = await openDesk({ onChange, onWithdraw: async () => true });

    expect(api.atWork).toBeFalsy();
    expect(api.propose).toBeDefined();
    await act(async () => void (await api.change?.(7, { op: 'remove', node: 'a' })));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(7, { op: 'remove', node: 'a' });
  });

  it('asks for no change while an agent works on the item', async () => {
    const api = await openDesk({ agent: { name: 'kit' }, onChange: async () => true });

    expect(api.atWork).toBe(true);
    expect(api.propose).toBeUndefined();
    expect(api.change).toBeUndefined();
  });
});

describe('taking back a box the person added and then wrote on', () => {
  const on = (note: number, place: Record<string, unknown>, text: string) =>
    ({
      note,
      step: 'draw',
      round: 1,
      text,
      anchor: { evidence: 11, filename: drawing.filename, place },
    }) as unknown as ItemNote;
  const box = { kind: 'proposal', op: 'add-node', id: 'cache', label: 'Cache' };
  const added = on(7, box, '');
  const words = on(8, { kind: 'node', node: 'cache' }, 'keep it small');
  const asking = () =>
    [...document.querySelectorAll('[role="dialog"]')].find((d) =>
      d.textContent?.includes('of yours'),
    );
  const answer = async (label: string) =>
    press([...(asking()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === label));

  it.each(['desk', 'phone'])('asks before their words go with it, on the %s', async (where) => {
    const onWithdraw = vi.fn(async () => true);
    const reader = { onWithdraw, left: [added, words] };
    const api = await (where === 'desk' ? openDesk(reader) : open(reader));
    const went: unknown[] = [];

    await act(async () => void api.withdraw?.(7).then((x) => went.push(x)));
    await settle();
    expect(asking()?.textContent).toContain('Remove “Cache”?');
    expect(asking()?.textContent).toContain('1 note of yours is deleted too.');
    expect(onWithdraw).not.toHaveBeenCalled();
    await answer('Cancel');
    expect([went, onWithdraw.mock.calls.length]).toEqual([[false], 0]);

    await act(async () => void api.withdraw?.(7).then((x) => went.push(x)));
    await settle();
    await answer('Remove');
    await settle();
    expect(went).toEqual([false, true]);
    expect(onWithdraw).toHaveBeenCalledExactlyOnceWith(7);
  });

  it.each(['desk', 'phone'])('asks once for several boxes, on the %s', async (where) => {
    const onWithdraw = vi.fn(async (_note: number) => true);
    const queue = on(10, { kind: 'proposal', op: 'add-node', id: 'queue', label: 'Queue' }, '');
    const more = on(11, { kind: 'node', node: 'queue' }, 'and persisted');
    const reader = { onWithdraw, left: [added, words, queue, more] };
    const api = await (where === 'desk' ? openDesk(reader) : open(reader));
    const went: unknown[] = [];

    await act(async () => void api.withdraw?.(7, 10).then((x) => went.push(x)));
    await settle();
    expect(asking()?.textContent).toContain('Remove 2 boxes?');
    expect(asking()?.textContent).toContain('2 notes of yours are deleted too.');
    await answer('Remove');
    await settle();

    // A second question would leave the call waiting (the closed one stays on screen as it leaves).
    expect(went).toEqual([true]);
    expect(onWithdraw.mock.calls.map(([id]) => id)).toEqual([7, 10]);
  });

  it('asks nothing where no words of theirs go with it', async () => {
    const onWithdraw = vi.fn(async () => true);
    const arrow = on(9, { kind: 'proposal', op: 'add-edge', from: 'api', to: 'cache' }, '');
    const api = await openDesk({ onWithdraw, left: [added, arrow] });

    await act(async () => void (await api.withdraw?.(7)));

    expect(asking()).toBeUndefined();
    expect(onWithdraw).toHaveBeenCalledExactlyOnceWith(7);
  });
});

describe('a diagram on the phone', () => {
  it('can take back what waits to be sent', async () => {
    const onWithdraw = vi.fn(async () => true);
    const api = await open({ onWithdraw });

    let went: unknown;
    await act(async () => {
      went = await api.withdraw?.(7);
    });

    expect(went).toBe(true);
    expect(onWithdraw).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('offers no taking back with no connection', async () => {
    const api = await open({ onWithdraw: vi.fn(async () => true), offline: true });

    expect(api.canWithdraw?.(7) ?? !!api.withdraw).toBe(false);
  });

  it('says where a question of the person’s goes when nobody holds the item', async () => {
    const api = await open({ agent: { name: null } });

    expect(api.ask?.to).toBe('agent');
    expect(api.ask?.agent).toBeUndefined();
  });
});
