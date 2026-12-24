import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import type { EvidenceKind } from '../core/evidence.ts';
import {
  DIAGRAM_LIMIT,
  DIFF_LIMIT,
  type FactsKind,
  type FactsView,
  type FileFacts,
  factsKindOf,
  factsOfBytes,
  MAX_PIXELS,
  type ToolName,
} from '../core/facts.ts';
import { TEXT_LIMIT } from '../core/facts-data.ts';
import { pictureFacts } from '../core/facts-media.ts';
import {
  type Attributes,
  type AttributesFile,
  attributesOf,
  foldersOf,
} from '../core/gitattributes.ts';
import { deleteCleared } from '../store/disk.ts';
import {
  countPending,
  entriesOfFile,
  type FactsRow,
  failExhausted,
  filesWithoutFacts,
  finishFacts,
  insertPending,
  nextPending,
  releaseFacts,
  requeueFacts,
  rowsWithMissingTools,
  selectFacts,
  setQuickFacts,
  takeFacts,
} from '../store/facts.ts';
import { evidenceFile, isChanged } from './evidence.ts';
import { findTools, runTool, stopTools, type Tools } from './facts-tools.ts';
import { oteaHome } from './home.ts';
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

// What Otea knows of a file once it is attached, by its bytes and the kind they are read as. At the attach,
// inside its transaction, only a pending row is written: nothing of the file is read there. Right after the
// transaction a picture's header says its size at once (`quickFacts`: a bounded read of its first megabyte).
// Everything else (the shape of a table, a diff's files, a PDF's pages, the previews, the frames, a recording
// ffprobe has to read) is made by the desk's server in the background (`sweepFacts`), one file at a time and
// gently, with the walk of a text in slices that give the event loop back and a budget of bytes and time.
// The hand-in says each file's facts with their state: pending, ready, or failed with why; a tool that was
// not there is said, and the page falls back.

const STALE_MS = 10 * 60_000;

const ISO = (ms: number) => new Date(ms).toISOString();

// At the attach, inside its transaction: a row that says the file waits. Never reads the file, never throws.
export function noteFacts(
  project: Project,
  entry: { sha256: string; kind: EvidenceKind; filename: string },
  at: string,
): void {
  try {
    insertPending(project.db, {
      sha256: entry.sha256,
      kind: factsKindOf(entry.kind, entry.filename),
      at,
    });
  } catch {
    // the row is made again when the desk's server starts
  }
}

// How much of a picture is read to find its size at once: its header, never the whole file.
const HEAD_BYTES = 1024 * 1024;

// Right after the attach's transaction: the size and density of a picture, from the first megabyte of its
// stored file. It writes only into a row that still waits and has nothing; the rest is the background's.
export function quickFacts(
  project: Project,
  entries: readonly { sha256: string; kind: EvidenceKind; filename: string }[],
  at: string = systemClock(),
): void {
  for (const entry of entries) {
    try {
      const kind = factsKindOf(entry.kind, entry.filename);
      if (kind !== 'image' && kind !== 'gif') continue;
      const descriptor = openSync(evidenceFile(project.dataDir, entry.sha256), 'r');
      try {
        const head = Buffer.alloc(HEAD_BYTES);
        const read = readSync(descriptor, head, 0, HEAD_BYTES, 0);
        const picture = pictureFacts(head.subarray(0, read));
        if (picture) setQuickFacts(project.db, { sha256: entry.sha256, kind, facts: picture, at });
      } finally {
        closeSync(descriptor);
      }
    } catch {
      // the background reads it in full
    }
  }
}

const VIEW_STATE = {
  pending: 'pending',
  working: 'pending',
  ready: 'ready',
  failed: 'failed',
} as const;

// The facts of a file as the hand-in says them. A file with no row yet is pending.
export function factsOf(project: Pick<Project, 'db'>, sha256: string, kind: FactsKind): FactsView {
  const row = sha256 === '' ? undefined : selectFacts(project.db, sha256, kind);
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

// The project whose file is being made, and the ones that were stopped (the server closed them).
let current: Project | undefined;
const stopped = new WeakSet<Project>();

// The desk's server stops serving a project: the tool running for it is killed, and what it was making
// goes back to waiting.
export function stopFacts(project: Project): void {
  stopped.add(project);
  if (current === project) stopTools();
}

// The .gitattributes a diff is decided by come from one place: the commit it was computed for (a branch's
// diff Otea kept names it), else the one the project's checkout has now, read as git has it committed and
// never the working folder, where an agent's file could change what is shown as generated.
const REV = /^[0-9a-f]{7,40}$/;
const ATTRIBUTES_LIMIT = 256 * 1024;

// A path a diff names, as git's own forward slashes, or undefined when it climbs out or is no relative path.
export function safeDiffPath(path: string): string | undefined {
  const clean = path.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
  if (clean === '' || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) return undefined;
  if (clean.split('/').some((part) => part === '..' || part === '')) return undefined;
  return clean;
}

async function attributesOfCommit(
  project: Project,
  tools: Tools,
  filename: string,
  paths: readonly string[],
): Promise<{ files: AttributesFile[]; source: string }> {
  if (!tools.git) return { files: [], source: 'none' };
  const named = /^otea-branch-([0-9a-f]{7,40})\.diff$/.exec(filename)?.[1];
  const rev = named !== undefined && REV.test(named) ? named : 'HEAD';
  const folders = foldersOf(paths.flatMap((path) => safeDiffPath(path) ?? [])).slice(0, 60);
  // No repository, or no such commit: git's exit code says it, never the words it prints, which vary.
  const commit = await runTool(
    tools.git,
    ['-C', project.root, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`],
    10_000,
  );
  if (!commit.ok) return { files: [], source: 'none' };
  const files: AttributesFile[] = [];
  let size = 0;
  for (const dir of folders) {
    const at = dir === '' ? '.gitattributes' : `${dir}/.gitattributes`;
    const ran = await runTool(tools.git, ['-C', project.root, 'show', `${rev}:${at}`], 10_000);
    if (!ran.ok) {
      continue;
    }
    size += ran.stdout.length;
    if (ran.stdout.length > 1024 * 1024 || size > ATTRIBUTES_LIMIT) continue;
    files.push({ dir, text: ran.stdout.toString('utf8') });
  }
  return { files, source: `${rev === 'HEAD' ? 'HEAD' : rev.slice(0, 7)}` };
}

type Outcome = {
  state: 'ready' | 'failed';
  facts: FileFacts;
  why?: string;
  attributes?: string;
};

// How far the facts of a kind read its bytes; the kinds not named are read whole, and `other` not at
// all. One byte over is read, for them to say that what they read was cut.
const READ_TO: Partial<Record<FactsKind, number>> = {
  csv: TEXT_LIMIT,
  json: TEXT_LIMIT,
  diff: DIFF_LIMIT,
  diagram: DIAGRAM_LIMIT,
  other: 0,
};

function bytesFor(kind: FactsKind, file: string): Buffer {
  const limit = READ_TO[kind];
  if (limit === undefined) return readFileSync(file);
  const part = Buffer.alloc(limit === 0 ? 0 : Math.min(statSync(file).size, limit + 1));
  const descriptor = openSync(file, 'r');
  try {
    let at = 0;
    for (let read = -1; read !== 0 && at < part.length; at += read) {
      read = readSync(descriptor, part, at, part.length - at, at);
    }
    return part.subarray(0, at);
  } finally {
    closeSync(descriptor);
  }
}

// One file's heavy part: read its bytes, make what the tools give, and say how it came out.
async function make(project: Project, row: FactsRow, tools: Tools): Promise<Outcome> {
  const file = evidenceFile(project.dataDir, row.sha256);
  // The name the file was attached under: any entry that reads as this kind.
  const entry = entriesOfFile(project.db, row.sha256).find(
    (each) => factsKindOf(each.kind as EvidenceKind, each.filename) === row.kind,
  );
  if (!entry || !existsSync(file)) {
    return { state: 'failed', facts: row.facts, why: 'the stored file is gone' };
  }
  // Nothing is made from bytes nobody handed in: they would outlive the file being put right.
  if (isChanged(project.dataDir, row)) {
    return { state: 'failed', facts: row.facts, why: 'the stored file was changed afterwards' };
  }
  const kind = row.kind;
  const bytes = bytesFor(kind, file);
  let attributes: string | undefined;
  const read = await factsOfBytes(kind, bytes, async (paths) => {
    const found = await attributesOfCommit(project, tools, entry.filename, paths);
    attributes = JSON.stringify(found.files);
    return { attributes: attributesOf(found.files), source: found.source };
  });
  let facts: FileFacts = { ...read.facts };
  const missing = new Set<ToolName>();
  let why = read.why;
  const dir = previewDir(project.dataDir, row.sha256, kind);
  let made: Made = { missing: [] };
  if (kind === 'video' && facts.duration === undefined) {
    const probed = await probeVideo(tools, file, bytes);
    if (probed) {
      facts = { ...facts, ...probed };
      why = undefined;
    } else if (!tools.ffprobe) {
      missing.add('ffprobe');
      why = why ?? 'its length and size are not in a form Otea reads, and ffprobe is not installed';
    } else {
      why = why ?? 'ffprobe could not read its length and size';
    }
  }
  rmSync(dir, { recursive: true, force: true });
  const pixels = (facts.width ?? 0) * (facts.height ?? 0);
  if (pixels > MAX_PIXELS) {
    // No tool is handed a picture this large: it would take the computer's memory.
    facts.skipped = `its ${Math.round(pixels / 1_000_000)} megapixels are over the ${MAX_PIXELS / 1_000_000} Otea hands to a tool, so it has no preview`;
  } else if (why === undefined || kind === 'video') {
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
  return {
    state: failed === undefined ? 'ready' : 'failed',
    facts,
    ...(failed === undefined ? {} : { why: failed }),
    ...(attributes === undefined ? {} : { attributes }),
  };
}

// The .gitattributes a diff's facts were decided by, kept with them: the page reads the same source. None
// until the facts are made.
export function storedAttributes(
  project: Pick<Project, 'db'>,
  sha256: string,
): Attributes | undefined {
  const raw = selectFacts(project.db, sha256, 'diff')?.attributes;
  if (!raw) return undefined;
  try {
    return attributesOf(JSON.parse(raw) as AttributesFile[]);
  } catch {
    return undefined;
  }
}

// The tools a project's sweep may use: never from a folder of the project or the Otea home.
function toolsOf(project: Project): Tools {
  let home: string | undefined;
  try {
    home = oteaHome();
  } catch {
    home = undefined;
  }
  return findTools(process.env, [project.root, project.dataDir, ...(home ? [home] : [])]);
}

// Makes what is pending, one file at a time. Returns how many it made. Never throws: a file that goes
// wrong is a row that says why, and one that took the process down is left failed after a few tries.
export async function sweepFacts(project: Project, options: SweepOptions = {}): Promise<number> {
  const run = busy.then(async () => {
    const tools = options.tools ?? toolsOf(project);
    const now = options.now ?? systemClock;
    let done = 0;
    stopped.delete(project);
    while (options.limit === undefined || done < options.limit) {
      if (stopped.has(project)) break;
      const stale = ISO(Date.parse(now()) - STALE_MS);
      failExhausted(project.db, stale, now());
      const row = nextPending(project.db, stale);
      if (!row) break;
      if (!takeFacts(project.db, row, worker, now(), stale)) continue;
      current = project;
      let outcome: Outcome;
      try {
        outcome = await make(project, row, tools);
      } catch (error) {
        outcome = {
          state: 'failed',
          facts: row.facts,
          why: error instanceof Error ? error.message : String(error),
        };
      } finally {
        current = undefined;
      }
      // Stopped while it was made: what a killed tool left is no answer, so the file waits again.
      if (stopped.has(project)) {
        releaseFacts(project.db, { sha256: row.sha256, kind: row.kind, worker });
        break;
      }
      finishFacts(project.db, {
        sha256: row.sha256,
        kind: row.kind,
        worker,
        at: now(),
        ...outcome,
      });
      // Cancelled while it was made (the file went to the trash, app/disk.ts): nothing of it stays.
      // Made after they had been cleared to save space: no longer counted as freed.
      if (!selectFacts(project.db, row.sha256, row.kind)) {
        rmSync(previewDir(project.dataDir, row.sha256, row.kind), { recursive: true, force: true });
      } else if (outcome.facts.previews) deleteCleared(project.db, row.sha256);
      done += 1;
    }
    return done;
  });
  busy = run.catch(() => 0);
  return run.catch(() => 0);
}

// Files stored before facts were made get their rows, and those made without a tool that is there now are
// made again. Done once when a project is served.
export function adoptFacts(
  project: Project,
  tools: Tools = toolsOf(project),
  now = systemClock,
): void {
  for (const file of filesWithoutFacts(project.db)) {
    insertPending(project.db, {
      sha256: file.sha256,
      kind: factsKindOf(file.kind as EvidenceKind, file.filename),
      at: now(),
    });
  }
  for (const row of rowsWithMissingTools(project.db)) {
    const wanted = (row.facts.missing ?? []).some((name) =>
      // A PDF waits for either renderer.
      name === 'pdftoppm'
        ? tools.pdftoppm !== undefined || tools.mutool !== undefined
        : tools[name] !== undefined,
    );
    if (wanted) requeueFacts(project.db, row, now());
  }
}

export function factsWaiting(project: Pick<Project, 'db'>): boolean {
  return countPending(project.db) > 0;
}

// The previews of a file of a closed item are cleared to save space (app/disk.ts): when somebody
// opens the file and the original is still there, they are made again.
export function remakePreviews(
  project: Pick<Project, 'db' | 'dataDir'>,
  entry: { sha256: string; kind: string; filename: string },
  now = systemClock,
): void {
  const kind = factsKindOf(entry.kind as EvidenceKind, entry.filename);
  const row = selectFacts(project.db, entry.sha256, kind);
  if (!row?.facts.previews || existsSync(previewDir(project.dataDir, entry.sha256, kind))) return;
  if (!existsSync(evidenceFile(project.dataDir, entry.sha256))) return;
  requeueFacts(project.db, { sha256: entry.sha256, kind }, now());
}

// The preview file for a request, or undefined when none was made: a width of the picture (the smallest
// made that is at least as wide as asked, else the widest), a frame of a GIF, a page of a PDF.
export function previewFor(
  project: Pick<Project, 'db' | 'dataDir'>,
  sha256: string,
  kind: FactsKind,
  ask: { width?: number; frame?: number; page?: number },
): { path: string; type: 'webp' | 'png' } | undefined {
  const { previews } = selectFacts(project.db, sha256, kind)?.facts ?? {};
  if (!previews) return undefined;
  const dir = previewDir(project.dataDir, sha256, kind);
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

// The files a sweep left for a file, for a test that wants to see them.
export function previewFiles(dataDir: string, sha256: string, kind: FactsKind): string[] {
  try {
    return readdirSync(previewDir(dataDir, sha256, kind)).sort();
  } catch {
    return [];
  }
}
