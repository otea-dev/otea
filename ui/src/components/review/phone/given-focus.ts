import { type RefObject, useLayoutEffect } from 'react';

// A sheet takes the focus as it opens and gives it back where it was.
export function useGivenFocus(take: RefObject<HTMLElement | null>) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: on opening and closing only
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    take.current?.focus({ preventScroll: true });
    return () => {
      const back = opener?.isConnected ? opener : document.querySelector<HTMLElement>('.rvp');
      back?.focus({ preventScroll: true });
    };
  }, []);
}
