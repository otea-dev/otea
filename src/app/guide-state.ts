import type { DatabaseSync } from 'node:sqlite';
import {
  GUIDE_CHAIN,
  GUIDE_GAP_MS,
  GUIDE_IDS,
  GUIDE_RESERVE_MS,
  GUIDE_SOON,
  type GuideClaim,
  type GuideId,
  type GuideSeen,
  type GuideView,
  isGuideId,
} from '../core/guide.ts';
import { transaction } from '../store/database.ts';
import {
  clearGuideSeen,
  insertGuideRead,
  insertGuideSeen,
  selectGuide,
  selectGuideRead,
  selectGuideSeen,
  updateGuideEnabled,
  updateGuideReserved,
  updateGuideTold,
  updateGuideUpdated,
} from '../store/machine.ts';
import { KNOWN } from './guide-known.ts';
import type { Project } from './project.ts';

// What the person has seen of the on-screen guide and whether it is on: theirs, so kept for this
// computer (machine.db) and read by every tab, project, the app and a paired phone alike. Only the
// signed-in desk and a paired phone write it, through the server's routes: no command and no tool of
// an agent reaches it. Each write names a moment of the list (src/core/guide.ts) or nothing.

// The gigabyte moment is told once for each project, so what was seen of it is kept under the
// project's own name (`space:<id>`); every other moment is the computer's.
const seenKey = (id: GuideId, project: string | undefined) =>
  id === 'space' ? `space:${project ?? ''}` : id;

export function guideView(machine: DatabaseSync, now = new Date(), project?: string): GuideView {
  const row = selectGuide(machine);
  const seen: GuideSeen[] = [];
  for (const each of selectGuideSeen(machine)) {
    const id = each.moment === seenKey('space', project) ? 'space' : each.moment;
    if (isGuideId(id)) seen.push({ id, at: each.at, how: each.how });
  }
  return {
    on: row.enabled,
    seen,
    lastToldAt: row.lastToldAt,
    updated: row.updated,
    now: now.toISOString(),
  };
}

// The history of each project is read once for each moment (`guide_read`): the first time the guide
// looks at the project, and again only for a moment a later version adds. A project that could not be
// opened at that look (an unplugged drive, a database in use) is not passed here, and one whose read
// failed is not marked, so both are read when they can be; a project added later is read when it
// first shows. A moment the person has lived in any project is taken as seen (`known`) and never told;
// a project with no history takes none, and one that has history but not this moment lets it be told
// when its thing comes. `updated` marks a computer where anything was found lived: the desk then shows
// one moment per visit (never a burst).
export function judgeHistory(
  machine: DatabaseSync,
  projects: () => Iterable<Project>,
  now = new Date(),
): void {
  const at = now.toISOString();
  let found = false;
  for (const project of projects()) {
    const id = project.identity.id;
    const read = new Set(selectGuideRead(machine, id));
    const open = GUIDE_IDS.filter((moment) => !read.has(moment));
    if (open.length === 0) continue;
    const lived: GuideId[] = [];
    const done: GuideId[] = [];
    for (const moment of open) {
      try {
        if (KNOWN[moment](project)) lived.push(moment);
        done.push(moment);
      } catch {
        // A read that failed says nothing and is tried again, never taken as «no».
      }
    }
    transaction(machine, () => {
      for (const moment of lived) insertGuideSeen(machine, moment, at, 'known');
      for (const moment of done) insertGuideRead(machine, id, moment, at);
    });
    if (lived.length > 0) found = true;
  }
  if (found) updateGuideUpdated(machine, true);
}

export function setGuideOn(machine: DatabaseSync, on: boolean): void {
  updateGuideEnabled(machine, on);
}

// «Mostrarlas de nuevo»: every moment is unseen again, the ones known from the history included
// (the person asked for them all); what was read stays read.
export function rearmGuide(machine: DatabaseSync): void {
  clearGuideSeen(machine);
}

// A page asks to tell a moment: it is only reserved, for GUIDE_RESERVE_MS, so two pages open at once
// (a tab and a phone) never both show it, and it is not seen until the page says the box was really
// up (`confirmMoment`). It is refused when the guide is off, when the moment was seen (told or known),
// when another is reserved, or when another was told less than GUIDE_GAP_MS ago (unless this one
// follows it with «Seguir», `after`). A reservation nobody confirms (the box went away unseen, the
// page was closed) runs out by itself, or is given back at once (`releaseMoment`), and holds no gap.
// `asked`: the person asked to be shown where it is (the guide's page): shown whatever the rest says,
// and seen only when it was really seen, like any other.
export function claimMoment(
  machine: DatabaseSync,
  id: GuideId,
  after: GuideId | undefined,
  now = new Date(),
  asked = false,
  project?: string,
): GuideClaim {
  const outcome = transaction(machine, (): Pick<GuideClaim, 'claimed' | 'why'> => {
    if (asked) return { claimed: true };
    const row = selectGuide(machine);
    if (!row.enabled) return { claimed: false, why: 'off' };
    if (selectGuideSeen(machine).some(({ moment }) => moment === seenKey(id, project)))
      return { claimed: false, why: 'seen' };
    const held = row.reservedAt === null ? undefined : now.getTime() - Date.parse(row.reservedAt);
    if (row.reservedId !== null && held !== undefined && held >= 0 && held < GUIDE_RESERVE_MS)
      return { claimed: false, why: 'busy' };
    const last = row.lastToldAt === null ? undefined : Date.parse(row.lastToldAt);
    const chained =
      (after !== undefined && row.lastToldId === after && GUIDE_CHAIN[after] === id) ||
      (row.lastToldId !== null && GUIDE_SOON[row.lastToldId as GuideId] === id);
    if (last !== undefined && now.getTime() - last < GUIDE_GAP_MS && !chained)
      return { claimed: false, why: 'soon' };
    updateGuideReserved(machine, id, now.toISOString());
    return { claimed: true };
  });
  return { ...outcome, view: guideView(machine, now, project) };
}

// The page says the box was really seen: up long enough to be read, or the person acted on it. Only
// then the moment is seen and the gap begins. One shown because the person asked (`asked`) is seen too
// but holds no gap for the others. `known`: the page says the person had already done the thing (a
// fact only the device holds, such as pressing the lanes' button): it is seen, never shown, and holds
// no gap. Written once however many pages say it.
export function confirmMoment(
  machine: DatabaseSync,
  id: GuideId,
  now = new Date(),
  how: 'told' | 'asked' | 'known' = 'told',
  project?: string,
): GuideView {
  transaction(machine, () => {
    const at = now.toISOString();
    const first = insertGuideSeen(
      machine,
      seenKey(id, project),
      at,
      how === 'known' ? 'known' : 'told',
    );
    const row = selectGuide(machine);
    if (first && how === 'told') updateGuideTold(machine, id, at);
    if (row.reservedId === id) updateGuideReserved(machine, null, null);
  });
  return guideView(machine, now, project);
}

// The box went away unseen (its thing left, something opened over it, the claim failed): the
// reservation is given back so the moment comes again, and no gap is owed.
export function releaseMoment(
  machine: DatabaseSync,
  id: GuideId,
  now = new Date(),
  project?: string,
): GuideView {
  transaction(machine, () => {
    if (selectGuide(machine).reservedId === id) updateGuideReserved(machine, null, null);
  });
  return guideView(machine, now, project);
}
