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
  leftOut,
  noElsewhere,
  type Signature,
  signatureOf,
  sinceOf,
  unifiedOf,
} from './code-diff.ts';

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
  const [entries, earlier] = await Promise.all([now.index(), was?.index()]);
  // Where each path stands in the round before (a path may have two entries).
  const earlierAt = new Map<string, number[]>();
  earlier?.forEach((e, i) => {
    const list = earlierAt.get(e.path);
    if (list) list.push(i);
    else earlierAt.set(e.path, [i]);
  });
  return {
    entries,
    hasEarlier: was !== undefined,
    gone: earlier ? leftOut(earlier, entries) : [],
    earlierOf: (entry) => {
      const at = earlierAt.get(entry.path) ?? earlierAt.get(entry.oldPath ?? '');
      return at ? earlier?.[at[0] as number] : undefined;
    },
    load: async (at) => {
      const file = await now.file(at);
      if (!was) return { file, earlier: undefined };
      const places = earlierAt.get(file.path) ?? earlierAt.get(file.oldPath ?? '') ?? [];
      const before = byPath(await Promise.all(places.map((i) => was.file(i))));
      return { file, earlier: [...before.values()][0] ?? null };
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
      await now.walk((files) => {
        if (moves) for (const f of files) countLines(elsewhere, f.patch);
        if (!was) return;
        step({
          since: files.map((f) => [
            f.path,
            sinceOf(signatureOf(f), before.get(f.path) ?? before.get(f.oldPath ?? '') ?? null),
          ]),
          done: false,
        });
      }, stopped);
      if (!stopped()) step({ since: [], ...(moves ? { elsewhere } : {}), done: true });
    },
  };
}

// Two texts handed in whole (a source file, not a diff): the same shape, one file.
export function openText(path: string, before: string | undefined, after: string): DiffSource {
  const files = parseDiff(unifiedOf(path, before, after));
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
