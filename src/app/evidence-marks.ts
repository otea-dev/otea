import { readFileSync } from 'node:fs';
import type { Performer } from '../core/authority.ts';
import { OteaError } from '../core/errors.ts';
import { activeLease } from '../core/lease.ts';
import { markLines, type PictureMarks } from '../core/marks.ts';
import { checkMarks } from '../core/marks-check.ts';
import { type Turn, turnOf } from '../core/workflow.ts';
import { transaction } from '../store/database.ts';
import {
  insertEvidenceMarks,
  insertMarksTold,
  type MarksVersion,
  selectLatestMarks,
  selectMarksTold,
  wasGivenMarks,
} from '../store/evidence-marks.ts';
import {
  type EvidenceRecord,
  findEvidence,
  selectEvents,
  selectEvidence,
  selectLeases,
} from '../store/queries.ts';
import { typeOfItem } from './collections.ts';
import type { Context } from './context.ts';
import { evidenceFile, evidenceReadPath, refuseChanged } from './evidence.ts';
import { type Clock, requireWritableItem, systemClock } from './items.ts';
import type { Project } from './project.ts';

// The marks the person puts on a picture they attached, after it was stored (those that came with
// it are drawn on it: app/intake.ts). The file's row is never touched and no event is written, so
// nothing that was handed in, stamped or seen changes; each change is a new version
// (store/evidence-marks.ts). An agent is given each version once: at its next command, or with the
// item in show and next.

// Whether the person may mark this file now: a still picture they attached from the desk or a phone,
// stored with no marks drawn on it, on an item that is not closed. An agent's file is never theirs
// to mark here: what they say of it goes in the review's notes.
export function mayMark(entry: EvidenceRecord, turn: Turn): boolean {
  return (
    turn !== 'none' &&
    entry.actor.kind === 'human' &&
    entry.channel === 'ui' &&
    /\.(png|jpe?g|webp)$/i.test(entry.filename) &&
    entry.freedAt === undefined &&
    entry.changed !== true &&
    (entry.marks === undefined || entry.marks.over === true)
  );
}

export type MarkStoredInput = { id: string; evidence: number; marks: unknown } & Performer;

// `marks` as the desk sends them for one picture, or null to take them all off.
export function markStored(
  project: Project,
  input: MarkStoredInput,
  now: Clock = systemClock,
): EvidenceRecord {
  return transaction(project.db, () => {
    const item = requireWritableItem(project.db, input.id);
    const entry = selectEvidence(project.db, item.id).find(({ id }) => id === input.evidence);
    if (!entry) {
      throw new OteaError('not_found', `${item.id} has no attached file #${input.evidence}`);
    }
    const turn = turnOf(typeOfItem(project, item).workflow, item.state);
    if (turn === 'none') {
      throw new OteaError('item_closed', `${item.id} is closed: its files take no more marks`);
    }
    if (input.actor.kind !== 'human' || !mayMark(entry, turn)) {
      throw new OteaError(
        'forbidden',
        `#${entry.id} ${entry.filename} takes no marks: only a picture the person attached, stored with none drawn on it, takes them`,
      );
    }
    let marks: PictureMarks | undefined;
    if (input.marks !== null) {
      refuseChanged(project.dataDir, entry.sha256, entry.filename);
      const bytes = readFileSync(evidenceFile(project.dataDir, entry.sha256));
      const [checked] = checkMarks([{ filename: entry.filename, bytes, marks: input.marks }]);
      marks = checked && { ...checked, over: true };
    }
    // The same again is no new version: nobody is told twice.
    if (JSON.stringify(marks) === JSON.stringify(entry.marks)) return entry;
    insertEvidenceMarks(project.db, {
      evidence: entry.id,
      marks,
      actor: input.actor,
      channel: input.channel,
      at: now(),
    });
    return findEvidence(project.db, entry.id) ?? entry;
  });
}

// Who an item's marks are for: whoever holds it (even with its lease run out), else the agent that
// last handed it in.
type Reader = { holder?: string; live?: true; handedBy?: string };

function readersOf(ctx: Context, at: string): (item: string) => Reader {
  const leases = new Map(selectLeases(ctx.db).map(({ id, lease }) => [id, lease]));
  return (item) => {
    const lease = leases.get(item);
    if (lease) {
      return { holder: lease.holder, ...(activeLease(lease, at) ? { live: true as const } : {}) };
    }
    const handed = selectEvents(ctx.db, item).findLast(
      ({ type, data }) => type === 'released' && data.cause === 'handoff',
    );
    return handed ? { handedBy: String(handed.data.holder) } : {};
  };
}

// The versions this agent is for and was not given: marks, or their taking off where it was given
// some.
function pendingFor(ctx: Context, agent: string, at: string): (MarksVersion & { held: boolean })[] {
  const latest = selectLatestMarks(ctx.db);
  if (latest.length === 0) return [];
  const readers = readersOf(ctx, at);
  return latest.flatMap((version) => {
    const { holder, handedBy } = readers(version.item);
    if (holder !== agent && handedBy !== agent) return [];
    if (selectMarksTold(ctx.db, version.version).includes(agent)) return [];
    if (!version.marks && !wasGivenMarks(ctx.db, version.evidence, agent)) return [];
    return [{ ...version, held: holder === agent }];
  });
}

// What an agent is told at its next command, the person's words in it, and `told`, called once it
// was given.
export type MarksToTell = { lines: string[]; words: string[]; told: () => void };

export function marksToTell(
  project: Project,
  agent: string,
  now: Clock = systemClock,
): MarksToTell {
  const at = now();
  const pending = pendingFor(project, agent, at);
  const lines = pending.flatMap((version) => {
    const who = version.held ? `${version.item}: ` : `${version.item}, which you handed in: `;
    const named = `#${version.evidence} ${version.filename}`;
    if (!version.marks) return [`${who}the person took their marks off ${named}.`];
    const entry = findEvidence(project.db, version.evidence);
    const path = entry && evidenceReadPath(project.dataDir, entry, project.db);
    const again = wasGivenMarks(project.db, version.evidence, agent);
    const what = again ? 'changed their marks on a picture' : 'marked a picture';
    return [
      `${who}the person ${what} (${named}${path === undefined ? '' : `: ${path}`})`,
      ...markLines(version.marks, '  '),
    ];
  });
  return {
    lines,
    words: pending.flatMap(({ marks }) => marks?.marks.map(({ text }) => text) ?? []),
    told: () => {
      for (const { version } of pending) insertMarksTold(project.db, version, agent, at);
    },
  };
}

// The agent was given the item with the marks its pictures have now (show, next): not said again.
export function marksSeen(
  ctx: Context,
  agent: string,
  item: string,
  now: Clock = systemClock,
): void {
  for (const { version, marks, item: of } of selectLatestMarks(ctx.db)) {
    if (of === item && marks) insertMarksTold(ctx.db, version, agent, now());
  }
}

// What ends the wait of an agent for work: marks on a picture of an item it holds.
export function marksWaiting(
  ctx: Context,
  agent: string,
  now: Clock = systemClock,
): { item: string; unanswered: number[]; notes: []; text: string } | undefined {
  const held = pendingFor(ctx, agent, now()).find((version) => version.held);
  if (!held) return undefined;
  const text = `${held.item}: the person marked a picture of it, or changed what was marked: otea show ${held.item}`;
  return { item: held.item, unanswered: [], notes: [], text };
}

// What the desk says of who has the marks of a file, from the same record that decides who is told.
export type MarksSeen =
  { state: 'given' | 'next' | 'done'; agent: string } | { state: 'waits' | 'unread' };

// The files of an item's page, each saying whether the person may mark it and, once they did after
// it was stored, who has those marks.
export function presentMarks(
  ctx: Context,
  item: { id: string; turn: Turn },
  evidence: readonly EvidenceRecord[],
  now: Clock = systemClock,
): (EvidenceRecord & { markable?: true; marksSeen?: MarksSeen })[] {
  const latest = new Map(
    selectLatestMarks(ctx.db)
      .filter((version) => version.item === item.id && version.marks)
      .map((version) => [version.evidence, version.version]),
  );
  const reader = latest.size > 0 ? readersOf(ctx, now())(item.id) : {};
  return evidence.map((entry) => {
    const version = latest.get(entry.id);
    const marksSeen =
      version === undefined
        ? undefined
        : whoHas(selectMarksTold(ctx.db, version), reader, item.turn);
    return {
      ...entry,
      ...(mayMark(entry, item.turn) ? { markable: true as const } : {}),
      ...(marksSeen ? { marksSeen } : {}),
    };
  });
}

function whoHas(told: readonly string[], reader: Reader, turn: Turn): MarksSeen {
  const holder = turn !== 'none' && reader.live ? reader.holder : undefined;
  if (holder !== undefined && !told.includes(holder)) return { state: 'next', agent: holder };
  const [last] = told;
  if (holder !== undefined || last !== undefined) {
    return { state: 'given', agent: holder ?? (last as string) };
  }
  if (turn === 'none') return { state: 'unread' };
  return reader.handedBy === undefined
    ? { state: 'waits' }
    : { state: 'done', agent: reader.handedBy };
}
