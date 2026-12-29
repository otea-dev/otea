import { type GuideId, type GuideView, heldByGap } from '../../../src/core/guide.ts';
import { type GuideFacts, MOMENTS } from './moments.ts';

// Which moment the guide tells now, if any: one, from the one list, and never more than the rules
// allow. A pure judgement of what the desk knows; the host adds what only the page can say (whether
// the thing is on the screen, whether the instant is calm) through `onScreen`.
//
// - Off: none. And none while the person is still to be asked whether they want them (GuideAsk).
// - Seen (told, or known from the person's history): never again.
// - A moment of the computer only is never told on a phone.
// - Never right after another: GUIDE_GAP_MS between two moments, whichever page told the first, but
//   for the follow-ups of GUIDE_SOON (`heldByGap`, the server's own reading, so a page whose clock is
//   off is still refused).
// - A computer that had projects in use when the guide first looked (`updated`) shows the person
//   what they lack one moment per visit, never a burst; a new person's moments come when their things
//   do, a gap apart. The news of the line of the rounds is one a visit for them too.
// - The first of the list whose thing is in play and on the screen: the list is in the order a person
//   meets them.

export type Choosing = {
  guide: GuideView;
  facts: GuideFacts;
  now: number;
  // A moment was already told in this visit (this page, since it opened).
  toldThisVisit: boolean;
  // Its thing is on the screen: every name it lights has an element in sight.
  onScreen: (id: GuideId) => boolean;
};

export function choose({
  guide,
  facts,
  now,
  toldThisVisit,
  onScreen,
}: Choosing): GuideId | undefined {
  if (!guide.on || guide.ask) return undefined;
  if (guide.updated && toldThisVisit) return undefined;
  const seen = new Set(guide.seen.map(({ id }) => id));
  const last = { at: guide.lastToldAt, id: guide.lastToldId };
  for (const m of MOMENTS) {
    if (seen.has(m.id) || heldByGap(last, m.id, now)) continue;
    if (facts.phone && m.desk) continue;
    if (!m.due(facts) || (toldThisVisit && m.id === 'rounds')) continue;
    if (!onScreen(m.id)) continue;
    return m.id;
  }
  return undefined;
}

// Whether any moment is due and unseen (its thing in play), on screen or not: the host only keeps
// looking at the page while there is one.
export function waiting({ guide, facts }: Pick<Choosing, 'guide' | 'facts'>): boolean {
  if (!guide.on || guide.ask) return false;
  const seen = new Set(guide.seen.map(({ id }) => id));
  return MOMENTS.some((m) => !seen.has(m.id) && !(facts.phone && m.desk) && m.due(facts));
}
