// The on-screen guide's moments, as the server and the desk both read them (G1). A moment is one
// thing that enters play (no assistant, the first board, the first review...), told to the person
// once, when it does. This list is the one place that says which moments exist and where the page
// of the guide puts them; the desk adds the words, what lights and when each is due (ui/src/guide),
// the server adds what the person's history already says of it (src/app/guide-known.ts). A new
// moment is an entry here and an entry in each of those two, nothing else.

export type GuideGroup = 'start' | 'first' | 'later' | 'news';

export type GuideMoment = {
  id: string;
  group: GuideGroup;
  // Only on a computer: what a phone does not have is not told there, nor listed on its page.
  desk?: true;
};

// In the order a person meets them. The page lists exactly these (a moment not built is not here).
export const GUIDE_MOMENTS = [
  { id: 'start', group: 'start' },
  { id: 'talk', group: 'start' },
  { id: 'agents', group: 'start' },
  { id: 'board', group: 'first' },
  { id: 'task', group: 'first' },
  { id: 'toca', group: 'first' },
  { id: 'review', group: 'first' },
] as const satisfies readonly GuideMoment[];

export type GuideId = (typeof GUIDE_MOMENTS)[number]['id'];

export const GUIDE_IDS: readonly GuideId[] = GUIDE_MOMENTS.map(({ id }) => id);

export const isGuideId = (value: unknown): value is GuideId =>
  typeof value === 'string' && (GUIDE_IDS as readonly string[]).includes(value);

// Two moments that go one after the other with the box's «Seguir»: the second may follow the first at
// once, which is the only time two are told close together.
export const GUIDE_CHAIN: Readonly<Partial<Record<GuideId, GuideId>>> = { talk: 'agents' };

// How long a moment is told after the one before it, anywhere (any tab, project or phone): never
// two at the same sitting of the person's attention. The server holds it, so two pages open at once
// cannot each tell one.
export const GUIDE_GAP_MS = 3 * 60_000;

// How long a page holds a moment while its box is up, so two pages open at once never both show it. A
// moment is seen only when the box was really up (GUIDE_READ_MS, on the page) or the person acted on
// it; a reservation nobody confirms runs out by itself and holds no gap.
export const GUIDE_RESERVE_MS = 20_000;

// How long the box must have been up, with nothing else, to count as seen when the person has not
// touched it.
export const GUIDE_READ_MS = 2_500;

// How a moment came to be seen: `told` (the box was shown) or `known` (the person had already done
// the thing, read once from their history; the box is never shown for it).
export type GuideHow = 'told' | 'known';

export type GuideSeen = { id: GuideId; at: string; how: GuideHow };

// What the desk and the phone read (GET /api/guide). `updated`: this computer had projects in use
// when the guide first looked, and the person has what they lack to see, one at a time: the desk
// shows at most one moment per visit then. `now`: this computer's clock as the answer was made.
export type GuideView = {
  on: boolean;
  seen: GuideSeen[];
  lastToldAt: string | null;
  updated: boolean;
  now: string;
};

export type GuideClaim = {
  claimed: boolean;
  why?: 'off' | 'seen' | 'soon' | 'busy';
  view: GuideView;
};
