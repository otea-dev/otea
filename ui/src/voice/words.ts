// Where dictated words go in a box: at the caret (over what is selected), spaced as written text.

export interface Inserted {
  value: string;
  caret: number;
}

const HUGS_LEFT = /^[.,;:!?…)\]}»”%]/;

export function insertAt(value: string, start: number, end: number, words: string): Inserted {
  const said = words.trim();
  const from = Math.max(0, Math.min(start, value.length));
  const to = Math.max(from, Math.min(end, value.length));
  if (said === '') return { value, caret: from };
  let before = value.slice(0, from);
  const after = value.slice(to);
  if (before !== '' && !/[\s([{«“¿¡]$/.test(before)) before += ' ';
  else if (before.endsWith(' ') && HUGS_LEFT.test(said)) before = before.trimEnd();
  const caret = before.length + said.length;
  if (after === '') return { value: before + said, caret };
  // A space already there, or a mark that hugs the word before it: no second space.
  if (HUGS_LEFT.test(after) || after.startsWith('\n'))
    return { value: before + said + after, caret };
  const rest = after.startsWith(' ') ? after.slice(1) : after;
  if (HUGS_LEFT.test(rest)) return { value: before + said + rest, caret };
  return { value: `${before}${said} ${rest}`, caret };
}
