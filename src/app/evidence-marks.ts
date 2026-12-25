import { readFileSync } from 'node:fs';
import type { Performer } from '../core/authority.ts';
import { OteaError } from '../core/errors.ts';
import { OTEA_ACTOR } from '../core/item.ts';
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
import { evidenceFile, evidenceReadPath, refuseChanged, removableFiles } from './evidence.ts';
import { type Clock, requireWritableItem, systemClock } from './items.ts';
import { leftAt } from './presence.ts';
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

// `version`: which marks of the file the person was looking at (0: none since it was stored); they
// are refused over newer ones.
export type MarkStoredInput = {
  id: string;
  evidence: number;
  marks: unknown;
  version?: number;
} & Performer;

// The marks of a file now are version `marksVersion`.
export type Versioned = EvidenceRecord & { marksVersion: number };

const versionOf = (ctx: Context, evidence: number): number =>
  selectLatestMarks(ctx.db).find((each) => each.evidence === evidence)?.version ?? 0;

// `marks` as the desk sends them for one picture, or null to take them all off.
export function markStored(
  project: Project,
  input: MarkStoredInput,
  now: Clock = systemClock,
): Versioned {
  return transaction(project.db, () => {
    const item = requireWritableItem(project.db, input.id);
    const entry = selectEvidence(project.db, item.id).find(({ id }) => id === input.evidence);
    if (!entry) {
      throw new OteaError('not_found', `${item.id} has no attached file #${input.evidence}`);
    }
    const turn = turnOf(typeOfItem(project, item).workflow, item.state);
    if (turn === 'none') {
      throw new OteaError('item_closed', `${item.id} is closed: its files take no more marks`, {
        kind: 'closed',
        item: item.id,
      });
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
    const on = versionOf(project, entry.id);
    // The same again is no new version: nobody is told twice.
    if (JSON.stringify(marks) === JSON.stringify(entry.marks)) {
      return { ...entry, marksVersion: on };
    }
    if (input.version !== undefined && input.version !== on) {
      throw new OteaError('marks_moved', `The marks of #${entry.id} changed meanwhile`, {
        kind: 'marks_moved',
        item: item.id,
      });
    }
    insertEvidenceMarks(project.db, {
      evidence: entry.id,
      marks,
      actor: input.actor,
      channel: input.channel,
      at: now(),
    });
    const kept = findEvidence(project.db, entry.id) ?? entry;
    return { ...kept, marksVersion: versionOf(project, entry.id) };
  });
}

// Who an item's marks are for: whoever holds it (even with its lease run out), else the agent that
// last handed it in. What Otea holds and hands in itself, to do the paperwork, is no reader's: the
// marks stay with the agent that did the work.
type Reader = { holder?: string; live?: true; handedBy?: string };

function readersOf(ctx: Context, at: string): (item: string) => Reader {
  const leases = new Map(selectLeases(ctx.db).map(({ id, lease }) => [id, lease]));
  return (item) => {
    const lease = leases.get(item);
    if (lease && lease.holder !== OTEA_ACTOR.name) {
      return { holder: lease.holder, ...(activeLease(lease, at) ? { live: true as const } : {}) };
    }
    const handed = selectEvents(ctx.db, item).findLast(
      ({ type, data }) =>
        type === 'released' && data.cause === 'handoff' && data.holder !== OTEA_ACTOR.name,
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

// What an agent is told at its next command, the person's words in it, the `versions` that answer
// gives it, and `told`, called once the answer was given (with a handle that is open by then).
export type MarksToTell = {
  lines: string[];
  words: string[];
  versions: number[];
  told: (ctx: Context) => void;
};

// `shown`: an item the command gives the agent with the marks on its pictures (show, next), which
// are not listed again. `carried`: versions an answer of this command already holds and counts once it
// is out (a question that goes on to its wait).
export function marksToTell(
  project: Project,
  agent: string,
  shown?: string,
  carried: readonly number[] = [],
  now: Clock = systemClock,
): MarksToTell {
  const at = now();
  const given = selectLatestMarks(project.db)
    .filter(({ item, marks }) => item === shown && marks)
    .map(({ version }) => version);
  const pending = pendingFor(project, agent, at).filter(
    ({ version }) => !given.includes(version) && !carried.includes(version),
  );
  const versions = [...given, ...pending.map(({ version }) => version)];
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
    versions,
    told: (ctx) => {
      for (const version of versions) insertMarksTold(ctx.db, version, agent, at);
    },
  };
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

// The files of an item's page, each saying whether the person may mark it or take it off and, once they did after
// it was stored, who has those marks.
export function presentMarks(
  ctx: Context,
  item: { id: string; turn: Turn },
  evidence: readonly EvidenceRecord[],
  now: Clock = systemClock,
): (EvidenceRecord & {
  markable?: true;
  removable?: true;
  marksVersion?: number;
  marksSeen?: MarksSeen;
})[] {
  const removable = removableFiles(ctx, item, evidence);
  const versions = selectLatestMarks(ctx.db).filter((version) => version.item === item.id);
  const latest = new Map(
    versions.filter(({ marks }) => marks).map(({ evidence, version }) => [evidence, version]),
  );
  const reader = latest.size > 0 ? readersOf(ctx, now())(item.id) : {};
  // A holder whose session ended has no next command, as Stuck judges it (app/items.ts).
  const gone = reader.holder !== undefined && leftAt(ctx.db, reader.holder, now) !== null;
  return evidence.map((entry) => {
    const version = latest.get(entry.id);
    const marksSeen =
      version === undefined
        ? undefined
        : whoHas(selectMarksTold(ctx.db, version), reader, item.turn, gone);
    const marksVersion = versions.find(({ evidence }) => evidence === entry.id)?.version;
    return {
      ...entry,
      ...(mayMark(entry, item.turn) ? { markable: true as const } : {}),
      ...(removable.has(entry.id) ? { removable: true as const } : {}),
      ...(marksVersion ? { marksVersion } : {}),
      ...(marksSeen ? { marksSeen } : {}),
    };
  });
}

// Only the holder, or else the one that handed the item in, counts: another agent that looked at it
// (the assistant, a reviewer) takes nobody's place.
function whoHas(told: readonly string[], reader: Reader, turn: Turn, gone: boolean): MarksSeen {
  const own = reader.holder ?? reader.handedBy;
  if (own !== undefined && told.includes(own)) return { state: 'given', agent: own };
  if (turn !== 'none' && reader.live && !gone) return { state: 'next', agent: own as string };
  if (turn === 'none') return { state: 'unread' };
  return reader.handedBy === undefined
    ? { state: 'waits' }
    : { state: 'done', agent: reader.handedBy };
}
