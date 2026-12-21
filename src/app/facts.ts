import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { decodeText, parseDiff } from '../core/diff.ts';
import type { EvidenceKind } from '../core/evidence.ts';
import {
  type FactsKind,
  type FactsView,
  type FileFacts,
  factsKindOf,
  factsOfBytes,
  PREVIEW_WIDTHS,
  QUICK_BYTES,
  type ToolName,
} from '../core/facts.ts';
import { type Attributes, attributesOf, foldersOf } from '../core/gitattributes.ts';
import {
  adoptFiles,
  countPending,
  entryOfFile,
  type FactsRow,
  finishFacts,
  insertFacts,
  nextPending,
  requeueFacts,
  rowsWithMissingTools,
  selectFacts,
  takeFacts,
} from '../store/facts.ts';
import { evidenceFile } from './evidence.ts';
import { findTools, type Tools } from './facts-tools.ts';
import { systemClock } from './items.ts';
import {
  type Made,
  previewDir,
  previewGif,
  previewPdf,
  previewPicture,
  previewVideo,
  probeVideo,
} from './previews.ts';
import type { Project } from './project.ts';

// What Otea knows of a file once it is attached, by its bytes. At the attach, inside its transaction,
// what the bytes say at once is written (a picture's size, a recording's length, a diff's files): quick
// and bounded, and never a reason to refuse the attach. What takes a tool and time (the previews, the
// frames, the pages, a recording ffprobe has to read) is a pending row that the desk's server makes in the
// background (`sweepFacts`), one file at a time and gently. The hand-in says each file's facts with their
// state: pending, ready, or failed with why; a tool that was not there is said, and the page falls back.

const STALE_MS = 10 * 60_000;

const ISO = (ms: number) => new Date(ms).toISOString();

// The repository's own .gitattributes for the folders of these paths, read from the project's checkout.
// A path that climbs out of it, or is absolute, reads nothing.
export function attributesFor(root: string, paths: readonly string[]): Attributes {
  const safe = paths.filter(
    (path) =>
      path !== '' &&
      !path.startsWith('/') &&
      !/(^|\/)\.\.(\/|$)/.test(path) &&
      !/^[a-zA-Z]:/.test(path),
  );
  const files = foldersOf(safe)
    .slice(0, 200)
    .flatMap((dir) => {
      try {
        const file = join(root, ...dir.split('/').filter(Boolean), '.gitattributes');
        if (!statSync(file).isFile() || statSync(file).size > 1024 * 1024) return [];
        return [{ dir, text: readFileSync(file, 'utf8') }];
      } catch {
        return [];
      }
    });
  return attributesOf(files);
}

export function diffAttributes(root: string, text: string): Attributes {
  return attributesFor(
    root,
    parseDiff(text).map((file) => file.path),
  );
}

// Whether a kind has something a tool or time has to make.
function heavy(kind: FactsKind, facts: FileFacts, tooBig: boolean): boolean {
  if (tooBig) return true;
  if (kind === 'gif' || kind === 'video' || kind === 'pdf') return true;
  return kind === 'image' && (facts.width ?? 0) > PREVIEW_WIDTHS[0];
}

// At the attach, inside its transaction: what the bytes say now, and whether there is more to make. A file
// whose bytes were already read keeps its row. Never throws: a file that cannot be read is a row that says so.
export function noteFacts(
  project: Project,
  entry: { sha256: string; kind: EvidenceKind; filename: string },
  bytes: Buffer,
  at: string,
): void {
  try {
    const kind = factsKindOf(entry.kind, entry.filename);
    const tooBig =
      bytes.length > QUICK_BYTES && kind !== 'image' && kind !== 'video' && kind !== 'other';
    if (tooBig) {
      insertFacts(project.db, { sha256: entry.sha256, state: 'pending', facts: {}, at });
      return;
    }
    const text = kind === 'diff' ? decodeText(bytes) : undefined;
    const attributes = text === undefined ? undefined : diffAttributes(project.root, text);
    const read = factsOfBytes(kind, bytes, attributes);
    // A picture that is none, or a recording the bytes cannot read and no tool could, is said at once; a
    // WebM and the like wait for ffprobe.
    const needsProbe = kind === 'video' && read.facts.duration === undefined;
    if (read.why !== undefined && !needsProbe) {
      insertFacts(project.db, {
        sha256: entry.sha256,
        state: 'failed',
        facts: read.facts,
        why: read.why,
        at,
      });
      return;
    }
    insertFacts(project.db, {
      sha256: entry.sha256,
      state: heavy(kind, read.facts, false) || needsProbe ? 'pending' : 'ready',
      facts: read.facts,
      at,
    });
  } catch (error) {
    insertFacts(project.db, {
      sha256: entry.sha256,
      state: 'failed',
      facts: {},
      why: `its facts could not be read: ${error instanceof Error ? error.message : String(error)}`,
      at,
    });
  }
}

const VIEW_STATE = {
  pending: 'pending',
  working: 'pending',
  ready: 'ready',
  failed: 'failed',
} as const;

// The facts of a file as the hand-in says them. A file with no row yet is pending.
export function factsOf(project: Pick<Project, 'db'>, sha256: string): FactsView {
  const row = sha256 === '' ? undefined : selectFacts(project.db, sha256);
  if (!row) return { state: 'pending' };
  return {
    state: VIEW_STATE[row.state],
    ...(row.why === null ? {} : { why: row.why }),
    ...row.facts,
  };
}

export type SweepOptions = { tools?: Tools; now?: () => string; limit?: number };

const worker = `${process.pid}:${randomUUID().slice(0, 8)}`;

// Reading and making files one at a time over the whole machine: the person's computer stays theirs.
let busy: Promise<unknown> = Promise.resolve();

// One file's heavy part: read its bytes in full, make what the tools give, and say how it came out.
async function make(
  project: Project,
  row: FactsRow,
  tools: Tools,
): Promise<{ state: 'ready' | 'failed'; facts: FileFacts; why?: string }> {
  const entry = entryOfFile(project.db, row.sha256);
  const file = evidenceFile(project.dataDir, row.sha256);
  if (!entry || !existsSync(file)) {
    return { state: 'failed', facts: row.facts, why: 'the stored file is gone' };
  }
  const bytes = readFileSync(file);
  const kind = factsKindOf(entry.kind as EvidenceKind, entry.filename);
  const text = kind === 'diff' ? decodeText(bytes) : undefined;
  const attributes = text === undefined ? undefined : diffAttributes(project.root, text);
  const read = factsOfBytes(kind, bytes, attributes);
  let facts: FileFacts = { ...read.facts };
  const missing = new Set<ToolName>();
  let why = read.why;
  const dir = previewDir(project.dataDir, row.sha256);
  let made: Made = { missing: [] };
  if (kind === 'video' && facts.duration === undefined) {
    const probed = await probeVideo(tools, file);
    if (probed) {
      facts = { ...facts, ...probed };
      why = undefined;
    } else if (!tools.ffprobe) {
      missing.add('ffprobe');
      why = why ?? 'its length and size are not in a form Otea reads, and ffprobe is not installed';
    }
  }
  if (why === undefined || kind === 'video') {
    rmSync(dir, { recursive: true, force: true });
    if (kind === 'image') made = await previewPicture(tools, dir, file, bytes, facts);
    else if (kind === 'gif') made = await previewGif(tools, dir, file, bytes, facts);
    else if (kind === 'video') made = await previewVideo(tools, dir, file, bytes, facts);
    else if (kind === 'pdf') made = await previewPdf(tools, dir, file, facts);
  }
  for (const tool of made.missing) missing.add(tool);
  facts = { ...facts, ...made.facts };
  if (made.previews) facts.previews = made.previews;
  if (missing.size > 0) facts.missing = [...missing];
  const failed = why ?? made.why;
  return failed === undefined ? { state: 'ready', facts } : { state: 'failed', facts, why: failed };
}

// Makes what is pending, one file at a time. Returns how many it made. Never throws: a file that goes
// wrong is a row that says why.
export async function sweepFacts(project: Project, options: SweepOptions = {}): Promise<number> {
  const run = busy.then(async () => {
    const tools = options.tools ?? findTools();
    const now = options.now ?? systemClock;
    let done = 0;
    while (options.limit === undefined || done < options.limit) {
      const row = nextPending(project.db, ISO(Date.parse(now()) - STALE_MS));
      if (!row) break;
      if (!takeFacts(project.db, row.sha256, worker, now(), ISO(Date.parse(now()) - STALE_MS)))
        continue;
      let outcome: Awaited<ReturnType<typeof make>>;
      try {
        outcome = await make(project, row, tools);
      } catch (error) {
        outcome = {
          state: 'failed',
          facts: row.facts,
          why: error instanceof Error ? error.message : String(error),
        };
      }
      finishFacts(project.db, { sha256: row.sha256, worker, at: now(), ...outcome });
      done += 1;
    }
    return done;
  });
  busy = run.catch(() => 0);
  return run.catch(() => 0);
}

// Files stored before facts were made get their rows, and those made without a tool that is there now are
// made again. Done once when a project is served.
export function adoptFacts(project: Project, tools: Tools = findTools(), now = systemClock): void {
  adoptFiles(project.db);
  for (const row of rowsWithMissingTools(project.db)) {
    const now_ = (row.facts.missing ?? []).some((name) => tools[name] !== undefined);
    if (now_) requeueFacts(project.db, row.sha256, now());
  }
}

export function factsWaiting(project: Pick<Project, 'db'>): boolean {
  return countPending(project.db) > 0;
}

// The preview file for a request, or undefined when none was made: a width of the picture (the smallest
// made that is at least as wide as asked, else the widest), a frame of a GIF, a page of a PDF.
export function previewFor(
  project: Pick<Project, 'db' | 'dataDir'>,
  sha256: string,
  ask: { width?: number; frame?: number; page?: number },
): { path: string; type: 'webp' | 'png' } | undefined {
  const { previews } = selectFacts(project.db, sha256)?.facts ?? {};
  if (!previews) return undefined;
  const dir = previewDir(project.dataDir, sha256);
  const exists = (path: string) => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  };
  const pick = (widths: readonly number[], wanted = 0) => {
    const sorted = [...widths].sort((a, b) => a - b);
    return sorted.find((each) => each >= wanted) ?? sorted.at(-1);
  };
  const types: ('webp' | 'png')[] = previews.type === 'png' ? ['png', 'webp'] : ['webp', 'png'];
  if (ask.frame !== undefined) {
    if (!previews.frames || ask.frame < 1 || ask.frame > previews.frames.made) return undefined;
    const path = join(dir, `frame-${String(ask.frame).padStart(4, '0')}.webp`);
    return exists(path) ? { path, type: 'webp' } : undefined;
  }
  if (ask.page !== undefined) {
    if (!previews.pages || ask.page < 1 || ask.page > previews.pages.made) return undefined;
    const width = pick(previews.pages.widths, ask.width);
    if (width === undefined) return undefined;
    for (const type of types) {
      const path = join(dir, `page-${ask.page}-w${width}.${type}`);
      if (exists(path)) return { path, type };
    }
    return undefined;
  }
  const width = pick(previews.widths, ask.width);
  if (width === undefined) return undefined;
  const path = join(dir, `w${width}.webp`);
  return exists(path) ? { path, type: 'webp' } : undefined;
}

// The previews folders that exist, for a test that wants to see what a sweep left.
export function previewFiles(dataDir: string, sha256: string): string[] {
  try {
    return readdirSync(previewDir(dataDir, sha256)).sort();
  } catch {
    return [];
  }
}
