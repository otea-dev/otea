// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useRemote } from './hooks.ts';
import { type Mounted, mount, settle } from './test-dom.tsx';

// A read that takes longer than the changes come (a slow link and a busy project) was aborted by
// each new one, so none ever finished and the page never moved.

type Read = { resolve: (value: number) => void; signal: AbortSignal };

let page: Mounted | undefined;
let change: (version: number) => void = () => undefined;
const reads: Read[] = [];
const load = (signal: AbortSignal) =>
  new Promise<number>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
    reads.push({ resolve, signal });
  });

function Shown() {
  const [version, setVersion] = useState(0);
  change = setVersion;
  const remote = useRemote(load, version, 'live');
  return <p>{remote.status === 'ready' ? `read ${remote.value}` : remote.status}</p>;
}

afterEach(() => {
  page?.unmount();
  page = undefined;
  reads.length = 0;
});

const changes = async (times: number[]) => {
  for (const version of times) await act(async () => change(version));
};
const answer = async (read: number, value: number) => {
  await act(async () => reads[read]?.resolve(value));
  await settle();
};

describe('a read under way while the changes keep coming', () => {
  it('finishes, with at most one more waiting behind it, and the newest wins', async () => {
    page = mount(<Shown />);
    await changes([1, 2, 3, 4]);

    expect(reads[0]?.signal.aborted).toBe(false);
    expect(reads.filter((read) => !read.signal.aborted)).toHaveLength(2);

    await answer(0, 10);
    expect(page.root.textContent).toBe('read 10');
    await answer(4, 14);
    expect(page.root.textContent).toBe('read 14');
  });

  it('never goes back to an older one that answers late', async () => {
    page = mount(<Shown />);
    await changes([1]);
    await answer(1, 11);
    await answer(0, 10);

    expect(page.root.textContent).toBe('read 11');
  });
});
