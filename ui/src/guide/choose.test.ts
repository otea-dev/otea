import { describe, expect, it } from 'vitest';
import { GUIDE_GAP_MS, type GuideId, type GuideView } from '../../../src/core/guide.ts';
import { choose, waiting } from './choose.ts';
import type { GuideFacts } from './moments.ts';

const NOW = Date.parse('2026-12-20T10:00:00Z');

const quiet: GuideFacts = {
  phone: false,
  route: { view: 'toca' },
  noAssistant: false,
  assistantHere: false,
  agentsHere: false,
  ownBoards: false,
  onOwnBoard: false,
  firstBoard: undefined,
  heldHere: false,
  reviewHere: false,
  returnedHere: false,
  paperworkOffered: false,
  directOffer: false,
  quietHere: false,
  quietGone: false,
  waitedHere: false,
  waits: false,
  firstWaiting: undefined,
  firstHeld: undefined,
  firstReview: undefined,
  firstReturned: undefined,
  firstStuck: undefined,
  firstWaited: undefined,
  phonePaired: false,
  canPair: true,
  notices: false,
  proposal: false,
  canCreateBoards: true,
  editing: false,
  inEditor: false,
  trayClosed: false,
  desktopApp: false,
  lanesNews: false,
  roundsNews: false,
  dataBig: false,
  languageTag: undefined,
  startDone: false,
  turnsSwitch: true,
  turnsWanted: false,
  meterHere: false,
  meterReads: false,
  invited: false,
  severalProjects: false,
  twoWaiting: false,
  noteHere: false,
  firstNoted: undefined,
  ruled: false,
  ruleListed: false,
  renewed: false,
  accounts: false,
};

const guide = (o: Partial<GuideView> = {}): GuideView => ({
  on: true,
  seen: [],
  lastToldAt: null,
  updated: false,
  now: new Date(NOW).toISOString(),
  ...o,
});

const pick = (
  facts: Partial<GuideFacts>,
  g: GuideView = guide(),
  o: { onScreen?: (id: GuideId) => boolean; toldThisVisit?: boolean; at?: number } = {},
) =>
  choose({
    guide: g,
    facts: { ...quiet, ...facts },
    now: o.at ?? NOW,
    toldThisVisit: o.toldThisVisit ?? false,
    onScreen: o.onScreen ?? (() => true),
  });

const seen = (...ids: GuideId[]) =>
  ids.map((id) => ({ id, at: '2026-12-01T00:00:00Z', how: 'told' as const }));

describe('which moment the guide tells', () => {
  it('tells nothing while nothing is in play: a moment is never told before its thing exists', () => {
    expect(pick({})).toBeUndefined();
    // Their conversation view is open and nothing is connected: the conversation is no moment yet.
    expect(pick({ route: { view: 'hablar' } })).toBeUndefined();
  });

  it('tells the moment whose thing is in play, from the one list', () => {
    expect(pick({ noAssistant: true, route: { view: 'hablar' } })).toBe('start');
    expect(pick({ assistantHere: true, route: { view: 'hablar' } })).toBe('talk');
    expect(pick({ ownBoards: true, onOwnBoard: true, route: { view: 'board', board: 'B' } })).toBe(
      'board',
    );
    expect(pick({ heldHere: true })).toBe('task');
    expect(pick({ reviewHere: true })).toBe('review');
  });

  it('is off when it is off', () => {
    expect(pick({ reviewHere: true }, guide({ on: false }))).toBeUndefined();
  });

  it('never tells what was seen, told or known', () => {
    const facts = { reviewHere: true };
    expect(pick(facts, guide({ seen: seen('review') }))).toBeUndefined();
    expect(
      pick(facts, guide({ seen: [{ id: 'review', at: '2026-12-01T00:00:00Z', how: 'known' }] })),
    ).toBeUndefined();
  });

  it('waits for its thing to be in sight, and goes to the next that is', () => {
    const facts = { assistantHere: true, reviewHere: true, route: { view: 'hablar' as const } };
    expect(pick(facts, guide(), { onScreen: (id) => id === 'review' })).toBe('review');
    expect(pick(facts, guide(), { onScreen: () => false })).toBeUndefined();
  });

  it('is never right after another: a time apart holds, whichever page told the first', () => {
    const told = guide({ lastToldAt: new Date(NOW - GUIDE_GAP_MS + 1000).toISOString() });
    expect(pick({ reviewHere: true }, told)).toBeUndefined();
    const apart = guide({ lastToldAt: new Date(NOW - GUIDE_GAP_MS - 1000).toISOString() });
    expect(pick({ reviewHere: true }, apart)).toBe('review');
  });

  // The server lets GUIDE_SOON's follow-ups through inside the gap; the page has to ask for them.
  it('tells at once the one that follows the moment just told, and only that one', () => {
    const just = (lastToldId: string) =>
      guide({ lastToldAt: new Date(NOW - 1000).toISOString(), lastToldId });
    const hablar = { assistantHere: true, route: { view: 'hablar' as const } };
    expect(pick(hablar, just('start'))).toBe('talk');
    expect(pick({ reviewHere: true }, just('toca'))).toBe('review');
    // The conversation is earlier in the list, and it is not what follows Your turn: it keeps the gap.
    expect(pick({ ...hablar, reviewHere: true }, just('toca'))).toBe('review');
    expect(pick({ reviewHere: true }, just('task'))).toBeUndefined();
    // The question about the guides is followed by nothing at once.
    expect(pick({ ...hablar, reviewHere: true }, just('ask'))).toBeUndefined();
  });

  // Who updates with projects in use has what they lack told one moment a visit, never a burst.
  it('shows a computer that had projects in use one moment per visit', () => {
    const used = guide({ updated: true });
    expect(pick({ reviewHere: true }, used, { toldThisVisit: false })).toBe('review');
    expect(pick({ reviewHere: true }, used, { toldThisVisit: true })).toBeUndefined();
    // A new person's moments come when their things do, a gap apart, in one sitting.
    expect(pick({ reviewHere: true }, guide(), { toldThisVisit: true })).toBe('review');
  });

  it('tells the news of the line of the rounds once per visit to who had been told of a round', () => {
    const told = guide({ seen: seen('round2') });
    expect(pick({ roundsNews: true }, told)).toBe('rounds');
    expect(pick({ roundsNews: true }, told, { toldThisVisit: true })).toBeUndefined();
    expect(pick({ roundsNews: true }, guide({ seen: seen('round2', 'rounds') }))).toBeUndefined();
    // The other moments of a new person's still follow in the same sitting.
    expect(pick({ roundsNews: true, reviewHere: true }, told, { toldThisVisit: true })).toBe(
      'review',
    );
  });

  it('the first of the list wins when two are in play', () => {
    expect(pick({ assistantHere: true, reviewHere: true, route: { view: 'hablar' } })).toBe('talk');
  });

  it('tells nothing while the person is still to be asked whether they want the guides', () => {
    expect(pick({ reviewHere: true }, guide({ ask: true }))).toBeUndefined();
    expect(waiting({ guide: guide({ ask: true }), facts: { ...quiet, reviewHere: true } })).toBe(
      false,
    );
  });

  it('tells the language only after the start, and only when Otea took it by itself', () => {
    expect(pick({ languageTag: 'es-AR' })).toBeUndefined();
    expect(pick({ languageTag: 'es-AR', startDone: true })).toBe('language');
    expect(pick({ startDone: true })).toBeUndefined();
    expect(
      pick({ languageTag: 'es', startDone: true }, guide({ seen: seen('language') })),
    ).toBeUndefined();
  });
});
