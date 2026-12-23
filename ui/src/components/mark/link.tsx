import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';

// On the phone's reader a picture's marks and its notes point at each other: a tap on a number goes
// to its note, a tap on a note goes to its place on the picture.

// `at` counts the taps, so the same one tapped again goes there again.
export type Picked = { n: number; from: 'picture' | 'list'; at: number };
export type MarkLink = { picked: Picked | null; pick: (n: number, from: Picked['from']) => void };

const Context = createContext<MarkLink | null>(null);

// Null where the two do not point at each other (a sent message, the desk).
export const useMarkLink = (): MarkLink | null => useContext(Context);

export function MarkLinked({ children }: { children: ReactNode }) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const link = useMemo(
    () => ({
      picked,
      pick: (n: number, from: Picked['from']) =>
        setPicked((was) => ({ n, from, at: (was?.at ?? 0) + 1 })),
    }),
    [picked],
  );
  return <Context.Provider value={link}>{children}</Context.Provider>;
}
