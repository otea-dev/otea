// What a board's words hold that the eye would miss. An agent writes them, and a person decides on
// what they read.

// What is there and does not show (zero-width, direction marks, odd spaces), said by its code: with
// none of it a text can look like another. A joiner inside an emoji is the emoji's.
const UNSEEN = /[\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0]|[^\P{Cc}\n\r\t]/gu;
const EMOJI_BEFORE = /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\ufe0f)$/u;
const EMOJI_AFTER = /^\p{Extended_Pictographic}/u;

const codeOf = (mark: string) =>
  `[U+${(mark.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}]`;

export function visible(text: string): string {
  return text.replace(UNSEEN, (mark, offset: number) => {
    if (
      mark === '\u200d' &&
      EMOJI_BEFORE.test(text.slice(0, offset)) &&
      EMOJI_AFTER.test(text.slice(offset + 1))
    )
      return mark;
    return codeOf(mark);
  });
}

// A branch is the one git finds by these very letters: one of another alphabet, drawn the same, is
// said beside it by its code.
export function branchWord(branch: string): string {
  const coded = branch.replace(/[^\x20-\x7e]/gu, codeOf);
  return coded === branch ? branch : `${branch} (${coded})`;
}
