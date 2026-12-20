// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BottomSheet } from './BottomSheet.tsx';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => {
  vi.useFakeTimers();
  // The motion itself is not what is judged, and the tests' page rejects one that is cancelled.
  vi.spyOn(Element.prototype, 'animate').mockImplementation(
    () => ({ cancel: () => {}, finished: Promise.resolve() }) as unknown as Animation,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// A sheet whose page goes away while it closes went on to finish the close: it set the state of a page
// that was no more, and called back who had opened it.
it('finishes no close once it is gone from the page', async () => {
  const onClosed = vi.fn();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const sheet = (open: boolean) => (
    <BottomSheet open={open} label="Sheet" onClose={() => {}} onClosed={onClosed}>
      <p>words</p>
    </BottomSheet>
  );
  await act(async () => root.render(sheet(true)));

  act(() => {
    root.render(sheet(false));
  });
  act(() => root.unmount());
  await vi.advanceTimersByTimeAsync(10_000);

  expect(onClosed).not.toHaveBeenCalled();
});
