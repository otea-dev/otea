// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_MS, resetComputer, takeComputer, useComputer } from './store.ts';

// Reading only while something shows the computer, and no answer going over a newer one.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let pending: ((view: unknown) => void)[] = [];
const answer = async (index: number, view: unknown) => {
  await act(async () => {
    pending[index]?.(view);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  pending = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise((resolve) => {
          pending.push((view) => resolve(view instanceof Response ? view : Response.json(view)));
        }),
    ),
  );
});
afterEach(() => {
  resetComputer();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function Shows({ version }: { version: number }) {
  const read = useComputer(version);
  return <p>{read.view?.state ?? (read.failed ? 'failed' : 'none')}</p>;
}

// A page still shown would keep the timer of the test that made it.
const shown: ReturnType<typeof createRoot>[] = [];
afterEach(() => {
  for (const root of shown.splice(0)) act(() => root.unmount());
});

function mount() {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  shown.push(root);
  const show = (version: number) => act(() => root.render(<Shows version={version} />));
  show(1);
  return { show, off: () => act(() => root.unmount()) };
}

const ON = { state: 'on', waiting: [], working: [] };

describe('reading the computer', () => {
  it('asks again every few seconds while turns are on, and never once nothing shows it', async () => {
    const page = mount();
    await answer(0, ON);
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS));
    expect(pending).toHaveLength(2);
    page.off();
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS * 3));
    expect(pending).toHaveLength(2);
  });

  it('does not ask every few seconds while turns are off', async () => {
    mount();
    await answer(0, { state: 'off' });
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS * 3));
    expect(pending).toHaveLength(1);
  });

  it('keeps asking after a first read that failed, and says that it failed', async () => {
    mount();
    await answer(0, new Response('{}', { status: 500 }));
    expect(document.body.textContent).toBe('failed');
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS));
    expect(pending).toHaveLength(2);
    await answer(1, ON);
    expect(document.body.textContent).toBe('on');
  });

  it('asks again about a file that could not be read', async () => {
    mount();
    await answer(0, { state: 'unreadable' });
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS));
    expect(pending).toHaveLength(2);
  });

  it('keeps a slow answer while nothing newer came, and drops it after one did', async () => {
    const page = mount();
    page.show(2);
    await answer(0, ON);
    expect(document.body.textContent).toBe('on');
    act(() => takeComputer({ state: 'off' }));
    await answer(1, ON);
    expect(document.body.textContent).toBe('off');
  });
});
