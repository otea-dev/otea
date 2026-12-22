import { stepById } from '../core/board/model.ts';
import {
  type HandedIn,
  type Shot,
  type ShotFinding,
  type Sized,
  shotFindings,
} from '../core/board/shots-advice.ts';
import { blindModulesOf } from '../core/placement.ts';
import { type EvidenceRecord, type ItemRecord, selectEvidence } from '../store/queries.ts';
import { typeOfItem } from './collections.ts';
import type { Context } from './context.ts';
import { factsOf } from './facts.ts';
import { roundsOfItem } from './hand-in-rounds.ts';
import { requireItem } from './items.ts';
import { liveBoardOf } from './next.ts';
import { responsiveFileIds, responsiveOf } from './responsive.ts';

// The captures of an item as next and the hand-in read them (core/board/shots-advice.ts): the
// pictures the review compares, with the sizes read from their headers. A part judged blind is
// compared with nothing, and a Width Lens report's files are its card's.
function shotsIn(ctx: Context, item: ItemRecord, files: readonly EvidenceRecord[]): Shot[] {
  const blind = blindModulesOf(typeOfItem(ctx, item).layout);
  const card =
    responsiveOf(ctx, item.id) === undefined ? new Set<number>() : responsiveFileIds(ctx, item.id);
  return files.flatMap((file): Shot[] => {
    if (file.kind !== 'image' || card.has(file.id)) return [];
    if (file.module !== null && blind.has(file.module)) return [];
    const { width, height } = factsOf(ctx, file.sha256, 'image');
    const { id, filename, sha256, role, module } = file;
    return [{ id, filename, sha256, kind: 'image', role, module, width, height }];
  });
}

// The captures of the step's last round handed in, by part, with that round and step: what next asks
// to take again the same way, since the step's next review compares with them. Every file is listed,
// two of one name included; the same bytes once.
export function earlierCaptures(
  ctx: Context,
  item: ItemRecord,
): (HandedIn & { parts: Record<string, Sized[]> }) | undefined {
  const last = roundsOfItem(ctx, item).at(-1);
  const live = liveBoardOf(ctx, item.collection);
  const step = live && last?.step ? stepById(live.def, last.step)?.name : undefined;
  if (!last || step === undefined) return undefined;
  const byPart = new Map<string, Map<string, Sized>>();
  for (const shot of shotsIn(ctx, item, last.evidence)) {
    if (shot.module === null || /\.(gif|svg)$/i.test(shot.filename)) continue;
    const part = byPart.get(shot.module) ?? new Map<string, Sized>();
    part.set(shot.sha256, shot);
    byPart.set(shot.module, part);
  }
  const parts = Object.fromEntries([...byPart].map(([part, files]) => [part, [...files.values()]]));
  return { round: last.n, step, parts };
}

// What keeps each of the files just attached (`ids`) from being compared with the capture it
// follows. Read before the handoff that makes them a round. The files are attached by then: whatever
// fails here says nothing, and never fails the command.
export function shotAdvice(ctx: Context, id: string, ids: readonly number[]): ShotFinding[] {
  if (ids.length === 0) return [];
  try {
    const item = requireItem(ctx.db, id);
    const last = roundsOfItem(ctx, item).at(-1);
    const current = selectEvidence(ctx.db, item.id).filter(
      ({ createdAt, actor }) => actor.kind === 'agent' && createdAt > (last?.endedAt ?? ''),
    );
    const earlier = shotsIn(ctx, item, last?.evidence ?? []);
    return shotFindings(earlier, shotsIn(ctx, item, current), ids);
  } catch {
    return [];
  }
}
