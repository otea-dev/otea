// The pace the assistant's words are written at, also when its harness hands them over all at once
// (after a tool, most do). Quick on purpose, and never far behind what has come.

// Letters a second at the least; the seconds in which what waits is written, so the words stay about
// that far behind; and the most a second, a line or two a frame, so a long answer handed over whole
// runs past without jumps.
const PACE = 380;
const BEHIND = 0.2;
const MOST = 6000;
// Once the turn is over nothing more comes: what is left is done with sooner.
const LAST_PACE = 1500;
const LAST = 0.08;

const DRAWING = /```(?:mermaid|diagram)[\s\S]*?(\n```|$)/g;
const OPENED = /```(?:mermaid|diagram)/g;

// How many letters are written after `ms` more. The code of a diagram is not read: it is waited for
// whole and passed over.
export function writtenAfter(text: string, seen: number, ms: number, over = false): number {
  const waits = text.slice(seen).replace(DRAWING, '').length;
  const pace = Math.max(over ? LAST_PACE : PACE, Math.min(MOST, waits / (over ? LAST : BEHIND)));
  // A frame's time may read a little before the moment it was asked for: never backwards.
  const next = Math.min(text.length, seen + (Math.max(0, Math.min(100, ms)) / 1000) * pace);
  const from = [...text.matchAll(OPENED)].findLast((found) => found.index <= next)?.index ?? -1;
  if (from < 0) return next;
  const end = text.indexOf('\n```', from + 4);
  return end >= 0 && end + 4 > next ? end + 4 : next;
}

const marks = (text: string, mark: RegExp) => (text.match(mark) ?? []).length;

// The text to draw with `seen` letters written: whole words, and never half of a mark that would jump
// when it closes (a link, bold, a table before its first row).
export function shownOf(text: string, seen: number): string {
  if (seen >= text.length) return text;
  const at = Math.floor(seen);
  const cut = Math.max(0, text.lastIndexOf(' ', at), text.lastIndexOf('\n', at));
  const part = text.slice(0, cut);
  if (marks(part, /^\s*```/gm) % 2 === 1) return part;
  const start = part.lastIndexOf('\n\n') + 1;
  const tail = part.slice(start);
  if (/^\s*\|/.test(tail)) {
    const rows = tail.trim().split('\n').length;
    return rows < 3 ? part.slice(0, start) : part.slice(0, part.lastIndexOf('\n'));
  }
  return part.slice(0, start) + inlineClosed(tail, false);
}

// The end of a text with no half link, code or bold in it. Whether a `[label]` with nothing after it
// is half a link depends on whether more words may come.
function inlineClosed(tail: string, over: boolean): string {
  const whole = over ? /^\[[^\]]*\](\([^)]*\)|(?!\())/ : /^\[[^\]]*\](\([^)]*\)|[^(])/;
  let drawn = tail;
  const open = drawn.lastIndexOf('[');
  if (open >= 0 && !whole.test(drawn.slice(open))) {
    drawn = drawn.slice(0, drawn[open - 1] === '!' ? open - 1 : open);
  }
  if (marks(drawn, /`/g) % 2 === 1) return `${drawn}\``;
  if (marks(drawn, /\*\*/g) % 2 === 0) return drawn;
  return /\*\*\s*$/.test(drawn) ? drawn.replace(/\*\*\s*$/, '') : `${drawn.trimEnd()}**`;
}

// A text no more words will come to (the person stopped it), with what it left open closed. Nothing
// that is whole is taken out: only the last paragraph after any code block is looked at, and in a
// table only its last row.
export function closedOf(text: string): string {
  if (marks(text, /^\s*```/gm) % 2 === 1) return text;
  const fence = text.lastIndexOf('```');
  let start = Math.max(text.lastIndexOf('\n\n') + 1, fence < 0 ? 0 : fence + 3);
  if (/^\s*\|/.test(text.slice(start))) start = Math.max(start, text.lastIndexOf('\n') + 1);
  return text.slice(0, start) + inlineClosed(text.slice(start), true);
}
