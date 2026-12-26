import { createContext, useContext } from 'react';
import type { Proposal } from '../../../../src/core/note-place.ts';
import type { Evidence } from '../../types.ts';
import type { ReviewItem } from './model.ts';
import type { Anchor, ReviewNote } from './notes.ts';

// What every kind's view gets from the review around it, so each one only says what it shows and
// where a note can be put on it.
export type ReviewApi = {
  phone: boolean;
  // Opens the box for a note on this place of this file; the view says where, the review writes.
  pin: (item: ReviewItem, evidence: Evidence, anchor: Anchor) => void;
  // The notes of this item, in the order they were written: a note is numbered by its place here.
  notesOf: (item: ReviewItem) => ReviewNote[];
  // The note being written, to mark its place on the view.
  draft: { item: string; anchor: Anchor } | null;
  // A change's size, in words, for the rail.
  size: (item: ReviewItem, label: string) => void;
  // A file's content is drawn on the screen: it counts as seen if it stands there half a second.
  // Every view calls it once it has drawn, never while loading or when it could not, and keeps what
  // it answers to say the content left the screen:
  //   useEffect(() => (drawn ? showing(file.id) : undefined), [drawn, file.id]);
  // `part`: some of the file is too large to draw, so drawing it is not having opened it.
  showing: (evidence: number, part?: boolean) => () => void;
  // A file downloaded to be read outside: the person has it, as one opened in the reader.
  got?: (evidence: number) => void;
  // A view says a file cannot be shown (freed, unreadable): the count says it apart from unseen.
  cannot?: (evidence: number) => void;
  // A file of the round the person has not seen yet.
  unseen?: (evidence: number) => boolean;
  // The files as the product reads them (a log, an audio): the reader it always had.
  renderFile: (file: Evidence) => React.ReactNode;
  // Where the review was asked to look, a note or a place cited on the page: it opens the item and
  // the view brings the place into sight.
  focus: Focus | null;
  // Whether a diagram shows the file alone or with what changed, as this review was left.
  diagramMode?: { current?: 'final' | 'changes' };
  // A card's way into the whole view of its item (the phone).
  openFull?: (item: ReviewItem) => void;
  // The file the review was opened on: a picture of several sizes starts on that one.
  startFile?: number | undefined;
  // A change the person proposes to a diagram: a note of the round like any other, with no words,
  // that goes with the send-back. Absent where the round keeps no notes, and while an agent works.
  // Answers true once it is kept; refused, why, in the words to show.
  propose?:
    | ((item: ReviewItem, evidence: Evidence, proposal: Proposal) => Promise<boolean | string>)
    | undefined;
  // The agent is at work on the item: a proposal would reach it at once, so none is made.
  atWork?: boolean | undefined;
  // A change already proposed, asked for differently: the same note says the new one.
  change?: ((note: number, proposal: Proposal) => Promise<boolean | string>) | undefined;
  // A note of the round still to go, taken back; true once it went.
  // Several in one call are asked about once.
  withdraw?: ((note: number, ...more: number[]) => Promise<boolean>) | undefined;
  // Where only some notes can be taken back from here (the phone's queue, no connection).
  canWithdraw?: ((note: number) => boolean) | undefined;
  // A question about a place of a diagram, sent now (not with the send-back).
  ask?: AskAbout | undefined;
};

export type AskAbout = {
  // Who it reaches: the agent at work on the item, else the assistant.
  to: 'agent' | 'assistant';
  agent?: string | undefined;
  // No assistant is connected to read it now.
  unheard?: boolean | undefined;
  // The words typed for this place and not sent, kept where the review keeps its drafts.
  words: (item: ReviewItem, evidence: Evidence, anchor: Anchor) => string;
  keep: (item: ReviewItem, evidence: Evidence, anchor: Anchor, text: string) => void;
  // `about` names the place for who reads it apart from the file.
  send: (
    item: ReviewItem,
    evidence: Evidence,
    anchor: Anchor,
    text: string,
    about: string,
  ) => Promise<boolean>;
};

export type Focus = { note?: number; anchor?: Anchor };

// The place asked for: the cited one, or the note's.
export const placeAsked = (focus: Focus | null, notes: readonly ReviewNote[]): Anchor | undefined =>
  focus?.anchor ?? notes.find((n) => n.id === focus?.note)?.anchor;

export const ReviewContext = createContext<ReviewApi | null>(null);

// A note is being written: what is typed is the note's, never a key of the review or of a view.
export const composing = (): boolean =>
  typeof document !== 'undefined' && document.querySelector('.rv-composer') !== null;

export function useReview(): ReviewApi {
  const api = useContext(ReviewContext);
  if (!api) throw new Error('no review around');
  return api;
}
