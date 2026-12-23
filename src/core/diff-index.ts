import { type DiffFile, type DiffHunk, parseDiff } from './diff.ts';
import type { Attributes } from './gitattributes.ts';

// A diff as the review reads it: one entry for each file (what happened to it, how much, and whether
// nobody writes it by hand), the hunks of each, paged by file. `generated` is decided by the
// repository's own .gitattributes (`linguist-generated`, set or unset) first and, where it says
// nothing, by the name of the file.

export type GeneratedWhy = 'attributes' | 'lockfile' | 'minified' | 'build' | 'generated-name';

export type DiffStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'binary';

export type DiffEntry = {
  path: string;
  oldPath?: string;
  status: DiffStatus;
  additions: number;
  deletions: number;
  hunks: number;
  // The characters of its lines in the patch, both sides: a review draws no file past a size.
  size: number;
  generated: boolean;
  why?: GeneratedWhy;
  // It has no lines to show: git says only that its bytes differ.
  binary?: true;
  // git's blob ids of each side (`index old..new`, all zeros where there is no file) and its modes,
  // when the diff says them.
  oldBlob?: string;
  newBlob?: string;
  oldMode?: string;
  newMode?: string;
};

export type DiffFileJson = DiffEntry & { patch: DiffHunk[] };

const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'cargo.lock',
  'go.sum',
  'poetry.lock',
  'uv.lock',
  'pipfile.lock',
  'composer.lock',
  'gemfile.lock',
  'packages.lock.json',
  'flake.lock',
  'pubspec.lock',
]);

const BUILD_FOLDERS = [
  'dist',
  'build',
  'out',
  'node_modules',
  'vendor',
  '.next',
  '.nuxt',
  'coverage',
];

// Why a name says nobody wrote the file by hand, or undefined.
export function generatedByName(path: string): GeneratedWhy | undefined {
  const parts = path.split('/');
  const name = (parts.at(-1) ?? '').toLowerCase();
  if (LOCKFILES.has(name)) return 'lockfile';
  if (/\.min\.(js|css|mjs)$/.test(name) || /\.(js|css)\.map$/.test(name)) return 'minified';
  if (parts.slice(0, -1).some((folder) => BUILD_FOLDERS.includes(folder))) return 'build';
  if (
    /\.(generated|g)\.[a-z]+$/.test(name) ||
    /\.pb\.(go|cc|h)$/.test(name) ||
    /_pb2?(_grpc)?\.(py|pyi|js|ts)$/.test(name) ||
    parts.slice(0, -1).includes('__generated__')
  ) {
    return 'generated-name';
  }
  return undefined;
}

function statusOf(file: DiffFile): { status: DiffStatus; oldPath?: string } {
  const meta = file.meta.join('\n');
  const renamed = /^rename from (.+)$/m.exec(meta)?.[1];
  if (renamed !== undefined) return { status: 'renamed', oldPath: renamed };
  // A binary file that came or left is said to have, and `binary` says it besides.
  if (/^new file mode/m.test(meta)) return { status: 'added' };
  if (/^deleted file mode/m.test(meta)) return { status: 'deleted' };
  if (isBinary(file)) return { status: 'binary' };
  return { status: 'modified' };
}

const isBinary = (file: DiffFile): boolean =>
  file.hunks.length === 0 &&
  file.meta.some((line) => /^(Binary files .* differ|GIT binary patch)/.test(line));

// git's lines between `diff --git` and the patch. What follows a patch is kept with the file too (a
// mail's signature, the next patch's words), so they are read only up to the first that is none.
const EXTENDED =
  /^(?:old mode|new mode|deleted file mode|new file mode|copy from|copy to|rename from|rename to|similarity index|dissimilarity index|index) /;

type Sides = Pick<DiffEntry, 'oldBlob' | 'newBlob' | 'oldMode' | 'newMode'>;

// A combined diff has an id for each parent, and gives none here.
function sidesOf(file: DiffFile): Sides {
  const out: Sides = {};
  for (const line of file.meta) {
    if (!EXTENDED.test(line)) break;
    const index = /^index ([0-9a-f]+)\.\.([0-9a-f]+)(?: ([0-7]{6}))?\s*$/.exec(line);
    if (index) {
      out.oldBlob = index[1] as string;
      out.newBlob = index[2] as string;
      // The mode after the ids is the one both sides have.
      if (index[3]) {
        if (!/^0+$/.test(out.oldBlob)) out.oldMode ??= index[3];
        if (!/^0+$/.test(out.newBlob)) out.newMode ??= index[3];
      }
      continue;
    }
    const mode = /^(old|new|deleted file|new file) mode ([0-7]{6})\s*$/.exec(line);
    if (!mode) continue;
    if (mode[1] === 'old' || mode[1] === 'deleted file') out.oldMode = mode[2] as string;
    else out.newMode = mode[2] as string;
  }
  return out;
}

export function entryOf(file: DiffFile, attributes?: Attributes): DiffEntry {
  const { status, oldPath } = statusOf(file);
  const said = attributes?.generated(file.path);
  const why: GeneratedWhy | undefined =
    said === true ? 'attributes' : said === false ? undefined : generatedByName(file.path);
  return {
    path: file.path,
    ...(oldPath === undefined ? {} : { oldPath }),
    status,
    additions: file.additions,
    deletions: file.deletions,
    hunks: file.hunks.length,
    size: file.hunks.reduce(
      (sum, hunk) => hunk.lines.reduce((n, line) => n + line.text.length + 1, sum),
      0,
    ),
    generated: why !== undefined,
    ...(why === undefined ? {} : { why }),
    ...(isBinary(file) ? { binary: true as const } : {}),
    ...sidesOf(file),
  };
}

export type DiffPage = {
  // Files in the whole diff, and the lines they add and remove, generated ones included.
  total: number;
  additions: number;
  deletions: number;
  generated: number;
  // The time ran out deciding what is generated: the files after it are said not to be.
  partial?: true;
  from: number;
  limit: number;
  files: (DiffEntry | DiffFileJson)[];
};

type Index = Pick<DiffPage, 'additions' | 'deletions' | 'generated' | 'partial'> & {
  entries: DiffEntry[];
};

// A parsed diff and, from the first page asked of it, what was decided of each of its files: a caller
// that keeps it for the next page keeps it with the same attributes.
export type Parsed = { files: DiffFile[]; index?: Index };

export const parsedDiff = (text: string): Parsed => ({ files: parseDiff(text) });

function indexOf(parsed: Parsed, attributes: Attributes | undefined): Index {
  const entries = parsed.files.map((file) => entryOf(file, attributes));
  return {
    entries,
    additions: entries.reduce((sum, entry) => sum + entry.additions, 0),
    deletions: entries.reduce((sum, entry) => sum + entry.deletions, 0),
    generated: entries.filter((entry) => entry.generated).length,
    ...(attributes?.exhausted() ? { partial: true as const } : {}),
  };
}

// The files from `from`, `limit` of them, each with its hunks unless `hunks` is false (the index of the
// whole diff is one page of entries).
export function pageOfDiff(
  parsed: Parsed,
  attributes: Attributes | undefined,
  { from, limit, hunks }: { from: number; limit: number; hunks: boolean },
): DiffPage {
  parsed.index ??= indexOf(parsed, attributes);
  const { entries, ...totals } = parsed.index;
  const files = parsed.files.slice(from, from + limit).map((file, at) => {
    const entry = entries[from + at] as DiffEntry;
    return hunks ? { ...entry, patch: file.hunks } : entry;
  });
  return { total: entries.length, ...totals, from, limit, files };
}

// The totals of a diff for its facts.
export function diffTotals(
  parsed: Parsed,
  attributes?: Attributes,
): { files: number; additions: number; deletions: number; generated: number } {
  const page = pageOfDiff(parsed, attributes, { from: 0, limit: 0, hunks: false });
  return {
    files: page.total,
    additions: page.additions,
    deletions: page.deletions,
    generated: page.generated,
  };
}

// The most of a text file the review draws. Past it the page stops for seconds at a time (20 MB of
// Markdown held a desk for two and a half minutes, and four such files closed a phone's tab), so it
// is not asked for: the view says so and offers the whole file. JSON, prose and a diagram are worked
// out whole before anything shows, and bear less than a table or a source file.
const WHOLE = /\.(json|md|markdown|mmd|mermaid)$/i;
export const drawLimit = (filename: string): number =>
  WHOLE.test(filename) ? 512 * 1024 : 2 * 1024 * 1024;
