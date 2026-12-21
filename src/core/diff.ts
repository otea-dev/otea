// A unified diff, as git or diff -u write it. One reading of it, for the desk that draws it
// (ui/src/evidence.ts) and for the server that refuses to keep one nobody can read.

export type DiffLine =
  | { kind: 'ctx'; old: number; new: number; text: string }
  | { kind: 'del'; old: number; text: string }
  | { kind: 'add'; new: number; text: string }
  | { kind: 'note'; text: string };

export type DiffHunk = { header: string; lines: DiffLine[] };

// path: the new path, or the old one for a deleted file; '' for bare hunks.
export type DiffFile = {
  path: string;
  meta: string[];
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
};

// The start and the count of the old and the new lines; a count left out is 1.
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function pathOf(line: string): string | null {
  const raw = line.slice(4).split('\t')[0]?.trim() ?? '';
  if (raw === '/dev/null') return null;
  return raw.replace(/^[ab]\//, '');
}

// A merge's combined hunk: an @@@ header with the first parent's counts, then each other parent's,
// then the result's; its lines carry one column for each parent.
const COMBINED = /^(@{3,}) -(\d+)(?:,(\d+))? (?:-\d+(?:,\d+)? )+\+(\d+)(?:,(\d+))? \1/;

// git's own header of a file: a plain diff, or a merge's combined one.
const HEADER = /^diff --(git|cc|combined) /;

// The longest header read for a path: a longer one is no file name of anyone's, and is kept as it is.
const HEADER_LIMIT = 4096;

// The path git's own header names (`diff --git a/old b/new`, `diff --cc path`): the new one. Read by
// hand from the right, never with a pattern that can backtrack over a header packed with " b/".
function headerPath(line: string): string {
  const rest = line.replace(HEADER, '').trim();
  if (rest.length > HEADER_LIMIT) return rest.slice(0, HEADER_LIMIT);
  if (!rest.startsWith('a/') && !rest.startsWith('"a/')) return rest;
  // The new name begins at the last " b/" (or ' "b/' when git quoted it).
  const plain = rest.lastIndexOf(' b/');
  const quoted = rest.lastIndexOf(' "b/');
  const at = Math.max(plain, quoted);
  if (at < 0) return rest;
  let named = rest.slice(at + 1);
  if (named.startsWith('"')) named = named.slice(1);
  named = named.slice(2);
  return named.endsWith('"') ? named.slice(0, -1) : named;
}

// Whether a file starts with a byte order mark: UTF-16 either way, or UTF-8's.
export function hasByteOrderMark(bytes: Uint8Array): boolean {
  const [a, b, c] = bytes;
  return (
    (a === 0xff && b === 0xfe) ||
    (a === 0xfe && b === 0xff) ||
    (a === 0xef && b === 0xbb && c === 0xbf)
  );
}

// The text of a file as its bytes say: UTF-16 (PowerShell 5 writes a redirected `git diff` that way,
// with a byte order mark) or UTF-8, with or without one.
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return new TextDecoder('utf-8').decode(bytes);
}

function emptyFile(): DiffFile {
  return { path: '', meta: [], hunks: [], additions: 0, deletions: 0 };
}

export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let hunk: DiffHunk | undefined;
  let oldLine = 0;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  let oldPath: string | null = null;
  // The columns before the text of a line: one, or a combined hunk's one for each parent.
  let width = 1;
  const start = () => {
    file = emptyFile();
    files.push(file);
    hunk = undefined;
    return file;
  };
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (const line of lines) {
    // A hunk ends once it holds the lines its header counts; only a "\ No newline" note may follow.
    // What comes after (the "-- " signature of git format-patch, the next patch's headers) is not
    // the diff's.
    if (hunk && oldLeft <= 0 && newLeft <= 0 && !line.startsWith('\\')) hunk = undefined;
    if (HEADER.test(line)) {
      // A rename, a mode change or a binary file has no hunk: git's header is all it says.
      start().path = headerPath(line);
      continue;
    }
    const hunkStart = HUNK.exec(line);
    const combined = hunkStart ? null : COMBINED.exec(line);
    const opened = hunkStart ?? combined;
    if (opened) {
      const current = file ?? start();
      hunk = { header: line, lines: [] };
      current.hunks.push(hunk);
      width = combined ? (combined[1]?.length ?? 3) - 1 : 1;
      // A combined header has the `@@@` before the counts, which a plain one does not.
      const at = combined ? 1 : 0;
      oldLine = Number(opened[1 + at]);
      oldLeft = Number(opened[2 + at] ?? 1);
      newLine = Number(opened[3 + at]);
      newLeft = Number(opened[4 + at] ?? 1);
      continue;
    }
    if (line.startsWith('--- ') && (!hunk || !file)) {
      const current = file && file.hunks.length === 0 ? file : start();
      oldPath = pathOf(line);
      current.path = oldPath ?? '';
      continue;
    }
    if (line.startsWith('+++ ') && file && !hunk) {
      file.path = pathOf(line) ?? oldPath ?? '';
      continue;
    }
    if (!hunk || !file) {
      if (file) file.meta.push(line);
      continue;
    }
    if (line.startsWith('\\')) {
      hunk.lines.push({ kind: 'note', text: line });
      continue;
    }
    // A combined diff (a merge) has a column for each parent before the text: `+` in any is added
    // to that parent, `-` is removed from it. Read as the result against the first parent: a line
    // the first parent lacks is an addition, one the result lacks a deletion.
    const marks = line.slice(0, width);
    const text = line.slice(width);
    const inFirst = marks[0] !== '+';
    const inResult = !marks.includes('-');
    if (!inResult) {
      hunk.lines.push({ kind: 'del', old: oldLine, text });
      oldLine += 1;
      file.deletions += 1;
    } else if (marks.includes('+')) {
      hunk.lines.push({ kind: 'add', new: newLine, text });
      newLine += 1;
      file.additions += 1;
    } else {
      hunk.lines.push({ kind: 'ctx', old: oldLine, new: newLine, text });
      oldLine += 1;
      newLine += 1;
    }
    if (inFirst) oldLeft -= 1;
    if (inResult) newLeft -= 1;
  }
  return files.filter((found) => found.hunks.length > 0 || found.path !== '');
}

// What a person would see of this text as a diff: nothing, when it has no hunk and no file git
// named. A diff git writes always has one or the other (a rename, a mode change or a binary file
// has git's header and no hunk); one written by hand, or text that is no diff, has neither, and the
// page would show it empty. An empty text is no diff and no problem: the branch changed nothing.
export function unreadableDiff(text: string): boolean {
  if (text.trim() === '') return false;
  return (
    !parseDiff(text).some((found) => found.hunks.length > 0) &&
    !/^diff --(git|cc|combined) \S/m.test(text)
  );
}
