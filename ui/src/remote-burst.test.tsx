// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Connection, READ_LIMIT_MS, STALL_MS, useRemote } from './hooks.ts';
import { type Mounted, mount, settle } from './test-dom.tsx';

// A read that takes longer than the changes come (a slow link and a busy project) was aborted by
// each new one, so none ever finished and the page never moved.

type Read = {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
  of: string;
};

let page: Mounted | undefined;
let change: (version: number) => void = () => undefined;
let ask: (of: string) => void = () => undefined;
const reads: Read[] = [];
const loadOf = (of: string) => (signal: AbortSignal) =>
  new Promise<unknown>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
    reads.push({ resolve, reject, signal, of });
  });
const loads = new Map(['one', 'other'].map((of) => [of, loadOf(of)]));
const drawn: unknown[] = [];

function Shown({ connection }: { connection: Connection }) {
  const [version, setVersion] = useState(0);
  const [of, setOf] = useState('one');
  change = setVersion;
  ask = setOf;
  const remote = useRemote(loads.get(of) ?? loadOf(of), version, connection);
  if (remote.status === 'ready') drawn.push(remote.value);
  return (
    <p>
      {remote.status === 'ready'
        ? `read ${JSON.stringify(remote.value)}`
        : remote.status === 'failed'
          ? `failed: ${remote.message}`
          : remote.status}
    </p>
  );
}

afterEach(() => {
  page?.unmount();
  page = undefined;
  reads.length = 0;
  drawn.length = 0;
  vi.useRealTimers();
});

const open = (connection: Connection = 'live') => {
  page = mount(<Shown connection={connection} />);
};
const changes = async (times: number[]) => {
  for (const version of times) await act(async () => change(version));
};
const answer = async (read: number, value: unknown) => {
  await act(async () => reads[read]?.resolve(value));
  await settle();
};

describe('a read under way while the changes keep coming', () => {
  it('is the only one, and one more follows it for all the changes', async () => {
    open();
    await changes([1, 2, 3, 4]);

    expect(reads).toHaveLength(1);
    expect(reads[0]?.signal.aborted).toBe(false);

    await answer(0, 10);
    expect(page?.root.textContent).toBe('read 10');
    expect(reads).toHaveLength(2);
    await answer(1, 14);
    expect(page?.root.textContent).toBe('read 14');
    expect(reads).toHaveLength(2);
  });

  it('does not hold the page once it hangs, and never goes back to it when it answers late', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    open();
    await changes([1]);
    await act(async () => vi.advanceTimersByTime(STALL_MS + 1));
    expect(reads).toHaveLength(2);
    vi.useRealTimers();

    await answer(1, 11);
    await answer(0, 10);

    expect(page?.root.textContent).toBe('read 11');
  });

  it('says it failed while changes keep coming, and reads again', async () => {
    open();
    await changes([1]);
    await act(async () => reads[0]?.reject(new Error('boards are broken')));
    await settle();

    expect(page?.root.textContent).toBe('failed: boards are broken');
    expect(reads).toHaveLength(2);
    await answer(1, 11);
    expect(page?.root.textContent).toBe('read 11');
  });

  it('lets a slow second one answer while the first hangs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    open();
    await changes([1]);
    await act(async () => vi.advanceTimersByTime(STALL_MS + 1));
    // The second is slow too, and changes keep coming: it is not thrown away for a third.
    await act(async () => vi.advanceTimersByTime(STALL_MS + 1));
    await changes([2]);
    vi.useRealTimers();
    expect(reads[1]?.signal.aborted).toBe(false);

    await answer(1, 11);
    expect(page?.root.textContent).toBe('read 11');
  });

  it('gives up one that never answers, says so, and reads at the next change', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    open();
    await act(async () => vi.advanceTimersByTime(READ_LIMIT_MS + 1));
    expect(reads[0]?.signal.aborted).toBe(true);
    expect(page?.root.textContent).toMatch(/^failed: /);

    await changes([1]);
    vi.useRealTimers();
    await answer(reads.length - 1, 11);
    expect(page?.root.textContent).toBe('read 11');
  });

  it('takes nothing from what was asked of another thing', async () => {
    open();
    await act(async () => ask('other'));
    expect(reads.map(({ of, signal }) => [of, signal.aborted])).toEqual([
      ['one', true],
      ['other', false],
    ]);
    await answer(1, 'of the other');
    await answer(0, 'of the one');
    expect(page?.root.textContent).toBe('read "of the other"');
  });

  it('has a second beside it while the stream is down', async () => {
    open('reconnecting');
    await changes([1]);
    expect(reads.filter((read) => !read.signal.aborted)).toHaveLength(2);
  });

  it('keeps what a new answer says again as it was', async () => {
    open();
    const [a, b, c] = ['a', 'b', 'c'].map((words, at) => ({ id: at + 1, words }));
    await answer(0, { list: [a, b] });
    await changes([1]);
    await answer(1, structuredClone({ list: [a, b] }));
    expect(new Set(drawn).size).toBe(1);

    await changes([2]);
    await answer(2, structuredClone({ list: [b, c] }));
    type Listed = { list: { id: number }[] };
    const [first, last] = [drawn[0] as Listed, drawn.at(-1) as Listed];
    expect(last.list.map(({ id }) => id)).toEqual([2, 3]);
    expect(last.list[0]).toBe(first.list[1]);
  });
});
