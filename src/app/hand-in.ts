import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isClosed, positionOf } from '../core/board/engine.ts';
import { drawLimit, entryOf, parsedDiff } from '../core/diff-index.ts';
import { factsKindOf } from '../core/facts.ts';
import {
  type HandInItem,
  type Mark,
  markIn,
  markKey,
  NO_MARK,
  type Progress,
  progressOf,
  progressText,
} from '../core/hand-in.ts';
import { changeOf, type Pairing, pairRounds } from '../core/pairing.ts';
import { blindModulesOf } from '../core/placement.ts';
import { type EvidenceRecord, selectEvidence } from '../store/queries.ts';
import { typeOfItem } from './collections.ts';
import { withBoxes } from './diagrams.ts';
import { evidenceFile, isChanged } from './evidence.ts';
import { factsOf } from './facts.ts';
import { handInId, handInIdOf, newestRound, roundsOfItem } from './hand-in-rounds.ts';
import { type ItemView, requireItem } from './items.ts';
import { liveBoardOf } from './next.ts';
import { noteStage } from './notes.ts';
import { openedFiles } from './opened.ts';
import type { Project } from './project.ts';
import { responsiveFileIds, responsiveOf } from './responsive.ts';
import { marksOf } from './review-marks.ts';

// The hand-in of a round, as one reading (GET /api/items/:id/hand-in): what the agent delivered in it,
// each file with the file of the round before it answers (core/pairing.ts, the one pairing the desk and
// the phone share), whether its bytes changed, a cheap size of the change, and what the person has
// judged of it. `otea show` says the same count of it.

export type HandIn = {
  item: string;
  // The hand-off read, told from every other (app/hand-in-rounds.ts): what an approval or a
  // send-back of this reading is of.
  handoff: string;
  // The round read, the one before it (none in the first), and every round handed in.
  round: number;
  earlier?: number;
  rounds: number[];
  items: HandInItem[];
  // What a note written now would be: a review comment or a note to the agent at work; absent where
  // no note goes. A phone that keeps a note says it, so it lands on no other (app/notes.ts).
  notes?: 'review' | 'work';
  // Files of the round before that nothing of this round answers.
  gone: { evidence: number; filename: string; kind: string }[];
  progress: Progress;
};

// Larger than this is not read to count its lines: a cheap size is cheap.
const COUNT_LIMIT = 2 * 1024 * 1024;

// The lines a diff adds and removes, counted without parsing it.
function diffLines(dataDir: string, sha256: string, size: number) {
  // Nothing is counted of what is no longer the file handed in.
  if (size > COUNT_LIMIT || isChanged(dataDir, { sha256 })) return {};
  try {
    const text = readFileSync(evidenceFile(dataDir, sha256), 'utf8');
    let plus = 0;
    let minus = 0;
    for (const line of text.split('\n')) {
      if (line.startsWith('+') && !line.startsWith('+++')) plus += 1;
      else if (line.startsWith('-') && !line.startsWith('---')) minus += 1;
    }
    return { plus, minus };
  } catch {
    return {};
  }
}

// The files of a diff too large for the review to draw (the views' own limit), each told by its path
// and its lines. Kept by the diff's bytes, which never change.
const hugeByDiff = new Map<string, readonly string[]>();
function hugeFiles(dataDir: string, file: EvidenceRecord): readonly string[] {
  const limit = drawLimit(file.filename);
  // As with its lines: nothing is read of what is no longer the file handed in.
  if (file.kind !== 'diff' || file.size <= limit || isChanged(dataDir, file)) return [];
  const known = hugeByDiff.get(file.sha256);
  if (known) return known;
  try {
    const { files } = parsedDiff(readFileSync(evidenceFile(dataDir, file.sha256), 'utf8'));
    const found = files.flatMap((one) => {
      const { path, size } = entryOf(one, undefined);
      // A diff of one file is offered whole by the weight of the diff itself.
      if (size <= limit && files.length > 1) return [];
      return [`${path}\n${createHash('sha1').update(JSON.stringify(one.hunks)).digest('hex')}`];
    });
    hugeByDiff.set(file.sha256, found);
    return found;
  } catch {
    // Freed or unreadable: the review says so itself.
    return [];
  }
}

export function handInOf(ctx: Project, id: string, wanted?: number): HandIn {
  const item = requireItem(ctx.db, id);
  const rounds = roundsOfItem(ctx, item);
  const round = wanted ?? newestRound(ctx, item);
  const at = rounds.findIndex(({ n }) => n === round);
  const read = rounds[at];
  const before = at > 0 ? rounds[at - 1] : undefined;
  // A Width Lens report's files are the Responsive card's, not the item's (showItem): counted here
  // they would stay «not seen» for good, since the review has no file to draw them from.
  const card =
    responsiveOf(ctx, item.id) === undefined ? new Set<number>() : responsiveFileIds(ctx, item.id);
  const ofItem = (list: readonly EvidenceRecord[]) => list.filter(({ id: f }) => !card.has(f));
  const files = ofItem(read?.evidence ?? []);
  // The files of a part judged blind are paired with nothing: the old side must not show.
  const blind = blindModulesOf(typeOfItem(ctx, item).layout);
  const shut = (file: { module: string | null }) => file.module !== null && blind.has(file.module);
  const pairs: Pairing<EvidenceRecord>[] = [
    ...pairRounds(
      withBoxes(
        ctx,
        ofItem(before?.evidence ?? []).filter((file) => !shut(file)),
      ),
      withBoxes(
        ctx,
        files.filter((file) => !shut(file)),
      ),
    ),
    ...files.filter(shut).map((after) => ({ after, how: 'none' as const })),
  ];
  const rows = marksOf(ctx, item.id);
  const opened = new Set(openedFiles(ctx, item.id));
  // A file opened in the reader is seen, whatever its copy: by its bytes.
  const had = selectEvidence(ctx.db, item.id).filter(({ id: file }) => opened.has(file));
  const openedKeys = new Set(had.map(markKey));
  // What the person has had in hand, of any round: every file of the diffs opened or downloaded.
  const hadHuge = new Set(had.flatMap((file) => hugeFiles(ctx.dataDir, file)));
  const markOf = (file: { id: number; sha256: string }): Mark => {
    const key = markKey(file);
    const said = markIn(rows, key, round);
    if (said.seen || !openedKeys.has(key)) return said;
    return { ...NO_MARK, ...said, seen: true };
  };
  const items = pairs.flatMap((pair): HandInItem[] => {
    const { after, before: was } = pair;
    if (!after) return [];
    const closed = shut(after);
    const change = closed ? 'blind' : before === undefined ? 'new' : changeOf(pair);
    const sized = after.kind === 'diff' ? diffLines(ctx.dataDir, after.sha256, after.size) : {};
    const unshown = closed
      ? 0
      : hugeFiles(ctx.dataDir, after).filter((file) => !hadHuge.has(file)).length;
    return [
      {
        evidence: after.id,
        filename: after.filename,
        kind: after.kind,
        module: after.module,
        role: after.role,
        sha256: after.sha256,
        size: after.size,
        change,
        changed: change !== 'same',
        ...(closed ? { blind: true as const } : {}),
        how: pair.how,
        ...(was && before
          ? {
              counterpart: {
                evidence: was.id,
                filename: was.filename,
                round: before.n,
                sha256: was.sha256,
                size: was.size,
              },
            }
          : {}),
        delta: { bytes: after.size - (was?.size ?? 0), ...sized },
        mark: markOf(after),
        facts: factsOf(ctx, after.sha256, factsKindOf(after.kind, after.filename)),
        ...(unshown > 0 ? { unshown } : {}),
      },
    ];
  });
  const gone = pairs.flatMap(({ before: was, after }) =>
    !after && was ? [{ evidence: was.id, filename: was.filename, kind: was.kind }] : [],
  );
  const stage = noteStage(ctx, item);
  return {
    item: item.id,
    ...(stage ? { notes: stage.phase } : {}),
    handoff: read ? handInId(read) : handInIdOf(ctx, item),
    round,
    ...(before ? { earlier: before.n } : {}),
    rounds: rounds.map(({ n }) => n),
    items,
    gone,
    progress: progressOf(items),
  };
}

// What `otea show` says of the person's review: the round under review and how many of its files they
// have not seen (the one count, core/hand-in.ts). Said only while a round waits for their review: the
// item is on their turn at a review (not for a question of an agent's, nor a wait on someone else) and
// the round has files.
export function reviewSummary(
  ctx: Project,
  shown: Pick<ItemView, 'id' | 'turn' | 'state' | 'asks' | 'waitingOn'>,
): { round: number; progress: Progress; text: string } | undefined {
  if (shown.turn !== 'human' || shown.asks !== undefined || shown.waitingOn) return undefined;
  const item = requireItem(ctx.db, shown.id);
  const at = positionOf(item.state);
  if (liveBoardOf(ctx, item.collection) && (isClosed(at) || at.phase !== 'review'))
    return undefined;
  const hand = handInOf(ctx, shown.id);
  if (hand.items.length === 0) return undefined;
  return {
    round: hand.round,
    progress: hand.progress,
    text: `Review of round ${hand.round}: ${progressText(hand.progress)} (the person's marks, kept on the desk and the phone; they stop nothing)`,
  };
}
