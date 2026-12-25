import { mergeFirstLines } from '../app/approval-wait.ts';
import { bandejaOfItem } from '../app/bandeja.ts';
import { carriedOf, carriedText } from '../app/carried.ts';
import { checksNotesOf, checksNotesText } from '../app/checks-notes.ts';
import { fromMessageLine, fromMessageWords, turnsOfItem } from '../app/conversation.ts';
import { type ItemView, requireItem } from '../app/items.ts';
import { mergeOnlyOf, mergeOnlyText } from '../app/merge-only.ts';
import { overlapsOf, overlapText } from '../app/overlap.ts';
import type { Project } from '../app/project.ts';
import { responsiveOf, responsiveText } from '../app/responsive.ts';
import { noChangeOf } from '../app/tips.ts';
import { requestChangedText } from '../core/board/request-changed.ts';
import { type BaseStray, baseStray } from './base-strays.ts';
import { mergedOutsideLine } from './merged-outside.ts';

// What Otea says of an item before its page, from one place: where it came from, and every warning
// the person's review or the assistant's word must carry (a request rewritten after the delivery, a
// branch merged outside Otea, a stray commit on the base, a round that only merges main, another
// item that changes the same files, what an approval also puts into main, a delivery that changes no
// code, a merge that must come first). `otea show` prints all of it above the page, the assistant's
// state view and its wake print all of it too: a warning is never cut from any of them.
type Overlap = ReturnType<typeof overlapsOf>[number];
type Carried = ReturnType<typeof carriedOf>[number];
type FromMessages = ReturnType<typeof turnsOfItem>;
type FromNote = NonNullable<ReturnType<typeof bandejaOfItem>>;

export type ItemWarnings = {
  // Where the item came from: the conversation's turn, the note it was refined from.
  origin: string[];
  // What to warn of.
  warnings: string[];
  // The pieces `show` also gives as data.
  stray: BaseStray | undefined;
  sharing: Overlap[];
  carried: Carried[];
  mergeOnly: ReturnType<typeof mergeOnlyOf>;
  fromMessages: FromMessages;
  fromNote: FromNote | undefined;
};

// `words`: for a reader that may not read the conversation, the person's words go in place of the
// command that reads them.
export function itemWarnings(
  project: Project,
  cwd: string,
  shown: ItemView,
  words?: { max: number; rest: string },
): ItemWarnings {
  const stray = baseStray(project, cwd, shown);
  // Other open items that change the files this one does (src/app/overlap.ts).
  const sharing = overlapsOf(project, requireItem(project.db, shown.id));
  // Commits of other branches its branch carries into the base (src/app/carried.ts).
  const carried = shown.turn === 'human' ? carriedOf(project, shown.id) : [];
  // The handoff said it changes no code, and why (otea handoff --no-changes).
  const noChange = shown.turn === 'human' ? noChangeOf(project, shown.id) : undefined;
  // A round that only merges main into the approved work (src/app/merge-only.ts).
  const mergeOnly = mergeOnlyOf(project, shown.id);
  // The turn of the conversation it came from (the assistant's requests).
  const turns = turnsOfItem(project, shown.id);
  const told = words && fromMessageWords(project, turns, words);
  const fromMessages = told?.turns ?? turns;
  // The note (Bandeja entry) it was refined from.
  const fromNote = bandejaOfItem(project, shown.id);
  const origin = [
    told?.line ?? fromMessageLine(turns),
    fromNote === undefined
      ? undefined
      : `Refined from Notes, ${fromNote.ref}: "${fromNote.snippet}". Read the whole note with otea notes ${fromNote.ref}.`,
  ].filter((line): line is string => line !== undefined);
  const warnings = [
    // U5: the request was rewritten while its delivery waits for review.
    shown.requestChanged ? requestChangedText(shown.requestChanged) : undefined,
    mergedOutsideLine(project, cwd, shown),
    stray?.text,
    ...(mergeOnly ? [mergeOnlyText(shown.id, mergeOnly)] : []),
    ...sharing.map((overlap) => overlapText(shown.id, overlap)),
    ...carried.map((entry) => carriedText(shown.id, entry)),
    ...(noChange === undefined
      ? []
      : [
          `No code change. Otea checked that the branch has no changes; ${noChange.by} says: ${noChange.why}`,
        ]),
    // What Otea's own checks said of the commit handed in, or that it ran none and why.
    ...checksNotesText(
      shown.id,
      shown.turn === 'human' ? checksNotesOf(project, shown.id) : undefined,
    ),
    ...(shown.turn === 'human' ? responsiveText(shown.id, responsiveOf(project, shown.id)) : []),
    ...mergeFirstLines(project, shown),
  ].filter((line): line is string => line !== undefined);
  return { origin, warnings, stray, sharing, carried, mergeOnly, fromMessages, fromNote };
}
