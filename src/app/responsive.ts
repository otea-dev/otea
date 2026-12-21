import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Channel } from '../core/authority.ts';
import { OteaError } from '../core/errors.ts';
import { MAX_EVIDENCE_BYTES } from '../core/evidence.ts';
import type { Actor } from '../core/item.ts';
import {
  headlineOf,
  isResponsiveCheck,
  type ReportSummary,
  type ResponsiveMode,
  readReport,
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

// The report's own file, or why it is not there: a file, never a link.
function fileIn(folder: string, name: string): Buffer {
  const path = join(folder, name);
  let stats: ReturnType<typeof lstatSync>;
  try {
    stats = lstatSync(path);
  } catch {
    throw new OteaError(
      'file_not_found',
      `${folder} has no ${name}: it is where width-lens check --json --shots <folder> writes its report and captures`,
    );
  }
  if (!stats.isFile())
    throw new OteaError('file_not_found', `${path} is not a file of its own (Otea reads no link)`);
  if (stats.size > MAX_EVIDENCE_BYTES || (name === REPORT_FILE && stats.size > MAX_REPORT_BYTES))
    throw new OteaError('evidence_too_large', `${name} is too large to be what Width Lens wrote`);
  return readFileSync(path);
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
): { run: string; mode: ResponsiveMode } | undefined {
  const named = repoOfItem(ctx, item as never);
  const repo = typeof named === 'string' && named.trim() !== '' ? named.trim() : '*';
  const accepted = checksFor(ctx, repo);
  for (const check of accepted?.config.checks ?? []) {
    const mode = responsiveMode(check);
    if (mode !== undefined && isResponsiveCheck(check)) return { run: check.run, mode };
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
  const text = fileIn(input.folder, REPORT_FILE);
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
  // The captures the report names, read before anything is written.
  const shots =
    reading.kind === 'ok'
      ? reading.summary.widths.flatMap(({ width, shot }) =>
          shot === null ? [] : [{ width, file: shot, bytes: fileIn(input.folder, shot) }],
        )
      : [];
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
    const mode = acceptedModeOf(project, item);
    if (reading.kind === 'ok' && reading.summary.exitCode === 1 && mode === 'fail') {
      const { problems, widths } = headlineOf(reading.summary);
      throw new OteaError(
        'missing_fields',
        `Width Lens found ${problems} problem${problems === 1 ? '' : 's'} at ${widths.join(', ')} px (exit 1), and the person accepted the Responsive check to fail on them. Fix the page and run it again, or tell the person with otea ask why you cannot. Nothing was handed in.`,
      );
    }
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
  // The report is of the round now under review. False: it is of a round before, and no report came
  // with this one.
  current: boolean;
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
  const handoffs = moves.filter(
    ({ data: d }) => workflow !== undefined && turnOf(workflow, String(d.to)) === 'human',
  );
  const last = handoffs.at(-1);
  const before = last ? moves.findLast(({ id: moved }) => moved < last.id) : undefined;
  const current = !last || event.id > last.id || event.id > (before?.id ?? 0);
  return {
    reading: data.reading,
    at: event.at,
    by: event.actor.name,
    mode: data.mode ?? null,
    current,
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
    return `it could not measure (${summary.error?.code ?? 'unknown'}${summary.error?.message ? `: ${summary.error.message}` : ''}); that is no pass and no failure of the change`;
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
  return [
    `Width Lens (Responsive) on ${id}${view.current ? '' : ', from an earlier round'}: ${sayOf(view.reading)}. Measured by Width Lens (${view.page}); Otea only reads its report.`,
  ];
}
