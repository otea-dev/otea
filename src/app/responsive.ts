import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Channel } from '../core/authority.ts';
import { isClosed, positionOf } from '../core/board/engine.ts';
import { stepIndex } from '../core/board/model.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { quoteAgent } from '../core/quote.ts';
import {
  headlineOf,
  isResponsiveCheck,
  type Kind,
  type ReportSummary,
  type ResponsiveMode,
  readReport,
  refusalFor,
  responsiveKinds,
  responsiveMode,
  WIDTH_LENS_PAGE,
} from '../core/width-lens.ts';
import { turnOf } from '../core/workflow.ts';
import { transaction } from '../store/database.ts';
import {
  appendEvent,
  type EvidenceRecord,
  findItem,
  type ItemRecord,
  selectEvents,
  selectEvidence,
} from '../store/queries.ts';
import { checksFor } from './checks.ts';
import { typeOfItem } from './collections.ts';
import type { Context } from './context.ts';
import { recordEvidence, refuseWhileFrozen, sameSinceMoved } from './evidence.ts';
import { repoOfItem } from './gates.ts';
import { assertNotInPersonsReview, requireWritableItem, systemClock } from './items.ts';
import { assertMayWriteItem } from './lease-take.ts';
import { liveBoardOf } from './next.ts';
import type { Project } from './project.ts';

// The report a Width Lens run wrote (src/core/width-lens.ts) as the person gets it: the report and the
// captures are files of the item (kept outside its parts: the page shows them in the Responsive card, and
// only there), the summary is one event, and the page reads that. Otea never runs the tool: an agent
// does, where the person accepted the check, and hands in the folder it wrote with `otea handoff
// --responsive <folder>`. What the report says is shown as it says it; what the agent says of it
// is no part of this.

const EVENT = 'responsive_reported';
const REPORT_FILE = 'report.json';
// A report is text of a few hundred kilobytes at most: far over that is not one.
const MAX_REPORT_BYTES = 8 * 1024 * 1024;

type Reading = { kind: 'ok'; summary: ReportSummary } | { kind: 'unknown-format'; format: string };

export type ResponsiveAttached = {
  report: EvidenceRecord;
  shots: { width: number; evidence: EvidenceRecord }[];
  reading: Reading;
  mode: ResponsiveMode | null;
  // The folder was handed in before in this round: nothing was added.
  duplicate: boolean;
};

// A capture is a page's whole height as a picture: far under the 50 MB any evidence may be, and the
// captures of a folder together under what Otea reads for one hand-in.
const MB = 1024 * 1024;
const MAX_SHOT_BYTES = 10 * MB;
const MAX_SHOTS_TOTAL = 32 * MB;

// The tallest or widest a capture can be: the tool takes none of a page over 16 000 px, and a PNG says
// its size in four bytes, so a value past this is no capture of a page.
export const MAX_PIXELS = 16384;

// What a file of the folder holds, read once through the descriptor that was checked: opened without
// following a link where the system has that (O_NOFOLLOW), `fstat`ed to be a file of its own and within
// `most`, and read to at most `most + 1` bytes from that same descriptor, refused when more came. Nothing
// is decided from the path and read from the path later, so a file swapped between the two (or one
// that grows while it is read) can neither be a link nor take more memory than the cap.
export function readCapped(path: string, most: number, name = basename(path)): Buffer {
  const own = () =>
    new OteaError('file_not_found', `${name} is not a file of its own (Otea reads no link)`);
  const big = () =>
    new OteaError(
      'evidence_too_large',
      `${name} is too large (over ${most / MB} MB) to be what Width Lens wrote`,
    );
  // Where the system has no O_NOFOLLOW (Windows) a link is looked for first, as well.
  try {
    if (lstatSync(path).isSymbolicLink()) throw own();
  } catch (error) {
    if (error instanceof OteaError) throw error;
    throw new OteaError(
      'file_not_found',
      `${name} is not there: it is where width-lens check --json --shots <folder> writes its report and captures`,
    );
  }
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    // A link opened with O_NOFOLLOW is refused with ELOOP: it is a link, not a missing file.
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw own();
    throw new OteaError('file_not_found', `${name} cannot be opened (${(error as Error).message})`);
  }
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile()) throw own();
    if (stats.size > most) throw big();
    const bytes = Buffer.alloc(most + 1);
    let have = 0;
    while (have < bytes.length) {
      const got = readSync(fd, bytes, have, bytes.length - have, null);
      if (got === 0) break;
      have += got;
    }
    if (have > most) throw big();
    return bytes.subarray(0, have);
  } finally {
    closeSync(fd);
  }
}

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

// The size a PNG says it is (its IHDR, the first chunk), or none when it is no PNG.
function pngSize(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return undefined;
  if (bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return undefined;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

// What the person accepted for this item's repository: how its Responsive check treats faults.
// null: no such check is accepted there, and a report is only evidence.
export function acceptedModeOf(ctx: Context, item: ItemRecord): ResponsiveMode | null {
  return acceptedResponsive(ctx, item)?.mode ?? null;
}

// The Responsive check the person accepted for this item's repository, as they accepted it.
export function acceptedResponsive(
  ctx: Context,
  item: ItemRecord,
): { run: string; mode: ResponsiveMode; kinds: Kind[] } | undefined {
  const named = repoOfItem(ctx, item as never);
  const repo = typeof named === 'string' && named.trim() !== '' ? named.trim() : '*';
  const accepted = checksFor(ctx, repo);
  for (const check of accepted?.config.checks ?? []) {
    const mode = responsiveMode(check);
    if (mode !== undefined && isResponsiveCheck(check))
      return { run: check.run, mode, kinds: responsiveKinds(check) ?? [] };
  }
  return undefined;
}

// Keeps the folder `width-lens check --json --shots <folder>` wrote. A refusal stores nothing: a report
// that is none, a capture it names that is not there, and, where the person accepted the check to fail
// on faults, a report with faults (exit 1): the agent fixes the page and runs it again, or tells the
// person, as with any check. A report that could not measure (exit 2) is never a failure of the change.
export function attachResponsive(
  project: Project,
  input: { id: string; folder: string; actor: Actor; channel: Channel },
  now = systemClock,
): ResponsiveAttached {
  const text = readCapped(join(input.folder, REPORT_FILE), MAX_REPORT_BYTES, REPORT_FILE);
  const read = readReport(text.toString('utf8'));
  if (read.kind === 'unreadable')
    throw new OteaError(
      'missing_fields',
      `${REPORT_FILE} in ${input.folder} is not a Width Lens report: ${read.why}`,
    );
  const reading: Reading =
    read.kind === 'ok'
      ? { kind: 'ok', summary: read.summary }
      : { kind: 'unknown-format', format: read.format };
  // The captures the report names, checked before anything is written: files of their own, within
  // the size Otea reads (each and together), PNGs, and of the size the report says they are.
  const named =
    reading.kind === 'ok'
      ? reading.summary.widths.flatMap(({ width, height, shot }) =>
          shot === null ? [] : [{ width, height, file: shot }],
        )
      : [];
  // Each is read once, to its cap; what has been read together stops the reading at the total. Each
  // capture's buffer is allocated at the cap, so up to eight caps may be held while they are checked.
  let total = 0;
  const shots = named.map(({ width, height, file }) => {
    const bytes = readCapped(join(input.folder, file), MAX_SHOT_BYTES, file);
    total += bytes.length;
    if (total > MAX_SHOTS_TOTAL)
      throw new OteaError(
        'evidence_too_large',
        `the captures together are over ${MAX_SHOTS_TOTAL / MB} MB, more than Otea reads for one hand-in`,
      );
    const size = pngSize(bytes);
    if (!size)
      throw new OteaError('evidence_not_accepted', `${file} is not a PNG: Width Lens writes PNGs`);
    if (size.width > MAX_PIXELS || size.height > MAX_PIXELS)
      throw new OteaError(
        'evidence_not_accepted',
        `${file} is ${size.width} x ${size.height}, past the ${MAX_PIXELS} px a capture of a page can have`,
      );
    if (size.width !== width || size.height !== height)
      throw new OteaError(
        'evidence_not_accepted',
        `${file} is ${size.width} x ${size.height}, and its report says the capture is ${width} x ${height}`,
      );
    return { width, file, bytes };
  });
  return transaction(project.db, () => {
    const item = requireWritableItem(project.db, input.id);
    refuseWhileFrozen(project, item, input.actor);
    assertNotInPersonsReview(project, item, typeOfItem(project, item), input.actor);
    if (turnOf(typeOfItem(project, item).workflow, item.state) === 'none')
      throw new OteaError(
        'item_closed',
        `${item.id} is ${item.state} (turn none) and can no longer take evidence`,
      );
    const at = now();
    assertMayWriteItem(project, item, input.actor, at);
    const accepted = acceptedResponsive(project, item);
    const mode = accepted?.mode ?? null;
    // Where the person's check fails on problems, what the report says is judged, not only its exit code,
    // and against the kinds their accepted command fails on.
    const refusal = mode === 'fail' ? refusalFor(read, accepted?.kinds) : undefined;
    if (refusal !== undefined)
      throw new OteaError(
        'missing_fields',
        `${refusal}, and the person accepted the Responsive check to fail on this. Fix the page and run the accepted command again, or tell the person with otea ask why you cannot. Nothing was handed in.`,
      );
    const performer = { actor: input.actor, channel: input.channel };
    const keep = (filename: string, bytes: Buffer, caption: string) => {
      const file = { filename, bytes, caption, module: null, role: 'single' as const };
      const same = sameSinceMoved(project, item.id, file);
      return same
        ? { record: same, duplicate: true }
        : { record: recordEvidence(project, item.id, file, performer, at), duplicate: false };
    };
    const report = keep('width-lens-report.json', text, 'Width Lens report');
    const kept = shots.map(({ width, bytes }) => ({
      width,
      ...keep(`width-lens-${width}.png`, bytes, `Width Lens · ${width} px`),
    }));
    if (!report.duplicate)
      appendEvent(project.db, {
        itemId: item.id,
        type: EVENT,
        actor: input.actor,
        at,
        data: {
          report: report.record.id,
          shots: kept.map(({ width, record }) => ({ width, evidenceId: record.id })),
          reading,
          mode,
          channel: input.channel,
        },
      });
    return {
      report: report.record,
      shots: kept.map(({ width, record }) => ({ width, evidence: record })),
      reading,
      mode,
      duplicate: report.duplicate,
    };
  });
}

// ---- What the page reads --------------------------------------------------------------------------

export type ResponsiveView = {
  reading: Reading;
  at: string;
  by: string;
  // How the person's accepted check treats faults when it was handed in: `fail`, `inform`, or none
  // accepted (null).
  mode: ResponsiveMode | null;
  // The report is of the round now under review. False: it is of a round before, and no report has
  // been handed in since (the item was sent back, or handed in again with none).
  current: boolean;
  // The report says it was measured before the round it was handed in for began (the agent's report
  // is the agent's word: what Otea can say is that its own date contradicts the round).
  olderThanRound: boolean;
  report: EvidenceRecord;
  shots: { width: number; evidence: EvidenceRecord }[];
  // Where the tool is told about (the card links it).
  page: string;
};

type Data = {
  report: number;
  shots: { width: number; evidenceId: number }[];
  reading: Reading;
  mode: ResponsiveMode | null;
};

// The ids of the files the Responsive card holds, of every report handed in: they are drawn there and
// nowhere else in the item's files.
export function responsiveFileIds(ctx: Context, id: string): Set<number> {
  const ids = new Set<number>();
  for (const event of selectEvents(ctx.db, id)) {
    if (event.type !== EVENT) continue;
    const data = event.data as unknown as Data;
    ids.add(Number(data.report));
    for (const shot of data.shots ?? []) ids.add(Number(shot.evidenceId));
  }
  return ids;
}

// The newest report of the item, as the page draws it. None when nothing was handed in, or its files
// were taken back.
export function responsiveOf(ctx: Context, id: string): ResponsiveView | undefined {
  const events = selectEvents(ctx.db, id);
  const event = events.findLast(({ type }) => type === EVENT);
  if (!event) return undefined;
  const data = event.data as unknown as Data;
  const files = new Map(selectEvidence(ctx.db, id).map((entry) => [entry.id, entry]));
  const report = files.get(Number(data.report));
  if (!report) return undefined;
  const shots = (data.shots ?? []).flatMap(({ width, evidenceId }) => {
    const evidence = files.get(Number(evidenceId));
    return evidence ? [{ width, evidence }] : [];
  });
  // Of the round under review when it came after the move that put the item in the agent's hands for
  // it and before the handoff that asked for the review, or after that handoff.
  const moves = events.filter(
    ({ type, data: d }) => type === 'transitioned' && d.undoes === undefined,
  );
  // A move into the person's turn is a handoff, on a board or off one.
  const record = findItem(ctx.db, id);
  const workflow = record ? typeOfItem(ctx, record).workflow : undefined;
  // A history may name a state the workflow no longer has (a board republished without a step): it is no
  // turn, never an error.
  const turnIn = (state: unknown): string => {
    if (workflow === undefined) return 'none';
    try {
      return turnOf(workflow, String(state));
    } catch {
      return 'none';
    }
  };
  const handoffs = moves.filter(({ data: d }) => turnIn(d.to) === 'human');
  const last = handoffs.at(-1);
  const before = last ? moves.findLast(({ id: moved }) => moved < last.id) : undefined;
  // A send-back: the person's turn to an agent's, backwards on a board (to the step it was handed in from
  // or one before). An approval into the step that lands it is no send-back, nor a new round.
  const board = record ? liveBoardOf(ctx, record.collection) : undefined;
  const backwards = (from: unknown, to: unknown): boolean => {
    if (!board) return true;
    const [source, target] = [positionOf(String(from)), positionOf(String(to))];
    if (isClosed(source) || isClosed(target)) return false;
    const [was, now] = [stepIndex(board.def, source.step), stepIndex(board.def, target.step)];
    return was >= 0 && now >= 0 && now <= was;
  };
  const sentBack =
    last !== undefined &&
    moves.some(
      ({ id: moved, data: d }) =>
        moved > last.id &&
        turnIn(d.from) === 'human' &&
        turnIn(d.to) === 'agent' &&
        backwards(d.from, d.to),
    );
  // Of the round of the last handoff until the item is sent back: then it is of the round before until a
  // new hand-in comes (a report attached after the handoff is the next one's).
  const current = !last || event.id > last.id || (event.id > (before?.id ?? 0) && !sentBack);
  // When the round began: the last time the item was put in the agent's hands before the report came.
  const began =
    moves.findLast(({ id: moved, data: d }) => moved < event.id && turnIn(d.to) === 'agent')?.at ??
    record?.createdAt;
  const measured = Date.parse(data.reading.kind === 'ok' ? data.reading.summary.measuredAt : '');
  const olderThanRound =
    began !== undefined && Number.isFinite(measured) && measured < Date.parse(began);
  return {
    reading: data.reading,
    at: event.at,
    by: event.actor.name,
    mode: data.mode ?? null,
    current,
    olderThanRound,
    report,
    shots,
    page: WIDTH_LENS_PAGE,
  };
}

// ---- What is said of it in words (the command line, `otea show`) -----------------------------------

const widthsText = (widths: readonly number[]) => widths.join(', ');

// One sentence of what a report says, only what it says: never more than it measured.
function sayOf(reading: Reading): string {
  if (reading.kind === 'unknown-format')
    return `a report of format ${reading.format}, which this Otea does not read: the person opens the file`;
  const { summary } = reading;
  if (summary.exitCode === 2)
    return `it could not measure (${summary.error?.code ?? 'unknown'}${summary.error?.message ? `; the report says ${quoteAgent(summary.error.message, 160)}` : ''}); that is no pass and no failure of the change`;
  const { problems, widths } = headlineOf(summary);
  const found =
    problems === 0
      ? 'no problem found'
      : `${problems} problem${problems === 1 ? '' : 's'} at ${widthsText(widths)} px`;
  const more = [
    ...(summary.truncated
      ? ['the page is bigger than the detector reads, so there may be more']
      : []),
    ...(summary.partial || summary.omitted > 0 ? ['the report lists only some of the faults'] : []),
  ];
  return [found, ...more].join('; ');
}

export function responsiveLine(done: ResponsiveAttached): string {
  const pictures = done.shots.length;
  return `Attached the Width Lens report (${pictures} capture${pictures === 1 ? '' : 's'}): ${sayOf(done.reading)}.`;
}

// For `otea show` and `otea pending`: the card's words, in English.
export function responsiveText(id: string, view: ResponsiveView | undefined): string[] {
  if (!view) return [];
  const summary = view.reading.kind === 'ok' ? view.reading.summary : undefined;
  const when = summary?.measuredAt ? `, which says it was measured ${summary.measuredAt}` : '';
  const of = summary?.url ? ` of ${quoteAgent(summary.url, 120)}` : '';
  return [
    `Width Lens (Responsive) on ${id}${view.current ? '' : ', from an earlier round (no new report has been handed in since)'}: ${sayOf(view.reading)}. Report${of} handed in by ${view.by}${when}${view.olderThanRound ? ', before this round began' : ''}; Otea only reads its report and cannot tell who ran the tool (${view.page}).`,
  ];
}
