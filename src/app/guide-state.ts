import type { DatabaseSync } from 'node:sqlite';
import {
  GUIDE_CHAIN,
  GUIDE_GAP_MS,
  GUIDE_IDS,
  type GuideClaim,
  type GuideId,
  type GuideSeen,
  type GuideView,
  isGuideId,
} from '../core/guide.ts';
import { transaction } from '../store/database.ts';
import {
  clearGuideSeen,
  insertGuideJudged,
  insertGuideSeen,
  selectGuide,
  selectGuideJudged,
  selectGuideSeen,
  updateGuideEnabled,
  updateGuideTold,
  updateGuideUpdated,
} from '../store/machine.ts';
import { KNOWN } from './guide-known.ts';
import type { Project } from './project.ts';

// What the person has seen of the on-screen guide and whether it is on: theirs, so kept for this
// computer (machine.db) and read by every tab, project, the app and a paired phone alike. Only the
// signed-in desk and a paired phone write it, through the server's routes: no command and no tool of
// an agent reaches it. Each write names a moment of the list (src/core/guide.ts) or nothing.

export function guideView(machine: DatabaseSync, now = new Date()): GuideView {
  const row = selectGuide(machine);
  const seen: GuideSeen[] = [];
  for (const each of selectGuideSeen(machine)) {
    if (isGuideId(each.moment)) seen.push({ id: each.moment, at: each.at, how: each.how });
  }
  return {
    on: row.enabled,
    seen,
    lastToldAt: row.lastToldAt,
    updated: row.updated,
    now: now.toISOString(),
  };
}

// The history is read once for each moment: the first time the guide looks at a computer, and again
// only for a moment added by a later version. A moment the person has lived in any project is taken
// as seen (`known`) and never told; a computer with no history takes none, and one that has projects
// in use but not this moment lets it be told when its thing comes. `updated` marks a computer whose
// first reading found anything lived: the desk then shows one moment per visit (never a burst).
export function judgeHistory(
  machine: DatabaseSync,
  projects: () => Iterable<Project>,
  now = new Date(),
): void {
  const judged = new Set(selectGuideJudged(machine));
  const open = GUIDE_IDS.filter((id) => !judged.has(id));
  if (open.length === 0) return;
  const first = judged.size === 0;
  const at = now.toISOString();
  const lived = new Set<GuideId>();
  for (const project of projects()) {
    for (const id of open) {
      if (lived.has(id)) continue;
      try {
        if (KNOWN[id](project)) lived.add(id);
      } catch {
        // A project that cannot be read says nothing about the person.
      }
    }
  }
  transaction(machine, () => {
    for (const id of open) {
      if (lived.has(id)) insertGuideSeen(machine, id, at, 'known');
      insertGuideJudged(machine, id, at);
    }
    if (first && lived.size > 0) updateGuideUpdated(machine, true);
  });
}

export function setGuideOn(machine: DatabaseSync, on: boolean): void {
  updateGuideEnabled(machine, on);
}

// «Que vuelvan a salir»: every moment is unseen again, the ones known from the history included
// (the person asked for them all); what was judged stays judged.
export function rearmGuide(machine: DatabaseSync): void {
  clearGuideSeen(machine);
}

// The desk's request to tell a moment, answered once and for all pages: it is told by whoever's claim
// is recorded first. Refused when the guide is off, when the moment was seen (told or known), or
// when another was told less than GUIDE_GAP_MS ago (unless this one follows it with «Seguir»,
// `after`). The same write that records it records when, so two tabs and a phone agree. `asked`: the
// person asked to be shown where it is (the guide's page): shown whatever the rest says, and seen
// from then on, so it does not come again by itself.
export function claimMoment(
  machine: DatabaseSync,
  id: GuideId,
  after: GuideId | undefined,
  now = new Date(),
  asked = false,
): GuideClaim {
  const outcome = transaction(machine, (): Pick<GuideClaim, 'claimed' | 'why'> => {
    const row = selectGuide(machine);
    if (asked) {
      const at = now.toISOString();
      if (insertGuideSeen(machine, id, at, 'told')) updateGuideTold(machine, id, at);
      return { claimed: true };
    }
    if (!row.enabled) return { claimed: false, why: 'off' };
    if (selectGuideSeen(machine).some(({ moment }) => moment === id))
      return { claimed: false, why: 'seen' };
    const last = row.lastToldAt === null ? undefined : Date.parse(row.lastToldAt);
    const chained = after !== undefined && row.lastToldId === after && GUIDE_CHAIN[after] === id;
    if (last !== undefined && now.getTime() - last < GUIDE_GAP_MS && !chained)
      return { claimed: false, why: 'soon' };
    const at = now.toISOString();
    insertGuideSeen(machine, id, at, 'told');
    updateGuideTold(machine, id, at);
    return { claimed: true };
  });
  return { ...outcome, view: guideView(machine, now) };
}
