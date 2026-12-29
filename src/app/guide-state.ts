import type { DatabaseSync } from 'node:sqlite';
import {
  GUIDE_IDS,
  GUIDE_RESERVE_MS,
  type GuideClaim,
  type GuideId,
  type GuideSeen,
  type GuideView,
  heldByGap,
  isDeviceMoment,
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
  selectPreference,
  updateGuideEnabled,
  updateGuideReserved,
  updateGuideTold,
  updateGuideUpdated,
  upsertPreference,
} from '../store/machine.ts';
import { KNOWN, usedBeforeGuide } from './guide-known.ts';
import type { Project } from './project.ts';

// What the person has seen of the on-screen guide and whether it is on: theirs, so kept for this
// computer (machine.db) and read by every tab, project, the app and a paired phone alike. Only the
// signed-in desk and a paired phone write it, through the server's routes: no command and no tool of
// an agent reaches it. Each write names a moment of the list (src/core/guide.ts) or nothing.

// The gigabyte moment is told once for each project, so what was seen of it is kept under the
// project's own name (`space:<id>`); every other moment is the computer's.
const seenKey = (id: GuideId, project: string | undefined) =>
  id === 'space' ? `space:${project ?? ''}` : id;

// The one question put to who used Otea before it had guides (GUIDE_SINCE): leave them on, or off.
// It is kept with the person's other choices (preferences), so no schema version moves and an older
// `otea` still on the PATH opens the file as before.
const OLDER = 'guide.older';
const DECIDED = 'guide.decided';
// The row of `guide_read` that says a project's dates were looked at.
const BEFORE_GUIDE = 'before-guide';
// What holds the question for one page while its box is up, in the reservation of the moments.
const questionOf = (page: string) => `ask:${page}`;

// They answered, used the switch, brought the boxes back or opened the guide's page: never asked.
function decide(machine: DatabaseSync, now: Date): void {
  if (selectPreference(machine, DECIDED) === undefined)
    upsertPreference(machine, DECIDED, now.toISOString());
}

// Whether the question is still to be answered. What the history says was judged once, at the first
// look that read a project's dates (`judgeHistory`); the rest is what stands now: the guide on, no box
// ever shown to them and nothing decided.
function asking(machine: DatabaseSync): boolean {
  if (selectPreference(machine, DECIDED) !== undefined) return false;
  if (selectPreference(machine, OLDER) !== '1') return false;
  const row = selectGuide(machine);
  if (!row.enabled || row.lastToldAt !== null) return false;
  return !selectGuideSeen(machine).some(({ how }) => how === 'told');
}

// Another page's box holds the guide: a reservation that has not run out.
function held(machine: DatabaseSync, now: Date): string | undefined {
  const { reservedId, reservedAt } = selectGuide(machine);
  if (reservedId === null || reservedAt === null) return undefined;
  const age = now.getTime() - Date.parse(reservedAt);
  return age >= 0 && age < GUIDE_RESERVE_MS ? reservedId : undefined;
}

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
    lastToldId: row.lastToldId,
    updated: row.updated,
    now: now.toISOString(),
    ...(asking(machine) ? { ask: true } : {}),
  };
}

// The history of each project is read once for each moment (`guide_read`): the first time the guide
// looks at the project, and again only for a moment a later version adds. A project that could not be
// opened at that look (an unplugged drive, a database in use) is not passed here, and one whose read
// failed is not marked, so both are read when they can be; a project added later is read when it
// first shows. A moment the person has lived in any project is taken as seen (`known`) and never told;
// a project with no history takes none, and one that has history but not this moment lets it be told
// when its thing comes. `updated` marks a computer where anything was found lived: the desk then shows
// one moment per visit (never a burst). The first look that reads a project's dates also says for good
// whether this person used Otea before it had guides (`asking`): a project added later does not change
// it. A computer with a history and nothing `known` left had «Mostrarlas de nuevo» pressed on a version
// that kept no other mark of it.
export function judgeHistory(
  machine: DatabaseSync,
  projects: () => Iterable<Project>,
  now = new Date(),
): void {
  const at = now.toISOString();
  let found = false;
  const dated: string[] = [];
  let older = false;
  for (const project of projects()) {
    const id = project.identity.id;
    const read = new Set(selectGuideRead(machine, id));
    const open = GUIDE_IDS.filter((moment) => !read.has(moment));
    const undated = !read.has(BEFORE_GUIDE);
    if (open.length === 0 && !undated) continue;
    const lived: GuideId[] = [];
    const done: string[] = [];
    for (const moment of open) {
      try {
        if (KNOWN[moment](project)) lived.push(moment);
        done.push(moment);
      } catch {
        // A read that failed says nothing and is tried again, never taken as «no».
      }
    }
    if (undated) {
      try {
        if (usedBeforeGuide(project)) older = true;
        dated.push(id);
      } catch {
        // The same: read again at the next look.
      }
    }
    transaction(machine, () => {
      for (const moment of lived) insertGuideSeen(machine, moment, at, 'known');
      for (const moment of done) insertGuideRead(machine, id, moment, at);
    });
    if (lived.length > 0) found = true;
  }
  if (found) updateGuideUpdated(machine, true);
  if (dated.length === 0) return;
  // Kept together, so a project is never marked as dated with its verdict lost.
  transaction(machine, () => {
    for (const id of dated) insertGuideRead(machine, id, BEFORE_GUIDE, at);
    if (selectPreference(machine, OLDER) !== undefined) return;
    const lived =
      selectGuide(machine).updated && selectGuideSeen(machine).some(({ how }) => how === 'known');
    upsertPreference(machine, OLDER, older && lived ? '1' : '0');
  });
}

export function setGuideOn(machine: DatabaseSync, on: boolean, now = new Date()): void {
  transaction(machine, () => {
    updateGuideEnabled(machine, on);
    decide(machine, now);
  });
}

// «Mostrarlas de nuevo»: every moment is unseen again, the ones known from the history included
// (the person asked for them all); what was read stays read.
export function rearmGuide(machine: DatabaseSync, now = new Date()): void {
  transaction(machine, () => {
    clearGuideSeen(machine);
    decide(machine, now);
  });
}

// The person opened the guide's page: they know of the guides, and are not asked.
export function guideOpened(machine: DatabaseSync, now = new Date()): void {
  transaction(machine, () => decide(machine, now));
}

// A page asks to put the question up, and asks again while its box stands: only one page has it at a
// time (a tab, the app, a phone), for GUIDE_RESERVE_MS from its last word.
export function claimGuideQuestion(
  machine: DatabaseSync,
  page: string,
  now = new Date(),
): GuideClaim {
  const outcome = transaction(machine, (): Pick<GuideClaim, 'claimed' | 'why'> => {
    if (!asking(machine)) return { claimed: false, why: 'seen' };
    const holder = held(machine, now);
    if (holder !== undefined && holder !== questionOf(page)) return { claimed: false, why: 'busy' };
    updateGuideReserved(machine, questionOf(page), now.toISOString());
    return { claimed: true };
  });
  return { ...outcome, view: guideView(machine, now) };
}

// The box of the question went away unanswered (something opened over it, the page closed).
export function releaseGuideQuestion(
  machine: DatabaseSync,
  page: string,
  now = new Date(),
): GuideView {
  transaction(machine, () => {
    if (selectGuide(machine).reservedId === questionOf(page))
      updateGuideReserved(machine, null, null);
  });
  return guideView(machine, now);
}

// Their answer: `on` or off, or nothing for a box they closed, which leaves the guides as they are.
// Either way it is not asked again, and the box counts as one the guide told: the next moment keeps
// its gap.
export function answerGuideQuestion(
  machine: DatabaseSync,
  on: boolean | undefined,
  now = new Date(),
): GuideView {
  transaction(machine, () => {
    const pending = asking(machine);
    if (on !== undefined) updateGuideEnabled(machine, on);
    decide(machine, now);
    if (!pending) return;
    updateGuideTold(machine, 'ask', now.toISOString());
    updateGuideReserved(machine, null, null);
  });
  return guideView(machine, now);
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
    if (asking(machine)) return { claimed: false, why: 'ask' };
    if (selectGuideSeen(machine).some(({ moment }) => moment === seenKey(id, project)))
      return { claimed: false, why: 'seen' };
    if (held(machine, now) !== undefined) return { claimed: false, why: 'busy' };
    if (heldByGap({ at: row.lastToldAt, id: row.lastToldId }, id, now.getTime(), after))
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
// no gap. Written once however many pages say it. A device's own moment (`isDeviceMoment`) holds its
// gap and is never seen by the computer.
export function confirmMoment(
  machine: DatabaseSync,
  id: GuideId,
  now = new Date(),
  how: 'told' | 'asked' | 'known' = 'told',
  project?: string,
): GuideView {
  transaction(machine, () => {
    const at = now.toISOString();
    const first =
      isDeviceMoment(id) ||
      insertGuideSeen(machine, seenKey(id, project), at, how === 'known' ? 'known' : 'told');
    // Told of the returned item here, they met the line of the rounds with it: no news of it later.
    // One known by their history learnt the rounds before there was one, and still gets it.
    if (id === 'round2' && how !== 'known')
      insertGuideSeen(machine, seenKey('rounds', project), at, 'known');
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
