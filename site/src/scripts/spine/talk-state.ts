// What the talk demo's follower and the sentence that becomes the tasks share: the demo's elements and where it is.
import { pageData } from '../markup.ts';

export const talk = document.getElementById('talk');
export const world = talk?.querySelector<HTMLElement>('.scene-world') ?? null;
export const talkData = pageData<{
  wow?: { typed: string; clauses: string[]; tasks: { queued: string; taken: string }[] };
}>('talk');

// What the page keeps of the demo: its own pause (the sentence's gestures wait while the demo does).
export const tk = { held: false };
