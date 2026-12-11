import { useLayoutEffect, useRef } from 'react';
import { hashOf } from '../selection.ts';

// Where a project opens. The server says `firstOpen` (src/app/first-open.ts: no board of its own and
// no assistant yet): that project lands on the assistant view, where its one onboarding is (the text
// to paste into an agent, which then reads the project and drafts the boards with the person). Any
// other project opens on Te toca, as it always did. The same page on the desk and on the phone.

// The hash the page goes to on opening, or nothing when it stays where it is. Only an address with
// no hash at all asked for no place. `#/` is a place: Te toca itself (the push notices open it, and
// so does the person who goes there by hand), and so is every link to a board, an item, Settings or
// the assistant: all are left alone.
export function openingHash(firstOpen: boolean | undefined, hash: string): string | undefined {
  return firstOpen === true && hash === '' ? hashOf({ view: 'hablar' }) : undefined;
}

// Applies the rule once per page, at the server's first answer: a later answer (an assistant that
// arrived, a board that was dropped) never moves a person who is already working. It replaces the
// entry rather than adding one, so Back leaves the project instead of returning to the page that
// was never shown, and it runs before the browser paints, so Te toca is not drawn for a frame first.
export function useFirstOpenLanding(firstOpen: boolean | undefined): void {
  const decided = useRef(false);
  useLayoutEffect(() => {
    if (decided.current || firstOpen === undefined) return;
    decided.current = true;
    const to = openingHash(firstOpen, window.location.hash);
    if (to !== undefined) window.location.replace(to);
  }, [firstOpen]);
}
