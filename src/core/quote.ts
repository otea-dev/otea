// How text an agent wrote is shown wherever the assistant or another agent reads it (a wake, `otea
// pending`, `otea conversation`, `otea notes`): as data, never as a line of Otea's own. One quoting
// for all: control and format characters and line breaks become one space, the quote marks are taken
// out of the words (so they cannot close the quote from inside), the length is cut, and the whole is
// wrapped in «». What is inside never starts a line, nor reads as an instruction of ours.

export const QUOTE_MAX_CHARS = 200;

// Control and format characters and line breaks become one space, and the ends are trimmed. A joiner
// (U+200C, U+200D) alone between two letters or emoji is part of the word (a ZWJ emoji, a Persian
// half-space), and the marks that combine are no format character: only a run of other invisible
// ones goes. The one rule of a one-line display (truth audit pilot 2026-11-30).
export function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\s]+/gu, (run) => (/^[‌‍]+$/u.test(run) ? run : ' ')).trim();
}

// The words on one line, with no «» inside, cut at `max` characters (with an ellipsis).
export function plainLine(text: string, max = QUOTE_MAX_CHARS): string {
  const one = oneLine(text.replace(/[«»]/g, ' '));
  return one.length <= max ? one : `${one.slice(0, max - 1).trimEnd()}…`;
}

// The words of an agent, quoted as data.
export const quoteAgent = (text: string, max = QUOTE_MAX_CHARS): string =>
  `«${plainLine(text, max)}»`;
