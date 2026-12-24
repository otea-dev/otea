// Stands where the canvas asks Otea for the person's motion preference: here it is the system's.

const QUERY = '(prefers-reduced-motion: reduce)';

export const reduced = (): boolean =>
  typeof window !== 'undefined' && !!window.matchMedia?.(QUERY).matches;

export function onReduced(listener: () => void): () => void {
  const list = window.matchMedia(QUERY);
  list.addEventListener('change', listener);
  return () => list.removeEventListener('change', listener);
}
