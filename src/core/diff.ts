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

// The path git's own header names (`diff --git a/old b/new`): the new one.
function headerPath(line: string): string {
  const rest = line.slice('diff --git '.length).trim();
  const named = /^"?a\/.* "?b\/(.*?)"?$/.exec(rest)?.[1];
  return named ?? rest;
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
    if (line.startsWith('diff --git ')) {
      // A rename, a mode change or a binary file has no hunk: git's header is all it says.
      start().path = headerPath(line);
      continue;
    }
    const hunkStart = HUNK.exec(line);
    if (hunkStart) {
      const current = file ?? start();
      hunk = { header: line, lines: [] };
      current.hunks.push(hunk);
      oldLine = Number(hunkStart[1]);
      oldLeft = Number(hunkStart[2] ?? 1);
      newLine = Number(hunkStart[3]);
      newLeft = Number(hunkStart[4] ?? 1);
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
    if (line.startsWith('+')) {
      hunk.lines.push({ kind: 'add', new: newLine, text: line.slice(1) });
      newLine += 1;
      newLeft -= 1;
      file.additions += 1;
    } else if (line.startsWith('-')) {
      hunk.lines.push({ kind: 'del', old: oldLine, text: line.slice(1) });
      oldLine += 1;
      oldLeft -= 1;
      file.deletions += 1;
    } else if (line.startsWith('\\')) {
      hunk.lines.push({ kind: 'note', text: line });
    } else {
      hunk.lines.push({ kind: 'ctx', old: oldLine, new: newLine, text: line.slice(1) });
      oldLine += 1;
      newLine += 1;
      oldLeft -= 1;
      newLeft -= 1;
    }
  }
  return files.filter((found) => found.hunks.length > 0 || found.path !== '');
}

// What a person would see of this text as a diff: nothing, when it has no hunk and no file git
// named. A diff git writes always has one or the other (a rename, a mode change or a binary file
// has git's header and no hunk); one written by hand, or text that is no diff, has neither, and the
// page would show it empty. An empty text is no diff and no problem: the branch changed nothing.
export function unreadableDiff(text: string): boolean {
  if (text.trim() === '') return false;
  return !parseDiff(text).some((found) => found.hunks.length > 0) && !/^diff --git \S/m.test(text);
}
