// What the talk demo's follower and the sentence that becomes the tasks share: the demo's elements and where it is.
import { pageData } from '../markup.ts';
import type { Gesture } from './work.ts';

export const talk = document.getElementById('talk');
export const world = talk?.querySelector<HTMLElement>('.scene-world') ?? null;
export const talkData = pageData<{
  wow?: { typed: string; clauses: string[]; tasks: { queued: string; taken: string }[] };
}>('talk');

// What the page keeps of the demo: whether the reader is in it, and the demo's own pause (the page's gestures wait for the
// demo the reader is in, never for another one's).
export const tk = {
  inTalk: false,
  held: false,
  busy: null as Gesture | null,
};
