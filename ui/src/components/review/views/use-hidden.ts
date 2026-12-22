import { useSyncExternalStore } from 'react';

// Whether the tab is out of sight: the views give back what weighs (frames, pictures of pages, a
// video's buffers) then, and take it again when it returns.

const subscribe = (fn: () => void) => {
  document.addEventListener('visibilitychange', fn);
  return () => document.removeEventListener('visibilitychange', fn);
};
const read = () => document.visibilityState === 'hidden';

export const useHidden = (): boolean => useSyncExternalStore(subscribe, read, () => false);
