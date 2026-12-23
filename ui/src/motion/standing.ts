import { useLayoutEffect, useRef } from 'react';

// Whether the component is still on the page. A move ends after it was asked for: once the component
// is gone, what would follow it (a state, the focus, a word to its parent) is not done. StrictMode
// takes the effects off and puts them back on a page that stays: the flag follows.
export function useStanding(): { readonly current: boolean } {
  const standing = useRef(true);
  useLayoutEffect(() => {
    standing.current = true;
    return () => {
      standing.current = false;
    };
  }, []);
  return standing;
}
