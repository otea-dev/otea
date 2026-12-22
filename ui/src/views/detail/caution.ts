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
// `typed`: notes typed in the reader and sent with this press, not yet read back into the thread.
export type PressHow = {
  detail?: number | undefined;
  held?: boolean | undefined;
  typed?: number | undefined;
};

export type Caution = {
  // Presses a move: the line to show while it waits for a second press, null when it goes.
  press: (choice: MoveChoice, how?: PressHow) => string | null;
  // The line standing for this item now, shown wherever the person is (the page, the reader). It is
  // the sentence read afresh: a question whose words changed since it was asked is no longer standing.
  line: string;
  clear: () => void;
  // The reader's second press has passed; the page's own button, which it presses for it, is the same
  // press and goes through without asking again. `wrote`: the press left notes of its own first (the
  // desk's review), which update the item; the server still holds the move to the hand-in seen.
  letThrough: (to: string, wrote?: boolean) => void;
};

// The item as it stands, whatever was written on it since: its key without its last update.
const unwritten = (key: string): string => key.replace(/:\d{4}-\d\d-\d\dT[\d:.]+Z:/, ':');

export function useCaution(
  key: string,
  caution: ((choice: MoveChoice, typed?: number) => string | null) | undefined,
): Caution {
  const [warned, setWarned] = useState<
    (Warned & { choice: MoveChoice; at: number; typed: number }) | null
  >(null);
  // The line asked for still stands while the item says it, with the note typed for it already in the
  // thread or still on its way there.
  const stands = (w: { choice: MoveChoice; line: string; typed: number }): boolean =>
    (caution?.(w.choice) ?? null) === w.line ||
    (w.typed > 0 && (caution?.(w.choice, w.typed) ?? null) === w.line);
  // The page's button pressed for the reader: one press, for this move, for a few seconds.
  const pass = useRef<{ key: string; to: string; until: number; wrote: boolean } | null>(null);
  const press = (choice: MoveChoice, how?: PressHow) => {
    const to = choice.move.to;
    const typed = how?.typed ?? 0;
    const line = caution?.(choice, typed) ?? null;
    const now = Date.now();
    const passed = pass.current;
    pass.current = null;
    const same =
      !!passed && (passed.wrote ? unwritten(passed.key) === unwritten(key) : passed.key === key);
    if (line !== null && passed && same && passed.to === to && now < passed.until) {
      setWarned(null);
      return null;
    }
    if (line === null) {
      if (warned !== null) setWarned(null);
      return null;
    }
    const asked =
      warned?.key === key &&
      warned.to === to &&
      (typed > 0 ? warned.line === line : stands(warned));
    if (!asked) {
      setWarned({ key, to, line, choice, at: now, typed });
      return line;
    }
    // Asked already: a press so soon, or the second of a double-click, or a held key, is not the answer.
    if (now - warned.at < ARM_GUARD_MS || (how?.detail ?? 0) > 1 || how?.held) return line;
    // A press that goes through clears the question: a refusal of the server leaves nothing armed.
    setWarned(null);
    return null;
  };
  const letThrough = (to: string, wrote = false) => {
    pass.current = { key, to, wrote, until: Date.now() + PASS_MS };
  };
  // Lets a question settle: what was asked is forgotten, the next press asks again.
  const clear = () => setWarned(null);
  // Read afresh at every render: the question stands only while the item is the same and the sentence
  // says what it said when it was asked.
  return {
    press,
    line: warned && warned.key === key && stands(warned) ? warned.line : '',
    clear,
    letThrough,
  };
}
