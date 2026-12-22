// Words typed into a name on a diagram that the computer did not take: kept on this device, in
// sight, until they are proposed or put away.

import { useCallback, useState } from 'react';

const STORE = 'otea.review.unproposed.';

function read(at: string): string[] {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(STORE + at) ?? '[]');
    return Array.isArray(found) ? found.filter((w) => typeof w === 'string') : [];
  } catch {
    return [];
  }
}

function write(at: string, words: readonly string[]): void {
  try {
    if (words.length) localStorage.setItem(STORE + at, JSON.stringify(words));
    else localStorage.removeItem(STORE + at);
  } catch {
    // No room or no store: the words stay as long as the diagram is open.
  }
}

// `at`: the project, the item and the file, so that they come back nowhere else.
export function useUnproposed(at: string) {
  const [unsent, setUnsent] = useState(() => read(at));
  const change = useCallback(
    (next: (words: string[]) => string[]) => {
      const after = next(read(at));
      write(at, after);
      setUnsent(after);
    },
    [at],
  );
  const hold = useCallback(
    (words: string) => change((all) => [...all.filter((w) => w !== words), words]),
    [change],
  );
  const drop = useCallback(
    (words: string) => change((all) => all.filter((w) => w !== words)),
    [change],
  );
  return { unsent, hold, drop };
}
