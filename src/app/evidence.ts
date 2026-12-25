import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Channel, Performer } from '../core/authority.ts';
import { gateAt, isClosed, positionOf } from '../core/board/engine.ts';
import { guardedBranch, stepById } from '../core/board/model.ts';
import {
  findTest,
  logLine,
  POINT_PROVED,
  POINT_UNPROVED,
  proofsFrom,
} from '../core/board/proofs.ts';
import { DIAGRAM_FORMAT, isDiagramJson, LOOK_NAMES, readDiagramJson } from '../core/diagram.ts';
import { decodeText, hasByteOrderMark, unreadableDiff } from '../core/diff.ts';
import { moreDays } from '../core/disk.ts';
import { OteaError } from '../core/errors.ts';
import {
  type EvidenceRole,
  evidenceTypeOf,
  MAX_EVIDENCE_BYTES,
  MAX_EVIDENCE_MB,
  safeFileName,
} from '../core/evidence.ts';
import { type Actor, isOteaActor, OTEA_ACTOR } from '../core/item.ts';
import { type PictureMarks, sourceWords } from '../core/marks.ts';
import type { Layout } from '../core/modules.ts';
import {
  diffPartFor,
  diffPartText,
  evidenceModules,
  fittingModules,
  holderOf,
  type Placement,
  placeEvidence,
} from '../core/placement.ts';
import { type Turn, turnOf } from '../core/workflow.ts';
import { findBoardOfCollection } from '../store/boards.ts';
import { transaction } from '../store/database.ts';
import { isCleared, remakeFacts, uncountCleared, unfree } from '../store/disk.ts';
import {
  appendEvent,
  archivedBoardOf,
  type EvidenceRecord,
  findEvidence,
  type ItemRecord,
  insertEvidence,
  selectEvents,
  selectEvidence,
  selectMarksOfBytes,
} from '../store/queries.ts';
import { typeOfItem } from './collections.ts';
import { noteFacts, quickFacts } from './facts.ts';
import { DiskFile, type FileContent, sha256Of, stageCopy, wholeOf } from './file-content.ts';
import { roundsOfItem } from './hand-in-rounds.ts';
import {
  assertNotInPersonsReview,
  requireItem,
  requireWritableItem,
  systemClock,
} from './items.ts';
import { assertMayWriteItem } from './lease-take.ts';
import { boardModule, liveBoardOf } from './next.ts';
import type { Project } from './project.ts';
import { putInPlace, type ReadCopy, readCopy, storedChanged } from './stored-file.ts';

// Files are stored once under evidence/ in the project's data folder, named by their sha256, so
// attaching the same file again, to any item, stores nothing new.
export function evidenceDir(dataDir: string): string {
  return join(dataDir, 'evidence');
}

export function evidenceFile(dataDir: string, sha256: string): string {
  return join(evidenceDir(dataDir), sha256);
}

// A path an agent can open: a copy of the stored file under the name it was attached with, so a
// reader that goes by the extension opens a sketch as an image, in files/<its number>/ beside
// evidence/ (app/stored-file.ts). A file the person attached had only its name and hash, and the
// agent found no sketch (P5-R2-4). Undefined when there is no file handed in to give.
export function evidenceReadPath(
  dataDir: string,
  evidence: Pick<EvidenceRecord, 'id' | 'sha256' | 'filename'>,
  db?: DatabaseSync,
): string | undefined {
  const copy = namedReadCopy(dataDir, String(evidence.id), evidence, db);
  return 'path' in copy ? copy.path : undefined;
}

// The same for any stored file, under files/<folder>/ (the conversation's attachments keep their
// own folders, `m<id>`, apart from the evidence numbers). With `db`, a copy made again after it was
// cleared to save space is no longer counted as freed.
export function namedReadCopy(
  dataDir: string,
  folder: string,
  evidence: Pick<EvidenceRecord, 'sha256' | 'filename'>,
  db?: DatabaseSync,
): ReadCopy {
  const name = safeFileName(basename(evidence.filename.replaceAll('\\', '/')));
  const stored = evidenceFile(dataDir, evidence.sha256);
  const copy = readCopy(stored, evidence.sha256, join(dataDir, 'files'), folder, name);
  if (db && 'made' in copy && copy.made !== undefined && isCleared(db, evidence.sha256)) {
    uncountCleared(db, evidence.sha256, copy.made);
  }
  return copy;
}

// Why there is no path to a file of the conversation or the Bandeja, as their readers say it.
export const COPY_PROBLEM = {
  missing: 'the stored file is missing',
  changed: 'the stored file is not the one sent: it was changed afterwards',
  blocked: 'no copy of it could be made to read',
  full: 'no copy of it could be made to read: the disk is full',
} as const;

// Whether what is stored for an entry is there and is no longer the file handed in.
export function isChanged(dataDir: string, { sha256 }: Pick<EvidenceRecord, 'sha256'>): boolean {
  return storedChanged(evidenceFile(dataDir, sha256), sha256);
}

// Each entry of an item's page that is not the file handed in says so, so it is never drawn.
export function markChanged(dataDir: string, evidence: EvidenceRecord[]): EvidenceRecord[] {
  return evidence.map((entry) =>
    entry.freedAt === undefined && isChanged(dataDir, entry)
      ? { ...entry, changed: true as const }
      : entry,
  );
}

// Why a file is not served as the one that was handed in.
export function refuseChanged(dataDir: string, sha256: string, filename: string): void {
  if (!isChanged(dataDir, { sha256 })) return;
  throw new OteaError(
    'file_changed',
    `${filename} is not the file handed in: what Otea stored was changed afterwards, so it is not shown`,
  );
}

// The same attacher's later files of one name in one place (module and role): the file to read
// instead of an earlier one that changed.
const samePlace = (a: EvidenceRecord, b: EvidenceRecord): boolean =>
  a.filename === b.filename &&
  a.module === b.module &&
  a.role === b.role &&
  a.actor.kind === b.actor.kind &&
  a.actor.name === b.actor.name;

// The changed entries whose attacher attached a whole file in their place since. They stand in the
// record as not handed in, and nothing waits on them.
export function replacedIds(dataDir: string, evidence: readonly EvidenceRecord[]): Set<number> {
  const found = new Set<number>();
  for (const entry of evidence) {
    const later = evidence.filter((each) => each.id > entry.id && samePlace(each, entry));
    if (later.length === 0 || !isChanged(dataDir, entry)) continue;
    if (later.some((each) => !isChanged(dataDir, each))) found.add(entry.id);
  }
  return found;
}

// A proof resting on a file that changed moves to the whole one attached in its place, where the new
// one shows it too (a line of a log, a test that passes); else the point is left without proof, to
// be ticked again.
function moveProofs(
  project: Project,
  added: EvidenceRecord,
  bytes: FileContent,
  channel: Channel,
): void {
  if (added.actor.kind !== 'agent') return;
  const since = addedSinceMoved(project, added.itemId);
  const old = new Set(
    selectEvidence(project.db, added.itemId)
      .filter(
        (entry) =>
          entry.id !== added.id &&
          since.has(entry.id) &&
          samePlace(entry, added) &&
          isChanged(project.dataDir, entry),
      )
      .map(({ id }) => id),
  );
  if (old.size === 0) return;
  let said: string | undefined;
  const text = () => {
    said ??= wholeOf(bytes).toString('utf8');
    return said;
  };
  const at = added.createdAt;
  const event = { itemId: added.itemId, actor: added.actor, at };
  for (const proof of proofsFrom(selectEvents(project.db, added.itemId))) {
    if (!old.has(proof.evidence)) continue;
    const { part, point, kind, line, test } = proof;
    const read = kind === 'log' ? logLine(text(), line ?? 0) : undefined;
    const holds =
      kind === 'file' ||
      (read?.ok === true && read.text === proof.text) ||
      (test !== undefined && findTest(text(), test)?.status === 'passed');
    appendEvent(project.db, {
      ...event,
      type: holds ? POINT_PROVED : POINT_UNPROVED,
      data: {
        part,
        point,
        ...(holds
          ? {
              kind,
              evidence: added.id,
              file: added.filename,
              ...(line === undefined ? {} : { line, text: proof.text }),
              ...(test === undefined ? {} : { test }),
            }
          : { file: proof.file }),
        channel,
      },
    });
  }
}

// A step is not handed in with a file of this round that is no longer the one its agent attached:
// the person could not see it. Attaching the same file again puts it right (storeFile), and so does
// a whole one under the same name, which takes its place.
export function assertStoredWhole(
  ctx: Pick<Project, 'db'> & { dataDir?: string },
  itemId: string,
  actor: Actor,
): void {
  const { dataDir } = ctx;
  if (dataDir === undefined || actor.kind !== 'agent') return;
  const since = addedSinceMoved(ctx, itemId);
  const evidence = selectEvidence(ctx.db, itemId);
  const replaced = replacedIds(dataDir, evidence);
  const changed = evidence.filter(
    (entry) =>
      since.has(entry.id) &&
      !replaced.has(entry.id) &&
      entry.actor.kind === 'agent' &&
      entry.actor.name === actor.name &&
      isChanged(dataDir, entry),
  );
  if (changed.length === 0) return;
  const files = changed.map((entry) => `#${entry.id} ${entry.filename}`).join(', ');
  throw new OteaError(
    'file_changed',
    `Not handed in ${itemId}: ${files} is not the file you attached (what Otea stored was changed afterwards), so the person could not see it. Attach the file again, whole, under the same name (otea attach ${itemId} <file>): the new one takes its place. Never edit a file Otea gave you to read and expect it to change what you handed in.`,
  );
}

// `path` is absolute: the CLI and the MCP tool resolve it against their working directory. `module`
// is the id of the layout module the file goes to, needed only when several accept it.
export type AttachInput = {
  id: string;
  path: string;
  role?: EvidenceRole;
  module?: string;
  caption?: string;
  actor: Actor;
  channel: Channel;
};

// The file at `path`, within the limit, copied in parts to wait in the project: the caller discards
// it once stored or refused.
export function readEvidence(dataDir: string, path: string): DiskFile {
  const stats = statSync(path, { throwIfNoEntry: false });
  if (!stats) throw new OteaError('file_not_found', `File "${path}" not found`);
  if (!stats.isFile()) throw new OteaError('file_not_found', `"${path}" is not a file`);
  const overLimit = () =>
    new OteaError(
      'evidence_too_large',
      `${basename(path)} is over the ${MAX_EVIDENCE_MB} MB evidence limit`,
    );
  if (stats.size > MAX_EVIDENCE_BYTES) throw overLimit();
  const copy = stageCopy(dataDir, path);
  // It grew while it was copied.
  if (copy.length > MAX_EVIDENCE_BYTES) {
    copy.discard();
    throw overLimit();
  }
  return copy;
}

// Written aside and renamed into place, so a reader never sees a partial file. One already there
// that no longer has these bytes is written again.
function storeFile(dataDir: string, sha256: string, bytes: FileContent): boolean {
  const target = evidenceFile(dataDir, sha256);
  const changed = storedChanged(target, sha256);
  if (existsSync(target) && !changed) return false;
  mkdirSync(evidenceDir(dataDir), { recursive: true });
  if (bytes instanceof DiskFile && bytes.staged && bytes.moveTo(target)) return changed;
  const partial = `${target}.${randomUUID()}.partial`;
  try {
    if (bytes instanceof DiskFile) copyFileSync(bytes.path, partial);
    else writeFileSync(partial, bytes);
    putInPlace(partial, target);
  } finally {
    rmSync(partial, { force: true });
  }
  // True when a changed file was put right: what was read of it is to be read again.
  return changed;
}

// Stores an attached file, and where it puts a changed one right, what Otea makes from it (its
// facts and previews) is made again.
export function storeAttached(project: Project, sha256: string, bytes: FileContent): void {
  if (storeFile(project.dataDir, sha256, bytes)) {
    remakeFacts(project.db, sha256, systemClock());
  }
}

// A file already read: its name (a base name, as attached) and its bytes. The CLI and the MCP tool
// read it from a path (attachEvidence); the web UI sends it with a new item.
export type EvidenceFile = {
  filename: string;
  bytes: FileContent;
  role?: EvidenceRole;
  module?: string;
  caption?: string;
  // The person's marks on it, already checked (core/marks.ts). Only the desk's and the phone's
  // routes set them: no command or tool of an agent does.
  marks?: PictureMarks;
};

// Where a file will go, checked before anything is stored.
// `looksDropped`: what a diagram asks for that Otea does not have, so it is drawn without it.
export type PlacedFile = Omit<EvidenceFile, 'role' | 'module'> &
  Placement & { looksDropped?: string[] };

// What a picture an agent attaches takes from the person's: the marks of the same bytes, when
// every marked copy of them in the project says the same. When they differ, none, and where each
// was marked.
function marksOfBytes(
  project: Project,
  sha256: string,
): { marks?: PictureMarks; differing?: string[] } {
  const found = selectMarksOfBytes(project.db, sha256);
  const [first] = found;
  if (!first) return {};
  const said = ({ marks: { w, h, marks } }: (typeof found)[number]) =>
    JSON.stringify([w, h, marks]);
  if (found.every((each) => said(each) === said(first))) {
    return { marks: { ...first.marks, from: first.from } };
  }
  return { differing: [...new Set(found.map(({ from }) => sourceWords(from)))] };
}

// Evidence obeys the rules of an update: another agent's lease and a closed item refuse it. It goes
// to a module of the item's layout that accepts it, in a role that module takes (see placeEvidence).
// Where a file the person attaches to a board item goes when they name no part (ONB3-4): the
// first part the board's creation form asks for that takes it, else nowhere, kept with the item
// outside the parts. The parts the steps hand are the agents' deliverables: a file of the person's
// never fills one, unless the person names it. undefined: the usual placement (an agent's file, a
// named part, an item that is not on a board).
function personsPlace(
  project: Project,
  item: ItemRecord,
  actor: Actor,
  request: { filename: string; role?: EvidenceRole; module?: string },
): Placement | undefined {
  if (actor.kind !== 'human' || request.module !== undefined) return undefined;
  const board = liveBoardOf(project, item.collection);
  if (!board) return undefined;
  const asked = new Set(board.def.form.map(({ ref }) => ref));
  const type = typeOfItem(project, item);
  // A part made for the kind wins over one that takes any file, as for an agent's file.
  const [form] = fittingModules(
    evidenceModules(type.layout).filter((entry) => asked.has(entry.id)),
    request.filename,
  );
  if (form) {
    return placeEvidence(
      type.layout,
      { id: item.id, type: type.name },
      {
        ...request,
        module: form.id,
      },
    );
  }
  return { module: null, role: request.role ?? 'single' };
}

// The part that takes diffs, for a diff saved as a text file (core/placement.ts). Only the start of
// a large file is read: a diff says so in its first lines.
function diffPartOf(layout: Layout, file: Pick<EvidenceFile, 'filename' | 'bytes'>) {
  return diffPartFor(layout, file.filename, decodeText(file.bytes.subarray(0, 64 * 1024)));
}

// Whether the item's step asks for what goes in a part: the part is required by its handoff (or by
// the layout), or a member of one of its "at least N of" groups. A file with no bytes would pass
// for it, so it is refused there (P7-F2).
function asksFor(project: Project, item: ItemRecord, layout: Layout, module: string): boolean {
  if (evidenceModules(layout).find(({ id }) => id === module)?.required) return true;
  const board = liveBoardOf(project, item.collection);
  const position = positionOf(item.state);
  if (!board || isClosed(position)) return false;
  const step = stepById(board.def, position.step);
  if (!step) return false;
  return (
    step.hand.some((hand) => hand.ref === module && hand.req !== 'no') ||
    (step.groups ?? []).some((group) => group.parts.includes(module))
  );
}

export function placeFile(
  project: Project,
  item: ItemRecord,
  file: EvidenceFile,
  actor: Actor,
  at: string,
): PlacedFile {
  if (file.bytes.length > MAX_EVIDENCE_BYTES) {
    throw new OteaError(
      'evidence_too_large',
      `${file.filename} is over the ${MAX_EVIDENCE_MB} MB evidence limit`,
    );
  }
  const type = typeOfItem(project, item);
  assertMayWriteItem(project, item, actor, at);
  if (turnOf(type.workflow, item.state) === 'none') {
    throw new OteaError(
      'item_closed',
      `${item.id} is ${item.state} (turn none) and can no longer take evidence`,
    );
  }
  // A .diff or .patch the page could not draw (one written by hand, or text that is no diff) would
  // show the person an empty diff: it is refused, with how to make one git writes.
  const diffText =
    evidenceTypeOf(file.filename).kind === 'diff' ? decodeText(wholeOf(file.bytes)) : undefined;
  if (diffText !== undefined && unreadableDiff(diffText))
    throw new OteaError(
      'evidence_not_accepted',
      `${file.filename} is not a unified diff the person can read (it has no @@ hunk and no "diff --git" header), so their page would show it empty. Do not write one by hand: let git write it, in any shell, with git diff --output=change.diff <base>...HEAD (the base is the branch the work started from), and attach that file`,
    );
  // A diagram Otea could not draw is refused too, with what is wrong and where.
  const diagramJson = isDiagramJson(file.filename) ? decodeText(wholeOf(file.bytes)) : undefined;
  const drawn = diagramJson === undefined ? undefined : readDiagramJson(diagramJson);
  if (drawn && !drawn.ok)
    throw new OteaError(
      'evidence_not_accepted',
      `${file.filename} is not a diagram Otea can draw: ${drawn.why}. Fix it and attach it again; the format is ${DIAGRAM_FORMAT}. If it is no diagram, rename it so it does not end in .diagram.json`,
    );
  const request = {
    filename: file.filename,
    ...(file.role === undefined ? {} : { role: file.role }),
    ...(file.module === undefined
      ? {}
      : { module: boardModule(project, item.collection, file.module) }),
  };
  const { filename, caption } = file;
  // A diff or a diagram PowerShell 5 saved as UTF-16, or with a byte order mark, is kept as the
  // UTF-8 text it says, which the desk and the server read the same.
  const text = diffText ?? diagramJson;
  const bytes =
    text !== undefined && hasByteOrderMark(file.bytes.subarray(0, 3))
      ? Buffer.from(text, 'utf8')
      : file.bytes;
  let placement: Placement;
  try {
    placement =
      personsPlace(project, item, actor, request) ??
      placeEvidence(type.layout, { id: item.id, type: type.name }, request);
  } catch (error) {
    // Asked which log part, a diff saved as text names the part that takes diffs too (P8-R3-5).
    const diff = request.module === undefined && diffPartOf(type.layout, file);
    if (!(error instanceof OteaError) || error.code !== 'module_required' || !diff) throw error;
    throw new OteaError(
      error.code,
      `${error.message}. ${diffPartText(item.id, filename, diff)}`,
      error.details,
    );
  }
  if (bytes.length === 0 && placement.module !== null) {
    if (asksFor(project, item, type.layout, placement.module)) {
      const part = evidenceModules(type.layout).find(({ id }) => id === placement.module);
      throw new OteaError(
        'evidence_not_accepted',
        `${filename} is empty (0 bytes), so it cannot be ${part?.label ?? placement.module} for ${item.id}: attach a file with content`,
      );
    }
  }
  return {
    filename,
    bytes,
    ...(caption === undefined ? {} : { caption }),
    ...(file.marks === undefined ? {} : { marks: file.marks }),
    ...placement,
    ...(drawn?.doc.looksDropped ? { looksDropped: drawn.doc.looksDropped } : {}),
  };
}

// Evidence is append-only, like the event log: the file is stored once, then its entry and its
// evidence_added event are written, inside the caller's transaction.
export function recordEvidence(
  project: Project,
  itemId: string,
  file: PlacedFile,
  { actor, channel }: Performer,
  at: string,
): EvidenceRecord {
  const { filename, bytes, module, role } = file;
  const sha256 = sha256Of(bytes);
  const { kind, contentType } = evidenceTypeOf(filename);
  const caption = file.caption?.trim() || null;
  storeAttached(project, sha256, bytes);
  unfree(project.db, sha256);
  const marks =
    file.marks ?? (actor.kind === 'agent' ? marksOfBytes(project, sha256).marks : undefined);
  const entry = {
    ...(marks === undefined ? {} : { marks }),
    itemId,
    role,
    module,
    kind,
    filename,
    contentType,
    size: bytes.length,
    sha256,
    caption,
    createdAt: at,
    actor,
    channel,
  };
  const id = insertEvidence(project.db, entry);
  // What the bytes say of themselves, now; the rest (previews, frames, pages) is made in the background.
  noteFacts(project, { sha256, kind, filename }, at);
  const data = {
    evidenceId: id,
    role,
    ...(module === null ? {} : { module }),
    kind,
    filename,
    ...(caption ? { caption } : {}),
    channel,
  };
  appendEvent(project.db, { itemId, type: 'evidence_added', actor, at, data });
  moveProofs(project, { id, ...entry }, bytes, channel);
  return { id, ...entry };
}

// An attach that added nothing: the item already had the same file there. `diffPart`: a diff saved
// as text went to another part than the one that takes diffs (its name), and `diffNote` says how to
// put it there (P8-R3-5).
export type Attached = EvidenceRecord & {
  duplicate?: true;
  diffPart?: string;
  diffNote?: string;
  // Said to the agent at attach, the file kept all the same.
  looksNote?: string;
  marksNote?: string;
};

// The evidence ids attached since the item last moved (its current round).
function addedSinceMoved(project: Pick<Project, 'db'>, itemId: string): Set<number> {
  const events = selectEvents(project.db, itemId);
  const moved = events.findLast(({ type }) => type === 'transitioned')?.id ?? 0;
  return new Set(
    events.flatMap(({ id, type, data }) =>
      type === 'evidence_added' && id > moved ? [Number(data.evidenceId)] : [],
    ),
  );
}

// The entry the item already has for the same bytes in the same module and role, with the same
// caption, attached since it last moved: attaching it again adds nothing. Once the item moves (a
// new round), the same file is new again.
export function sameSinceMoved(
  project: Project,
  itemId: string,
  file: PlacedFile,
): EvidenceRecord | undefined {
  const sha256 = sha256Of(file.bytes);
  const since = addedSinceMoved(project, itemId);
  return selectEvidence(project.db, itemId).findLast(
    (entry) =>
      since.has(entry.id) &&
      entry.sha256 === sha256 &&
      entry.module === file.module &&
      entry.role === file.role &&
      entry.caption === (file.caption?.trim() || null),
  );
}

// While a step that pushes the board's protected branch is reviewed, the branch is frozen: an
// agent attaches nothing, so the reviewer approves only what was handed off, never work the branch
// never got. The person may still attach.
export function refuseWhileFrozen(
  project: Project,
  item: { id: string; collection: string; state: string; fields: Record<string, unknown> },
  actor: Actor,
): void {
  if (actor.kind !== 'agent') return;
  const board = liveBoardOf(project, item.collection);
  if (!board) return;
  const position = positionOf(item.state);
  if (isClosed(position) || position.phase === 'doing') return;
  if (gateAt(board.def, position, 'push').why !== 'review') return;
  const step = stepById(board.def, position.step)?.name ?? position.step;
  // An item that names no branch has none to freeze or push (P4-R2-4): only the review holds.
  const branch = guardedBranch(board.def);
  const named = branch && String(item.fields[branch.id] ?? '').trim() !== '';
  throw new OteaError(
    'invalid_transition',
    named
      ? `Not attached to ${item.id}: its branch is frozen while ${step} is reviewed, so the reviewer reads only what was handed off. Push and attach once it is sent back.`
      : `Not attached to ${item.id}: ${step} is being reviewed, so the reviewer reads only what was handed off. Attach it once it is sent back.`,
    { kind: 'frozen_in_review', item: item.id, step },
  );
}

// Attaches the file at a path. A refusal stores nothing; the same file again adds nothing.
export function attachEvidence(project: Project, input: AttachInput, now = systemClock): Attached {
  const staged = readEvidence(project.dataDir, input.path);
  try {
    return attachStaged(project, staged, input, now);
  } finally {
    staged.discard();
  }
}

function attachStaged(
  project: Project,
  bytes: DiskFile,
  input: AttachInput,
  now: () => string,
): Attached {
  const file: EvidenceFile = {
    filename: basename(input.path),
    bytes,
    ...(input.role === undefined ? {} : { role: input.role }),
    ...(input.module === undefined ? {} : { module: input.module }),
    ...(input.caption === undefined ? {} : { caption: input.caption }),
  };
  const attached = transaction(project.db, () => {
    const item = requireWritableItem(project.db, input.id);
    // A step that pushes the protected branch says first why (its branch is frozen); any other
    // step in the person's review is held the same way, with the review's own words.
    refuseWhileFrozen(project, item, input.actor);
    assertNotInPersonsReview(project, item, typeOfItem(project, item), input.actor);
    const at = now();
    const placed = placeFile(project, item, file, input.actor, at);
    const same = sameSinceMoved(project, item.id, placed);
    // The same file again puts right a stored one that was changed.
    if (same) storeAttached(project, same.sha256, placed.bytes);
    const kept = same
      ? { ...same, duplicate: true as const }
      : recordEvidence(project, item.id, placed, input, at);
    // Marked more than once with different notes: none were copied, and the agent is told.
    const differing =
      input.actor.kind === 'agent' && !kept.marks
        ? marksOfBytes(project, kept.sha256).differing
        : undefined;
    const attached = {
      ...kept,
      ...(placed.looksDropped
        ? {
            looksNote: `Drawn without what Otea does not have (the file is kept as it is): ${placed.looksDropped.join('; ')}. The names it has: ${LOOK_NAMES}`,
          }
        : {}),
      ...(differing
        ? {
            marksNote: `No marks were copied to ${kept.filename}: the person marked this same picture more than once with different notes (${differing.join(', ')}), so Otea does not choose one. Read them there before you act on them.`,
          }
        : {}),
    };
    if (input.module !== undefined) return attached;
    const layout = typeOfItem(project, item).layout;
    const diff = diffPartOf(layout, file);
    if (!diff || diff.id === placed.module) return attached;
    const went = evidenceModules(layout).find(({ id }) => id === placed.module);
    const name = diff.label ?? diff.id;
    const note = `${diffPartText(item.id, file.filename, diff, went && (went.label ?? went.id))}, then otea detach ${item.id} ${attached.id}`;
    return { ...attached, diffPart: name, diffNote: note };
  });
  // A picture's size, read from its header once the write is done (never inside it).
  if (!('duplicate' in attached)) quickFacts(project, [attached]);
  return attached;
}

// A diff Otea computed: its own file, or one it found to hold the same bytes (`computed`).
const isComputed = (entry: Pick<EvidenceRecord, 'actor' | 'computed'>): boolean =>
  isOteaActor(entry.actor) || entry.computed !== undefined;

// The branch's own diff, kept by Otea beside what the agent attached (D-492953): the review reads
// this one, as git computed it at the handoff from the base to the tip the person approves, and the
// agent's file is shown as the agent's. Its actor is Otea itself (kind `otea`), never the person and
// never an agent. The item is already in review, so none of the guards of an attach apply. Nothing is added
// when the layout has no diff part, the diff is empty or over the limit, or the last one Otea computed
// is the same. The same bytes are kept once: where the diff part holds, in the round handed in, one
// that is byte for byte this one (`handoff --commit` attaches it, or the agent did), there is no
// second file, and an `evidence_computed` event Otea signs says on that one that Otea computed the
// same. `bytes` are git's own, never decoded: a file in another encoding is kept as it is.
export function recordBranchDiff(
  project: Project,
  itemId: string,
  diff: { bytes: Buffer; commit: string; branch: string; base: string; range?: string },
  now = systemClock,
): EvidenceRecord | undefined {
  const { bytes } = diff;
  if (bytes.length === 0 || bytes.length > MAX_EVIDENCE_BYTES) return undefined;
  return transaction(project.db, () => {
    const item = requireItem(project.db, itemId);
    const type = typeOfItem(project, item);
    const part = evidenceModules(type.layout).find(({ module }) => module === 'diff');
    if (!part) return undefined;
    const filename = `otea-branch-${diff.commit.slice(0, 7)}.diff`;
    let placement: Placement;
    try {
      placement = placeEvidence(
        type.layout,
        { id: item.id, type: type.name },
        { filename, module: part.id },
      );
    } catch {
      return undefined;
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const range = diff.range ?? `${diff.base}...${diff.commit.slice(0, 7)}`;
    const stands = roundsOfItem(project, item, 'last')
      .at(-1)
      ?.evidence.findLast(
        // Only one in the part where Otea's own would go: one kept elsewhere leaves that part empty.
        (each) => each.kind === 'diff' && each.module === part.id && each.sha256 === sha256,
      );
    const last = selectEvidence(project.db, itemId).filter(isComputed).at(-1);
    if (stands || last?.sha256 === sha256) {
      storeAttached(project, sha256, bytes);
      if (stands && !isComputed(stands))
        appendEvent(project.db, {
          itemId,
          type: 'evidence_computed',
          actor: OTEA_ACTOR,
          at: now(),
          data: {
            evidenceId: stands.id,
            filename: stands.filename,
            commit: diff.commit,
            branch: diff.branch,
            range,
          },
        });
      return undefined;
    }
    const caption = `git diff ${range} of ${diff.branch}, as Otea computed it`;
    // It belongs to the round of the handoff it was computed for: a moment before it, as a file the
    // agent attached before handing off, whatever the clock says of the time git took.
    const handoff = selectEvents(project.db, itemId).findLast(
      ({ type }) => type === 'transitioned',
    );
    const at = handoff ? new Date(Date.parse(handoff.at) - 1).toISOString() : now();
    return recordEvidence(
      project,
      itemId,
      { filename, bytes, caption, ...placement },
      { actor: OTEA_ACTOR, channel: 'cli' },
      at,
    );
  });
}

// Whether a note of the person or the proof of a point stands on a file.
function restsOn(db: Project['db'], item: string, evidence: number) {
  return selectEvents(db, item).find(
    ({ type, data }) =>
      (type === 'point_proved' && Number(data.evidence) === evidence) ||
      (type === 'note_left' &&
        Number((data.anchor as { evidence?: unknown } | undefined)?.evidence) === evidence),
  );
}

// The files the person may take off an item from its page: the ones they attached that stand in no
// part of the board (what a part asked for stays), with no note or proof on them, on an item that is
// not closed. `evidence`: as the page gets it, each with the module that draws it.
export function removableFiles(
  ctx: { db: Project['db'] },
  item: { id: string; turn: Turn },
  evidence: readonly EvidenceRecord[],
): Set<number> {
  if (item.turn === 'none' || archivedBoardOf(ctx.db, item.id) !== undefined) return new Set();
  return new Set(
    evidence
      .filter(
        (e) => e.actor.kind === 'human' && e.module === null && !restsOn(ctx.db, item.id, e.id),
      )
      .map(({ id }) => id),
  );
}

export type DetachInput = { id: string; evidence: number; actor: Actor; channel: Channel };

// Takes back a file attached by mistake (AGENTS3-4): only the one who attached it, while the item
// has not moved since, and while no note of the person or proof of a point rests on it. The person
// may take off a file of theirs that no part holds after a move too: it was handed in by nobody. Evidence
// stays append-only: an evidence_detached event takes it off the item's list, and the history
// keeps both.
export function detachEvidence(
  project: Project,
  input: DetachInput,
  now = systemClock,
): EvidenceRecord {
  return transaction(project.db, () => {
    const item = requireWritableItem(project.db, input.id);
    assertNotInPersonsReview(project, item, typeOfItem(project, item), input.actor);
    const at = now();
    assertMayWriteItem(project, item, input.actor, at);
    const entry = selectEvidence(project.db, item.id).find(({ id }) => id === input.evidence);
    if (!entry) {
      throw new OteaError('not_found', `${item.id} has no attached file #${input.evidence}`);
    }
    const said = `#${entry.id} ${entry.filename}`;
    if (entry.actor.kind !== input.actor.kind || entry.actor.name !== input.actor.name) {
      throw new OteaError(
        'forbidden',
        `${said} was attached by ${entry.actor.name}: only who attached a file may detach it`,
      );
    }
    const { layout, workflow } = typeOfItem(project, item);
    // Read as the item's page reads it (showItem): on a board, a file in no part stays outside them.
    const onBoard = findBoardOfCollection(project.db, item.collection) !== undefined;
    const loose = input.actor.kind === 'human' && holderOf(layout, entry, onBoard) === null;
    if (loose && turnOf(workflow, item.state) === 'none') {
      throw new OteaError(
        'item_closed',
        `${item.id} is ${item.state} (turn none): ${said} stays in its record`,
      );
    }
    if (!loose && !addedSinceMoved(project, item.id).has(entry.id)) {
      throw new OteaError(
        'forbidden',
        `${said} went with an earlier move of ${item.id}, so it stays in the record: attach the right file instead`,
      );
    }
    const resting = restsOn(project.db, item.id, entry.id);
    if (resting) {
      const what = resting.type === 'note_left' ? 'a note of the person' : 'the proof of a point';
      throw new OteaError('in_use', `${said} cannot be detached: ${what} rests on it`);
    }
    appendEvent(project.db, {
      itemId: item.id,
      type: 'evidence_detached',
      actor: input.actor,
      at,
      data: {
        evidenceId: entry.id,
        filename: entry.filename,
        ...(entry.module === null ? {} : { module: entry.module }),
        channel: input.channel,
      },
    });
    return entry;
  });
}

// Each entry with the module that draws it in this layout (see holderOf), for readers.
export function presentEvidence(
  layout: Layout,
  evidence: EvidenceRecord[],
  keepLoose = false,
): EvidenceRecord[] {
  return evidence.map((entry) => ({ ...entry, module: holderOf(layout, entry, keepLoose) }));
}

const EVIDENCE_ID = /^[1-9][0-9]*$/;

// The entry and where its file is stored; not_found when either is missing.
export function evidenceToServe(
  project: Project,
  id: string,
): { evidence: EvidenceRecord; path: string } {
  const evidence = EVIDENCE_ID.test(id) ? findEvidence(project.db, Number(id)) : undefined;
  const path = evidence && evidenceFile(project.dataDir, evidence.sha256);
  if (evidence?.freedAt !== undefined) {
    const left = evidence.trashDaysLeft;
    const where =
      left === undefined
        ? 'its name, size and date are kept'
        : `it is in the trash and is ${left === 0 ? 'deleted at the next check' : `deleted after ${moreDays(left)}`}: the person brings it back from the item's page or with otea space restore ${evidence.itemId}`;
    throw new OteaError(
      'file_freed',
      `${evidence.filename} was freed on ${evidence.freedAt.slice(0, 10)} to save disk space: ${where}`,
    );
  }
  if (!evidence || !path || !existsSync(path)) {
    throw new OteaError('not_found', `Evidence "${id}" not found`);
  }
  refuseChanged(project.dataDir, evidence.sha256, evidence.filename);
  return { evidence, path };
}
