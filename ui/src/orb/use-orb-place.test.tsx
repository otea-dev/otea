// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '../test-dom.tsx';
import { useOrbPlace } from './use-orb-place.ts';

// A page that fills the width: the whole button has no free spot, the mark alone has one.
vi.mock('./orb-cover.ts', () => ({
  coveredBy: (box: { left: number; right: number }) => (box.right - box.left > 100 ? 1 : 0),
}));

function Button({ words }: { words: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  // Held all along (an answer waits to be read): only what it must say changes.
  useOrbPlace(ref, { hold: true, words, off: false, page: 'toca' });
  return <button type="button" ref={ref} />;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 200,
    height: 48,
    right: 1000,
    left: 800,
    top: 700,
    bottom: 748,
  } as DOMRect);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the mark against the edge', () => {
  it('opens into its words when they come, however the button was held before', () => {
    const m = mount(<Button words={false} />);
    const button = m.root.querySelector('button');
    // The look that follows the mount is over.
    act(() => vi.advanceTimersByTime(2000));
    expect(button?.hasAttribute('data-tucked')).toBe(true);
    act(() => m.render(<Button words />));
    act(() => vi.advanceTimersByTime(2000));
    expect(button?.hasAttribute('data-tucked')).toBe(false);
    m.unmount();
  });
});
