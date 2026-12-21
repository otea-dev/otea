import { useRef, useState } from 'react';
import type { MoveChoice } from './moves.ts';

// A move that is allowed but worth a second look (Aprobar with an "at least N of" group short) is
// asked once: the first press says the line and holds the move, the next press for the same line
// lets it through. The line is part of what was asked, so anything that changes it (a file attached
// meanwhile, a group met) asks again or, when nothing is short any more, asks nothing. `key` names
// the item as it stands (id, state, update, files): another key forgets what was asked.
export type Warned = { key: string; to: string; line: string };

// Whether pressing `to` must wait: the line to show when it must, null when it may go.
export function holdFor(warned: Warned | null, key: string, to: string, line: string | null) {
  if (line === null) return null;
  const again = warned?.key === key && warned.to === to && warned.line === line;
  return again ? null : line;
}

// The item as it stands: its place, its last update, and its files (attaching one does not update
// the item, yet changes what is short).
export function cautionKeyOf(item: {
  id: string;
  state: string;
  updatedAt: string;
  evidence: readonly { id: number }[];
}): string {
  return `${item.id}:${item.state}:${item.updatedAt}:${item.evidence.map((e) => e.id).join(',')}`;
}

// How long after the question a second press is too soon to be the person's answer: nobody has read it.
export const ARM_GUARD_MS = 400;
// How long the reader's let-through stands for the page's own button it presses for it.
const PASS_MS = 3000;

// How the press came: the second click of a double-click or double-tap (`detail` 2 or more), or a key
// held down (each repeat clicks the button). Neither is a second, deliberate press.
export type PressHow = { detail?: number | undefined; held?: boolean | undefined };

export type Caution = {
  // Presses a move: the line to show while it waits for a second press, null when it goes.
  press: (choice: MoveChoice, how?: PressHow) => string | null;
  // The line standing for this item now, shown wherever the person is (the page, the reader). It is
  // the sentence read afresh: a question whose words changed since it was asked is no longer standing.
  line: string;
  clear: () => void;
  // The reader's second press has passed; the page's own button, which it presses for it, is the same
  // press and goes through without asking again.
  letThrough: (to: string) => void;
};

export function useCaution(
  key: string,
  caution: ((choice: MoveChoice) => string | null) | undefined,
): Caution {
  const [warned, setWarned] = useState<(Warned & { choice: MoveChoice; at: number }) | null>(null);
  // The page's button pressed for the reader: one press, for this move, for a few seconds.
  const pass = useRef<{ key: string; to: string; until: number } | null>(null);
  const press = (choice: MoveChoice, how?: PressHow) => {
    const to = choice.move.to;
    const line = caution?.(choice) ?? null;
    const now = Date.now();
    const passed = pass.current;
    pass.current = null;
    if (line !== null && passed && passed.key === key && passed.to === to && now < passed.until) {
      setWarned(null);
      return null;
    }
    if (line === null) {
      if (warned !== null) setWarned(null);
      return null;
    }
    const asked = warned?.key === key && warned.to === to && warned.line === line;
    if (!asked) {
      setWarned({ key, to, line, choice, at: now });
      return line;
    }
    // Asked already: a press so soon, or the second of a double-click, or a held key, is not the answer.
    if (now - warned.at < ARM_GUARD_MS || (how?.detail ?? 0) > 1 || how?.held) return line;
    // A press that goes through clears the question: a refusal of the server leaves nothing armed.
    setWarned(null);
    return null;
  };
  const letThrough = (to: string) => {
    pass.current = { key, to, until: Date.now() + PASS_MS };
  };
  // Lets a question settle: what was asked is forgotten, the next press asks again.
  const clear = () => setWarned(null);
  // Read afresh at every render: the question stands only while the item is the same and the sentence
  // says what it said when it was asked.
  const fresh = warned && warned.key === key ? (caution?.(warned.choice) ?? null) : null;
  return {
    press,
    line: warned && fresh !== null && fresh === warned.line ? fresh : '',
    clear,
    letThrough,
  };
}
