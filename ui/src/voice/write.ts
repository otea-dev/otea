// Putting dictated words in a box: through the browser's own editing where it allows, so that
// Ctrl+Z takes them back as it takes back typing, else by changing the box's text.
import { insertAt } from './words.ts';

export type Change = (was: string) => string;

const touch = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true;

export function writeWords(
  box: HTMLTextAreaElement | null,
  change: (change: Change) => void,
  at: { start: number; end: number },
  words: string,
): void {
  const was = box?.value ?? '';
  const made = insertAt(was, at.start, at.end, words);
  // On a phone there is no Ctrl+Z, and the focus this takes would raise the keyboard.
  if (box && !touch() && typeof document.execCommand === 'function' && made.value !== was) {
    // What differs, as one edit: the words and their spaces.
    let head = 0;
    while (head < was.length && was[head] === made.value[head]) head++;
    let tail = 0;
    const most = Math.min(was.length, made.value.length) - head;
    while (tail < most && was.at(-1 - tail) === made.value.at(-1 - tail)) tail++;
    // The box shows again now, not at the next drawing: a hidden one takes no editing.
    box.removeAttribute('data-voice-hidden');
    box.focus({ preventScroll: true });
    box.setSelectionRange(head, was.length - tail);
    document.execCommand('insertText', false, made.value.slice(head, made.value.length - tail));
    if (box.value === made.value) {
      box.setSelectionRange(made.caret, made.caret);
      return;
    }
    // Part of it went in: the text is put right without adding the words twice.
    if (box.value !== was) {
      change(() => made.value);
      return;
    }
  }
  let caret = made.caret;
  change((before) => {
    const next = insertAt(before, at.start, at.end, words);
    caret = next.caret;
    return next.value;
  });
  requestAnimationFrame(() => {
    if (!box) return;
    box.setSelectionRange(caret, caret);
    if (!touch()) box.focus();
  });
}
