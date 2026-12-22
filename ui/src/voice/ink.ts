// What of a text box's words are dictation's, while it listens and the person may write in the same
// box. Firm words are written once and are then the person's text; the provisional ones have a
// place of their own, rewritten as the model hears more. Whatever the person does is kept: their
// edits move that place, and touching the provisional words makes them theirs, so they are never
// written again. Text in, text out: the box itself is the writer's (writer.ts).
import { type Part, wordsOf } from './live.ts';
import { insertAt } from './words.ts';

type Range = [number, number];

export interface Ink {
  // The box's text as last seen or written.
  value: string;
  // The provisional words in it, and whether a space of ours follows them.
  tail: Range | null;
  trail: boolean;
  // Where the next phrase goes.
  next: number;
  // What was selected when it began: the first words replace it.
  pick: Range | null;
  // How many words of what was heard are settled (written firm, or the person's).
  done: number;
  // Words the person made theirs that are not firm yet, and so will be heard again.
  taken: string[];
  // Every word written and still dictation's: firm ones, then the provisional ones.
  firm: string[];
  shown: string[];
}

export function openInk(value: string, start: number, end: number): Ink {
  return {
    value,
    tail: null,
    trail: false,
    next: start,
    pick: start < end ? [start, end] : null,
    done: 0,
    taken: [],
    firm: [],
    shown: [],
  };
}

export const saidBy = (ink: Ink): string => [...ink.firm, ...ink.shown].join(' ');

// What was from `from` to `oldTo` is now from `from` to `newTo`.
export interface Edit {
  from: number;
  oldTo: number;
  newTo: number;
}

// The edit that keeps the most from the start and then from the end, given `after` (at most that
// many characters are kept at the end).
function between(was: string, now: string, after?: number): Edit {
  const most = Math.min(was.length, now.length);
  let from = 0;
  while (from < most - (after ?? 0) && was[from] === now[from]) from++;
  let tail = after ?? 0;
  if (after === undefined)
    while (tail < most - from && was.at(-1 - tail) === now.at(-1 - tail)) tail++;
  return { from, oldTo: was.length - tail, newTo: now.length - tail };
}

// The one edit between two texts. Where the caret is tells apart what a repeated letter would not:
// it is taken when the edit ending there is no larger than any other.
export function editBetween(was: string, now: string, caret?: number): Edit {
  const plain = between(was, now);
  if (caret === undefined || caret > now.length) return plain;
  const after = now.length - caret;
  if (after > was.length || was.slice(was.length - after) !== now.slice(caret)) return plain;
  const there = between(was, now, after);
  const size = (edit: Edit) => edit.oldTo + edit.newTo - 2 * edit.from;
  return size(there) <= size(plain) ? there : plain;
}

// Where a place is after that edit. Text put in right at it goes before it.
export function moved(at: number, edit: Edit): number {
  if (at >= edit.oldTo) return at + edit.newTo - edit.oldTo;
  return at <= edit.from ? at : edit.newTo;
}
// The end of a range: text put in right after it is not inside it.
const movedEnd = (at: number, edit: Edit): number => (at <= edit.from ? at : moved(at, edit));

const theirs = (ink: Ink): Ink => ({
  ...ink,
  tail: null,
  trail: false,
  taken: [...ink.taken, ...ink.shown],
  shown: [],
});

// The person changed the box.
export function edited(ink: Ink, value: string, caret?: number): Ink {
  if (value === ink.value) return ink;
  const edit = editBetween(ink.value, value, caret);
  const over = (range: Range) => edit.from < range[1] && edit.oldTo > range[0];
  const keep = (range: Range): Range => [moved(range[0], edit), movedEnd(range[1], edit)];
  const next = moved(ink.next, edit);
  const pick = ink.pick && !over(ink.pick) ? keep(ink.pick) : null;
  const base = { ...ink, value, next, pick };
  if (!ink.tail) return base;
  if (over(ink.tail)) {
    // What follows goes after what is left of them.
    const after = ink.next > ink.tail[1] ? next : moved(ink.tail[1], edit);
    return { ...theirs(base), next: after };
  }
  return { ...base, tail: keep(ink.tail) };
}

// The person put the caret among the provisional words, or selected some of them: they are theirs
// before they write, so that nothing moves under their finger.
export function touched(ink: Ink, start: number, end: number): Ink {
  if (!ink.tail) return ink;
  const [from, to] = ink.tail;
  const inside = (at: number) => at > from && at < to;
  if (!inside(start) && !inside(end) && !(start < end && start < to && end > from)) return ink;
  return theirs(ink);
}

const norm = (word: string): string =>
  word
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]/gu, '');

// How many of `fresh` are the words the person already has: up to their last one, looked for
// where it was and a word or two either side (a phrase heard again may gain or lose one).
function past(fresh: string[], taken: string[]): number {
  const last = norm(taken.at(-1) ?? '');
  const at = taken.length - 1;
  for (const off of [0, 1, -1, 2, -2]) {
    const word = fresh[at + off];
    if (word !== undefined && norm(word) === last) return at + off + 1;
  }
  return Math.min(fresh.length, taken.length);
}

// Words put between `from` and `to`, with where they ended up (the space added before them with
// them) and whether one was added after.
function put(value: string, from: number, to: number, words: string) {
  const made = insertAt(value, from, to, words);
  const end = made.caret;
  return {
    value: made.value,
    start: Math.min(from, end - words.length),
    end,
    trail: made.value[end] === ' ' && value[to] !== ' ',
  };
}

export interface Write {
  value: string;
  // It only rewrote the provisional words (an undo takes a phrase as one step).
  provisional: boolean;
}

// What the model says now: every part heard in this session, the firm ones first.
export function heard(ink: Ink, parts: Part[]): { ink: Ink; writes: Write[] } {
  const words: string[] = [];
  let sure = 0;
  for (const part of parts) {
    words.push(...wordsOf(part.text));
    if (part.firm) sure = words.length;
  }
  const fresh = words.slice(ink.done);
  const skip = ink.taken.length > 0 ? past(fresh, ink.taken) : 0;
  const settled = Math.max(sure, ink.done + skip);
  const firm = words.slice(ink.done + skip, settled);
  const soft = words.slice(settled);
  const next: Ink = { ...ink };
  if (sure >= ink.done + skip) {
    next.done = settled;
    next.taken = [];
  }
  const writes: Write[] = [];
  if (firm.length === 0 && next.tail && soft.join(' ') === next.shown.join(' '))
    return { ink: next, writes };

  // Puts words where the provisional ones are, or else at the place they go on.
  const write = (said: string[], provisional: boolean) => {
    const text = said.join(' ');
    const tail = next.tail;
    if (tail) {
      const to = tail[1] + (next.trail && next.value[tail[1]] === ' ' ? 1 : 0);
      const base = next.value.slice(0, tail[0]) + next.value.slice(to);
      // The person's words after ours: the next phrase still goes after them.
      const beyond = next.next > tail[1] ? Math.max(tail[0], next.next - (to - tail[0])) : null;
      next.tail = null;
      next.trail = false;
      if (text === '') {
        next.value = base;
        next.next = beyond ?? tail[0];
      } else {
        const made = put(base, tail[0], tail[0], text);
        next.value = made.value;
        next.next = beyond === null ? made.end : beyond + made.value.length - base.length;
        if (provisional) {
          next.tail = [made.start, made.end];
          next.trail = made.trail;
        }
      }
    } else {
      if (text === '') return;
      const [from, to] = next.pick ?? [next.next, next.next];
      const made = put(next.value, from, to, text);
      next.value = made.value;
      next.next = made.end;
      next.pick = null;
      if (provisional) {
        next.tail = [made.start, made.end];
        next.trail = made.trail;
      }
    }
    writes.push({ value: next.value, provisional });
  };

  if (firm.length > 0) {
    write(firm, false);
    next.firm = [...next.firm, ...firm];
    next.shown = [];
  }
  write(soft, true);
  next.shown = soft;
  return { ink: next, writes };
}
