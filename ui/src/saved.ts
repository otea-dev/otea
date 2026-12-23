import { useState } from 'react';

// What was just saved, shown until the server's own value moves. Once it has moved the page says
// what the server says, also when it comes back to what it was before.
export function useSaved<T>(value: T): [shown: T, save: (next: T) => void] {
  const [saved, setSaved] = useState<{ from: T; to: T }>();
  if (saved !== undefined && saved.from !== value) setSaved(undefined);
  const shown = saved !== undefined && saved.from === value ? saved.to : value;
  return [shown, (to) => setSaved({ from: value, to })];
}
