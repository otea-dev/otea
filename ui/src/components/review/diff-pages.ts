import { parseDiff } from '../../../../src/core/diff.ts';
import {
  type DiffEntry,
  type DiffFileJson,
  type DiffPage,
  entryOf,
} from '../../../../src/core/diff-index.ts';
import {
  bothOf,
  byPath,
  type CodeFile,
  countLines,
  type Earlier,
  type Elsewhere,
  type Kept,
  leftOut,
  mergedEntry,
  noElsewhere,
  type Signature,
  signatureOf,
  sinceOf,
  unifiedOf,
} from './code-diff.ts';
import type { NumberedLine } from './stale.ts';

// A diff of any size, asked of the server a few files at a time (`?format=json`): the index of its
// files first, then the hunks of the ones the person is near. Only the last pages stay in memory.

export type Loaded = { file: DiffFileJson; earlier: Earlier };

export type ScanStep = {
  // What became of the files of this page since the round before.
  since: [path: string, since: CodeFile['since']][];
  // The lines the whole diff adds and removes, once all of it has been walked.
  elsewhere?: Elsewhere;
  done: boolean;
};

export type DiffSource = {
  entries: DiffEntry[];
  hasEarlier: boolean;
  // Files the round before changed that this one does not.
  gone: DiffEntry[];
  // A file as the index of the round before has it.
  earlierOf: (entry: DiffEntry) => DiffEntry | undefined;
  load: (at: number) => Promise<Loaded>;
  scan: (step: (s: ScanStep) => void, stopped: () => boolean) => Promise<void>;
  // Of a file handed in whole: every line of each side, for a note to be looked for in.
  whole?: (side: 'old' | 'new') => NumberedLine[];
};

const INDEX = 5000;
const PAGE = 10;
const SCAN_PAGE = 20;
const KEPT = 6;
// Past this many changed lines, a block that moved to another file is not looked for.
const MOVES_LIMIT = 200_000;

type Get = (url: string) => Promise<Response>;

function side(url: string, get: Get) {
  const ask = async (from: number, limit: number, hunks: boolean): Promise<DiffPage> => {
    const query = `format=json&from=${from}&limit=${limit}${hunks ? '' : '&hunks=0'}`;
    const res = await get(`${url}${url.includes('?') ? '&' : '?'}${query}`);
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as DiffPage;
  };
  const index = async (): Promise<DiffEntry[]> => {
    const entries: DiffEntry[] = [];
    for (;;) {
      const page = await ask(entries.length, INDEX, false);
      for (const f of page.files) entries.push(f);
      if (entries.length >= page.total || page.files.length === 0) return entries;
    }
  };
  const kept = new Map<number, Promise<DiffPage>>();
  const file = async (at: number): Promise<DiffFileJson> => {
    const from = at - (at % PAGE);
    let page = kept.get(from);
    if (page) kept.delete(from);
    else {
      page = ask(from, PAGE, true);
      page.catch(() => kept.delete(from));
    }
    kept.set(from, page);
    for (const oldest of kept.keys()) {
      if (kept.size <= KEPT) break;
      kept.delete(oldest);
    }
    const found = (await page).files[at - from];
    if (!found || !('patch' in found)) throw new Error('no such file');
    return found;
  };
  // Every file with its hunks, a page at a time, none of them kept.
  const walk = async (
    each: (files: DiffFileJson[]) => void,
    stopped: () => boolean,
  ): Promise<void> => {
    for (let from = 0; !stopped(); ) {
      const page = await ask(from, SCAN_PAGE, true);
      each(page.files as DiffFileJson[]);
      from += page.files.length;
      if (from >= page.total || page.files.length === 0) return;
      // A turn for what the person is doing.
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  return { index, file, walk };
}

export async function openPaged(
  url: string,
  earlierUrl: string | undefined,
  get: Get = (u) => fetch(u),
): Promise<DiffSource> {
  const now = side(url, get);
  const was = earlierUrl === undefined ? undefined : side(earlierUrl, get);
  const [index, earlierIndex] = await Promise.all([now.index(), was?.index()]);
  // One file for each path: git writes two entries for some (a file that became a link), and they
  // are one thing to read. Where each one's entries are in its index.
  const grouped = (list: readonly DiffEntry[]) => {
    const places = new Map<string, number[]>();
    list.forEach((e, i) => {
      const at = places.get(e.path);
      if (at) at.push(i);
      else places.set(e.path, [i]);
    });
    return places;
  };
  const nowAt = grouped(index);
  const earlierAt = grouped(earlierIndex ?? []);
  const one = (list: readonly DiffEntry[], places: number[]) =>
    places.map((i) => list[i] as DiffEntry).reduce(mergedEntry);
  const entries = [...nowAt.values()].map((places) => one(index, places));
  const earlier = earlierIndex
    ? [...earlierAt.values()].map((places) => one(earlierIndex, places))
    : undefined;
  const merged = async (from: ReturnType<typeof side>, places: number[]) => {
    const files = await Promise.all(places.map((i) => from.file(i)));
    return [...byPath(files).values()][0];
  };
  const placesBefore = (file: { path: string; oldPath?: string }) =>
    earlierAt.get(file.path) ?? earlierAt.get(file.oldPath ?? '');
  return {
    entries,
    hasEarlier: was !== undefined,
    gone: earlier ? leftOut(earlier, entries) : [],
    earlierOf: (entry) => {
      const places = placesBefore(entry);
      return places && earlierIndex ? one(earlierIndex, places) : undefined;
    },
    load: async (at) => {
      const path = (entries[at] as DiffEntry).path;
      const file = (await merged(now, nowAt.get(path) as number[])) as DiffFileJson;
      if (!was) return { file, earlier: undefined };
      const places = placesBefore(file);
      return { file, earlier: (places && (await merged(was, places))) ?? null };
    },
    scan: async (step, stopped) => {
      const lines = entries.reduce((sum, e) => sum + e.additions + e.deletions, 0);
      const moves = entries.length > 1 && lines <= MOVES_LIMIT;
      const elsewhere = noElsewhere();
      if (!was && !moves) return step({ since: [], done: true });
      const before = new Map<string, Signature>();
      await was?.walk((files) => {
        for (const f of files) {
          const had = before.get(f.path);
          const one = signatureOf(f);
          before.set(f.path, had ? bothOf(had, one) : one);
        }
      }, stopped);
      // A path of two entries is judged by both, which may come in different pages.
      const seen = new Map<string, Signature>();
      await now.walk((files) => {
        if (moves) for (const f of files) countLines(elsewhere, f.patch);
        if (!was) return;
        step({
          since: files.map((f) => {
            const had = seen.get(f.path);
            const signature = had ? bothOf(had, signatureOf(f)) : signatureOf(f);
            seen.set(f.path, signature);
            const earlierOne = before.get(f.path) ?? before.get(f.oldPath ?? '') ?? null;
            return [f.path, sinceOf(signature, earlierOne)];
          }),
          done: false,
        });
      }, stopped);
      if (!stopped()) step({ since: [], ...(moves ? { elsewhere } : {}), done: true });
    },
  };
}

// Two texts handed in whole (a source file, not a diff): the same shape, one file.
export function openText(
  path: string,
  before: string | undefined,
  after: string,
  noted: readonly Kept[] = [],
): DiffSource {
  const files = parseDiff(unifiedOf(path, before, after, noted));
  const list: DiffFileJson[] = files.map((f) => ({ ...entryOf(f), patch: f.hunks }));
  return {
    entries: list,
    hasEarlier: false,
    gone: [],
    earlierOf: () => undefined,
    load: async (at) => ({ file: list[at] as DiffFileJson, earlier: undefined }),
    scan: async (step) => step({ since: [], done: true }),
  };
}
